import { adminDepositDetail, type AdminDepositDetail } from "@bas/billing";
import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { DEPOSIT_STATUS, paymentMethodLabel } from "@/components/admin/deposit-labels";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime, formatExchangeRate, formatMoney } from "@/lib/money";
import { deductDepositAction, refundDepositAction } from "@/server/admin-actions";
import { getDb } from "@/server/db";
import { requireAdmin } from "@/server/session";

type Transaction = AdminDepositDetail["transactions"][number];

const KIND: Record<Transaction["kind"], string> = {
  payment: "Payment",
  refund: "Refund",
  forfeit: "Forfeit",
  apply_to_purchase: "Applied to car price",
};

const eur = (cents: number) => formatMoney(cents, "EUR", "en", { withCents: true });
const usd = (cents: number) => formatMoney(cents, "USD", "en");

export default async function DepositPage({
  params,
  searchParams,
}: PageProps<"/admin/deposits/[id]">) {
  await requireAdmin();
  const { id } = await params;
  const { error, done } = await searchParams;
  const deposit = /^\d+$/.test(id) ? await adminDepositDetail(getDb().db, Number(id)) : null;
  if (!deposit) notFound();

  const canAct = deposit.status === "succeeded" && deposit.remainingEurCents > 0;
  // Manual payments are refunded outside Stripe; that flow arrives with the support tools.
  const stripePaid = deposit.paymentMethod !== "manual";

  return (
    <section className="max-w-5xl space-y-6">
      <div className="space-y-1">
        <Link href="/admin/deposits" className="text-body-s text-brand underline">
          ← Deposits
        </Link>
        <h1 className="text-heading-l">
          Deposit #{deposit.id} · {deposit.customerName}
        </h1>
        <p className="text-ink-muted">{deposit.customerEmail}</p>
      </div>
      <AdminNotice error={error} done={done} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="[--card-spacing:--spacing(6)]">
          <CardHeader>
            <CardTitle>
              <h2>Summary</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
              <dt className="text-ink-muted">Limit</dt>
              <dd>
                {usd(deposit.grantsLimitUsdCents)}
                {deposit.planName && ` (${deposit.planName})`}
              </dd>
              <dt className="text-ink-muted">Price</dt>
              <dd>{priceLine(deposit)}</dd>
              {deposit.manualReference && (
                <>
                  <dt className="text-ink-muted">Reference</dt>
                  <dd>{deposit.manualReference}</dd>
                </>
              )}
              <dt className="text-ink-muted">Method</dt>
              <dd>{paymentMethodLabel(deposit)}</dd>
              <dt className="text-ink-muted">Status</dt>
              <dd>{DEPOSIT_STATUS[deposit.status]}</dd>
              <dt className="text-ink-muted">Date</dt>
              <dd>{formatDateTime(deposit.succeededAt ?? deposit.createdAt, "en")}</dd>
              <dt className="text-ink-muted">Left on deposit</dt>
              <dd className="text-body-strong">{eur(deposit.remainingEurCents)}</dd>
              <dt className="text-ink-muted">Payment ID</dt>
              <dd className="font-mono text-body-s break-all">{deposit.paymentObjectId ?? "–"}</dd>
            </dl>
          </CardContent>
        </Card>

        <Card className="[--card-spacing:--spacing(6)]">
          <CardHeader>
            <CardTitle>
              <h2>Actions</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            {deposit.pendingRefunds.map((p) => (
              <Alert key={p.idempotencyKey} variant="warning">
                <AlertDescription>
                  A refund of {eur(p.amountEurCents)} was sent on{" "}
                  {formatDateTime(p.createdAt, "en")} but the payment provider has not confirmed it.
                  That amount is held back.
                </AlertDescription>
              </Alert>
            ))}
            {!canAct ? (
              <p className="text-ink-muted">
                Nothing can be refunded, forfeited or applied: the deposit is not paid or nothing is
                left on it.
              </p>
            ) : (
              <>
                {stripePaid && (
                  <form action={refundDepositAction} className="space-y-3">
                    <h3 className="text-heading-s">Refund to the customer</h3>
                    <Hidden depositId={deposit.id} />
                    <AmountField id="refund-amount" left={deposit.remainingEurCents} />
                    <Button>Refund</Button>
                  </form>
                )}

                <form action={deductDepositAction} className="space-y-3 border-t border-line pt-6">
                  <h3 className="text-heading-s">Keep money from the deposit</h3>
                  <Hidden depositId={deposit.id} />
                  <fieldset className="flex flex-wrap gap-4">
                    <legend className="sr-only">What the money is for</legend>
                    <label className="flex items-center gap-2">
                      <input type="radio" name="kind" value="forfeit" defaultChecked />
                      Forfeit (auction penalty)
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="radio" name="kind" value="apply_to_purchase" />
                      Apply to car price
                    </label>
                  </fieldset>
                  <AmountField id="deduct-amount" left={deposit.remainingEurCents} />
                  <div className="space-y-1">
                    <Label htmlFor="deduct-reason">Reason</Label>
                    <Input
                      id="deduct-reason"
                      name="reason"
                      required
                      placeholder="e.g. Copart late payment, lot 12345678"
                    />
                  </div>
                  <Button variant="outline">Record</Button>
                </form>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="[--card-spacing:--spacing(6)]">
        <CardHeader>
          <CardTitle>
            <h2>History</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {deposit.transactions.length === 0 ? (
            <p className="text-ink-muted">No money has moved yet.</p>
          ) : (
            <table className="w-full text-left text-body">
              <thead className="text-label text-ink-muted">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-normal">Date</th>
                  <th className="py-2 pr-4 font-normal">What</th>
                  <th className="py-2 pr-4 text-right font-normal">Amount</th>
                  <th className="py-2 pr-4 font-normal">By</th>
                  <th className="py-2 font-normal">Reason / reference</th>
                </tr>
              </thead>
              <tbody>
                {deposit.transactions.map((t) => (
                  <tr key={t.id} className="border-b border-line last:border-0">
                    <td className="py-2 pr-4 whitespace-nowrap">
                      {formatDateTime(t.createdAt, "en")}
                    </td>
                    <td className="py-2 pr-4">{KIND[t.kind]}</td>
                    <td className="py-2 pr-4 text-right whitespace-nowrap">
                      {t.kind === "payment" ? "+" : "−"}
                      {eur(t.amountEurCents)}
                    </td>
                    <td className="py-2 pr-4">
                      {t.createdBy ??
                        (t.origin === "stripe_dashboard" ? "Stripe dashboard" : "Payment provider")}
                    </td>
                    <td className="py-2">
                      {t.reason}
                      {t.stripeObjectId && (
                        <span className="block font-mono text-body-s text-ink-muted">
                          {t.stripeObjectId}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

/** "$1,000 × 0.969 (ECB 0.95 + 2%) = €969.00", or the amount of a manual payment. */
function priceLine(deposit: AdminDepositDetail): string {
  if (!deposit.appliedRate || !deposit.ecbRate) {
    return `${eur(deposit.amountEurCents)} received outside Stripe`;
  }
  const rate = formatExchangeRate(deposit.appliedRate, "en");
  const ecb = formatExchangeRate(deposit.ecbRate, "en");
  return `${usd(deposit.depositUsdCents)} × ${rate} (ECB ${ecb} + ${deposit.fxMarginPercent}%) = ${eur(deposit.amountEurCents)}`;
}

/** A fresh key per page view: a double click sends the same key, so it acts only once. */
function Hidden({ depositId }: { depositId: number }) {
  return (
    <>
      <input type="hidden" name="depositId" value={depositId} />
      <input type="hidden" name="idempotencyKey" value={randomUUID()} />
    </>
  );
}

function AmountField({ id, left }: { id: string; left: number }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>Amount in EUR</Label>
      <Input id={id} name="amount" inputMode="decimal" placeholder={`All: ${eur(left)}`} />
      <p className="text-body-s text-ink-muted">Leave empty for everything left on the deposit.</p>
    </div>
  );
}
