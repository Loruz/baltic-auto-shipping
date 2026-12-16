/**
 * Read models and preset editing for /admin (plan §5 "Deposits & payments", "Plans").
 * Money movements stay in deposits.ts (deductDeposit, manual payment) and refunds.ts.
 */
import type { Db } from "@bas/db";
import {
  auditLog,
  bidmanagerCustomers,
  depositRefundRequests,
  depositTransactions,
  deposits,
  plans,
  user,
} from "@bas/db/schema";
import { and, asc, desc, eq, or, sql } from "drizzle-orm";
import { BillingError } from "./errors.ts";
import { pendingReservation, remainingEurCents } from "./deposits.ts";
import { refundStage, type RefundStage } from "./refunds.ts";
import type { PaymentMethod } from "./types.ts";

type DepositStatus = (typeof deposits.$inferSelect)["status"];

/* ───────────────────────────── Deposits ───────────────────────────── */

export interface AdminDepositRow {
  id: number;
  userId: string;
  customerName: string;
  customerEmail: string;
  /** The preset's name, or null for a custom amount or a manual payment. */
  planName: string | null;
  grantsLimitUsdCents: number;
  amountEurCents: number;
  paymentMethod: PaymentMethod | null;
  status: DepositStatus;
  remainingEurCents: number;
  createdAt: Date;
  succeededAt: Date | null;
  /** A bank transfer is still expected. */
  needsAction: boolean;
}

const depositRowSelect = {
  deposit: deposits,
  planName: plans.name,
  customerName: user.name,
  customerEmail: user.email,
};

function toAdminRow(
  row: {
    deposit: typeof deposits.$inferSelect;
    planName: string | null;
    customerName: string;
    customerEmail: string;
  },
  remaining: number,
): AdminDepositRow {
  const { deposit } = row;
  return {
    id: deposit.id,
    userId: deposit.userId,
    customerName: row.customerName,
    customerEmail: row.customerEmail,
    planName: row.planName,
    grantsLimitUsdCents: deposit.grantsLimitUsdCents,
    amountEurCents: deposit.amountEurCents,
    paymentMethod: deposit.paymentMethod,
    status: deposit.status,
    remainingEurCents: remaining,
    createdAt: deposit.createdAt,
    succeededAt: deposit.succeededAt,
    needsAction: deposit.status === "pending" && deposit.paymentMethod === "bank_transfer",
  };
}

/**
 * Paid, pending and closed deposits, newest first; `userId` keeps one customer's. Abandoned
 * checkouts are left out.
 */
export async function adminDepositList(
  db: Db,
  { limit = 200, userId }: { limit?: number; userId?: string } = {},
): Promise<AdminDepositRow[]> {
  const rows = await db
    .select(depositRowSelect)
    .from(deposits)
    .leftJoin(plans, eq(plans.id, deposits.planId))
    .innerJoin(user, eq(user.id, deposits.userId))
    .where(
      and(sql`${deposits.status} <> 'canceled'`, userId ? eq(deposits.userId, userId) : undefined),
    )
    .orderBy(desc(deposits.createdAt), desc(deposits.id))
    .limit(limit);

  const list: AdminDepositRow[] = [];
  for (const row of rows) {
    const paid = row.deposit.status === "succeeded";
    list.push(toAdminRow(row, paid ? await remainingEurCents(db, row.deposit.id) : 0));
  }
  return list;
}

/** Whose deposit this is, or null if there is no such deposit. */
export async function depositOwner(db: Db, depositId: number): Promise<string | null> {
  const [row] = await db
    .select({ userId: deposits.userId })
    .from(deposits)
    .where(eq(deposits.id, depositId));
  return row?.userId ?? null;
}

export interface AdminDepositDetail extends AdminDepositRow {
  depositUsdCents: number;
  ecbRate: string | null;
  fxMarginPercent: string | null;
  appliedRate: string | null;
  manualReference: string | null;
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
  /** Refund reservations not completed or cancelled yet; their money is held back. */
  pendingRefunds: {
    idempotencyKey: string;
    amountEurCents: number;
    createdAt: Date;
    sentAt: Date | null;
    stage: RefundStage;
  }[];
}

