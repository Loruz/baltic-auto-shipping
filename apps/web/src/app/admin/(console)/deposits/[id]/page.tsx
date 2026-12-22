import {
  adminDepositDetail,
  refundHold,
  type AdminDepositDetail,
  type OpenCommitments,
} from "@bas/billing";
import { adminWonCars, freshCommitments, openCommitments } from "@bas/bidmanager";
import type { Locale } from "@bas/i18n";
import { ChevronRight } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { DEPOSIT_TONE, paymentMethodKey } from "@/components/admin/deposit-labels";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { bidCarTitle } from "@/lib/catalogue";
import { fill } from "@/lib/fill";
import { formatDateTime, formatExchangeRate, formatMoney } from "@/lib/money";
import {
  cancelRefundAction,
  deductDepositAction,
  recordManualRefundAction,
  refundDepositAction,
} from "@/server/admin-actions";
import { adminI18n, type AdminMessages } from "@/server/admin-i18n";
import { getDb } from "@/server/db";
import { getBiddingProvider } from "@/server/providers";
import { requireAdmin } from "@/server/session";

/** Amounts and dates in the staff member's console language. */
interface Format {
  locale: Locale;
  eur: (cents: number) => string;
  usd: (cents: number) => string;
  when: (date: Date) => string;
}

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
  const [{ locale, t }, commitments, openCars, hold] = await Promise.all([
    adminI18n(),
    openCommitments(db, deposit.userId),
    adminWonCars(db, { open: true, userId: deposit.userId }),
    refundHoldNow(db, deposit),
  ]);
  const d = t.deposits;
  const f: Format = {
    locale,
    eur: (cents) => formatMoney(cents, "EUR", locale, { withCents: true }),
    usd: (cents) => formatMoney(cents, "USD", locale),
    when: (date) => formatDateTime(date, locale),
  };
  const canAct = deposit.status === "succeeded" && deposit.remainingEurCents > 0;

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label={d.back} className="flex items-center gap-1.5 text-body-s text-ink-muted">
        <Link href="/admin/deposits" className="text-brand hover:underline">
          {d.back}
        </Link>
        <ChevronRight className="size-3.5" aria-hidden />
        <span aria-current="page">#{deposit.id}</span>
      </nav>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-heading-l">
            {fill(d.heading, { id: deposit.id, name: deposit.customerName })}
          </h1>
          <Badge variant={DEPOSIT_TONE[deposit.status]}>{t.depositStatus[deposit.status]}</Badge>
        </div>
        <p className="text-body text-ink-muted">
          {deposit.customerEmail} ·{" "}
          <Link
            href={`/admin/customers/${encodeURIComponent(deposit.userId)}` as Route}
            className="font-semibold text-brand hover:underline"
          >
            {d.openCustomer}
          </Link>
        </p>
      </div>
      <AdminNotice error={error} done={done} />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <section className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface-raised p-5">
          <h2 className="text-heading-s">{d.summary}</h2>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-body">
            <dt className="text-ink-muted">{d.limit}</dt>
            <dd>
              {f.usd(deposit.grantsLimitUsdCents)}
              {deposit.planName && ` (${deposit.planName})`}
            </dd>
            <dt className="text-ink-muted">{d.price}</dt>
            <dd>{priceLine(deposit, t, f)}</dd>
            {deposit.manualReference && (
              <>
                <dt className="text-ink-muted">{d.reference}</dt>
                <dd>{deposit.manualReference}</dd>
              </>
            )}
            <dt className="text-ink-muted">{d.method}</dt>
            <dd>{t.paymentMethod[paymentMethodKey(deposit)]}</dd>
            <dt className="text-ink-muted">{d.date}</dt>
            <dd>{f.when(deposit.succeededAt ?? deposit.createdAt)}</dd>
            <dt className="text-ink-muted">{d.left}</dt>
            <dd className="text-body-strong tabular-nums">{f.eur(deposit.remainingEurCents)}</dd>
            <dt className="text-ink-muted">{d.paymentId}</dt>
            <dd className="font-mono text-body-s break-all">{deposit.paymentObjectId ?? "–"}</dd>
          </dl>
        </section>

        <section className="flex min-w-0 flex-col gap-6 rounded-lg border border-line bg-surface-raised p-5">
          <h2 className="text-heading-s">{d.actions}</h2>
          {deposit.pendingRefunds.map((request) => (
            <PendingRefund
              key={request.idempotencyKey}
              depositId={deposit.id}
              request={request}
              hold={hold}
              t={t}
              f={f}
            />
          ))}
          {!canAct ? (
            <NoActions deposit={deposit} t={t} f={f} />
          ) : (
            <>
              <form action={refundDepositAction} className="flex flex-col gap-3">
                <h3 className="text-body-strong">{d.refundTitle}</h3>
                <p className="text-body-s text-ink-muted">
                  {deposit.paymentMethod === "manual" ? d.refundTextManual : d.refundText}
                </p>
                <RefundBlockers commitments={commitments} t={t} f={f} />
                <Hidden depositId={deposit.id} />
                <AmountField id="refund-amount" left={deposit.remainingEurCents} t={t} f={f} />
                <Button
                  size="sm"
                  className="self-start"
                  disabled={commitments.unsettledWonCars > 0}
                >
                  {d.startRefund}
                </Button>
              </form>

              <form
                action={deductDepositAction}
                className="flex flex-col gap-3 border-t border-line pt-6"
              >
                <h3 className="text-body-strong">{d.keepTitle}</h3>
                <Hidden depositId={deposit.id} />
                <fieldset className="flex flex-wrap gap-4 text-body">
                  <legend className="sr-only">{d.purpose}</legend>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="kind" value="forfeit" defaultChecked />
                    {d.forfeit}
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="kind" value="apply_to_purchase" />
                    {d.applyToPurchase}
                  </label>
                </fieldset>
                <AmountField id="deduct-amount" left={deposit.remainingEurCents} t={t} f={f} />
                {openCars.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="deduct-car">{d.carLabel}</Label>
                    <select
                      id="deduct-car"
                      name="wonCarId"
                      className="h-9 w-full rounded-md border border-line-strong bg-surface-raised px-2 text-body"
                      defaultValue=""
                    >
                      <option value="">{d.none}</option>
                      {openCars.map((car) => (
                        <option key={car.id} value={car.id}>
                          {bidCarTitle(
                            car,
                            fill(t.wonCars.lot, { provider: car.provider, lot: car.lotNumber }),
                          )}{" "}
                          · {f.usd(car.bidUsdCents)}
                        </option>
                      ))}
                    </select>
                    <p className="text-body-s text-ink-muted">{d.carNote}</p>
                  </div>
                )}
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="deduct-reason">{d.reason}</Label>
                  <Input
                    id="deduct-reason"
                    name="reason"
                    required
                    placeholder={d.reasonPlaceholder}
                  />
                </div>
                <Button variant="outline" size="sm" className="self-start">
                  {d.record}
                </Button>
              </form>
            </>
          )}
        </section>
      </div>

      <section className="overflow-hidden rounded-lg border border-line bg-surface-raised">
        <h2 className="border-b border-line px-5 py-4 text-heading-s">{d.history}</h2>
        {deposit.transactions.length === 0 ? (
          <p className="px-5 py-4 text-body text-ink-muted">{d.historyEmpty}</p>
        ) : (
          <Table className="min-w-[720px]">
            <TableHeader>
              <TableRow className="bg-surface-sunken text-label text-ink-muted uppercase hover:bg-surface-sunken">
                <TableHead className="px-5">{d.colDate}</TableHead>
                <TableHead className="px-5">{d.colWhat}</TableHead>
                <TableHead className="px-5 text-right">{d.colAmount}</TableHead>
                <TableHead className="px-5">{d.colBy}</TableHead>
                <TableHead className="px-5">{d.colReason}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="text-body">
              {deposit.transactions.map((tx) => (
                <TableRow key={tx.id}>
                  <TableCell className="px-5 py-3 whitespace-nowrap text-ink-muted">
                    {f.when(tx.createdAt)}
                  </TableCell>
                  <TableCell className="px-5">{d.kinds[tx.kind]}</TableCell>
                  <TableCell className="px-5 text-right tabular-nums">
                    {tx.kind === "payment" ? "+" : "−"}
                    {f.eur(tx.amountEurCents)}
                  </TableCell>
                  <TableCell className="px-5">
                    {tx.createdBy ??
                      (tx.origin === "stripe_dashboard" ? d.byStripeDashboard : d.byProvider)}
                  </TableCell>
                  <TableCell className="px-5 whitespace-normal">
                    {tx.reason}
                    {tx.stripeObjectId && (
                      <span className="block font-mono text-body-s text-ink-subtle">
                        {tx.stripeObjectId}
                      </span>
                    )}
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

/** Why there is nothing to do on this deposit, and what happens next on its own. */
function NoActions({
  deposit,
  t,
  f,
}: {
  deposit: AdminDepositDetail;
  t: AdminMessages;
  f: Format;
}) {
  const d = t.deposits;
  if (deposit.status === "pending" && deposit.paymentMethod === "bank_transfer") {
    return (
      <div className="flex flex-col gap-2 text-body">
        <p>{fill(d.awaitingTransfer, { amount: f.eur(deposit.amountEurCents) })}</p>
        <p className="text-body-s text-ink-muted">{d.awaitingTransferManual}</p>
        <Button asChild variant="outline" size="sm" className="self-start">
          <Link href="/admin/deposits">{d.recordManual}</Link>
        </Button>
      </div>
    );
  }
  const text =
    deposit.status === "pending"
      ? d.awaitingCheckout
      : deposit.status === "failed" || deposit.status === "canceled"
        ? d.notPaid
        : d.nothingLeft;
  return <p className="text-body text-ink-muted">{text}</p>;
}

/** "$1,000 × 0.969 (ECB 0.95 + 2%) = €969.00", or the amount of a manual payment. */
function priceLine(deposit: AdminDepositDetail, t: AdminMessages, f: Format): string {
  if (!deposit.appliedRate || !deposit.ecbRate) {
    return fill(t.deposits.priceManual, { amount: f.eur(deposit.amountEurCents) });
  }
  return fill(t.deposits.priceLine, {
    usd: f.usd(deposit.depositUsdCents),
    rate: formatExchangeRate(deposit.appliedRate, f.locale),
    ecb: formatExchangeRate(deposit.ecbRate, f.locale),
    margin: deposit.fxMarginPercent ?? "",
    eur: f.eur(deposit.amountEurCents),
  });
}

/** Plan §4.6: what stops a refund now, from BidManager's bids and won cars. */
function RefundBlockers({
  commitments,
  t,
  f,
}: {
  commitments: OpenCommitments;
  t: AdminMessages;
  f: Format;
}) {
  if (commitments.unsettledWonCars === 0 && commitments.activeBidsUsdCents === 0) return null;
  return (
    <Alert variant="warning">
      <AlertDescription>
        {commitments.unsettledWonCars > 0
          ? fill(t.deposits.blockCars, { count: commitments.unsettledWonCars })
          : fill(t.deposits.blockBids, { amount: f.usd(commitments.activeBidsUsdCents) })}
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

function PendingRefund({
  depositId,
  request,
  hold,
  t,
  f,
}: {
  depositId: number;
  request: AdminDepositDetail["pendingRefunds"][number];
  hold: Hold;
  t: AdminMessages;
  f: Format;
}) {
  const d = t.deposits;
  const held = hold && !request.sentAt && request.stage !== "waiting_for_bidmanager";
  const fields = (
    <>
      <input type="hidden" name="depositId" value={depositId} />
      <input type="hidden" name="requestKey" value={request.idempotencyKey} />
    </>
  );
  return (
    <Alert variant="warning">
      <AlertDescription className="flex flex-col gap-3">
        <p>
          {fill(d.pendingStarted, {
            amount: f.eur(request.amountEurCents),
            date: f.when(request.createdAt),
          })}{" "}
          {request.sentAt ? d.sentWaiting : held ? d.hold[hold] : d.stage[request.stage]}{" "}
          {d.heldBack}
        </p>
        {held && request.stage === "record_manual_refund" && (
          <p className="text-body-s">{d.alreadySent}</p>
        )}
        {request.stage === "record_manual_refund" && (
          <form action={recordManualRefundAction} className="flex flex-wrap gap-2">
            {fields}
            <Input
              name="reference"
              required
              aria-label={d.bankReference}
              placeholder={d.bankReference}
              className="h-9 max-w-xs"
            />
            <Button size="sm">{d.recordRefund}</Button>
          </form>
        )}
        {!request.sentAt && (
          <form action={cancelRefundAction}>
            {fields}
            <Button size="sm" variant="outline">
              {d.cancelRefund}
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

function AmountField({
  id,
  left,
  t,
  f,
}: {
  id: string;
  left: number;
  t: AdminMessages;
  f: Format;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{t.deposits.amount}</Label>
      <Input
        id={id}
        name="amount"
        inputMode="decimal"
        placeholder={fill(t.deposits.amountAll, { amount: f.eur(left) })}
      />
      <p className="text-body-s text-ink-muted">{t.deposits.amountHelp}</p>
    </div>
  );
}
