import { listRateCards } from "@bas/pricing/server";
import type { Route } from "next";
import Link from "next/link";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { RATE_CARD_STATUS } from "@/components/admin/rate-card-status";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/money";
import { getDb } from "@/server/db";
import { createDraftAction } from "@/server/rate-actions";
import { requireAdmin } from "@/server/session";

/** Plan §5 "Rate cards": the price lists behind the landed-cost calculator. */
export default async function AdminRatesPage({ searchParams }: PageProps<"/admin/rates">) {
  await requireAdmin();
  const { error } = await searchParams;
  const cards = await listRateCards(getDb().db);

  return (
    <section className="max-w-5xl space-y-6">
      <div className="space-y-2">
        <h1 className="text-heading-l">Rate cards</h1>
        <p className="text-ink-muted">
          A rate card holds the auction fees, towing, sea freight, fixed fees and taxes behind every
          landed-cost estimate. To change prices, make a draft copy of the active card, edit its
          tables, check the sample quotes and publish it. Published cards never change, so old
          quotes can always be explained.
        </p>
      </div>
      <AdminNotice error={error} />
      <form action={createDraftAction}>
        <Button>New draft from the active card</Button>
      </form>

      <table className="w-full text-left">
        <thead className="text-body-s text-ink-muted">
          <tr>
            <th className="py-2">Name</th>
            <th>Status</th>
            <th>Created</th>
            <th>Published</th>
          </tr>
        </thead>
        <tbody>
          {cards.map((card) => (
            <tr key={card.id} className="border-t border-line">
              <td className="py-2">
                <Link className="bas-link" href={`/admin/rates/${card.id}` as Route}>
                  {card.name}
                </Link>
              </td>
              <td>{RATE_CARD_STATUS[card.status]}</td>
              <td>{formatDateTime(card.createdAt, "en")}</td>
              <td>{card.publishedAt ? formatDateTime(card.publishedAt, "en") : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {cards.length === 0 && (
        <p className="text-ink-muted">
          No rate cards yet. Make an empty draft above, or load the example card with{" "}
          <code>pnpm --filter @bas/pricing rates:example</code>.
        </p>
      )}
    </section>
  );
}