export async function adminDepositDetail(
  db: Db,
  depositId: number,
): Promise<AdminDepositDetail | null> {
  const [row] = await db
    .select(depositRowSelect)
    .from(deposits)
    .leftJoin(plans, eq(plans.id, deposits.planId))
    .innerJoin(user, eq(user.id, deposits.userId))
    .where(eq(deposits.id, depositId));
  if (!row) return null;
  const { deposit } = row;

  const [transactions, pending] = await Promise.all([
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
        sentAt: depositRefundRequests.sentAt,
        confirmed: sql<boolean>`coalesce(${bidmanagerCustomers.pushedVersion} >= ${depositRefundRequests.biddingVersion}, false)`,
      })
      .from(depositRefundRequests)
      .leftJoin(bidmanagerCustomers, eq(bidmanagerCustomers.userId, deposit.userId))
      .where(and(eq(depositRefundRequests.depositId, depositId), pendingReservation))
      .orderBy(asc(depositRefundRequests.createdAt)),
  ]);
  const remaining = deposit.status === "succeeded" ? await remainingEurCents(db, deposit.id) : 0;
  const held = pending.reduce((sum, p) => sum + p.amountEurCents, 0);

  return {
    // What staff can still refund, forfeit or apply: pending refunds are already spoken for.
    ...toAdminRow(row, Math.max(0, remaining - held)),
    depositUsdCents: deposit.depositUsdCents,
    ecbRate: deposit.ecbRate,
    fxMarginPercent: deposit.fxMarginPercent,
    appliedRate: deposit.appliedRate,
    manualReference: deposit.manualReference,
    paymentObjectId: deposit.stripePaymentIntentId,
    checkoutSessionId: deposit.stripeCheckoutSessionId,
    closedAt: deposit.closedAt,
    transactions,
    pendingRefunds: pending.map(({ confirmed, ...request }) => ({
      ...request,
      stage: refundStage({ confirmed, manual: !deposit.stripePaymentIntentId }),
    })),
  };
}

/* ───────────────────────────── Presets ───────────────────────────── */

export interface PresetTerms {
  name: string;
  limitUsdCents: number;
  /** null = no cap on cars at once. */
  activeLotsCountLimit: number | null;
  sortOrder: number;
  isActive: boolean;
}

export interface AdminPresetRow extends PresetTerms {
  planId: number;
  code: string;
}

/** Every preset, active or not. */
export async function adminPresetList(db: Db): Promise<AdminPresetRow[]> {
  return db
    .select({
      planId: plans.id,
      code: plans.code,
      name: plans.name,
      limitUsdCents: plans.limitUsdCents,
      activeLotsCountLimit: plans.activeLotsCountLimit,
      sortOrder: plans.sortOrder,
      isActive: plans.isActive,
    })
    .from(plans)
    .orderBy(desc(plans.isActive), asc(plans.sortOrder), asc(plans.limitUsdCents));
}

function checkPreset(terms: PresetTerms): PresetTerms {
  const name = terms.name.trim();
  const count = terms.activeLotsCountLimit;
  const valid =
    name.length > 0 &&
    Number.isSafeInteger(terms.limitUsdCents) &&
    terms.limitUsdCents > 0 &&
    Number.isSafeInteger(terms.sortOrder) &&
    (count === null || (Number.isSafeInteger(count) && count > 0));
  if (!valid) throw new BillingError("INVALID_PLAN_TERMS");
  return { ...terms, name };
}

/**
 * Saves a preset from /admin. Deposits keep the limit and price they were paid at, so an edit
 * changes only what new customers see.
 */
export async function savePreset(
  db: Db,
  input: PresetTerms & { planId: number; adminUserId: string },
): Promise<void> {
  const terms = checkPreset(input);
  await db.transaction(async (tx) => {
    const [plan] = await tx.select().from(plans).where(eq(plans.id, input.planId)).for("update");
    if (!plan) throw new BillingError("PLAN_NOT_AVAILABLE");
    await tx
      .update(plans)
      .set({ ...terms, updatedAt: sql`now()` })
      .where(eq(plans.id, plan.id));
    const before = pickPreset(plan);
    const after = pickPreset(terms);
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
  });
}

const pickPreset = (p: PresetTerms): PresetTerms => ({
  name: p.name,
  limitUsdCents: p.limitUsdCents,
  activeLotsCountLimit: p.activeLotsCountLimit,
  sortOrder: p.sortOrder,
  isActive: p.isActive,
});

/** A URL-safe code from a name: "Pro dealer" → "pro-dealer", unique among the presets. */
async function uniqueCode(db: Db, name: string): Promise<string> {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "plan";
  const taken = new Set(
    (
      await db
        .select({ code: plans.code })
        .from(plans)
        .where(or(eq(plans.code, base), sql`${plans.code} like ${`${base}-%`}`))
    ).map((p) => p.code),
  );
  let code = base;
  for (let n = 2; taken.has(code); n++) code = `${base}-${n}`;
  return code;
}

/** Adds a preset. Returns its ID. */
export async function createPreset(
  db: Db,
  input: PresetTerms & { adminUserId: string },
): Promise<number> {
  const terms = checkPreset(input);
  const code = await uniqueCode(db, terms.name);
  return db.transaction(async (tx) => {
    const [plan] = await tx
      .insert(plans)
      .values({ code, ...terms })
      .returning({ id: plans.id });
    await tx.insert(auditLog).values({
      actorUserId: input.adminUserId,
      action: "plan.create",
      entityType: "plan",
      entityId: String(plan!.id),
      after: { code, ...pickPreset(terms) },
    });
    return plan!.id;
  });
}
