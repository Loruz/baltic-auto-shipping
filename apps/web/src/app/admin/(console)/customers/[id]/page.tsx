import { adminDepositList } from "@bas/billing";
import {
  adminBiddingStatus,
  bidsAndCars,
  customerAccessRequests,
  customerTable,
  limitBreakdown,
} from "@bas/bidmanager";
import { adminCustomer, onboardingStatus } from "@bas/customers";
import { Check, ChevronRight, Circle } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { BiddingBadge, StateBadge } from "@/components/admin/CustomerBadges";
import { paymentMethodKey } from "@/components/admin/deposit-labels";
import { BidManagerCode } from "@/components/bidding/BidManagerCode";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { bidCarTitle } from "@/lib/catalogue";
import { fill } from "@/lib/fill";
import { formatDate, formatMoney } from "@/lib/money";
import {
  linkBiddingCustomerAction,
  retryBiddingCreateAction,
  retryBiddingPushAction,
  setSuspendedAction,
  settleWonCarAction,
} from "@/server/admin-actions";
import { adminI18n, timeAgo, type AdminMessages } from "@/server/admin-i18n";
import { getDb } from "@/server/db";
import { requireStaff } from "@/server/session";

type BidsRow = Awaited<ReturnType<typeof bidsAndCars>>[number];

const ROW_TONE = {
  active: "info",
  pending: "neutral",
  not_won: "neutral",
  waiting: "warning",
  overdue: "danger",
  settled: "success",
  closed: "neutral",
} as const;

/**
 * Plan §5 "Customers": one customer's limit, BidManager account, onboarding, bids and won cars,
 * deposits and access requests, with suspend and the BidManager link and retry actions.
 */
