import { adminDepositList, type AdminDepositRow } from "@bas/billing";
import Link from "next/link";
import { formatDateTime, formatMoney } from "@/lib/money";
import { getDb } from "@/server/db";
import { requireAdmin } from "@/server/session";

const STATUS: Record<AdminDepositRow["status"], string> = {
  pending: "Waiting for payment",
  succeeded: "Paid",
  failed: "Failed",
  canceled: "Canceled",
  closed: "Closed",
};

const eur = (cents: number) => formatMoney(cents, "EUR", "en");

/** Plan §5 "Deposits & payments": refund requests and transfers first, then everything else. */
export default async function DepositsPage({ searchParams }: PageProps<"/admin/deposits">) {
  await requireAdmin();
  const { show } = await searchParams;
  const all = await adminDepositList(getDb().db);
  const attention = all.filter((d) => d.needsAction);
  const rows = show === "all" ? all : attention;

  return (
    <section className="space-y-4">
      <h1 className="text-heading-l">Deposits</h1>
      <nav className="flex gap-2 text-body-strong">
        <Tab href="/admin/deposits" active={show !== "all"}>
          Needs action ({attention.length})
        </Tab>
        <Tab href="/admin/deposits?show=all" active={show === "all"}>
          All ({all.length})
        </Tab>
      </nav>
      {rows.length === 0 ? (
        <p className="text-ink-muted">
          {show === "all" ? "No deposits yet." : "Nothing needs action right now."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line bg-surface">
          <table className="w-full text-left text-body">
            <thead className="text-label text-ink-muted">
              <tr className="border-b border-line">
                <th className="px-3 py-2 font-normal">#</th>
                <th className="px-3 py-2 font-normal">Customer</th>
                <th className="px-3 py-2 font-normal">Plan</th>
                <th className="px-3 py-2 text-right font-normal">Amount</th>
                <th className="px-3 py-2 font-normal">Method</th>
                <th className="px-3 py-2 font-normal">Status</th>
                <th className="px-3 py-2 text-right font-normal">Left</th>
                <th className="px-3 py-2 font-normal">Date</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr
                  key={d.id}
                  className="border-b border-line last:border-0 hover:bg-brand-soft/40"
                >
                  <td className="px-3 py-2">
                    <Link href={`/admin/deposits/${d.id}`} className="text-brand underline">
                      {d.id}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    <div>{d.customerName}</div>
                    <div className="text-body-s text-ink-muted">{d.customerEmail}</div>
                  </td>
                  <td className="px-3 py-2">
                    {d.planName}
                    {d.isUpgrade && <span className="text-body-s text-ink-muted"> (upgrade)</span>}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {eur(d.amountEurCents)}
                  </td>
                  <td className="px-3 py-2">
                    {d.paymentMethod === "bank_transfer"
                      ? "Bank transfer"
                      : d.paymentMethod === "card" || d.succeededAt
                        ? "Card"
                        : "–"}
                  </td>
                  <td className="px-3 py-2">
                    {STATUS[d.status]}
                    {d.refundRequestedAt && d.remainingEurCents > 0 && (
                      <div className="text-body-s text-warning">Refund requested</div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {d.status === "succeeded" ? eur(d.remainingEurCents) : "–"}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {formatDateTime(d.succeededAt ?? d.createdAt, "en")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Tab({
  href,
  active,
  children,
}: {
  href: "/admin/deposits" | "/admin/deposits?show=all";
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`rounded-sm px-3 py-1 ${active ? "bg-brand text-white" : "text-brand hover:bg-brand-soft"}`}
    >
      {children}
    </Link>
  );
}
