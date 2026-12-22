import {
  bidsAndCars,
  customerAccessRequests,
  signInLink,
  type BiddingAccess,
  type LimitBreakdown,
} from "@bas/bidmanager";
import type { LimitSummary } from "@bas/billing";
import { onboardingStatus } from "@bas/customers";
import { readSettings } from "@bas/db/settings";
import type { Locale, Messages } from "@bas/i18n";
import { kycSummary, type KycSummary } from "@bas/kyc";
import { BadgeCheck, ExternalLink } from "lucide-react";
import Link from "next/link";
import { OtherAuctionsCard } from "@/components/account/OtherAuctionsCard";
import { AccountActions } from "@/components/auth/AccountActions";
import { BidManagerCode } from "@/components/bidding/BidManagerCode";
import { BidsAndCars, bidsRowTitle, type BidsTab } from "@/components/bidding/BidsAndCars";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fill, resolveLocale } from "@/lib/locale";
import { formatDate, formatMoney } from "@/lib/money";
import { startIdCheckAction } from "@/server/billing-actions";
import { getBiddingView } from "@/server/bidding";
import { getLimitSummary } from "@/server/billing";
import { getDb } from "@/server/db";
import { biddingLinkTemplates, fakePaymentsEnabled, getPaymentProvider } from "@/server/providers";
import { requireUser } from "@/server/session";

/**
 * Screen "Account" (plan §4.2–§4.6): the available limit, the BidManager account, bids and won
 * cars read back from BidManager, deposits, and support for refunds.
 */
export default async function AccountPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account">) {
  const { locale, t } = await resolveLocale(params);
  const { payment, show, access } = await searchParams;
  const tab: BidsTab = show === "bid" || show === "car" ? show : "all";
  const { user } = await requireUser(locale, `/${locale}/account`);
  const { db } = getDb();
  const [kyc, limit, status, contact, bidding, rows, links, requests] = await Promise.all([
    kycSummary(db, user.id),
    getLimitSummary(user.id),
    onboardingStatus(db, user.id),
    readSettings(db, ["contact.email", "contact.phone"]),
    getBiddingView(user.id),
    bidsAndCars(db, user.id),
    biddingLinkTemplates(),
    customerAccessRequests(db, user.id),
  ]);
  const overdue = rows.find((row) => row.kind === "car" && row.status === "overdue");

  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-heading-l">{t.auth.accountTitle}</h1>
      {payment === "done" && (
        <Alert variant="success" className="max-w-3xl">
          <AlertDescription>{t.account.paymentReturned}</AlertDescription>
        </Alert>
      )}

      {overdue?.kind === "car" && (
        <Alert variant="destructive" className="max-w-3xl">
          <AlertDescription>
            {fill(t.account.dueNotice, {
              title: bidsRowTitle(overdue, t),
              date: overdue.dueAt ? formatDate(overdue.dueAt, locale) : "–",
              amount: formatMoney(overdue.dueUsdCents ?? 0, "USD", locale),
            })}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <LimitCard
          locale={locale}
          t={t}
          limit={limit}
          breakdown={bidding.wanted.breakdown}
          ready={status.ready}
        />
        <BidManagerCard t={t} access={bidding.access} signInTemplate={links.signIn} />
        <BidsAndCars locale={locale} t={t} rows={rows} tab={tab} />
        <SupportCard t={t} email={contact["contact.email"]} phone={contact["contact.phone"]} />
        <OtherAuctionsCard
          locale={locale}
          t={t}
          requests={requests}
          sent={access === "sent"}
          missing={access === "missing"}
        />
        <DepositsCard locale={locale} t={t} limit={limit} />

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
            <div className="border-t border-line pt-4">
              <p className="text-label text-ink-muted">{t.account.invoiceTitle}</p>
              <p className="mt-1">
                {status.invoiceDetailsComplete
                  ? invoiceLine(status.invoice)
                  : t.account.invoiceMissing}
              </p>
              {!status.invoice.invoiceDetailsLockedAt && (
                <Link
                  href={`/${locale}/get-access?step=invoice`}
                  className="text-body-s text-brand underline"
                >
                  {t.account.invoiceEdit}
                </Link>
              )}
            </div>
          </CardContent>
        </Card>

        <KycCard locale={locale} t={t} kyc={kyc} />
      </div>
    </section>
  );
}

