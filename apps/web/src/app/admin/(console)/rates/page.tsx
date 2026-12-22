import { listRateCards } from "@bas/pricing/server";
import type { Route } from "next";
import Link from "next/link";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { RATE_CARD_TONE } from "@/components/admin/rate-card-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime } from "@/lib/money";
import { adminI18n } from "@/server/admin-i18n";
import { getDb } from "@/server/db";
import { createDraftAction } from "@/server/rate-actions";
import { requireAdmin } from "@/server/session";

/** Plan §5 "Rate cards": the price lists behind the landed-cost calculator. */
export default async function AdminRatesPage({ searchParams }: PageProps<"/admin/rates">) {
  await requireAdmin();
  const { error } = await searchParams;
  const [{ locale, t }, cards] = await Promise.all([adminI18n(), listRateCards(getDb().db)]);
  const r = t.rates;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-3xl flex-[1_1_480px] flex-col gap-1.5">
          <h1 className="text-heading-l">{r.title}</h1>
          <p className="text-body text-ink-muted">{r.intro}</p>
        </div>
        <form action={createDraftAction}>
          <Button size="sm">{r.newDraft}</Button>
        </form>
      </div>
      <AdminNotice error={error} />

      <section className="overflow-hidden rounded-lg border border-line bg-surface-raised">
        {cards.length === 0 ? (
          <p className="px-5 py-4 text-body text-ink-muted">
            {r.empty} <code>pnpm --filter @bas/pricing rates:example</code>.
          </p>
        ) : (
          <Table className="min-w-[640px]">
            <TableHeader>
              <TableRow className="bg-surface-sunken text-label text-ink-muted uppercase hover:bg-surface-sunken">
                <TableHead className="px-5">{r.colName}</TableHead>
                <TableHead className="px-5">{r.colStatus}</TableHead>
                <TableHead className="px-5">{r.colCreated}</TableHead>
                <TableHead className="px-5">{r.colPublished}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="text-body">
              {cards.map((card) => (
                <TableRow key={card.id} className="relative cursor-pointer hover:bg-brand-soft/50">
                  <TableCell className="px-5 py-3">
                    <Link
                      href={`/admin/rates/${card.id}` as Route}
                      className="font-semibold text-brand hover:underline after:absolute after:inset-0 after:content-['']"
                    >
                      {card.name}
                    </Link>
                  </TableCell>
                  <TableCell className="px-5">
                    <Badge variant={RATE_CARD_TONE[card.status]}>{r.status[card.status]}</Badge>
                  </TableCell>
                  <TableCell className="px-5 text-ink-muted">
                    {formatDateTime(card.createdAt, locale)}
                  </TableCell>
                  <TableCell className="px-5 text-ink-muted">
                    {card.publishedAt ? formatDateTime(card.publishedAt, locale) : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </div>
  );
}
