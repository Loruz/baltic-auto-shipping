/**
 * Read models and plan editing for /admin (plan §5 "Deposits & payments", "Plans").
 * Money movements on a deposit stay in deposits.ts (refundDeposit, deductDeposit).
 */
import type { Db } from "@bas/db";
import {
  auditLog,
  depositRefundRequests,
  depositTransactions,
  deposits,
  planVersions,
  plans,
  user,
} from "@bas/db/schema";
import { and, asc, desc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { BillingError } from "./errors.ts";
import { hasOpenBids, remainingEurCents } from "./deposits.ts";
import type { PaymentMethod } from "./types.ts";

type DepositStatus = (typeof deposits.$inferSelect)["status"];

/* ───────────────────────────── Deposits ───────────────────────────── */

export interface AdminDepositRow {
  id: number;
  userId: string;
  customerName: string;
  customerEmail: string;
  planName: string;
  isUpgrade: boolean;
  amountEurCents: number;
  paymentMethod: PaymentMethod | null;
  status: DepositStatus;
  remainingEurCents: number;
  createdAt: Date;
  succeededAt: Date | null;
  refundRequestedAt: Date | null;
  /** The customer asked for a refund and money is left, or a bank transfer is still expected. */
  needsAction: boolean;
}

/** Paid, pending and closed deposits, newest first. Abandoned checkouts are left out. */
export async function adminDepositList(db: Db, { limit = 200 } = {}): Promise<AdminDepositRow[]> {
  const rows = await db
    .select({
      deposit: deposits,
      planName: plans.name,
      customerName: user.name,
      customerEmail: user.email,
    })
    .from(deposits)
    .innerJoin(planVersions, eq(planVersions.id, deposits.planVersionId))
    .innerJoin(plans, eq(plans.id, planVersions.planId))
    .innerJoin(user, eq(user.id, deposits.userId))
    .where(sql`${deposits.status} <> 'canceled'`)
    .orderBy(desc(deposits.createdAt), desc(deposits.id))
    .limit(limit);

  const list: AdminDepositRow[] = [];
  for (const { deposit, planName, customerName, customerEmail } of rows) {
    const remaining = deposit.status === "succeeded" ? await remainingEurCents(db, deposit.id) : 0;
    list.push({
      id: deposit.id,
      userId: deposit.userId,
      customerName,
      customerEmail,
      planName,
      isUpgrade: deposit.upgradesDepositId !== null,
      amountEurCents: deposit.amountEurCents,
      paymentMethod: deposit.paymentMethod,
      status: deposit.status,
      remainingEurCents: remaining,
      createdAt: deposit.createdAt,
      succeededAt: deposit.succeededAt,
      refundRequestedAt: deposit.refundRequestedAt,
      needsAction:
        (deposit.refundRequestedAt !== null && remaining > 0) ||
        (deposit.status === "pending" && deposit.paymentMethod === "bank_transfer"),
    });
  }
  return list;
}

export interface AdminDepositDetail extends AdminDepositRow {
  grantsBuyingPowerUsdCents: number;
  paymentObjectId: string | null;
  checkoutSessionId: string | null;
  closedAt: Date | null;
  transactions: {
    id: number;
    kind: (typeof depositTransactions.$inferSelect)["kind"];
    origin: (typeof depositTransactions.$inferSelect)["origin"];
    amountEurCents: number;
    stripeObjectId: string | null;
    reason: string | null;
    createdBy: string | null;
    createdAt: Date;
  }[];
  /** Refunds sent to the provider but not confirmed yet; their money is held back. */
  pendingRefunds: { idempotencyKey: string; amountEurCents: number; createdAt: Date }[];
  /** D2 default: a refund is blocked while bids are active or a won car is unpaid. */
  refundBlocked: boolean;
}

export async function adminDepositDetail(
  db: Db,
  depositId: number,
): Promise<AdminDepositDetail | null> {
  const [row] = await db
    .select({
      deposit: deposits,
      planName: plans.name,
      customerName: user.name,
      customerEmail: user.email,
    })
    .from(deposits)
    .innerJoin(planVersions, eq(planVersions.id, deposits.planVersionId))
    .innerJoin(plans, eq(plans.id, planVersions.planId))
    .innerJoin(user, eq(user.id, deposits.userId))
    .where(eq(deposits.id, depositId));
  if (!row) return null;
  const { deposit } = row;

  const [transactions, pending, refundBlocked] = await Promise.all([
    db
      .select({
        id: depositTransactions.id,
        kind: depositTransactions.kind,
        origin: depositTransactions.origin,
        amountEurCents: depositTransactions.amountEurCents,
        stripeObjectId: depositTransactions.stripeObjectId,
        reason: depositTransactions.reason,
        createdBy: user.email,
        createdAt: depositTransactions.createdAt,
      })
      .from(depositTransactions)
      .leftJoin(user, eq(user.id, depositTransactions.createdBy))
      .where(eq(depositTransactions.depositId, depositId))
      .orderBy(asc(depositTransactions.createdAt), asc(depositTransactions.id)),
    db
      .select({
        idempotencyKey: depositRefundRequests.idempotencyKey,
        amountEurCents: depositRefundRequests.amountEurCents,
        createdAt: depositRefundRequests.createdAt,
      })
      .from(depositRefundRequests)
      .where(
        and(
          eq(depositRefundRequests.depositId, depositId),
          isNull(depositRefundRequests.completedAt),
        ),
      ),
    hasOpenBids(db, deposit.userId),
  ]);
  const remaining = deposit.status === "succeeded" ? await remainingEurCents(db, deposit.id) : 0;
  const held = pending.reduce((sum, p) => sum + p.amountEurCents, 0);

  return {
    id: deposit.id,
    userId: deposit.userId,
    customerName: row.customerName,
    customerEmail: row.customerEmail,
    planName: row.planName,
    isUpgrade: deposit.upgradesDepositId !== null,
    amountEurCents: deposit.amountEurCents,
    grantsBuyingPowerUsdCents: deposit.grantsBuyingPowerUsdCents,
    paymentMethod: deposit.paymentMethod,
    status: deposit.status,
    // What staff can still refund, forfeit or apply: pending refunds are already spoken for.
    remainingEurCents: Math.max(0, remaining - held),
    createdAt: deposit.createdAt,
    succeededAt: deposit.succeededAt,
    refundRequestedAt: deposit.refundRequestedAt,
    needsAction:
      (deposit.refundRequestedAt !== null && remaining > 0) ||
      (deposit.status === "pending" && deposit.paymentMethod === "bank_transfer"),
    paymentObjectId: deposit.stripePaymentIntentId,
    checkoutSessionId: deposit.stripeCheckoutSessionId,
    closedAt: deposit.closedAt,
    transactions,
    pendingRefunds: pending,
    refundBlocked,
  };
}

/* ───────────────────────────── Plans ───────────────────────────── */

export interface PlanTerms {
  depositEurCents: number;
  buyingPowerUsdCents: number;
  maxActiveBids: number;
  /** null = no per-lot cap. */
  maxBidPerLotUsdCents: number | null;
}

export interface AdminPlanRow extends PlanTerms {
  planId: number;
  code: string;
  name: string;
  isPublic: boolean;
  isActive: boolean;
  sortOrder: number;
  assignedUserEmail: string | null;
  version: number;
  versionFrom: Date;
}

/** Every plan, active or not, with the version in force now. */
export async function adminPlanList(db: Db): Promise<AdminPlanRow[]> {
  const rows = await db
    .selectDistinctOn([planVersions.planId], {
      planId: plans.id,
      code: plans.code,
      name: plans.name,
      isPublic: plans.isPublic,
      isActive: plans.isActive,
      sortOrder: plans.sortOrder,
      assignedUserEmail: user.email,
      version: planVersions.version,
      versionFrom: planVersions.effectiveFrom,
      depositEurCents: planVersions.depositEurCents,
      buyingPowerUsdCents: planVersions.buyingPowerUsdCents,
      maxActiveBids: planVersions.maxActiveBids,
      maxBidPerLotUsdCents: planVersions.maxBidPerLotUsdCents,
    })
    .from(planVersions)
    .innerJoin(plans, eq(plans.id, planVersions.planId))
    .leftJoin(user, eq(user.id, plans.assignedUserId))
    .where(inForceNow())
    .orderBy(asc(planVersions.planId), desc(planVersions.version));
  return rows.sort(
    (a, b) =>
      Number(b.isActive) - Number(a.isActive) ||
      a.sortOrder - b.sortOrder ||
      a.depositEurCents - b.depositEurCents,
  );
}

function inForceNow() {
  return and(
    lte(planVersions.effectiveFrom, sql`now()`),
    or(isNull(planVersions.effectiveTo), gt(planVersions.effectiveTo, sql`now()`)),
  );
}

function checkTerms(terms: PlanTerms) {
  const positive = [terms.depositEurCents, terms.buyingPowerUsdCents, terms.maxActiveBids];
  if (
    positive.some((n) => !Number.isSafeInteger(n) || n <= 0) ||
    (terms.maxBidPerLotUsdCents !== null &&
      (!Number.isSafeInteger(terms.maxBidPerLotUsdCents) || terms.maxBidPerLotUsdCents <= 0))
  ) {
    throw new BillingError("INVALID_PLAN_TERMS");
  }
}

const sameTerms = (a: PlanTerms, b: PlanTerms) =>
  a.depositEurCents === b.depositEurCents &&
  a.buyingPowerUsdCents === b.buyingPowerUsdCents &&
  a.maxActiveBids === b.maxActiveBids &&
  a.maxBidPerLotUsdCents === b.maxBidPerLotUsdCents;

export interface SavePlanInput extends PlanTerms {
  planId: number;
  name: string;
  sortOrder: number;
  isActive: boolean;
  adminUserId: string;
}

/**
 * Saves a plan from /admin. New terms close the version in force and start the next one now;
 * deposits already paid keep the version they were paid under. Name, order and the active switch
 * are plain plan fields. Returns the version in force afterwards.
 */
export async function savePlan(db: Db, input: SavePlanInput): Promise<number> {
  checkTerms(input);
  const name = input.name.trim();
  if (!name) throw new BillingError("INVALID_PLAN_TERMS");
  return db.transaction(async (tx) => {
    const [plan] = await tx.select().from(plans).where(eq(plans.id, input.planId)).for("update");
    if (!plan) throw new BillingError("PLAN_NOT_AVAILABLE");
    const [current] = await tx
      .select()
      .from(planVersions)
      .where(and(eq(planVersions.planId, plan.id), inForceNow()))
      .orderBy(desc(planVersions.version))
      .limit(1);
    if (!current) throw new Error(`Plan ${plan.id} has no version in force`);

    let version = current.version;
    if (!sameTerms(current, input)) {
      const [latest] = await tx
        .select({ version: sql<number>`max(${planVersions.version})` })
        .from(planVersions)
        .where(eq(planVersions.planId, plan.id));
      version = Number(latest?.version ?? current.version) + 1;
      await tx
        .update(planVersions)
        .set({ effectiveTo: sql`now()` })
        .where(eq(planVersions.id, current.id));
      await tx.insert(planVersions).values({
        planId: plan.id,
        version,
        depositEurCents: input.depositEurCents,
        buyingPowerUsdCents: input.buyingPowerUsdCents,
        maxActiveBids: input.maxActiveBids,
        maxBidPerLotUsdCents: input.maxBidPerLotUsdCents,
        createdBy: input.adminUserId,
      });
    }
    await tx
      .update(plans)
      .set({ name, sortOrder: input.sortOrder, isActive: input.isActive })
      .where(eq(plans.id, plan.id));

    const before = {
      name: plan.name,
      sortOrder: plan.sortOrder,
      isActive: plan.isActive,
      version: current.version,
      ...pickTerms(current),
    };
    const after = {
      name,
      sortOrder: input.sortOrder,
      isActive: input.isActive,
      version,
      ...pickTerms(input),
    };
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      await tx.insert(auditLog).values({
        actorUserId: input.adminUserId,
        action: "plan.update",
        entityType: "plan",
        entityId: String(plan.id),
        before,
        after,
      });
    }
    return version;
  });
}

