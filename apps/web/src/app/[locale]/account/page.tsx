import { billingSummary, type BillingSummary } from "@bas/billing";
import type { Locale, Messages } from "@bas/i18n";
import { kycSummary, type KycSummary } from "@bas/kyc";
import { BadgeCheck } from "lucide-react";
import Link from "next/link";
import { AccountActions } from "@/components/auth/AccountActions";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fill, resolveLocale } from "@/lib/locale";
import { formatDate, formatMoney } from "@/lib/money";
import { requestRefundAction, startIdCheckAction } from "@/server/billing-actions";
import { getDb } from "@/server/db";
import { fakePaymentsEnabled } from "@/server/providers";
import { requireUser } from "@/server/session";

// M8 adds bids, favourites and saved searches.
export default async function AccountPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account">) {
  const { locale, t } = await resolveLocale(params);
  const { payment, refund } = await searchParams;
  const { user } = await requireUser(locale, `/${locale}/account`);
  const { db } = getDb();
  const [kyc, billing] = await Promise.all([kycSummary(db, user.id), billingSummary(db, user.id)]);

  return (
    <section className="space-y-6">
      <h1 className="text-heading-l">{t.auth.accountTitle}</h1>
      {payment === "done" && (
        <Alert variant="success" className="max-w-3xl">
          <AlertDescription>{t.account.paymentReturned}</AlertDescription>
        </Alert>
      )}
      {refund === "requested" && (
        <Alert variant="success" className="max-w-3xl">
          <AlertDescription>{t.account.refundRequested}</AlertDescription>
        </Alert>
      )}

      <div className="grid max-w-5xl gap-6 lg:grid-cols-2">
        <Card className="[--card-spacing:--spacing(6)]">
          <CardHeader>
            <CardTitle>
              <h2>{user.name}</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <dl>
              <dt className="text-label text-ink-muted">{t.auth.email}</dt>
              <dd className="mt-1 flex flex-wrap items-center gap-2">
                {user.email}
                <span
                  className={`rounded-sm px-2 py-0.5 text-body-s ${user.emailVerified ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}
                >
                  {user.emailVerified ? t.auth.emailVerified : t.auth.emailNotVerified}
                </span>
              </dd>
            </dl>
            <AccountActions
              locale={locale}
              email={user.email}
              emailVerified={user.emailVerified}
              t={t}
            />
          </CardContent>
        </Card>

        <KycCard locale={locale} t={t} kyc={kyc} />
        <PlanCard locale={locale} t={t} billing={billing} />
        <DepositsCard locale={locale} t={t} billing={billing} />
      </div>
    </section>
  );
}

function KycCard({ locale, t, kyc }: { locale: Locale; t: Messages; kyc: KycSummary }) {
  const status = kyc.latest?.status;
  const inProgress = status === "created" || status === "pending";
  const text = kyc.approvedAt
    ? t.account.kycApproved
    : inProgress
      ? t.account.kycPending
      : status
        ? t.account.kycDeclined
        : t.account.kycNone;
  return (
    <Card className="[--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle>
          <h2>{t.account.kycTitle}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="flex items-center gap-2">
          {kyc.approvedAt && <BadgeCheck className="size-5 text-success" strokeWidth={1.75} />}
          {text}
        </p>
        {!kyc.approvedAt && (
          <form action={startIdCheckAction}>
            <input type="hidden" name="locale" value={locale} />
            <Button variant={status ? "outline" : "default"}>
              {status ? t.account.kycRetry : t.account.kycStart}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function PlanCard({
  locale,
  t,
  billing,
}: {
  locale: Locale;
  t: Messages;
  billing: BillingSummary;
}) {
  const usd = (cents: number) => formatMoney(cents, "USD", locale);
  return (
    <Card className="[--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle>
          <h2>{t.account.planTitle}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {billing.plan ? (
          <>
            <p className="text-body-strong">
              {fill(t.account.planLine, {
                name: billing.plan.name,
                bids: billing.plan.maxActiveBids,
              })}
            </p>
            <div>
              <p className="text-label text-ink-muted">{t.account.available}</p>
              <p className="text-display-l text-brand">{usd(billing.availableUsdCents)}</p>
            </div>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2">
              <dt className="text-ink-muted">{t.account.granted}</dt>
              <dd>{usd(billing.grantedUsdCents)}</dd>
              <dt className="text-ink-muted">{t.account.reserved}</dt>
              <dd>{usd(billing.reservedUsdCents)}</dd>
              <dt className="text-ink-muted">{t.account.consumed}</dt>
              <dd>{usd(billing.consumedUsdCents)}</dd>
            </dl>
          </>
        ) : (
          <p>{t.account.noPlan}</p>
        )}
        <Button asChild variant={billing.plan ? "outline" : "default"}>
          <Link href={`/${locale}/plans`}>
            {billing.plan ? t.account.upgradePlan : t.account.choosePlan}
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

function DepositsCard({
  locale,
  t,
  billing,
}: {
  locale: Locale;
  t: Messages;
  billing: BillingSummary;
}) {
  if (billing.deposits.length === 0) return null;
  const eur = (cents: number) => formatMoney(cents, "EUR", locale);
  const awaitingTransfer = billing.deposits.find(
    (d) => d.status === "pending" && d.paymentMethod === "bank_transfer",
  );
  const paid = billing.deposits.filter((d) => d.status === "succeeded");
  const requested = paid.find((d) => d.refundRequestedAt)?.refundRequestedAt;
  const canRequest = paid.some((d) => !d.refundRequestedAt);

  return (
    <Card className="[--card-spacing:--spacing(6)] lg:col-span-2">
      <CardHeader>
        <CardTitle>
          <h2>{t.account.depositsTitle}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {awaitingTransfer && (
          <Alert variant="info">
            <AlertDescription>
              <p>{t.account.transferWaiting}</p>
              {fakePaymentsEnabled() && awaitingTransfer.checkoutSessionId && (
                <a
                  href={`/fake/checkout/${awaitingTransfer.checkoutSessionId}?${new URLSearchParams(
                    {
                      success: `/${locale}/account?payment=done`,
                      cancel: `/${locale}/account`,
                    },
                  )}`}
                >
                  {t.account.transferDetails}
                </a>
              )}
            </AlertDescription>
          </Alert>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-body">
            <thead className="text-label text-ink-muted">
              <tr className="border-b border-line">
                <th className="py-2 pr-4 font-normal">{t.account.colDate}</th>
                <th className="py-2 pr-4 font-normal">{t.account.colPlan}</th>
                <th className="py-2 pr-4 text-right font-normal">{t.account.colAmount}</th>
                <th className="py-2 pr-4 font-normal">{t.account.colMethod}</th>
                <th className="py-2 pr-4 font-normal">{t.account.colStatus}</th>
                <th className="py-2 text-right font-normal">{t.account.colRemaining}</th>
              </tr>
            </thead>
            <tbody>
              {billing.deposits.map((d) => (
                <tr key={d.id} className="border-b border-line last:border-0">
                  <td className="py-2 pr-4 whitespace-nowrap">
                    {formatDate(d.succeededAt ?? d.createdAt, locale)}
                  </td>
                  <td className="py-2 pr-4">
                    {d.planName}
                    {d.isUpgrade && (
                      <span className="text-body-s text-ink-muted"> ({t.account.upgradeMark})</span>
                    )}
                  </td>
                  <td className="py-2 pr-4 text-right whitespace-nowrap">
                    {eur(d.amountEurCents)}
                  </td>
                  <td className="py-2 pr-4">
                    {/* Transfers are always marked; a paid deposit without a method was a card. */}
                    {d.paymentMethod
                      ? t.account.method[d.paymentMethod]
                      : d.status === "succeeded" || d.status === "closed"
                        ? t.account.method.card
                        : "–"}
                  </td>
                  <td className="py-2 pr-4">{t.account.depositStatus[d.status]}</td>
                  <td className="py-2 text-right whitespace-nowrap">
                    {d.status === "succeeded" ? eur(d.remainingEurCents) : "–"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {requested && (
          <p className="text-body-s text-ink-muted">
            {fill(t.account.refundPending, { date: formatDate(requested, locale) })}
          </p>
        )}
        {canRequest && (
          <form action={requestRefundAction} className="space-y-2">
            <input type="hidden" name="locale" value={locale} />
            <p className="text-body-s text-ink-muted">{t.account.refundHint}</p>
            <Button variant="outline">{t.account.refundRequest}</Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
