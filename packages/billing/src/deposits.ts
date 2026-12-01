/**
 * Deposits and their money movements (plan §4.2, §4.5). Every function that changes a deposit also
 * writes the matching buying-power entry in the same transaction.
 */
import type { Db, Tx } from "@bas/db";
import {
  auditLog,
  bids,
  buyingPowerAccounts,
  buyingPowerEntries,
  customerProfiles,
  depositRefundRequests,
  depositTransactions,
  deposits,
  planVersions,
  plans,
  user,
} from "@bas/db/schema";
import { queueBrokerMessage, queueCustomerMessage } from "@bas/notifications";
import { and, desc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { BillingError } from "./errors.ts";
import { buyingPowerFor, postEntry } from "./ledger.ts";
import type { PaymentEvent, PaymentProvider, TxOrigin } from "./types.ts";

type Deposit = typeof deposits.$inferSelect;

/** Bids that still hold buying power or wait for the broker (D2: refunds are blocked meanwhile). */
const ACTIVE_BID_STATUSES = ["pending", "locked", "placed", "won_pending_approval"] as const;
const UNPAID_WON_STATUSES = ["pending", "overdue"] as const;

/* ───────────────────────────── Plans and checkout ───────────────────────────── */

/** The plan version in force now, if the plan is open to this user. */
export async function currentPlanVersion(tx: Db | Tx, planId: number, userId: string) {
  const [row] = await tx
    .select({ version: planVersions })
    .from(planVersions)
    .innerJoin(plans, eq(plans.id, planVersions.planId))
    .where(
      and(
        eq(plans.id, planId),
        eq(plans.isActive, true),
        or(eq(plans.isPublic, true), eq(plans.assignedUserId, userId)),
        lte(planVersions.effectiveFrom, sql`now()`),
        or(isNull(planVersions.effectiveTo), gt(planVersions.effectiveTo, sql`now()`)),
      ),
    )
    .orderBy(desc(planVersions.version))
    .limit(1);
  return row?.version;
}

export interface StartCheckoutInput {
  userId: string;
  planId: number;
  successUrl: string;
  cancelUrl: string;
}

/**
 * Buys a plan, or upgrades to it (plan §4.2 steps 3–4): checks the customer, writes a `pending`
 * deposit and opens the provider's checkout. An upgrade charges the difference between the
 * customer's plan version and the new plan's current version.
 */
export async function startCheckout(
  db: Db,
  provider: PaymentProvider,
  input: StartCheckoutInput,
): Promise<{ depositId: number; url: string }> {
  const prepared = await db.transaction(async (tx) => {
    const [customer] = await tx
      .select({
        email: user.email,
        name: user.name,
        emailVerified: user.emailVerified,
        kycApprovedAt: customerProfiles.kycApprovedAt,
        stripeCustomerId: customerProfiles.stripeCustomerId,
      })
      .from(user)
      .innerJoin(customerProfiles, eq(customerProfiles.userId, user.id))
      .where(eq(user.id, input.userId));
    if (!customer) throw new Error(`No customer profile for user ${input.userId}`);
    if (!customer.emailVerified) throw new BillingError("EMAIL_NOT_VERIFIED");
    if (!customer.kycApprovedAt) throw new BillingError("KYC_REQUIRED");

    const target = await currentPlanVersion(tx, input.planId, input.userId);
    if (!target) throw new BillingError("PLAN_NOT_AVAILABLE");

    // Locking the account serialises checkouts of one customer.
    const [account] = await tx
      .select()
      .from(buyingPowerAccounts)
      .where(eq(buyingPowerAccounts.userId, input.userId))
      .for("update");
    if (!account) throw new Error(`No buying-power account for user ${input.userId}`);

    let amountEurCents = target.depositEurCents;
    let grantsBuyingPowerUsdCents = target.buyingPowerUsdCents;
    let upgradesDepositId: number | null = null;
    if (account.planVersionId !== null) {
      const [current] = await tx
        .select()
        .from(planVersions)
        .where(eq(planVersions.id, account.planVersionId));
      if (!current) throw new Error(`Plan version ${account.planVersionId} not found`);
      if (current.planId === target.planId) throw new BillingError("ALREADY_ON_PLAN");
      amountEurCents -= current.depositEurCents;
      grantsBuyingPowerUsdCents -= current.buyingPowerUsdCents;
      if (amountEurCents <= 0 || grantsBuyingPowerUsdCents <= 0) {
        throw new BillingError("NOT_AN_UPGRADE");
      }
      const [latest] = await tx
        .select({ id: deposits.id })
        .from(deposits)
        .where(and(eq(deposits.userId, input.userId), eq(deposits.status, "succeeded")))
        .orderBy(desc(deposits.succeededAt))
        .limit(1);
      upgradesDepositId = latest?.id ?? null;
    }

    // An earlier unpaid checkout is replaced. A bank transfer already promised is not.
    const stale = await tx
      .select({
        id: deposits.id,
        sessionId: deposits.stripeCheckoutSessionId,
        method: deposits.paymentMethod,
      })
      .from(deposits)
      .where(and(eq(deposits.userId, input.userId), eq(deposits.status, "pending")));
    if (stale.some((d) => d.method === "bank_transfer")) {
      throw new BillingError("TRANSFER_PENDING");
    }
    if (stale.length > 0) {
      await tx
        .update(deposits)
        .set({ status: "canceled", updatedAt: sql`now()` })
        .where(
          inArray(
            deposits.id,
            stale.map((d) => d.id),
          ),
        );
    }

    const [deposit] = await tx
      .insert(deposits)
      .values({
        userId: input.userId,
        planVersionId: target.id,
        upgradesDepositId,
        amountEurCents,
        grantsBuyingPowerUsdCents,
      })
      .returning({ id: deposits.id });
    return {
      depositId: deposit!.id,
      amountEurCents,
      customer,
      staleSessions: stale.flatMap((d) => (d.sessionId ? [d.sessionId] : [])),
    };
  });

  // If a replaced checkout was paid after all, its payment event still grants and alerts the
  // broker (applyPaymentEvent), so a failed expiry needs no handling here.
  await Promise.allSettled(prepared.staleSessions.map((id) => provider.expireCheckout(id)));

  const customerId = await ensureProviderCustomer(db, provider, input.userId, prepared.customer);
  const session = await provider.createCheckout({
    depositId: prepared.depositId,
    amountEurCents: prepared.amountEurCents,
    customerId,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl,
  });
  await db
    .update(deposits)
    .set({ stripeCheckoutSessionId: session.sessionId, updatedAt: sql`now()` })
    .where(eq(deposits.id, prepared.depositId));
  return { depositId: prepared.depositId, url: session.url };
}

async function ensureProviderCustomer(
  db: Db,
  provider: PaymentProvider,
  userId: string,
  customer: { email: string; name: string; stripeCustomerId: string | null },
): Promise<string> {
  if (customer.stripeCustomerId) return customer.stripeCustomerId;
  const created = await provider.createCustomer({
    userId,
    email: customer.email,
    name: customer.name,
  });
  // A parallel checkout may have saved one first; keep whichever was saved.
  await db
    .update(customerProfiles)
    .set({ stripeCustomerId: created, updatedAt: sql`now()` })
    .where(and(eq(customerProfiles.userId, userId), isNull(customerProfiles.stripeCustomerId)));
  const [saved] = await db
    .select({ id: customerProfiles.stripeCustomerId })
    .from(customerProfiles)
    .where(eq(customerProfiles.userId, userId));
  return saved?.id ?? created;
}

/* ───────────────────────────── Payment events ───────────────────────────── */

/**
 * Applies one payment event. Safe to repeat and to receive out of order: each step is keyed on the
 * provider's object ID, and a deposit never moves back from `succeeded`.
 */
export async function applyPaymentEvent(tx: Tx, event: PaymentEvent): Promise<void> {
  switch (event.type) {
    case "deposit.paid":
      return markPaid(tx, event);
    case "deposit.awaiting_transfer":
      await tx
        .update(deposits)
        .set({ paymentMethod: "bank_transfer", updatedAt: sql`now()` })
        .where(and(eq(deposits.id, event.depositId), eq(deposits.status, "pending")));
      return;
    case "deposit.failed":
    case "deposit.canceled":
      await tx
        .update(deposits)
        .set({
          status: event.type === "deposit.failed" ? "failed" : "canceled",
          updatedAt: sql`now()`,
        })
        .where(and(eq(deposits.id, event.depositId), eq(deposits.status, "pending")));
      return;
    case "refund.created":
      await recordRefund(tx, { ...event, createdBy: null });
      return;
    case "refund.failed":
      await queueBrokerMessage(tx, "broker.alert", {
        alert: "refund_failed",
        refundObjectId: event.refundObjectId,
        paymentObjectId: event.paymentObjectId,
      });
      return;
    case "dispute.opened":
      return openDispute(tx, event);
    case "dispute.closed":
      return closeDispute(tx, event);
    case "transfer.funded":
      return checkTransferMatched(tx, event);
  }
}

async function lockDeposit(tx: Tx, where: ReturnType<typeof eq>): Promise<Deposit | undefined> {
  const [row] = await tx.select().from(deposits).where(where).for("update");
  return row;
}

async function markPaid(tx: Tx, event: Extract<PaymentEvent, { type: "deposit.paid" }>) {
  const deposit = await lockDeposit(tx, eq(deposits.id, event.depositId));
  if (!deposit) throw new Error(`Deposit ${event.depositId} not found`);
  if (deposit.status === "succeeded" || deposit.status === "closed") return;

  await tx
    .update(deposits)
    .set({
      status: "succeeded",
      paymentMethod: deposit.paymentMethod ?? event.method,
      stripePaymentIntentId: event.paymentObjectId,
      succeededAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(eq(deposits.id, deposit.id));
  await tx
    .insert(depositTransactions)
    .values({
      depositId: deposit.id,
      kind: "payment",
      origin: "platform",
      amountEurCents: deposit.amountEurCents,
      stripeObjectId: event.paymentObjectId,
    })
    .onConflictDoNothing();
  // Money arrived, so buying power is granted even for a checkout that was replaced meanwhile.
  await postEntry(tx, {
    userId: deposit.userId,
    kind: "grant",
    amountUsdCents: deposit.grantsBuyingPowerUsdCents,
    actorType: "stripe",
    depositId: deposit.id,
    idempotencyKey: `deposit:${deposit.id}:grant`,
  });

  // Sets the customer's plan to the one of their latest paid deposit.
  await refreshDepositStatus(tx, deposit);
  if (deposit.status !== "pending") {
    await queueBrokerMessage(tx, "broker.alert", {
      alert: "payment_for_closed_checkout",
      depositId: deposit.id,
      userId: deposit.userId,
      amountEurCents: deposit.amountEurCents,
    });
  }
  await queueCustomerMessage(tx, deposit.userId, "customer.deposit_succeeded", {
    depositId: deposit.id,
    amountEurCents: deposit.amountEurCents,
    buyingPowerUsdCents: deposit.grantsBuyingPowerUsdCents,
  });
}

async function depositForPayment(tx: Tx, paymentObjectId: string): Promise<Deposit> {
  const deposit = await lockDeposit(tx, eq(deposits.stripePaymentIntentId, paymentObjectId));
  // Not paid yet in our records: the event is retried after the payment event is processed.
  if (!deposit) throw new Error(`No deposit for payment ${paymentObjectId}`);
  return deposit;
}

export interface RecordRefundInput {
  refundObjectId: string;
  paymentObjectId: string;
  amountEurCents: number;
  origin: TxOrigin;
  /** The admin who refunded from /admin; null for webhooks. */
  createdBy: string | null;
  /** Platform reservation key, also passed through provider refund metadata. */
  refundRequestKey?: string;
}

/**
 * Records a refund once, keyed by the refund ID, and revokes its buying power. Both the /admin
 * refund and the webhook call this; whichever comes second changes nothing. Returns true if new.
 */
export async function recordRefund(tx: Tx, input: RecordRefundInput): Promise<boolean> {
  const deposit = await depositForPayment(tx, input.paymentObjectId);
  // Reconcile the reservation even when the webhook recorded this refund before /admin did.
  if (input.refundRequestKey) {
    await tx
      .update(depositRefundRequests)
      .set({ completedAt: sql`coalesce(${depositRefundRequests.completedAt}, now())` })
      .where(
        and(
          eq(depositRefundRequests.idempotencyKey, input.refundRequestKey),
          eq(depositRefundRequests.depositId, deposit.id),
          eq(depositRefundRequests.amountEurCents, input.amountEurCents),
        ),
      );
  }
  const [row] = await tx
    .insert(depositTransactions)
    .values({
      depositId: deposit.id,
      kind: "refund",
      origin: input.origin,
      amountEurCents: input.amountEurCents,
      stripeObjectId: input.refundObjectId,
      createdBy: input.createdBy,
    })
    .onConflictDoNothing()
    .returning({ id: depositTransactions.id });
  if (!row) return false;

  await postEntry(tx, {
    userId: deposit.userId,
    kind: "revoke",
    amountUsdCents: buyingPowerFor(input.amountEurCents, deposit),
    actorType: input.createdBy ? "admin" : "stripe",
    actorId: input.createdBy,
    depositId: deposit.id,
    idempotencyKey: `deposit-tx:${row.id}`,
  });
  await refreshDepositStatus(tx, deposit);
  await queueCustomerMessage(tx, deposit.userId, "customer.refund_done", {
    depositId: deposit.id,
    amountEurCents: input.amountEurCents,
  });
  return true;
}

async function openDispute(tx: Tx, event: Extract<PaymentEvent, { type: "dispute.opened" }>) {
  const deposit = await depositForPayment(tx, event.paymentObjectId);
  const [row] = await tx
    .insert(depositTransactions)
    .values({
      depositId: deposit.id,
      kind: "dispute_opened",
      origin: "stripe_dashboard",
      amountEurCents: event.amountEurCents,
      stripeObjectId: event.disputeObjectId,
    })
    .onConflictDoNothing()
    .returning({ id: depositTransactions.id });
  if (!row) return;

  await postEntry(tx, {
    userId: deposit.userId,
    kind: "revoke",
    amountUsdCents: buyingPowerFor(event.amountEurCents, deposit),
    actorType: "stripe",
    depositId: deposit.id,
    reason: "dispute opened",
    idempotencyKey: `deposit-tx:${row.id}`,
  });
  await refreshDepositStatus(tx, deposit);
  await queueBrokerMessage(tx, "broker.alert", {
    alert: "dispute_opened",
    depositId: deposit.id,
    userId: deposit.userId,
    amountEurCents: event.amountEurCents,
  });
}

async function closeDispute(tx: Tx, event: Extract<PaymentEvent, { type: "dispute.closed" }>) {
  const [opened] = await tx
    .select()
    .from(depositTransactions)
    .where(
      and(
        eq(depositTransactions.stripeObjectId, event.disputeObjectId),
        eq(depositTransactions.kind, "dispute_opened"),
      ),
    );
  // The opening event hasn't been processed yet; this event is retried.
  if (!opened) throw new Error(`Dispute ${event.disputeObjectId} was never opened`);
  const deposit = await lockDeposit(tx, eq(deposits.id, opened.depositId));
  if (!deposit) throw new Error(`Deposit ${opened.depositId} not found`);

  const [row] = await tx
    .insert(depositTransactions)
    .values({
      depositId: deposit.id,
      kind: event.won ? "dispute_won" : "dispute_lost",
      origin: "stripe_dashboard",
      amountEurCents: opened.amountEurCents,
      stripeObjectId: event.disputeObjectId,
    })
    .onConflictDoNothing()
    .returning({ id: depositTransactions.id });
  if (!row || !event.won) return;

  // The opening revoke may have been capped (or skipped at zero). Restore exactly what it took.
  const [revoked] = await tx
    .select({ amountUsdCents: buyingPowerEntries.amountUsdCents })
    .from(buyingPowerEntries)
    .where(eq(buyingPowerEntries.idempotencyKey, `deposit-tx:${opened.id}`));
  if (revoked) {
    await postEntry(tx, {
      userId: deposit.userId,
      kind: "grant",
      amountUsdCents: revoked.amountUsdCents,
      actorType: "stripe",
      depositId: deposit.id,
      reason: "dispute won",
      idempotencyKey: `deposit-tx:${row.id}`,
    });
  }
  await refreshDepositStatus(tx, deposit);
}

/** Money that arrived by bank transfer with no open transfer deposit is for staff to resolve. */
async function checkTransferMatched(
  tx: Tx,
  event: Extract<PaymentEvent, { type: "transfer.funded" }>,
) {
  const [match] = await tx
    .select({ id: deposits.id })
    .from(deposits)
    .innerJoin(customerProfiles, eq(customerProfiles.userId, deposits.userId))
    .where(
      and(
        eq(customerProfiles.stripeCustomerId, event.customerId),
        eq(deposits.status, "pending"),
        eq(deposits.paymentMethod, "bank_transfer"),
      ),
    )
    .limit(1);
  if (match) return;
  await queueBrokerMessage(tx, "broker.alert", {
    alert: "unmatched_bank_transfer",
    customerId: event.customerId,
    amountEurCents: event.amountEurCents,
  });
}

/* ───────────────────────────── Remaining amount and closing ───────────────────────────── */

/**
 * What is left of a deposit (plan §4.5): payment − refunds − forfeits − applied − disputes not won.
 * An open dispute counts as taken until it is won.
 */
export async function remainingEurCents(tx: Db | Tx, depositId: number): Promise<number> {
  const rows = await tx
    .select({
      kind: depositTransactions.kind,
      total: sql<string>`sum(${depositTransactions.amountEurCents})`,
    })
    .from(depositTransactions)
    .where(eq(depositTransactions.depositId, depositId))
    .groupBy(depositTransactions.kind);
  const sum = (kind: string) => Number(rows.find((r) => r.kind === kind)?.total ?? 0);
  return (
    sum("payment") -
    sum("refund") -
    sum("forfeit") -
    sum("apply_to_purchase") -
    sum("dispute_opened") +
    sum("dispute_won")
  );
}

/**
 * Closes a paid deposit with nothing left, or reopens it (a won dispute). When the customer has no
 * paid deposit left, they no longer hold a plan.
 */
async function refreshDepositStatus(tx: Tx, deposit: Deposit) {
  // Serialize the plan lookup with other deposits even when no ledger entry was needed.
  await tx
    .select({ userId: buyingPowerAccounts.userId })
    .from(buyingPowerAccounts)
    .where(eq(buyingPowerAccounts.userId, deposit.userId))
    .for("update");
  const remaining = await remainingEurCents(tx, deposit.id);
  const closed = remaining <= 0;
  await tx
    .update(deposits)
    .set({
      status: closed ? "closed" : "succeeded",
      closedAt: closed ? sql`coalesce(${deposits.closedAt}, now())` : null,
      updatedAt: sql`now()`,
    })
    .where(eq(deposits.id, deposit.id));

  const [open] = await tx
    .select({ planVersionId: deposits.planVersionId })
    .from(deposits)
    .where(and(eq(deposits.userId, deposit.userId), eq(deposits.status, "succeeded")))
    .orderBy(desc(deposits.succeededAt))
    .limit(1);
  await tx
    .update(buyingPowerAccounts)
    .set({ planVersionId: open?.planVersionId ?? null, updatedAt: sql`now()` })
    .where(eq(buyingPowerAccounts.userId, deposit.userId));
}

/* ───────────────────────────── Customer and staff actions ───────────────────────────── */

/** The customer's "Request refund" button: flags their paid deposits and tells the broker. */
export async function requestRefund(db: Db, userId: string): Promise<number> {
  return db.transaction(async (tx) => {
    const flagged = await tx
      .update(deposits)
      .set({ refundRequestedAt: sql`now()`, updatedAt: sql`now()` })
      .where(
        and(
          eq(deposits.userId, userId),
          eq(deposits.status, "succeeded"),
          isNull(deposits.refundRequestedAt),
        ),
      )
      .returning({ id: deposits.id });
    if (flagged.length > 0) {
      await queueBrokerMessage(tx, "broker.refund_requested", {
        userId,
        depositIds: flagged.map((d) => d.id),
      });
    }
    return flagged.length;
  });
}

/** D2 default: no refund while bids hold buying power or a won car is unpaid. */
export async function hasOpenBids(tx: Db | Tx, userId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: bids.id })
    .from(bids)
    .where(
      and(
        eq(bids.userId, userId),
        or(
          inArray(bids.status, [...ACTIVE_BID_STATUSES]),
          and(eq(bids.status, "won"), inArray(bids.paymentStatus, [...UNPAID_WON_STATUSES])),
        ),
      ),
    )
    .limit(1);
  return row !== undefined;
}

async function checkDeduction(tx: Tx, depositId: number, amountEurCents: number | undefined) {
  const deposit = await lockDeposit(tx, eq(deposits.id, depositId));
  if (!deposit) throw new BillingError("DEPOSIT_NOT_FOUND");
  const [reserved] = await tx
    .select({ amount: sql<string>`coalesce(sum(${depositRefundRequests.amountEurCents}), 0)` })
    .from(depositRefundRequests)
    .where(
      and(
        eq(depositRefundRequests.depositId, depositId),
        isNull(depositRefundRequests.completedAt),
      ),
    );
  const remaining =
    deposit.status === "succeeded"
      ? (await remainingEurCents(tx, depositId)) - Number(reserved?.amount ?? 0)
      : 0;
  if (remaining <= 0) throw new BillingError("NOTHING_TO_REFUND");
  const amount = amountEurCents ?? remaining;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(`Invalid amount ${amount}`);
  if (amount > remaining) throw new BillingError("AMOUNT_TOO_HIGH");
  return { deposit, amount };
}

export interface StaffDepositAction {
  depositId: number;
  /** Defaults to everything left on the deposit. */
  amountEurCents?: number;
  adminUserId: string;
  /** From the admin form, so a double click does nothing twice. */
  idempotencyKey: string;
}

/**
 * Reserve the amount under the deposit lock before calling the provider. An uncertain provider
 * failure keeps the reservation: retry the same key, never release money that may have refunded.
 * Both the response and the webhook reconcile the reservation and record the refund atomically.
 */
export async function refundDeposit(
  db: Db,
  provider: PaymentProvider,
  input: StaffDepositAction,
): Promise<void> {
  const prepared = await db.transaction(async (tx) => {
    const deposit = await lockDeposit(tx, eq(deposits.id, input.depositId));
    if (!deposit) throw new BillingError("DEPOSIT_NOT_FOUND");
    const [existing] = await tx
      .select()
      .from(depositRefundRequests)
      .where(eq(depositRefundRequests.idempotencyKey, input.idempotencyKey));
    if (existing) {
      if (
        existing.depositId !== input.depositId ||
        (input.amountEurCents !== undefined && input.amountEurCents !== existing.amountEurCents)
      ) {
        throw new Error("Refund idempotency key was already used for a different request");
      }
      if (existing.completedAt) return null;
      return { deposit, amount: existing.amountEurCents, adminUserId: existing.createdBy };
    }
    const checked = await checkDeduction(tx, input.depositId, input.amountEurCents);
    if (await hasOpenBids(tx, checked.deposit.userId)) throw new BillingError("REFUND_BLOCKED");
    if (!deposit.stripePaymentIntentId) throw new Error(`Deposit ${deposit.id} has no payment`);
    await tx.insert(depositRefundRequests).values({
      idempotencyKey: input.idempotencyKey,
      depositId: input.depositId,
      amountEurCents: checked.amount,
      createdBy: input.adminUserId,
    });
    return { ...checked, adminUserId: input.adminUserId };
  });
  if (!prepared) return;
  const { deposit, amount, adminUserId } = prepared;
  if (!deposit.stripePaymentIntentId) throw new Error(`Deposit ${deposit.id} has no payment`);

  const { refundObjectId } = await provider.refund(
    deposit.stripePaymentIntentId,
    amount,
    input.idempotencyKey,
  );
  await db.transaction(async (tx) => {
    const isNew = await recordRefund(tx, {
      refundObjectId,
      paymentObjectId: deposit.stripePaymentIntentId!,
      amountEurCents: amount,
      origin: "platform",
      createdBy: adminUserId,
      refundRequestKey: input.idempotencyKey,
    });
    if (isNew) {
      await audit(tx, adminUserId, "deposit.refund", deposit.id, {
        amountEurCents: amount,
        refundObjectId,
      });
    }
  });
}

/**
 * Forfeit (kept to cover an auction penalty) or apply to a car price, from /admin. No provider
 * call: the money stays with the broker.
 */
export async function deductDeposit(
  db: Db,
  input: StaffDepositAction & { kind: "forfeit" | "apply_to_purchase"; reason: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    const { deposit, amount } = await checkDeduction(tx, input.depositId, input.amountEurCents);
    const [row] = await tx
      .insert(depositTransactions)
      .values({
        depositId: deposit.id,
        kind: input.kind,
        origin: "platform",
        amountEurCents: amount,
        idempotencyKey: input.idempotencyKey,
        reason: input.reason,
        createdBy: input.adminUserId,
      })
      .onConflictDoNothing()
      .returning({ id: depositTransactions.id });
    if (!row) return;

    await postEntry(tx, {
      userId: deposit.userId,
      kind: "revoke",
      amountUsdCents: buyingPowerFor(amount, deposit),
      actorType: "admin",
      actorId: input.adminUserId,
      depositId: deposit.id,
      reason: input.reason,
      idempotencyKey: `deposit-tx:${row.id}`,
    });
    await refreshDepositStatus(tx, deposit);
    await audit(tx, input.adminUserId, `deposit.${input.kind}`, deposit.id, {
      amountEurCents: amount,
      reason: input.reason,
    });
  });
}

async function audit(
  tx: Tx,
  actorUserId: string,
  action: string,
  depositId: number,
  after: Record<string, unknown>,
) {
  await tx
    .insert(auditLog)
    .values({ actorUserId, action, entityType: "deposit", entityId: String(depositId), after });
}
