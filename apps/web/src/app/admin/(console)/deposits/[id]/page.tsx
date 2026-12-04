import { adminDepositDetail, type AdminDepositDetail } from "@bas/billing";
import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime, formatMoney } from "@/lib/money";
import {
  deductDepositAction,
  fakeDisputeAction,
  refundDepositAction,
} from "@/server/admin-actions";
import { getDb } from "@/server/db";
import { fakePaymentsEnabled } from "@/server/providers";
import { requireAdmin } from "@/server/session";

type Transaction = AdminDepositDetail["transactions"][number];

const KIND: Record<Transaction["kind"], string> = {
  payment: "Payment",
  refund: "Refund",
  forfeit: "Forfeit",
  apply_to_purchase: "Applied to car price",
  dispute_opened: "Dispute opened",
  dispute_won: "Dispute won",
  dispute_lost: "Dispute lost",
};
const STATUS: Record<AdminDepositDetail["status"], string> = {
  pending: "Waiting for payment",
  succeeded: "Paid",
  failed: "Failed",
  canceled: "Canceled",
  closed: "Closed",
};

const eur = (cents: number) => formatMoney(cents, "EUR", "en");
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
  // Disputes the provider opened and has not closed yet (test tools close them).
  const closed = new Set(
    deposit.transactions
      .filter((t) => t.kind === "dispute_won" || t.kind === "dispute_lost")
      .map((t) => t.stripeObjectId),
  );
  const openDisputes = deposit.transactions.filter(
    (t) => t.kind === "dispute_opened" && !closed.has(t.stripeObjectId),
  );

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
              <dt className="text-ink-muted">Plan</dt>
              <dd>
                {deposit.planName}
                {deposit.isUpgrade && " (upgrade)"}
              </dd>
              <dt className="text-ink-muted">Paid</dt>
              <dd>
                {eur(deposit.amountEurCents)} → {usd(deposit.grantsBuyingPowerUsdCents)} buying
                power
              </dd>
              <dt className="text-ink-muted">Method</dt>
              <dd>
                {deposit.paymentMethod === "bank_transfer"
                  ? "Bank transfer"
                  : deposit.succeededAt
                    ? "Card"
                    : "–"}
              </dd>
              <dt className="text-ink-muted">Status</dt>
              <dd>{STATUS[deposit.status]}</dd>
              <dt className="text-ink-muted">Date</dt>
              <dd>{formatDateTime(deposit.succeededAt ?? deposit.createdAt, "en")}</dd>
              {deposit.refundRequestedAt && (
                <>
                  <dt className="text-ink-muted">Refund requested</dt>
                  <dd className="text-warning">
                    {formatDateTime(deposit.refundRequestedAt, "en")}
                  </dd>
                </>
              )}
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
                <form action={refundDepositAction} className="space-y-3">
                  <h3 className="text-heading-s">Refund to the customer</h3>
                  {deposit.refundBlocked && (
                    <Alert variant="warning">
                      <AlertDescription>
                        Blocked: the customer has active bids or an unpaid won car.
                      </AlertDescription>
                    </Alert>
                  )}
                  <Hidden depositId={deposit.id} />
                  <AmountField id="refund-amount" left={deposit.remainingEurCents} />
                  <Button disabled={deposit.refundBlocked}>Refund</Button>
                </form>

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

      {fakePaymentsEnabled() && deposit.paymentObjectId && (
        <Card className="border-dashed [--card-spacing:--spacing(6)]">
          <CardHeader>
            <CardTitle>
              <h2>Test tools</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3">
            <p className="w-full text-body-s text-ink-muted">
              Fake payments only. These send the events Stripe would send when a cardholder disputes
              the payment with their bank.
            </p>
            {canAct && (
              <form action={fakeDisputeAction}>
                <input type="hidden" name="depositId" value={deposit.id} />
                <input type="hidden" name="step" value="open" />
                <input type="hidden" name="amountEurCents" value={deposit.remainingEurCents} />
                <Button size="sm" variant="outline">
                  Open dispute for {eur(deposit.remainingEurCents)}
                </Button>
              </form>
            )}
            {openDisputes.map((d) =>
              (["won", "lost"] as const).map((step) => (
                <form key={`${d.id}-${step}`} action={fakeDisputeAction}>
                  <input type="hidden" name="depositId" value={deposit.id} />
                  <input type="hidden" name="step" value={step} />
                  <input type="hidden" name="disputeId" value={d.stripeObjectId ?? ""} />
                  <Button size="sm" variant="outline">
                    Close dispute {eur(d.amountEurCents)}: {step}
                  </Button>
                </form>
              )),
            )}
          </CardContent>
        </Card>
      )}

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
                      {t.kind === "payment" || t.kind === "dispute_won" ? "+" : "−"}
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
