import {
  adminDepositDetail,
  refundHold,
  type AdminDepositDetail,
  type OpenCommitments,
} from "@bas/billing";
import { adminWonCars, freshCommitments, openCommitments } from "@bas/bidmanager";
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
import { bidCarTitle } from "@/lib/catalogue";
import { formatDateTime, formatExchangeRate, formatMoney } from "@/lib/money";
import {
  cancelRefundAction,
  deductDepositAction,
  recordManualRefundAction,
  refundDepositAction,
} from "@/server/admin-actions";
import { getDb } from "@/server/db";
import { getBiddingProvider } from "@/server/providers";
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
  const { db } = getDb();
  const deposit = /^\d+$/.test(id) ? await adminDepositDetail(db, Number(id)) : null;
  if (!deposit) notFound();
  const [commitments, openCars] = await Promise.all([
    openCommitments(db, deposit.userId),
    adminWonCars(db, { open: true, userId: deposit.userId }),
  ]);
  const hold = await refundHoldNow(db, deposit);

  const canAct = deposit.status === "succeeded" && deposit.remainingEurCents > 0;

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
            {deposit.pendingRefunds.map((request) => (
              <PendingRefund
                key={request.idempotencyKey}
                depositId={deposit.id}
                request={request}
                hold={hold}
              />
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
                  <p className="text-body-s text-ink-muted">
                    The limit goes down in BidManager first. The money is sent once BidManager
                    confirms
                    {deposit.paymentMethod === "manual"
                      ? "; you then return it outside Stripe and record it here."
                      : ", usually within a minute."}
                  </p>
                  <RefundBlockers commitments={commitments} />
                  <Hidden depositId={deposit.id} />
                  <AmountField id="refund-amount" left={deposit.remainingEurCents} />
                  <Button disabled={commitments.unsettledWonCars > 0}>Start refund</Button>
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
                  {openCars.length > 0 && (
                    <div className="space-y-1">
                      <Label htmlFor="deduct-car">Won car it covers (forfeit only)</Label>
                      <select
                        id="deduct-car"
                        name="wonCarId"
                        className="h-9 w-full rounded-md border border-line bg-surface px-2"
                        defaultValue=""
                      >
                        <option value="">None</option>
                        {openCars.map((car) => (
                          <option key={car.id} value={car.id}>
                            {bidCarTitle(car, `${car.provider} lot ${car.lotNumber}`)} ·{" "}
                            {usd(car.bidUsdCents)}
                          </option>
                        ))}
                      </select>
                      <p className="text-body-s text-ink-muted">
                        The car is closed and stops holding the customer&apos;s limit.
                      </p>
                    </div>
                  )}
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

/** Plan §4.6: what stops a refund now, from BidManager's bids and won cars. */
function RefundBlockers({ commitments }: { commitments: OpenCommitments }) {
  if (commitments.unsettledWonCars === 0 && commitments.activeBidsUsdCents === 0) return null;
  return (
    <Alert variant="warning">
      <AlertDescription>
        {commitments.unsettledWonCars > 0
          ? `${commitments.unsettledWonCars} won car(s) not settled yet: settle or close them first.`
          : `Active bids total ${usd(commitments.activeBidsUsdCents)}. A refund must leave at least that much limit; a full refund needs no active bids.`}
      </AlertDescription>
    </Alert>
  );
}

type Hold = Awaited<ReturnType<typeof refundHold>> | "BIDMANAGER_UNREACHABLE";

/**
 * Once BidManager confirmed a reservation and before money goes out, the same check the worker
 * makes: the customer's bids read fresh from BidManager, then `refundHold` (plan §4.6).
 */
async function refundHoldNow(
  db: ReturnType<typeof getDb>["db"],
  deposit: AdminDepositDetail,
): Promise<Hold> {
  const waiting = deposit.pendingRefunds.some(
    (r) => !r.sentAt && r.stage !== "waiting_for_bidmanager",
  );
  if (!waiting) return null;
  try {
    const fresh = (await freshCommitments(db, getBiddingProvider(), [deposit.userId])).get(
      deposit.userId,
    );
    if (!fresh || fresh instanceof Error) throw fresh ?? new Error("No commitments read");
    return await refundHold(db, deposit.userId, fresh);
  } catch (error) {
    console.error("reading bids from BidManager failed", error);
    return "BIDMANAGER_UNREACHABLE";
  }
}

const HOLD: Record<NonNullable<Hold>, string> = {
  REFUND_BLOCKED_WON_CARS:
    "Held: the customer won a car that is not settled yet. Don't send the money: settle the car, or cancel the refund.",
  REFUND_BLOCKED_ACTIVE_BIDS:
    "Held: the customer's active bids need more limit than this refund leaves. Don't send the money until those auctions end, or cancel the refund.",
  BIDMANAGER_UNREACHABLE:
    "Couldn't read the customer's bids from BidManager. Don't send the money yet; reload the page in a minute.",
};

const STAGE: Record<AdminDepositDetail["pendingRefunds"][number]["stage"], string> = {
  waiting_for_bidmanager: "Waiting for BidManager to confirm the lower limit.",
  sending: "BidManager confirmed. Sending the refund to the payment provider.",
  record_manual_refund:
    "BidManager confirmed. Return the money outside Stripe, then record it with the bank reference.",
};

function PendingRefund({
  depositId,
  request,
  hold,
}: {
  depositId: number;
  request: AdminDepositDetail["pendingRefunds"][number];
  hold: Hold;
}) {
  const held = hold && !request.sentAt && request.stage !== "waiting_for_bidmanager";
  const fields = (
    <>
      <input type="hidden" name="depositId" value={depositId} />
      <input type="hidden" name="requestKey" value={request.idempotencyKey} />
    </>
  );
  return (
    <Alert variant="warning">
      <AlertDescription className="space-y-3">
        <p>
          Refund of {eur(request.amountEurCents)} started {formatDateTime(request.createdAt, "en")}.{" "}
          {request.sentAt
            ? "Sent; waiting for the payment provider."
            : held
              ? HOLD[hold]
              : STAGE[request.stage]}{" "}
          That amount is held back.
        </p>
        {held && request.stage === "record_manual_refund" && (
          <p className="text-body-s">
            Already sent the money? Record it with the bank reference so the ledger matches.
          </p>
        )}
        {request.stage === "record_manual_refund" && (
          <form action={recordManualRefundAction} className="flex flex-wrap gap-2">
            {fields}
            <Input
              name="reference"
              required
              aria-label="Bank reference"
              placeholder="Bank reference"
              className="max-w-xs"
            />
            <Button size="sm">Record refund</Button>
          </form>
        )}
        {!request.sentAt && (
          <form action={cancelRefundAction}>
            {fields}
            <Button size="sm" variant="outline">
              Cancel refund
            </Button>
          </form>
        )}
      </AlertDescription>
    </Alert>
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
