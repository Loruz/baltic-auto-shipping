import { adminDepositList } from "@bas/billing";
import {
  adminBiddingStatus,
  bidsAndCars,
  customerAccessRequests,
  limitBreakdown,
} from "@bas/bidmanager";
import { adminCustomer, onboardingStatus } from "@bas/customers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { DEPOSIT_STATUS } from "@/components/admin/deposit-labels";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { bidCarTitle } from "@/lib/catalogue";
import { formatDate, formatDateTime, formatMoney } from "@/lib/money";
import {
  linkBiddingCustomerAction,
  retryBiddingCreateAction,
  retryBiddingPushAction,
  setSuspendedAction,
} from "@/server/admin-actions";
import { getDb } from "@/server/db";
import { requireStaff } from "@/server/session";

const usd = (cents: number) => formatMoney(cents, "USD", "en");
const eur = (cents: number) => formatMoney(cents, "EUR", "en", { withCents: true });

/**
 * Plan §5 "Customers": one customer's onboarding, limit, BidManager state, deposits, bids and won
 * cars, with suspend and unsuspend (§4.6).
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
  const [status, breakdown, bidding, deposits, rows, requests] = await Promise.all([
    onboardingStatus(db, userId),
    limitBreakdown(db, userId),
    adminBiddingStatus(db, userId),
    staff.role === "admin" ? adminDepositList(db, { userId }) : Promise.resolve(null),
    bidsAndCars(db, userId),
    customerAccessRequests(db, userId),
  ]);
  const { user, profile } = customer;

  return (
    <section className="max-w-6xl space-y-6">
      <div className="space-y-1">
        <Link href="/admin/customers" className="text-body-s text-brand underline">
          ← Customers
        </Link>
        <h1 className="text-heading-l">{user.name || user.email}</h1>
        <p className="text-ink-muted">{user.email}</p>
      </div>
      <AdminNotice error={error} done={done} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="[--card-spacing:--spacing(6)]">
          <CardHeader>
            <CardTitle>
              <h2>Onboarding</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
              <Fact label="Email">{status.emailVerified ? "Verified" : "Not verified"}</Fact>
              <Fact label="ID check">{status.kycApproved ? "Approved" : "Not yet"}</Fact>
              <Fact label="Invoice details">
                {status.invoiceDetailsComplete ? invoiceLine(profile) : "Missing"}
                {profile.invoiceDetailsLockedAt && " (locked)"}
              </Fact>
              <Fact label="Terms">
                {status.termsAccepted ? `Accepted ${profile.termsVersion}` : "Not accepted"}
              </Fact>
              <Fact label="Signed up">{formatDate(user.createdAt, "en")}</Fact>
            </dl>
          </CardContent>
        </Card>

        <Card className="[--card-spacing:--spacing(6)]">
          <CardHeader>
            <CardTitle>
              <h2>Limit and BidManager</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
              <Fact label="From deposits">{usd(breakdown.limitUsdCents)}</Fact>
              <Fact label="Won cars, invoice unpaid">−{usd(breakdown.unsettledWinsUsdCents)}</Fact>
              <Fact label="Refunds in progress">−{usd(breakdown.pendingRefundsUsdCents)}</Fact>
              <Fact label="Available">
                <strong className={breakdown.availableUsdCents < 0 ? "text-danger" : ""}>
                  {usd(breakdown.availableUsdCents)}
                </strong>
              </Fact>
              <Fact label="BidManager">{biddingLine(bidding)}</Fact>
            </dl>
            {bidding?.lastError && (
              <p className="rounded-md bg-danger-soft px-3 py-2 text-body-s text-danger">
                Last error ({bidding.attempts} attempts): {bidding.lastError}
              </p>
            )}
            {bidding && bidding.pushedVersion < bidding.wantedVersion && (
              <form action={retryBiddingPushAction}>
                <input type="hidden" name="userId" value={userId} />
                <Button size="sm" variant="outline">
                  Retry now
                </Button>
              </form>
            )}
            {staff.role === "admin" && !bidding?.externalId && (
              <LinkBiddingForm userId={userId} unconfirmed={bidding?.createStartedAt ?? null} />
            )}
          </CardContent>
        </Card>

        <SuspendCard
          userId={userId}
          suspendedAt={profile.suspendedAt}
          reason={profile.suspendedReason}
        />

        <Card className="[--card-spacing:--spacing(6)]">
          <CardHeader>
            <CardTitle>
              <h2>Access requests</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {requests.length === 0 ? (
              <p className="text-ink-muted">None.</p>
            ) : (
              <ul className="space-y-1">
                {requests.map((request) => (
                  <li key={request.id}>
                    {request.auction} · {request.status.replace("_", " ")} ·{" "}
                    {formatDate(request.createdAt, "en")}
                  </li>
                ))}
              </ul>
            )}
            <Link href="/admin/access-requests" className="text-body-s text-brand underline">
              All access requests
            </Link>
          </CardContent>
        </Card>
      </div>

      {deposits && (
        <Card className="[--card-spacing:--spacing(6)]">
          <CardHeader>
            <CardTitle>
              <h2>Deposits</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {deposits.length === 0 ? (
              <p className="text-ink-muted">No deposits.</p>
            ) : (
              <ul className="space-y-1">
                {deposits.map((d) => (
                  <li key={d.id}>
                    <Link href={`/admin/deposits/${d.id}`} className="text-brand underline">
                      #{d.id}
                    </Link>{" "}
                    {usd(d.grantsLimitUsdCents)} limit · {eur(d.amountEurCents)} ·{" "}
                    {DEPOSIT_STATUS[d.status]}
                    {d.status === "succeeded" && ` · ${eur(d.remainingEurCents)} left`}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <Card className="[--card-spacing:--spacing(6)]">
        <CardHeader>
          <CardTitle>
            <h2>Bids and won cars</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {rows.length === 0 ? (
            <p className="text-ink-muted">No bids yet.</p>
          ) : (
            <table className="w-full text-left text-body">
              <thead className="text-label text-ink-muted">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-normal">Car</th>
                  <th className="py-2 pr-4 text-right font-normal">Bid</th>
                  <th className="py-2 font-normal">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={`${row.kind}:${row.provider}:${row.lotNumber}`}
                    className="border-b border-line last:border-0"
                  >
                    <td className="py-2 pr-4">
                      {bidCarTitle(row, `Lot ${row.lotNumber}`)}
                      <div className="text-body-s text-ink-muted">
                        {row.provider} <span className="font-mono">{row.lotNumber}</span>
                      </div>
                    </td>
                    <td className="py-2 pr-4 text-right whitespace-nowrap">
                      {usd(row.amountUsdCents)}
                    </td>
                    <td className="py-2">
                      {row.kind === "car"
                        ? `Won · ${row.status}`
                        : `Bid · ${row.status.replace("_", " ")}`}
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

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-ink-muted">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

function invoiceLine(p: {
  type: string;
  companyName: string | null;
  firstName: string | null;
  lastName: string | null;
  city: string | null;
  country: string | null;
}): string {
  const name = p.type === "company" ? p.companyName : `${p.firstName} ${p.lastName}`;
  return [name, p.city, p.country].filter(Boolean).join(", ");
}

function biddingLine(row: Awaited<ReturnType<typeof adminBiddingStatus>>): string {
  if (!row) return "Not set up (no deposit yet)";
  const state = row.externalId
    ? `${row.pushedActive ? "On" : "Off"}, customer ${row.externalId}`
    : "No BidManager customer yet";
  const sync =
    row.pushedVersion >= row.wantedVersion
      ? `in step${row.pushedAt ? ` since ${formatDateTime(row.pushedAt, "en")}` : ""}`
      : `behind (version ${row.pushedVersion} of ${row.wantedVersion})`;
  return `${state} · ${sync}`;
}

/**
 * For a customer with no linked BidManager customer: link one by ID or code (one the broker made
 * by hand before the platform), and, after an unconfirmed create, retry once staff have checked
 * BidManager has no such customer.
 */
