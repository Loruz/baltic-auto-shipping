import {
  RATE_TABLES,
  calculateLandedCost,
  type FxRate,
  type LandedCostInput,
  type RateCard,
  type RateTable,
} from "@bas/pricing";
import {
  exportRateTable,
  latestFxRate,
  loadActiveRateCard,
  loadRateCard,
  rateCardSummary,
} from "@bas/pricing/server";
import { notFound } from "next/navigation";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { RATE_CARD_STATUS } from "@/components/admin/rate-card-status";
import { RateTableEditor } from "@/components/admin/RateTableEditor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney } from "@/lib/money";
import { getDb } from "@/server/db";
import {
  createDraftAction,
  deleteDraftAction,
  publishAction,
  renameDraftAction,
} from "@/server/rate-actions";
import { requireAdmin } from "@/server/session";

const TABLE_TITLES: Record<RateTable, { title: string; help: string }> = {
  auction_fee_bands: {
    title: "Auction fees",
    help: "One row per price band: a band covers bids from price_from up to, but not including, price_to. Leave price_to empty for no upper limit. percent is a percentage of the bid.",
  },
  towing_rates: {
    title: "Towing to US ports",
    help: "A state-wide rate (state) or a rate for one yard (auction + yard_code). A yard's own rate wins over its state's.",
  },
  ocean_rates: {
    title: "Sea freight",
    help: "From a US port to a European port, per vehicle type. Only container rates are used for now.",
  },
  fixed_fees: {
    title: "Fixed fees",
    help: "vat_rate_percent adds the fee's VAT as its own line. in_vat_base puts the fee into the import-VAT base. is_optional shows it as a possible extra outside the total. ev_surcharge applies only when the customer ticks electric or hybrid.",
  },
  tax_rates: {
    title: "Taxes",
    help: "customs_duty is charged on the customs value (car, auction fees, towing and freight). import_vat on that value plus duty and the fees marked in_vat_base.",
  },
};

/** Cars the broker can compare between this card and the active one before publishing. */
type Sample = Omit<LandedCostInput, "yardId"> & { title: string };
const SAMPLES: Sample[] = [
  {
    title: "Copart car, Texas, $1 000",
    source: "copart",
    bidUsdCents: 100_000,
    yardState: "TX",
    vehicleType: "car",
  },
  {
    title: "Copart car, New Jersey, $5 000",
    source: "copart",
    bidUsdCents: 500_000,
    yardState: "NJ",
    vehicleType: "car",
  },
  {
    title: "IAAI car, California, $12 000",
    source: "iaai",
    bidUsdCents: 1_200_000,
    yardState: "CA",
    vehicleType: "car",
  },
  {
    title: "IAAI pickup, Florida, $8 000",
    source: "iaai",
    bidUsdCents: 800_000,
    yardState: "FL",
    vehicleType: "truck",
  },
  {
    title: "Copart motorcycle, Georgia, $2 500",
    source: "copart",
    bidUsdCents: 250_000,
    yardState: "GA",
    vehicleType: "motorcycle",
  },
];

const total = (card: RateCard, fx: FxRate, sample: Sample) => {
  const cents = calculateLandedCost({ ...sample, yardId: null }, card, fx).totalEurCents;
  return cents === null ? "price on request" : formatMoney(cents, "EUR", "en", { withCents: true });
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
  const [summary, active, fx, tables] = await Promise.all([
    rateCardSummary(db, cardId),
    loadActiveRateCard(db),
    latestFxRate(db),
    Promise.all(RATE_TABLES.map((table) => exportRateTable(db, cardId, table))),
  ]);
  const isDraft = summary.status === "draft";
  const compare = active && active.id !== card.id ? active : null;

  return (
    <section className="max-w-5xl space-y-8">
      <div className="space-y-2">
        <h1 className="text-heading-l">{card.name}</h1>
        <p className="text-ink-muted">
          {RATE_CARD_STATUS[summary.status]}
          {summary.notes ? ` · ${summary.notes}` : ""}
        </p>
      </div>
      <AdminNotice error={error} done={done} />

      {isDraft ? (
        <div className="space-y-4">
          <form action={renameDraftAction} className="grid max-w-3xl gap-3 sm:grid-cols-2">
            <input type="hidden" name="cardId" value={card.id} />
            <div className="space-y-1">
              <Label htmlFor="name">Name</Label>
              <Input id="name" name="name" defaultValue={card.name} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="notes">Notes for staff</Label>
              <Input id="notes" name="notes" defaultValue={summary.notes ?? ""} />
            </div>
            <div>
              <Button variant="outline">Save name and notes</Button>
            </div>
          </form>
          <div className="flex flex-wrap gap-3">
            <form action={publishAction}>
              <input type="hidden" name="cardId" value={card.id} />
              <Button>Publish: customers see these prices now</Button>
            </form>
            <form action={deleteDraftAction}>
              <input type="hidden" name="cardId" value={card.id} />
              <Button variant="destructive">Delete draft</Button>
            </form>
          </div>
        </div>
      ) : (
        <form action={createDraftAction}>
          <input type="hidden" name="copyOf" value={card.id} />
          <Button variant="outline">Make a draft copy of this card</Button>
        </form>
      )}

      <div className="space-y-3">
        <h2 className="text-heading-s">Sample quotes</h2>
        {fx ? (
          <table className="w-full max-w-3xl text-left">
            <thead className="text-body-s text-ink-muted">
              <tr>
                <th className="py-2">Car and bid (cheapest port, to Klaipėda)</th>
                <th>This card</th>
                {compare && <th>Active card</th>}
              </tr>
            </thead>
            <tbody>
              {SAMPLES.map((sample) => (
                <tr key={sample.title} className="border-t border-line">
                  <td className="py-2">{sample.title}</td>
                  <td className="bas-num">{total(card, fx, sample)}</td>
                  {compare && <td className="bas-num">{total(compare, fx, sample)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-ink-muted">
            No exchange rate yet: the worker fetches it from the ECB.
          </p>
        )}
      </div>

      {RATE_TABLES.map((table, i) => (
        <div key={table} className="space-y-2">
          <h2 className="text-heading-s">{TABLE_TITLES[table].title}</h2>
          <p className="max-w-3xl text-body-s text-ink-muted">{TABLE_TITLES[table].help}</p>
          <RateTableEditor cardId={card.id} table={table} csv={tables[i]!} editable={isDraft} />
        </div>
      ))}
    </section>
  );
}
