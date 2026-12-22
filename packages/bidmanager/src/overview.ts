/**
 * The admin overview and customer table (plan §5): what needs a person's decision, the bidding
 * figures, and each customer's state in one row. Read-only.
 */
import type { Db } from "@bas/db";
import {
  accessRequests,
  bidmanagerCustomers,
  customerProfiles,
  deposits,
  limitAccounts,
  user,
  wonCars,
} from "@bas/db/schema";
import { and, desc, eq, ilike, isNull, lt, or, sql } from "drizzle-orm";
import { CREATE_IN_FLIGHT_MS } from "./push.ts";

export interface BiddingOverview {
  /** Every customer account, and those BidManager has switched on. */
  customers: number;
  readyCustomers: number;
  /** Won cars waiting to be settled, and those whose auction invoice is past due. */
  unsettledCars: number;
  overdueCars: number;
  /** A create whose answer was lost: staff must link or retry (docs/phase-0/bidmanager-api.md). */
  unconfirmedCreates: { userId: string; name: string; startedAt: Date }[];
  /** Customers whose latest change failed to reach BidManager and is being retried. */
  failingPushes: number;
  newAccessRequests: { count: number; oldestAt: Date | null };
}

export async function biddingOverview(db: Db, { now = new Date() } = {}): Promise<BiddingOverview> {
  const [[customers], [ready], [cars], unconfirmed, [failing], [requests]] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(user)
      .where(eq(user.role, "customer")),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(bidmanagerCustomers)
      .where(eq(bidmanagerCustomers.pushedActive, true)),
    db
      .select({
        unsettled: sql<number>`count(*)::int`,
        overdue: sql<number>`count(*) filter (where ${wonCars.invoiceOpen} and ${wonCars.dueAt} < ${now.toISOString()}::timestamptz)::int`,
      })
      .from(wonCars)
      .where(eq(wonCars.status, "unsettled")),
    db
      .select({
        userId: bidmanagerCustomers.userId,
        name: user.name,
        email: user.email,
        startedAt: bidmanagerCustomers.createStartedAt,
      })
      .from(bidmanagerCustomers)
      .innerJoin(user, eq(user.id, bidmanagerCustomers.userId))
      .where(
        and(
          isNull(bidmanagerCustomers.externalId),
          lt(
            bidmanagerCustomers.createStartedAt,
            sql`now() - ${CREATE_IN_FLIGHT_MS} * interval '1 millisecond'`,
          ),
        ),
      )
      .orderBy(bidmanagerCustomers.createStartedAt),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(bidmanagerCustomers)
      .where(
        and(
          lt(bidmanagerCustomers.pushedVersion, bidmanagerCustomers.wantedVersion),
          sql`${bidmanagerCustomers.attempts} > 0`,
        ),
      ),
    db
      .select({
        count: sql<number>`count(*)::int`,
        oldestAt: sql<Date | null>`min(${accessRequests.createdAt})`,
      })
      .from(accessRequests)
      .where(eq(accessRequests.status, "new")),
  ]);
  return {
    customers: customers?.count ?? 0,
    readyCustomers: ready?.count ?? 0,
    unsettledCars: cars?.unsettled ?? 0,
    overdueCars: cars?.overdue ?? 0,
    unconfirmedCreates: unconfirmed.map((r) => ({
      userId: r.userId,
      name: r.name || r.email,
      startedAt: r.startedAt!,
    })),
    failingPushes: failing?.count ?? 0,
    newAccessRequests: {
      count: requests?.count ?? 0,
      oldestAt: requests?.oldestAt ? new Date(requests.oldestAt) : null,
    },
  };
}

export interface RecentWin {
  wonCarId: number;
  userId: string;
  name: string;
  title: string | null;
  lotNumber: string;
  bidUsdCents: number;
  at: Date;
}

/** The latest wins, newest first, for the admin overview's recent events. */
export async function recentWins(db: Db, limit = 5): Promise<RecentWin[]> {
  const rows = await db
    .select({
      wonCarId: wonCars.id,
      userId: wonCars.userId,
      name: user.name,
      email: user.email,
      title: wonCars.title,
      lotNumber: wonCars.lotNumber,
      bidUsdCents: wonCars.bidUsdCents,
      at: wonCars.createdAt,
    })
    .from(wonCars)
    .innerJoin(user, eq(user.id, wonCars.userId))
    .orderBy(desc(wonCars.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, name: r.name || r.email }));
}