function LinkBiddingForm({ userId, unconfirmed }: { userId: string; unconfirmed: Date | null }) {
  return (
    <div className="space-y-3 border-t border-line pt-4">
      {unconfirmed ? (
        <p className="text-body-s">
          Creating this customer in BidManager started {formatDateTime(unconfirmed, "en")} but
          BidManager&apos;s answer never arrived, so it may or may not exist there. Search
          BidManager for this customer&apos;s name or email. If they are there, link them below. If
          not, create them again.
        </p>
      ) : (
        <p className="text-body-s text-ink-muted">
          Already a BidManager customer from before the platform? Link their account so they keep
          their code. Record their deposit first: with no limit, linking switches the account off.
        </p>
      )}
      <form action={linkBiddingCustomerAction} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="userId" value={userId} />
        <div className="space-y-1">
          <Label htmlFor="idOrCode">BidManager customer ID or login code</Label>
          <Input id="idOrCode" name="idOrCode" placeholder="7S2CKX3R" className="w-56" />
        </div>
        <Button size="sm" variant="outline">
          Link
        </Button>
      </form>
      {unconfirmed && (
        <form action={retryBiddingCreateAction}>
          <input type="hidden" name="userId" value={userId} />
          <Button size="sm" variant="outline">
            Not in BidManager: create again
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
}: {
  userId: string;
  suspendedAt: Date | null;
  reason: string | null;
}) {
  return (
    <Card className="[--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle>
          <h2>Suspension</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form action={setSuspendedAction} className="space-y-3">
          <input type="hidden" name="userId" value={userId} />
          {suspendedAt ? (
            <>
              <p>
                <strong className="text-danger">Suspended</strong> since{" "}
                {formatDateTime(suspendedAt, "en")}: {reason}
              </p>
              <input type="hidden" name="suspended" value="false" />
              <Button variant="outline">Lift the suspension</Button>
            </>
          ) : (
            <>
              <p className="text-body-s text-ink-muted">
                For an overdue car or a chargeback. BidManager switches the customer off; they
                can&apos;t place new bids until you lift it.
              </p>
              <input type="hidden" name="suspended" value="true" />
              <div className="space-y-1">
                <Label htmlFor="suspend-reason">Reason</Label>
                <Input
                  id="suspend-reason"
                  name="reason"
                  required
                  placeholder="e.g. Copart invoice overdue, lot 12345678"
                />
              </div>
              <Button variant="destructive">Suspend</Button>
            </>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