function BreakdownLine({
  label,
  strong,
  children,
}: {
  label: string;
  strong?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`flex justify-between gap-3 ${strong ? "border-t border-line pt-1.5 font-semibold" : ""}`}
    >
      <dt className={strong ? "" : "text-ink-muted"}>{label}</dt>
      <dd className="bas-num m-0">{children}</dd>
    </div>
  );
}

/** Screen "Account": the customer's own BidManager account, with the sign-in link and code (C9). */
function BidManagerCard({
  t,
  access,
  signInTemplate,
}: {
  t: Messages;
  access: BiddingAccess;
  signInTemplate: string;
}) {
  const a = t.account;
  const badge = {
    ready: ["bas-badge--success", a.bmReady],
    setting_up: ["bas-badge--info", a.bmSettingUp],
    off: ["bas-badge--danger", a.bmOff],
    none: ["", a.bmNone],
  }[access.status];
  const text = {
    ready: a.bmText,
    setting_up: a.bmSettingUpText,
    off: a.bmOffText,
    none: a.bmNoneText,
  }[access.status];
  return (
    <section className="bas-card gap-4" aria-labelledby="bm-h">
      <div className="flex items-center justify-between gap-3">
        <h2 id="bm-h" className="text-heading-m">
          {a.bmTitle}
        </h2>
        <span className={`bas-badge ${badge[0]}`}>{badge[1]}</span>
      </div>
      <p className="m-0 text-body text-ink-muted">{text}</p>
      {access.status === "ready" && access.code && (
        <>
          <a
            className="bas-btn bas-btn--primary w-fit gap-2"
            href={signInLink(signInTemplate, access.code)}
          >
            {a.bmOpen}
            <ExternalLink className="size-[18px]" strokeWidth={1.75} aria-hidden />
          </a>
          <BidManagerCode code={access.code} show={a.bmShowCode} hide={a.bmHideCode} />
          <p className="m-0 text-body-s text-ink-subtle">{a.bmCodeNote}</p>
        </>
      )}
    </section>
  );
}

/** "Rūta K, Savanorių pr. 1, Kaunas" or "UAB Pavyzdys, …" for the profile card. */
function invoiceLine(p: Awaited<ReturnType<typeof onboardingStatus>>["invoice"]): string {
  const name = p.type === "company" ? p.companyName : `${p.firstName} ${p.lastName}`;
  return [name, p.street, p.city].filter(Boolean).join(", ");
}

function LimitCard({
  locale,
  t,
  limit,
  breakdown,
  ready,
}: {
  locale: Locale;
  t: Messages;
  limit: LimitSummary;
  breakdown: LimitBreakdown;
  ready: boolean;
}) {
  const hasLimit = limit.limitUsdCents > 0;
  const usd = (cents: number) => formatMoney(cents, "USD", locale);
  const taken = [
    { cents: breakdown.unsettledWinsUsdCents, label: t.account.wonWaiting },
    { cents: breakdown.pendingRefundsUsdCents, label: t.account.pendingRefunds },
  ].filter((line) => line.cents > 0);
  return (
    <section className="bas-power" aria-labelledby="limit-h">
      <div className="bas-cost__head">
        <div>
          <div className="bas-label" id="limit-h">
            {hasLimit ? t.account.availableTitle : t.account.limitTitle}
          </div>
          <div className="bas-fig bas-fig--xl">
            {usd(hasLimit ? Math.max(0, breakdown.availableUsdCents) : 0)}
          </div>
        </div>
      </div>
      {hasLimit && (
        <dl className="m-0 grid gap-1.5 text-body-s">
          <BreakdownLine label={t.account.limitFromDeposits}>
            {usd(breakdown.limitUsdCents)}
          </BreakdownLine>
          {taken.map((line) => (
            <BreakdownLine key={line.label} label={line.label}>
              −{usd(line.cents)}
            </BreakdownLine>
          ))}
          <BreakdownLine label={t.account.availableInBm} strong>
            {usd(Math.max(0, breakdown.availableUsdCents))}
          </BreakdownLine>
        </dl>
      )}
      <p className="m-0 text-body-s text-ink-subtle">
        {hasLimit ? t.account.limitNote : t.account.noLimit}
      </p>
      <Button asChild variant={hasLimit ? "outline" : "default"} className="w-fit">
        <Link href={`/${locale}/${hasLimit || ready ? "plans" : "get-access"}`}>
          {hasLimit ? t.account.raiseLimit : t.account.getAccess}
        </Link>
      </Button>
    </section>
  );
}