/* ───────────────────────────── The customer table ───────────────────────────── */

/** The one state a customer's row shows, the most pressing first. */
export const CUSTOMER_STATES = [
  "suspended",
  "awaiting_transfer",
  "ready",
  "kyc_pending",
  "onboarding",
] as const;
export type CustomerState = (typeof CUSTOMER_STATES)[number];

/** Where the customer's BidManager account stands. */
export type BiddingState = "on" | "off" | "unconfirmed" | "setting_up" | "none";

export interface CustomerTableRow {
  id: string;
  name: string;
  email: string;
  type: (typeof customerProfiles.$inferSelect)["type"];
  companyName: string | null;
  state: CustomerState;
  bidding: BiddingState;
  limitUsdCents: number;
  createdAt: Date;
}

export interface CustomerTable {
  rows: CustomerTableRow[];
  /** How many match the search in each state, for the filter tabs. */
  counts: Record<CustomerState | "all", number>;
}

/**
 * Customers, newest first, with their state and limit. `query` matches the name, email or
 * company; `state` narrows the rows but not the counts.
 */
export async function customerTable(
  db: Db,
  { query = "", state }: { query?: string; state?: CustomerState } = {},
): Promise<CustomerTable> {
  const like = `%${query.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const awaitingTransfer = sql<boolean>`exists (select 1 from ${deposits}
    where ${deposits.userId} = ${user.id} and ${deposits.status} = 'pending'
      and ${deposits.paymentMethod} = 'bank_transfer')`;
  const rows = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      createdAt: user.createdAt,
      type: customerProfiles.type,
      companyName: customerProfiles.companyName,
      kycApprovedAt: customerProfiles.kycApprovedAt,
      suspendedAt: customerProfiles.suspendedAt,
      limitUsdCents: limitAccounts.grantedUsdCents,
      externalId: bidmanagerCustomers.externalId,
      pushedActive: bidmanagerCustomers.pushedActive,
      createStartedAt: bidmanagerCustomers.createStartedAt,
      behind: sql<boolean>`${bidmanagerCustomers.pushedVersion} < ${bidmanagerCustomers.wantedVersion}`,
      awaitingTransfer,
    })
    .from(user)
    .innerJoin(customerProfiles, eq(customerProfiles.userId, user.id))
    .leftJoin(limitAccounts, eq(limitAccounts.userId, user.id))
    .leftJoin(bidmanagerCustomers, eq(bidmanagerCustomers.userId, user.id))
    .where(
      and(
        eq(user.role, "customer"),
        query.trim()
          ? or(
              ilike(user.name, like),
              ilike(user.email, like),
              ilike(customerProfiles.companyName, like),
            )
          : undefined,
      ),
    )
    .orderBy(desc(user.createdAt))
    .limit(500);

  const all: CustomerTableRow[] = rows.map((r) => {
    const bidding: BiddingState = r.externalId
      ? r.pushedActive
        ? "on"
        : "off"
      : r.createStartedAt
        ? "unconfirmed"
        : r.behind
          ? "setting_up"
          : "none";
    const state: CustomerState = r.suspendedAt
      ? "suspended"
      : r.awaitingTransfer
        ? "awaiting_transfer"
        : bidding === "on"
          ? "ready"
          : r.kycApprovedAt
            ? "onboarding"
            : "kyc_pending";
    return {
      id: r.id,
      name: r.name || r.email,
      email: r.email,
      type: r.type,
      companyName: r.companyName,
      state,
      bidding,
      limitUsdCents: r.limitUsdCents ?? 0,
      createdAt: r.createdAt,
    };
  });
  const counts = { all: all.length } as CustomerTable["counts"];
  for (const s of CUSTOMER_STATES) counts[s] = all.filter((row) => row.state === s).length;
  return { rows: state ? all.filter((row) => row.state === state) : all, counts };
}
