import { lastSuccessfulSync } from "@bas/auctions";
import { billingOverview, recentPaidDeposits } from "@bas/billing";
import { recentWins } from "@bas/bidmanager";
import { recentSignups } from "@bas/customers";
import { outboxHealth } from "@bas/notifications";
import { latestFxRate } from "@bas/pricing/server";
import type { Route } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fill } from "@/lib/fill";
import { formatExchangeRate, formatLongDate, formatMoney } from "@/lib/money";
import { getBiddingOverview } from "@/server/admin-data";
import { adminI18n, timeAgo } from "@/server/admin-i18n";
import { getDb } from "@/server/db";
import { requireStaff } from "@/server/session";

type Tone = "danger" | "warning" | "info";

interface AttentionItem {
  key: string;
  tone: Tone;
  badge: string;
  title: string;
  text: string;
  href: Route;
  action: string;
}

/**
 * Plan §5: the console's start page. What needs a person's decision comes first, most urgent at
 * the top; then the figures, recent events and whether the system's parts are working.
 */
export default async function AdminOverview() {
  const { user } = await requireStaff();
  const isAdmin = user.role === "admin";
  const { db } = getDb();
  const [{ locale, t }, bidding, money, outbox, syncedAt, rate, wins, paid, signups] =
    await Promise.all([
      adminI18n(),
      getBiddingOverview(),
      billingOverview(db),
      outboxHealth(db),
      lastSuccessfulSync(db),
      latestFxRate(db),
      recentWins(db, 6),
      recentPaidDeposits(db, 6),
      recentSignups(db, 6),
    ]);
  const o = t.overview;
  const usd = (cents: number) => formatMoney(cents, "USD", locale);
  const eur = (cents: number) => formatMoney(cents, "EUR", locale, { withCents: true });
  const ago = (date: Date) => timeAgo(date, locale);

  const attention: AttentionItem[] = [];
  if (bidding.overdueCars > 0) {
    attention.push({
      key: "overdue",
      tone: "danger",
      badge: o.badgeLate,
      title: fill(o.overdueTitle, { count: bidding.overdueCars }),
      text: o.overdueText,
      href: "/admin/won-cars",
      action: o.overdueAction,
    });
  }
  if (isAdmin && money.failedPaymentEvents > 0) {
    attention.push({
      key: "payments",
      tone: "danger",
      badge: o.badgeMoney,
      title: fill(o.paymentsTitle, { count: money.failedPaymentEvents }),
      text: o.paymentsText,
      href: "/admin/deposits",
      action: o.refundsAction,
    });
  }
  for (const create of bidding.unconfirmedCreates) {
    attention.push({
      key: `unconfirmed:${create.userId}`,
      tone: "warning",
      badge: o.badgeBidManager,
      title: fill(o.unconfirmedTitle, { name: create.name }),
      text: fill(o.unconfirmedText, { when: ago(create.startedAt) }),
      href: `/admin/customers/${encodeURIComponent(create.userId)}` as Route,
      action: o.unconfirmedAction,
    });
  }
  if (bidding.failingPushes > 0) {
    attention.push({
      key: "failing",
      tone: "warning",
      badge: o.badgeBidManager,
      title: fill(o.failingTitle, { count: bidding.failingPushes }),
      text: o.failingText,
      href: "/admin/customers",
      action: o.failingAction,
    });
  }
  if (isAdmin && money.refundsInProgress > 0) {
    attention.push({
      key: "refunds",
      tone: "info",
      badge: o.badgeMoney,
      title: fill(o.refundsTitle, { count: money.refundsInProgress }),
      text: o.refundsText,
      href: "/admin/deposits",
      action: o.refundsAction,
    });
  }
  if (bidding.newAccessRequests.count > 0) {
    attention.push({
      key: "requests",
      tone: "info",
      badge: o.badgeRequests,
      title: fill(o.requestsTitle, { count: bidding.newAccessRequests.count }),
      text: fill(o.requestsText, { when: ago(bidding.newAccessRequests.oldestAt ?? new Date()) }),
      href: "/admin/access-requests",
      action: o.requestsAction,
    });
  }
  if (money.awaitingTransfers > 0) {
    attention.push({
      key: "transfers",
      tone: "info",
      badge: o.badgeMoney,
      title: fill(o.transfersTitle, { count: money.awaitingTransfers }),
      text: o.transfersText,
      href: "/admin/customers?state=awaiting_transfer",
      action: o.failingAction,
    });
  }

  const events = [
    ...wins.map((w) => ({
      key: `win:${w.wonCarId}`,
      at: w.at,
      href: `/admin/customers/${encodeURIComponent(w.userId)}`,
      text: fill(o.eventWin, {
        name: w.name,
        car: w.title ?? fill(t.customer.lot, { lot: w.lotNumber }),
        amount: usd(w.bidUsdCents),
      }),
      tag: <Badge variant="success">{o.tagWin}</Badge>,
    })),
    ...paid.map((d) => ({
      key: `deposit:${d.depositId}`,
      at: d.at,
      href: `/admin/customers/${encodeURIComponent(d.userId)}`,
      text: fill(o.eventDeposit, { name: d.name, amount: eur(d.amountEurCents) }),
      tag: <Badge variant="info">{o.tagDeposit}</Badge>,
    })),
    ...signups.map((s) => ({
      key: `signup:${s.userId}`,
      at: s.at,
      href: `/admin/customers/${encodeURIComponent(s.userId)}`,
      text: fill(o.eventSignup, { name: s.name }),
      tag: <Badge>{o.tagSignup}</Badge>,
    })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 8);

  const firstName = (user.name || user.email).split(/\s+/)[0] ?? "";

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-1">
        <h1 className="text-heading-l">{fill(o.greeting, { name: firstName })}</h1>
        <p className="text-body text-ink-muted">
          {fill(o.subtitle, { date: formatLongDate(new Date(), locale) })}
        </p>
      </div>

      <section aria-labelledby="attention-h" className="flex flex-col gap-3">
        <div className="flex items-baseline gap-2.5">
          <h2 id="attention-h" className="text-heading-m">
            {o.attentionTitle}
          </h2>
          {attention.length > 0 && (
            <span className="text-body-s text-ink-subtle">{o.attentionNote}</span>
          )}
        </div>
        <div className="overflow-hidden rounded-lg border border-line bg-surface-raised">
          {attention.length === 0 ? (
            <p className="px-5 py-4 text-body text-ink-muted">{o.attentionEmpty}</p>
          ) : (
            <ul>
              {attention.map((item) => (
                <li
                  key={item.key}
                  className="flex flex-wrap items-center gap-4 border-b border-line px-5 py-4 last:border-0"
                >
                  <Badge variant={item.tone} className="w-28 justify-start">
                    {item.badge}
                  </Badge>
                  <div className="flex min-w-0 flex-[1_1_320px] flex-col">
                    <span className="text-body-strong">{item.title}</span>
                    <span className="text-body-s text-ink-muted">{item.text}</span>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link href={item.href}>{item.action}</Link>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section
        aria-label={o.kpiReady}
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <Stat label={o.kpiReady} value={String(bidding.readyCustomers)}>
          {fill(o.kpiReadyNote, { total: bidding.customers })}
        </Stat>
        <Stat label={o.kpiLimits} value={usd(money.totalLimitUsdCents)}>
          {o.kpiLimitsNote}
        </Stat>
        <Stat
          label={o.kpiDeposits}
          value={formatMoney(money.paidThisMonth.eurCents, "EUR", locale)}
        >
          {fill(o.kpiDepositsNote, { count: money.paidThisMonth.count })}
        </Stat>
        <Stat label={o.kpiUnsettled} value={String(bidding.unsettledCars)}>
          {fill(o.kpiUnsettledNote, { count: bidding.overdueCars })}
        </Stat>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section
          aria-labelledby="activity-h"
          className="flex min-w-0 flex-col rounded-lg border border-line bg-surface-raised lg:col-span-2"
        >
          <h2 id="activity-h" className="border-b border-line px-5 py-4 text-heading-s">
            {o.activityTitle}
          </h2>
          {events.length === 0 ? (
            <p className="px-5 py-4 text-body text-ink-muted">{o.activityEmpty}</p>
          ) : (
            <ul className="py-1">
              {events.map((event) => (
                <li key={event.key} className="flex items-baseline gap-3 px-5 py-2.5">
                  <span className="w-28 shrink-0 text-body-s text-ink-subtle">{ago(event.at)}</span>
                  <Link
                    href={event.href as Route}
                    className="min-w-0 flex-1 text-body text-ink hover:text-brand hover:underline"
                  >
                    {event.text}
                  </Link>
                  {event.tag}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section
          aria-labelledby="health-h"
          className="flex flex-col rounded-lg border border-line bg-surface-raised"
        >
          <h2 id="health-h" className="border-b border-line px-5 py-4 text-heading-s">
            {o.healthTitle}
          </h2>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 px-5 py-4">
            <HealthRow label={o.healthSync}>
              {syncedAt ? (
                <Badge
                  variant={Date.now() - syncedAt.getTime() > 30 * 60_000 ? "warning" : "success"}
                >
                  {ago(syncedAt)}
                </Badge>
              ) : (
                <Badge variant="warning">{o.never}</Badge>
              )}
            </HealthRow>
            <HealthRow label={o.healthBidManager}>
              {bidding.failingPushes + bidding.unconfirmedCreates.length > 0 ? (
                <Badge variant="warning">
                  {fill(o.failing, {
                    count: bidding.failingPushes + bidding.unconfirmedCreates.length,
                  })}
                </Badge>
              ) : (
                <Badge variant="success">{o.allGood}</Badge>
              )}
            </HealthRow>
            <HealthRow label={o.healthPayments}>
              {money.failedPaymentEvents > 0 ? (
                <Badge variant="danger">
                  {fill(o.failing, { count: money.failedPaymentEvents })}
                </Badge>
              ) : (
                <Badge variant="success">{o.allGood}</Badge>
              )}
            </HealthRow>
            <HealthRow label={o.healthEmails}>
              {outbox.failed > 0 ? (
                <Badge variant="danger">{fill(o.failed, { count: outbox.failed })}</Badge>
              ) : (
                <Badge variant={outbox.queued > 20 ? "warning" : "success"}>
                  {fill(o.queued, { count: outbox.queued })}
                </Badge>
              )}
            </HealthRow>
            <HealthRow label={o.healthRate}>
              {rate ? (
                <Badge dot={false}>
                  {formatExchangeRate(rate.usdToEur, locale)} · {rate.date}
                </Badge>
              ) : (
                <Badge variant="warning">{o.noRate}</Badge>
              )}
            </HealthRow>
          </dl>
        </section>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface-raised px-5 py-4">
      <span className="text-label text-ink-muted uppercase">{label}</span>
      <span className="bas-num text-[32px] leading-9 font-semibold tabular-nums">{value}</span>
      <span className="text-body-s text-ink-muted">{children}</span>
    </div>
  );
}

function HealthRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-body">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}
