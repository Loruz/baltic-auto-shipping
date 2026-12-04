/**
 * Read models for the customer pages (plans page, account page) and later /admin.
 * They only read; every change goes through deposits.ts.
 */
import type { Db } from "@bas/db";
import { buyingPowerAccounts, deposits, planVersions, plans } from "@bas/db/schema";
import { and, asc, desc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { remainingEurCents } from "./deposits.ts";
import type { PaymentMethod } from "./types.ts";

export interface PlanOffer {
  planId: number;
  code: string;
  name: string;
  /** A custom plan assigned to this customer only. */
  isCustom: boolean;
  planVersionId: number;
  depositEurCents: number;
  buyingPowerUsdCents: number;
  maxActiveBids: number;
  maxBidPerLotUsdCents: number | null;
}

/** The plans open to this customer (public, or assigned to them), each at its version in force. */
export async function plansFor(db: Db, userId: string | null): Promise<PlanOffer[]> {
  const rows = await db
    .selectDistinctOn([planVersions.planId], {
      planId: plans.id,
      code: plans.code,
      name: plans.name,
      assignedUserId: plans.assignedUserId,
      sortOrder: plans.sortOrder,
      planVersionId: planVersions.id,
      depositEurCents: planVersions.depositEurCents,
      buyingPowerUsdCents: planVersions.buyingPowerUsdCents,
      maxActiveBids: planVersions.maxActiveBids,
      maxBidPerLotUsdCents: planVersions.maxBidPerLotUsdCents,
    })
    .from(planVersions)
    .innerJoin(plans, eq(plans.id, planVersions.planId))
    .where(
      and(
        eq(plans.isActive, true),
        userId
          ? or(eq(plans.isPublic, true), eq(plans.assignedUserId, userId))
          : eq(plans.isPublic, true),
        lte(planVersions.effectiveFrom, sql`now()`),
        or(isNull(planVersions.effectiveTo), gt(planVersions.effectiveTo, sql`now()`)),
      ),
    )
    .orderBy(asc(planVersions.planId), desc(planVersions.version));
  return rows
    .sort((a, b) => a.sortOrder - b.sortOrder || a.depositEurCents - b.depositEurCents)
    .map(({ assignedUserId, sortOrder: _sortOrder, ...offer }) => ({
      ...offer,
      isCustom: assignedUserId !== null,
    }));
}

export interface DepositSummary {
  id: number;
  status: (typeof deposits.$inferSelect)["status"];
  planName: string;
  isUpgrade: boolean;
  amountEurCents: number;
  grantsBuyingPowerUsdCents: number;
  paymentMethod: PaymentMethod | null;
  /** What is left of a paid deposit after refunds, forfeits and disputes; 0 otherwise. */
  remainingEurCents: number;
  createdAt: Date;
  succeededAt: Date | null;
  refundRequestedAt: Date | null;
  checkoutSessionId: string | null;
}

export interface BillingSummary {
  grantedUsdCents: number;
  reservedUsdCents: number;
  consumedUsdCents: number;
  /** granted − reserved − consumed, never shown below 0. */
  availableUsdCents: number;
  /** The plan in force, or null without a paid deposit. */
  plan: {
    planId: number;
    name: string;
    version: number;
    maxActiveBids: number;
    /** The terms the customer holds; an upgrade charges the difference from these. */
    depositEurCents: number;
    buyingPowerUsdCents: number;
  } | null;
  /** Newest first; abandoned checkouts are left out. */
  deposits: DepositSummary[];
}

export async function billingSummary(db: Db, userId: string): Promise<BillingSummary> {
  const [account] = await db
    .select({
      granted: buyingPowerAccounts.grantedUsdCents,
      reserved: buyingPowerAccounts.reservedUsdCents,
      consumed: buyingPowerAccounts.consumedUsdCents,
      planId: planVersions.planId,
      planName: plans.name,
      maxActiveBids: planVersions.maxActiveBids,
      version: planVersions.version,
      depositEurCents: planVersions.depositEurCents,
      buyingPowerUsdCents: planVersions.buyingPowerUsdCents,
    })
    .from(buyingPowerAccounts)
    .leftJoin(planVersions, eq(planVersions.id, buyingPowerAccounts.planVersionId))
    .leftJoin(plans, eq(plans.id, planVersions.planId))
    .where(eq(buyingPowerAccounts.userId, userId));
  if (!account) throw new Error(`No buying-power account for user ${userId}`);

  const rows = await db
    .select({ deposit: deposits, planName: plans.name })
    .from(deposits)
    .innerJoin(planVersions, eq(planVersions.id, deposits.planVersionId))
    .innerJoin(plans, eq(plans.id, planVersions.planId))
    .where(
      and(
        eq(deposits.userId, userId),
        // A replaced or abandoned checkout never took money; the customer doesn't need to see it.
        sql`${deposits.status} <> 'canceled'`,
      ),
    )
    .orderBy(desc(deposits.createdAt), desc(deposits.id));

  const depositList: DepositSummary[] = [];
  for (const { deposit, planName } of rows) {
    depositList.push({
      id: deposit.id,
      status: deposit.status,
      planName,
      isUpgrade: deposit.upgradesDepositId !== null,
      amountEurCents: deposit.amountEurCents,
      grantsBuyingPowerUsdCents: deposit.grantsBuyingPowerUsdCents,
      paymentMethod: deposit.paymentMethod,
      remainingEurCents:
        deposit.status === "succeeded" ? await remainingEurCents(db, deposit.id) : 0,
      createdAt: deposit.createdAt,
      succeededAt: deposit.succeededAt,
      refundRequestedAt: deposit.refundRequestedAt,
      checkoutSessionId: deposit.stripeCheckoutSessionId,
    });
  }

  return {
    grantedUsdCents: account.granted,
    reservedUsdCents: account.reserved,
    consumedUsdCents: account.consumed,
    availableUsdCents: Math.max(0, account.granted - account.reserved - account.consumed),
    plan:
      account.planId !== null && account.planName !== null
        ? {
            planId: account.planId,
            name: account.planName,
            version: account.version!,
            maxActiveBids: account.maxActiveBids!,
            depositEurCents: account.depositEurCents!,
            buyingPowerUsdCents: account.buyingPowerUsdCents!,
          }
        : null,
    deposits: depositList,
  };
}

/** The deposit behind a checkout session, only if it belongs to this user (checkout pages). */
export async function depositForCheckout(db: Db, sessionId: string, userId: string) {
  const [row] = await db
    .select({ deposit: deposits, planName: plans.name })
    .from(deposits)
    .innerJoin(planVersions, eq(planVersions.id, deposits.planVersionId))
    .innerJoin(plans, eq(plans.id, planVersions.planId))
    .where(and(eq(deposits.stripeCheckoutSessionId, sessionId), eq(deposits.userId, userId)));
  return row ?? null;
}