export default async function CustomerPage({
  params,
  searchParams,
}: PageProps<"/admin/customers/[id]">) {
  const { user: staff } = await requireStaff();
  const userId = decodeURIComponent((await params).id);
  const { error, done } = await searchParams;
  const { db } = getDb();
  const customer = await adminCustomer(db, userId);
  if (!customer) notFound();
  const { user, profile } = customer;
  const isAdmin = staff.role === "admin";
  const [{ locale, t }, status, breakdown, bidding, deposits, rows, requests, table] =
    await Promise.all([
      adminI18n(),
      onboardingStatus(db, userId),
      limitBreakdown(db, userId),
      adminBiddingStatus(db, userId),
      isAdmin ? adminDepositList(db, { userId }) : Promise.resolve(null),
      bidsAndCars(db, userId),
      customerAccessRequests(db, userId),
      customerTable(db, { query: user.email }),
    ]);
  const row = table.rows.find((r) => r.id === userId);
  const c = t.customer;
  const usd = (cents: number) => formatMoney(cents, "USD", locale);
  const eur = (cents: number) => formatMoney(cents, "EUR", locale, { withCents: true });
  const page = `/admin/customers/${encodeURIComponent(userId)}`;
  const displayName =
    profile.type === "company" && profile.companyName
      ? profile.companyName
      : user.name || user.email;

  const held = breakdown.unsettledWinsUsdCents + breakdown.pendingRefundsUsdCents;
  const free = Math.max(0, breakdown.availableUsdCents);
  const share = (cents: number) =>
    breakdown.limitUsdCents > 0
      ? `${Math.min(100, (cents / breakdown.limitUsdCents) * 100)}%`
      : "0%";

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label={c.back} className="flex items-center gap-1.5 text-body-s text-ink-muted">
        <Link href="/admin/customers" className="text-brand hover:underline">
          {c.back}
        </Link>
        <ChevronRight className="size-3.5" aria-hidden />
        <span aria-current="page">{displayName}</span>
      </nav>

      <div className="flex flex-wrap items-center gap-4">
        <span
          aria-hidden
          className="flex size-14 shrink-0 items-center justify-center rounded-full bg-sea-soft font-display text-xl font-bold text-sea"
        >
          {displayName
            .split(/\s+/)
            .slice(0, 2)
            .map((part) => part[0]?.toUpperCase())
            .join("")}
        </span>
        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-heading-l">{displayName}</h1>
            {row && <StateBadge state={row.state} t={t} />}
          </div>
          <span className="text-body-s text-ink-muted">
            {[
              user.email,
              profile.phone,
              [profile.city, profile.country].filter(Boolean).join(", "),
              fill(c.since, { date: formatDate(user.createdAt, locale) }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
      </div>

      <AdminNotice error={error} done={done} />

      <Tabs defaultValue="overview" className="gap-5">
        <TabsList
          variant="line"
          className="w-full justify-start gap-6 overflow-x-auto overflow-y-hidden border-b border-line"
        >
          <TabsTrigger className="flex-none px-0 text-[14px]" value="overview">
            {c.tabOverview}
          </TabsTrigger>
          <TabsTrigger className="flex-none px-0 text-[14px]" value="cars">
            {c.carsTitle} <span className="text-ink-subtle">{rows.length}</span>
          </TabsTrigger>
          {deposits && (
            <TabsTrigger className="flex-none px-0 text-[14px]" value="deposits">
              {c.depositsTitle} <span className="text-ink-subtle">{deposits.length}</span>
            </TabsTrigger>
          )}
          <TabsTrigger className="flex-none px-0 text-[14px]" value="access">
            {c.accessTitle} <span className="text-ink-subtle">{requests.length}</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
              <section
                aria-labelledby="limit-h"
                className="flex flex-col gap-4 rounded-lg border border-line bg-surface-raised p-5"
              >
                <div className="flex flex-col gap-1">
                  <h2 id="limit-h" className="text-label text-ink-muted uppercase">
                    {c.limitTitle}
                  </h2>
                  <span
                    className={`text-[36px] leading-10 font-semibold tabular-nums ${breakdown.availableUsdCents < 0 ? "text-danger" : ""}`}
                  >
                    {usd(breakdown.availableUsdCents)}
                  </span>
                </div>
                <div
                  role="img"
                  aria-label={fill(c.limitBar, {
                    limit: usd(breakdown.limitUsdCents),
                    held: usd(held),
                    free: usd(free),
                  })}
                  className="flex h-2.5 overflow-hidden rounded-full bg-surface-sunken"
                >
                  <span className="bg-warning" style={{ width: share(held) }} />
                  <span className="bg-sea" style={{ width: share(free) }} />
                </div>
                <dl className="grid gap-3 tabular-nums sm:grid-cols-3">
                  <Figure label={c.fromDeposits}>{usd(breakdown.limitUsdCents)}</Figure>
                  <Figure label={c.heldByWins} swatch="bg-warning">
                    −{usd(breakdown.unsettledWinsUsdCents)}
                  </Figure>
                  <Figure label={c.refundsInProgress}>
                    −{usd(breakdown.pendingRefundsUsdCents)}
                  </Figure>
                </dl>
              </section>

              <CarsTable rows={rows.slice(0, 5)} t={t} usd={usd} page={page} />
            </div>

            <div className="flex min-w-0 flex-col gap-4">
              <section
                aria-labelledby="bm-h"
                className="flex flex-col gap-3.5 rounded-lg border border-line bg-surface-raised p-5"
              >
                <div className="flex items-center gap-2">
                  <h2 id="bm-h" className="flex-1 text-heading-s">
                    {c.bidmanagerTitle}
                  </h2>
                  {row && <BiddingBadge bidding={row.bidding} t={t} />}
                </div>
                {!bidding ? (
                  <p className="text-body-s text-ink-muted">{c.bmNotSetUp}</p>
                ) : (
                  <>
                    {bidding.externalId ? (
                      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-body">
                        <dt className="text-body-s text-ink-muted">{c.bmCode}</dt>
                        <dd>
                          {bidding.code && (
                            <BidManagerCode
                              code={bidding.code}
                              show={c.bmShowCode}
                              hide={c.bmHideCode}
                            />
                          )}
                        </dd>
                        <dt className="text-body-s text-ink-muted">{c.bmLimit}</dt>
                        <dd className="font-semibold tabular-nums">
                          {usd(breakdown.sentUsdCents)}
                        </dd>
                        <dt className="text-body-s text-ink-muted">{c.bmCustomerId}</dt>
                        <dd className="truncate font-mono text-body-s">{bidding.externalId}</dd>
                        <dt className="text-body-s text-ink-muted">{c.bmSynced}</dt>
                        <dd>
                          {bidding.pushedVersion >= bidding.wantedVersion
                            ? bidding.pushedAt && timeAgo(bidding.pushedAt, locale)
                            : fill(c.bmBehind, {
                                pushed: bidding.pushedVersion,
                                wanted: bidding.wantedVersion,
                              })}
                        </dd>
                      </dl>
                    ) : (
                      <p className="text-body-s text-ink-muted">{c.bmNoAccount}</p>
                    )}
                    {bidding.externalId && (
                      <p className="rounded-md bg-surface-sunken px-3 py-2.5 text-body-s text-ink-muted">
                        {c.bmWinsNote}
                      </p>
                    )}
                    {bidding.lastError && (
                      <p className="rounded-md bg-danger-soft px-3 py-2.5 text-body-s text-danger">
                        {fill(c.bmLastError, {
                          attempts: bidding.attempts,
                          error: bidding.lastError,
                        })}
                      </p>
                    )}
                    {bidding.pushedVersion < bidding.wantedVersion && (
                      <form action={retryBiddingPushAction}>
                        <input type="hidden" name="userId" value={userId} />
                        <Button variant="outline" size="sm" className="w-full">
                          {c.bmRetry}
                        </Button>
                      </form>
                    )}
                  </>
                )}
                {isAdmin && !bidding?.externalId && (
                  <LinkBiddingForm
                    userId={userId}
                    unconfirmed={bidding?.createStartedAt ?? null}
                    t={t}
                    when={(d) => timeAgo(d, locale)}
                  />
                )}
              </section>

              <section
                aria-labelledby="steps-h"
                className="flex flex-col gap-3 rounded-lg border border-line bg-surface-raised p-5"
              >
                <h2 id="steps-h" className="text-heading-s">
                  {c.stepsTitle}
                </h2>
                <ul className="flex flex-col gap-2.5 text-body">
                  <Step done={status.emailVerified}>{c.stepEmail}</Step>
                  <Step done={status.kycApproved}>{c.stepKyc}</Step>
                  <Step done={status.invoiceDetailsComplete}>
                    {profile.invoiceDetailsLockedAt ? c.stepInvoiceLocked : c.stepInvoice}
                  </Step>
                  <Step done={status.termsAccepted}>
                    {fill(c.stepTerms, { version: profile.termsVersion ?? "–" })}
                  </Step>
                </ul>
              </section>

              <SuspendCard
                userId={userId}
                suspendedAt={profile.suspendedAt}
                reason={profile.suspendedReason}
                t={t}
                date={(d) => formatDate(d, locale)}
              />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="cars">
          <CarsTable rows={rows} t={t} usd={usd} page={page} />
        </TabsContent>

        {deposits && (
          <TabsContent value="deposits">
            <section className="overflow-hidden rounded-lg border border-line bg-surface-raised">
              {deposits.length === 0 ? (
                <p className="px-5 py-4 text-body text-ink-muted">{c.depositsEmpty}</p>
              ) : (
                <Table>
                  <TableBody className="text-body">
                    {deposits.map((d) => (
                      <TableRow
                        key={d.id}
                        className="relative cursor-pointer hover:bg-brand-soft/50"
                      >
                        <TableCell className="px-5 py-3">
                          <Link
                            href={`/admin/deposits/${d.id}` as Route}
                            className="font-semibold text-brand hover:underline after:absolute after:inset-0 after:content-['']"
                          >
                            #{d.id}
                            {d.planName ? ` · ${d.planName}` : ""}
                          </Link>
                          <div className="text-body-s text-ink-subtle">
                            {formatDate(d.createdAt, locale)} ·{" "}
                            {t.paymentMethod[paymentMethodKey(d)]}
                          </div>
                        </TableCell>
                        <TableCell className="px-5 text-right tabular-nums">
                          <div className="font-semibold">{eur(d.amountEurCents)}</div>
                          <div className="text-body-s text-ink-subtle">
                            {fill(c.depositLine, {
                              limit: usd(d.grantsLimitUsdCents),
                              left: eur(d.remainingEurCents),
                            })}
                          </div>
                        </TableCell>
                        <TableCell className="px-5">
                          <Badge
                            variant={
                              d.status === "succeeded"
                                ? "success"
                                : d.status === "pending"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {t.depositStatus[d.status]}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </section>
          </TabsContent>
        )}

        <TabsContent value="access">
          <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface-raised p-5">
            {requests.length === 0 ? (
              <p className="text-body text-ink-muted">{c.accessEmpty}</p>
            ) : (
              <ul className="flex flex-col gap-1.5 text-body">
                {requests.map((request) => (
                  <li key={request.id}>
                    {request.auction} · {request.status.replace("_", " ")} ·{" "}
                    {formatDate(request.createdAt, locale)}
                  </li>
                ))}
              </ul>
            )}
            <Link href="/admin/access-requests" className="text-body-s font-semibold text-brand">
              {c.accessAll}
            </Link>
          </section>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Figure({
  label,
  swatch,
  children,
}: {
  label: string;
  swatch?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="flex items-center gap-1.5 text-body-s text-ink-muted">
        {swatch && <span aria-hidden className={`size-2 rounded-[2px] ${swatch}`} />}
        {label}
      </dt>
      <dd className="text-body-strong">{children}</dd>
    </div>
  );
}

function Step({ done, children }: { done: boolean; children: React.ReactNode }) {
  return (
    <li className={`flex items-center gap-2.5 ${done ? "" : "text-ink-muted"}`}>
      {done ? (
        <Check className="size-[18px] text-success" strokeWidth={2} aria-hidden />
      ) : (
        <Circle className="size-[18px] text-line-strong" strokeWidth={1.75} aria-hidden />
      )}
      {children}
    </li>
  );
}

function CarsTable({
  rows,
  t,
  usd,
  page,
}: {
  rows: BidsRow[];
  t: AdminMessages;
  usd: (cents: number) => string;
  page: string;
}) {
  const c = t.customer;
  const statusText: Record<BidsRow["status"], string> = {
    active: c.bidActive,
    pending: c.bidPending,
    not_won: c.bidNotWon,
    waiting: c.carWaiting,
    overdue: c.carOverdue,
    settled: c.carSettled,
    closed: c.carClosed,
  };
  return (
    <section
      aria-label={c.carsTitle}
      className="overflow-hidden rounded-lg border border-line bg-surface-raised"
    >
      <h2 className="border-b border-line px-5 py-4 text-heading-s">{c.carsTitle}</h2>
      {rows.length === 0 ? (
        <p className="px-5 py-4 text-body text-ink-muted">{c.carsEmpty}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="bg-surface-sunken text-label text-ink-muted uppercase hover:bg-surface-sunken">
              <TableHead className="px-5">{c.colCar}</TableHead>
              <TableHead className="px-5 text-right">{c.colAmount}</TableHead>
              <TableHead className="px-5">{c.colStatus}</TableHead>
              <TableHead className="px-5">
                <span className="sr-only">{c.markSettled}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="text-body">
            {rows.map((r) => (
              <TableRow key={`${r.kind}:${r.provider}:${r.lotNumber}`}>
                <TableCell className="px-5 py-3">
                  <div className="font-semibold">
                    {bidCarTitle(r, fill(c.lot, { lot: r.lotNumber }))}
                  </div>
                  <div className="font-mono text-body-s text-ink-subtle">
                    {r.provider} · {r.lotNumber}
                  </div>
                </TableCell>
                <TableCell className="px-5 text-right tabular-nums">
                  {usd(r.amountUsdCents)}
                </TableCell>
                <TableCell className="px-5">
                  <Badge variant={ROW_TONE[r.status]}>{statusText[r.status]}</Badge>
                </TableCell>
                <TableCell className="px-5 text-right">
                  {r.kind === "car" && (r.status === "waiting" || r.status === "overdue") && (
                    <form action={settleWonCarAction}>
                      <input type="hidden" name="wonCarId" value={r.id} />
                      <input type="hidden" name="back" value={page} />
                      <Button variant="outline" size="sm">
                        {c.markSettled}
                      </Button>
                    </form>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

/**
 * For a customer with no linked BidManager customer: link one by ID or code (one the broker made
 * by hand before the platform), and, after an unconfirmed create, retry once staff have checked
 * BidManager has no such customer.
 */
function LinkBiddingForm({
  userId,
  unconfirmed,
  t,
  when,
}: {
  userId: string;
  unconfirmed: Date | null;
  t: AdminMessages;
  when: (date: Date) => string;
}) {
  const c = t.customer;
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4">
      <p className={`text-body-s ${unconfirmed ? "text-warning" : "text-ink-muted"}`}>
        {unconfirmed ? fill(c.linkUnconfirmed, { when: when(unconfirmed) }) : c.linkExisting}
      </p>
      <form action={linkBiddingCustomerAction} className="flex flex-col gap-2">
        <input type="hidden" name="userId" value={userId} />
        <Label htmlFor="idOrCode">{c.linkLabel}</Label>
        <div className="flex gap-2">
          <Input id="idOrCode" name="idOrCode" placeholder="7S2CKX3R" className="h-9" />
          <Button size="sm" variant="outline">
            {c.linkButton}
          </Button>
        </div>
      </form>
      {unconfirmed && (
        <form action={retryBiddingCreateAction}>
          <input type="hidden" name="userId" value={userId} />
          <Button size="sm" variant="outline" className="w-full">
            {c.createAgain}
          </Button>
        </form>
      )}
    </div>
  );
}

/** Plan §4.6 "Suspend / unsuspend": switches the customer off in BidManager. */
function SuspendCard({
  userId,
  suspendedAt,
  reason,
  t,
  date,
}: {
  userId: string;
  suspendedAt: Date | null;
  reason: string | null;
  t: AdminMessages;
  date: (d: Date) => string;
}) {
  const c = t.customer;
  return (
    <section
      aria-labelledby="suspend-h"
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface-raised p-5"
    >
      <h2 id="suspend-h" className="text-heading-s">
        {c.suspendTitle}
      </h2>
      <form action={setSuspendedAction} className="flex flex-col gap-3">
        <input type="hidden" name="userId" value={userId} />
        {suspendedAt ? (
          <>
            <p className="text-body text-danger">
              {fill(c.suspendedSince, { date: date(suspendedAt), reason: reason ?? "" })}
            </p>
            <input type="hidden" name="suspended" value="false" />
            <Button variant="outline" size="sm">
              {c.lift}
            </Button>
          </>
        ) : (
          <>
            <p className="text-body-s text-ink-muted">{c.suspendText}</p>
            <input type="hidden" name="suspended" value="true" />
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="suspend-reason">{c.reason}</Label>
              <Input
                id="suspend-reason"
                name="reason"
                required
                placeholder={c.reasonPlaceholder}
                className="h-9"
              />
            </div>
            <Button variant="destructive" size="sm">
              {c.suspend}
            </Button>
          </>
        )}
      </form>
    </section>
  );
}