function SupportCard({ t, email, phone }: { t: Messages; email: string; phone: string }) {
  return (
    <section
      className="bas-card flex flex-col gap-4 bg-surface-sunken p-6"
      aria-labelledby="support-h"
    >
      <div className="bas-label" id="support-h">
        {t.account.supportTitle}
      </div>
      <p className="m-0 text-body">{t.account.supportText}</p>
      <p className="m-0 flex flex-wrap gap-x-5 gap-y-2 text-body-strong">
        <span className="select-all">{email}</span>
        <span className="select-all">{phone}</span>
      </p>
      <p className="m-0 text-body-s text-ink-subtle">{t.account.supportRefundNote}</p>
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
            <input type="hidden" name="back" value="account" />
            <Button variant={status ? "outline" : "default"}>
              {status ? t.account.kycRetry : t.account.kycStart}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Where the customer finds the IBAN and reference again: Stripe's instructions page, or the fake
 * checkout page. Null when there is none (or Stripe can't be reached right now).
 */
async function transferDetailsUrl(locale: Locale, sessionId: string): Promise<string | null> {
  if (fakePaymentsEnabled()) {
    return `/fake/checkout/${sessionId}?${new URLSearchParams({
      success: `/${locale}/account?payment=done`,
      cancel: `/${locale}/account`,
    })}`;
  }
  try {
    return await getPaymentProvider().transferInstructionsUrl(sessionId);
  } catch (error) {
    console.error("transfer instructions unavailable", error);
    return null;
  }
}

async function DepositsCard({
  locale,
  t,
  limit,
}: {
  locale: Locale;
  t: Messages;
  limit: LimitSummary;
}) {
  if (limit.deposits.length === 0) return null;
  const eur = (cents: number) => formatMoney(cents, "EUR", locale, { withCents: true });
  const awaiting = limit.awaitingTransfer;
  const detailsUrl = awaiting?.checkoutSessionId
    ? await transferDetailsUrl(locale, awaiting.checkoutSessionId)
    : null;

  return (
    <Card className="[--card-spacing:--spacing(6)] lg:col-span-2">
      <CardHeader>
        <CardTitle>
          <h2>{t.account.depositsTitle}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {awaiting && (
          <Alert variant="info">
            <AlertDescription>
              <p>{t.account.transferWaiting}</p>
              {detailsUrl && <a href={detailsUrl}>{t.account.transferDetails}</a>}
            </AlertDescription>
          </Alert>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-body tabular-nums">
            <thead className="text-label text-ink-muted">
              <tr className="border-b border-line">
                <th className="py-2 pr-4 font-normal">{t.account.colDate}</th>
                <th className="py-2 pr-4 text-right font-normal">{t.account.colLimit}</th>
                <th className="py-2 pr-4 text-right font-normal">{t.account.colAmount}</th>
                <th className="py-2 pr-4 font-normal">{t.account.colMethod}</th>
                <th className="py-2 pr-4 font-normal">{t.account.colStatus}</th>
                <th className="py-2 text-right font-normal">{t.account.colRemaining}</th>
              </tr>
            </thead>
            <tbody>
              {limit.deposits.map((d) => (
                <tr key={d.id} className="border-b border-line last:border-0">
                  <td className="py-2 pr-4 whitespace-nowrap">
                    {formatDate(d.succeededAt ?? d.createdAt, locale)}
                  </td>
                  <td className="py-2 pr-4 text-right whitespace-nowrap">
                    {formatMoney(d.grantsLimitUsdCents, "USD", locale)}
                    {d.planName && (
                      <span className="text-body-s text-ink-muted"> · {d.planName}</span>
                    )}
                  </td>
                  <td className="py-2 pr-4 text-right whitespace-nowrap">
                    {eur(d.amountEurCents)}
                  </td>
                  <td className="py-2 pr-4">
                    {/* Transfers and manual payments are always marked; a paid deposit without a method was a card. */}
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
      </CardContent>
    </Card>
  );
}
