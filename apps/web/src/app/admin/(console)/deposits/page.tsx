import { adminDepositList } from "@bas/billing";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { DEPOSIT_STATUS, paymentMethodLabel } from "@/components/admin/deposit-labels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime, formatMoney } from "@/lib/money";
import { recordManualPaymentAction } from "@/server/admin-actions";
import { getDb } from "@/server/db";
import { requireAdmin } from "@/server/session";

const eur = (cents: number) => formatMoney(cents, "EUR", "en", { withCents: true });
const usd = (cents: number) => formatMoney(cents, "USD", "en");

/** Plan §5 "Deposits & payments": bank transfers still expected first, then everything else. */
export default async function DepositsPage({ searchParams }: PageProps<"/admin/deposits">) {
  await requireAdmin();
  const { show, error } = await searchParams;
  const all = await adminDepositList(getDb().db);
  const attention = all.filter((d) => d.needsAction);
  const rows = show === "all" ? all : attention;

  return (
    <section className="space-y-4">
      <h1 className="text-heading-l">Deposits</h1>
      <AdminNotice error={error} />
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
                <th className="px-3 py-2 text-right font-normal">Limit</th>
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
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {usd(d.grantsLimitUsdCents)}
                    {d.planName && <div className="text-body-s text-ink-muted">{d.planName}</div>}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {eur(d.amountEurCents)}
                  </td>
                  <td className="px-3 py-2">{paymentMethodLabel(d)}</td>
                  <td className="px-3 py-2">{DEPOSIT_STATUS[d.status]}</td>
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
      <ManualPaymentForm />
    </section>
  );
}

/** Plan §4.3 "Manual payment": money received outside Stripe grants its limit at once. */
function ManualPaymentForm() {
  return (
    <form
      action={recordManualPaymentAction}
      className="max-w-3xl space-y-4 rounded-md border border-line bg-surface p-6"
    >
      <h2 className="text-heading-s">Record a payment received outside Stripe</h2>
      <p className="text-body-s text-ink-muted">
        For a transfer straight to the broker's bank or a cash payment. The customer's limit grows
        at once. Refunds of it are made outside Stripe too.
      </p>
      <input type="hidden" name="idempotencyKey" value={randomUUID()} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="manual-email" name="email" label="Customer email" type="email" />
        <Field id="manual-reference" name="reference" label="Bank reference or receipt" />
        <Field id="manual-limit" name="limit" label="Limit it buys, in USD" placeholder="10000" />
        <Field
          id="manual-amount"
          name="amount"
          label="Amount received, in EUR"
          placeholder="969,00"
        />
      </div>
      <Button>Record payment</Button>
    </form>
  );
}

function Field({
  id,
  label,
  ...input
}: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} required {...input} />
    </div>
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