const pickTerms = (t: PlanTerms): PlanTerms => ({
  depositEurCents: t.depositEurCents,
  buyingPowerUsdCents: t.buyingPowerUsdCents,
  maxActiveBids: t.maxActiveBids,
  maxBidPerLotUsdCents: t.maxBidPerLotUsdCents,
});

export interface CreatePlanInput extends PlanTerms {
  name: string;
  sortOrder: number;
  /** A custom plan, visible only to this customer (plan "2.2 dealers"). Empty = public plan. */
  assignedUserEmail: string | null;
  adminUserId: string;
}

/** Adds a public plan, or a custom plan for one customer. Returns the new plan's ID. */
export async function createPlan(db: Db, input: CreatePlanInput): Promise<number> {
  checkTerms(input);
  const name = input.name.trim();
  if (!name) throw new BillingError("INVALID_PLAN_TERMS");
  return db.transaction(async (tx) => {
    let assignedUserId: string | null = null;
    const email = input.assignedUserEmail?.trim().toLowerCase();
    if (email) {
      const [customer] = await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(sql`lower(${user.email})`, email));
      if (!customer) throw new BillingError("CUSTOMER_NOT_FOUND");
      assignedUserId = customer.id;
    }
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "plan";
    const base = assignedUserId ? `custom-${slug}` : slug;
    const taken = new Set(
      (
        await tx
          .select({ code: plans.code })
          .from(plans)
          .where(or(eq(plans.code, base), sql`${plans.code} like ${`${base}-%`}`))
      ).map((p) => p.code),
    );
    let code = base;
    for (let n = 2; taken.has(code); n++) code = `${base}-${n}`;

    const [plan] = await tx
      .insert(plans)
      .values({
        code,
        name,
        isPublic: assignedUserId === null,
        assignedUserId,
        sortOrder: input.sortOrder,
      })
      .returning({ id: plans.id });
    await tx.insert(planVersions).values({
      planId: plan!.id,
      version: 1,
      ...pickTerms(input),
      createdBy: input.adminUserId,
    });
    await tx.insert(auditLog).values({
      actorUserId: input.adminUserId,
      action: "plan.create",
      entityType: "plan",
      entityId: String(plan!.id),
      after: { code, name, assignedUserId, sortOrder: input.sortOrder, ...pickTerms(input) },
    });
    return plan!.id;
  });
}
