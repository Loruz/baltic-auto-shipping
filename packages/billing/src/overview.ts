/**
 * Money at a glance for the admin overview (plan §5): totals, what is waiting on someone, and the
 * latest paid deposits for the recent-events list.
 */
import type { Db } from "@bas/db";
import { depositRefundRequests, deposits, limitAccounts, stripeEvents, user } from "@bas/db/schema";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { PaymentMethod } from "./types.ts";

export interface BillingOverview {
  /** Every customer's limit from deposits, added up. */
  totalLimitUsdCents: number;
  /** Deposits paid since the start of this month (Vilnius). */
  paidThisMonth: { count: number; eurCents: number };
  /** Bank transfers customers chose but haven't sent yet. */
  awaitingTransfers: number;
  /** Refunds staff started that haven't finished or been cancelled. */
  refundsInProgress: number;
  /** Stripe events that failed to apply and keep being retried. */
  failedPaymentEvents: number;
}

export async function billingOverview(db: Db): Promise<BillingOverview> {
  const monthStart = sql`date_trunc('month', now() at time zone 'Europe/Vilnius') at time zone 'Europe/Vilnius'`;
  const [[limits], [paid], [awaiting], [refunds], [events]] = await Promise.all([
    db
      .select({ total: sql<string>`coalesce(sum(${limitAccounts.grantedUsdCents}), 0)` })
      .from(limitAccounts),
    db
      .select({
        count: sql<number>`count(*)::int`,
        eur: sql<string>`coalesce(sum(${deposits.amountEurCents}), 0)`,
      })
      .from(deposits)
      .where(and(isNotNull(deposits.succeededAt), sql`${deposits.succeededAt} >= ${monthStart}`)),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(deposits)
      .where(and(eq(deposits.status, "pending"), eq(deposits.paymentMethod, "bank_transfer"))),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(depositRefundRequests)
      .where(
        and(isNull(depositRefundRequests.completedAt), isNull(depositRefundRequests.cancelledAt)),
      ),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(stripeEvents)
      .where(and(isNull(stripeEvents.processedAt), isNotNull(stripeEvents.error))),
  ]);
  return {
    totalLimitUsdCents: Number(limits?.total ?? 0),
    paidThisMonth: { count: paid?.count ?? 0, eurCents: Number(paid?.eur ?? 0) },
    awaitingTransfers: awaiting?.count ?? 0,
    refundsInProgress: refunds?.count ?? 0,
    failedPaymentEvents: events?.count ?? 0,
  };
}

export interface RecentDeposit {
  depositId: number;
  userId: string;
  name: string;
  amountEurCents: number;
  method: PaymentMethod | null;
  at: Date;
}

/** The latest paid deposits, newest first. */
export async function recentPaidDeposits(db: Db, limit = 5): Promise<RecentDeposit[]> {
  const rows = await db
    .select({
      depositId: deposits.id,
      userId: deposits.userId,
      name: user.name,
      email: user.email,
      amountEurCents: deposits.amountEurCents,
      method: deposits.paymentMethod,
      at: deposits.succeededAt,
    })
    .from(deposits)
    .innerJoin(user, eq(user.id, deposits.userId))
    .where(isNotNull(deposits.succeededAt))
    .orderBy(desc(deposits.succeededAt))
    .limit(limit);
  return rows.map((r) => ({
    depositId: r.depositId,
    userId: r.userId,
    name: r.name || r.email,
    amountEurCents: r.amountEurCents,
    method: r.method,
    at: r.at!,
  }));
}
