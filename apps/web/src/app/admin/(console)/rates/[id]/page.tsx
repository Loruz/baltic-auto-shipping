import {
  RATE_TABLES,
  calculateLandedCost,
  type FxRate,
  type LandedCostInput,
  type RateCard,
} from "@bas/pricing";
import {
  exportRateTable,
  latestFxRate,
  loadActiveRateCard,
  loadRateCard,
  rateCardSummary,
} from "@bas/pricing/server";
import type { Locale } from "@bas/i18n";
import { notFound } from "next/navigation";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { RATE_CARD_TONE } from "@/components/admin/rate-card-status";
import { Badge } from "@/components/ui/badge";
import { RateTableEditor } from "@/components/admin/RateTableEditor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fill } from "@/lib/fill";
import { formatMoney } from "@/lib/money";
import { adminI18n, type AdminMessages } from "@/server/admin-i18n";
import { getDb } from "@/server/db";
import {
  createDraftAction,
  deleteDraftAction,
  publishAction,
  renameDraftAction,
} from "@/server/rate-actions";
import { requireAdmin } from "@/server/session";

/** Cars the broker can compare between this card and the active one before publishing. */
type Sample = Omit<LandedCostInput, "yardId"> & { key: keyof AdminMessages["rates"]["samples"] };
const SAMPLES: Sample[] = [
  {
    key: "copartTx",
    source: "copart",
    bidUsdCents: 100_000,
    yardState: "TX",
    vehicleType: "car",
  },
  {
    key: "copartNj",
    source: "copart",
    bidUsdCents: 500_000,
    yardState: "NJ",
    vehicleType: "car",
  },
  {
    key: "iaaiCa",
    source: "iaai",
    bidUsdCents: 1_200_000,
    yardState: "CA",
    vehicleType: "car",
  },
  {
    key: "iaaiFl",
    source: "iaai",
    bidUsdCents: 800_000,
    yardState: "FL",
    vehicleType: "truck",
  },
  {
    key: "copartGa",
    source: "copart",
    bidUsdCents: 250_000,
    yardState: "GA",
    vehicleType: "motorcycle",
  },
];

const total = (card: RateCard, fx: FxRate, sample: Sample, locale: Locale, onRequest: string) => {
  const cents = calculateLandedCost({ ...sample, yardId: null }, card, fx).totalEurCents;
  return cents === null ? onRequest : formatMoney(cents, "EUR", locale, { withCents: true });
};

export default async function AdminRateCardPage({
  params,
  searchParams,
}: PageProps<"/admin/rates/[id]">) {
  await requireAdmin();
  const cardId = Number((await params).id);
  const { error, done } = await searchParams;
  const { db } = getDb();
  const card = Number.isSafeInteger(cardId) ? await loadRateCard(db, cardId) : null;
  if (!card) notFound();
  const [{ locale, t }, summary, active, fx, tables] = await Promise.all([
    adminI18n(),
    rateCardSummary(db, cardId),
    loadActiveRateCard(db),
    latestFxRate(db),
    Promise.all(RATE_TABLES.map((table) => exportRateTable(db, cardId, table))),
  ]);
  const isDraft = summary.status === "draft";
  const compare = active && active.id !== card.id ? active : null;
  const r = t.rates;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-heading-l">{card.name}</h1>
        <div className="flex flex-wrap items-center gap-2 text-body text-ink-muted">
          <Badge variant={RATE_CARD_TONE[summary.status]}>{r.status[summary.status]}</Badge>
          {summary.notes}
        </div>
      </div>
      <AdminNotice error={error} done={done} />

      {isDraft ? (
        <div className="flex flex-col gap-4 rounded-lg border border-line bg-surface-raised p-5">
          <form action={renameDraftAction} className="grid max-w-3xl gap-3 sm:grid-cols-2">
            <input type="hidden" name="cardId" value={card.id} />
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="name">{r.name}</Label>
              <Input id="name" name="name" defaultValue={card.name} required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="notes">{r.notes}</Label>
              <Input id="notes" name="notes" defaultValue={summary.notes ?? ""} />
            </div>
            <div>
              <Button variant="outline" size="sm">
                {r.saveNames}
              </Button>
            </div>
          </form>
          <div className="flex flex-wrap gap-3 border-t border-line pt-4">
            <form action={publishAction}>
              <input type="hidden" name="cardId" value={card.id} />
              <Button size="sm">{r.publish}</Button>
            </form>
            <form action={deleteDraftAction}>
              <input type="hidden" name="cardId" value={card.id} />
              <Button variant="destructive" size="sm">
                {r.deleteDraft}
              </Button>
            </form>
          </div>
        </div>
      ) : (
        <form action={createDraftAction}>
          <input type="hidden" name="copyOf" value={card.id} />
          <Button variant="outline" size="sm">
            {r.copy}
          </Button>
        </form>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-heading-m">{r.samplesTitle}</h2>
        <div className="overflow-hidden rounded-lg border border-line bg-surface-raised">
          {fx ? (
            <Table className="min-w-[560px]">
              <TableHeader>
                <TableRow className="bg-surface-sunken text-label text-ink-muted uppercase hover:bg-surface-sunken">
                  <TableHead className="px-5">{r.sampleColumn}</TableHead>
                  <TableHead className="px-5 text-right">{r.thisCard}</TableHead>
                  {compare && <TableHead className="px-5 text-right">{r.activeCard}</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody className="text-body">
                {SAMPLES.map((sample) => (
                  <TableRow key={sample.key}>
                    <TableCell className="px-5 py-3">{r.samples[sample.key]}</TableCell>
                    <TableCell className="px-5 text-right tabular-nums">
                      {total(card, fx, sample, locale, r.priceOnRequest)}
                    </TableCell>
                    {compare && (
                      <TableCell className="px-5 text-right tabular-nums">
                        {total(compare, fx, sample, locale, r.priceOnRequest)}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="px-5 py-4 text-body text-ink-muted">{r.noRate}</p>
          )}
        </div>
      </section>

      {RATE_TABLES.map((table, i) => (
        <section key={table} className="flex flex-col gap-2">
          <h2 className="text-heading-m">{r.tables[table].title}</h2>
          <p className="max-w-3xl text-body-s text-ink-muted">{r.tables[table].help}</p>
          <RateTableEditor
            cardId={card.id}
            table={table}
            csv={tables[i]!}
            editable={isDraft}
            labels={{
              csv: fill(r.csvLabel, { table: r.tables[table].title }),
              nothingSaved: r.nothingSaved,
              saved: r.saved,
              saving: r.saving,
              save: r.save,
            }}
          />
        </section>
      ))}
    </div>
  );
}
