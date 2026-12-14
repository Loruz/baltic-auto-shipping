/**
 * Deposits and their money movements (plan §4.3, §4.6). Every function that changes a deposit also
 * writes the matching limit entry in the same transaction.
 */
import { assertReadyForDeposit } from "@bas/customers";
import type { Db, Tx } from "@bas/db";
import {
  auditLog,
  customerProfiles,
  depositRefundRequests,
  depositTransactions,
  deposits,
  plans,
  user,
} from "@bas/db/schema";
import { readSettings } from "@bas/db/settings";
import { queueBrokerMessage, queueCustomerMessage } from "@bas/notifications";
import { scaleCents } from "@bas/pricing";
import { latestFxRate } from "@bas/pricing/server";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  checkLimitAmount,
  DEPOSIT_SETTING_KEYS,
  depositTerms,
  quoteDeposit,
  type DepositTerms,
} from "./deposit-price.ts";
import { BillingError } from "./errors.ts";
import { limitFor, lockLimitAccount, postEntry } from "./ledger.ts";
import type { PaymentEvent, PaymentProvider, TxOrigin } from "./types.ts";

type Deposit = typeof deposits.$inferSelect;

/* ───────────────────────────── Terms and checkout ───────────────────────────── */

/** One customer's deposit terms: the site settings with their dealer overrides applied. */
export async function termsForCustomer(db: Db | Tx, userId: string): Promise<DepositTerms> {
  const [settings, [overrides]] = await Promise.all([
    readSettings(db, DEPOSIT_SETTING_KEYS),
    db
      .select({
        depositPercentOverride: customerProfiles.depositPercentOverride,
        maxLimitUsdCentsOverride: customerProfiles.maxLimitUsdCentsOverride,
      })
      .from(customerProfiles)
      .where(eq(customerProfiles.userId, userId)),
  ]);
  return depositTerms(settings, overrides ?? null);
}

/** A public, active preset, or null. */
export async function activePreset(db: Db | Tx, planId: number) {
  const [plan] = await db
    .select()
    .from(plans)
    .where(and(eq(plans.id, planId), eq(plans.isActive, true), eq(plans.isPublic, true)));
  return plan ?? null;
}

export interface StartCheckoutInput {
  userId: string;
  /** A preset the customer picked; its limit is used. Leave out for a custom amount. */
  planId?: number | null;
  /** The limit to add, for a custom amount or a custom top-up. Ignored when planId is set. */
  limitUsdCents?: number;
  successUrl: string;
  cancelUrl: string;
}

/**
 * A first deposit or a top-up (plan §4.3 "Starting a payment"): checks the onboarding steps and
 * the amount, fixes the price at today's ECB rate plus the margin, writes a `pending` deposit and
 * opens the provider's checkout in EUR.
 */
export async function startCheckout(
  db: Db,
  provider: PaymentProvider,
  input: StartCheckoutInput,
): Promise<{ depositId: number; url: string }> {
  const prepared = await db.transaction(async (tx) => {
    await assertReadyForDeposit(tx, input.userId);
    const [customer] = await tx
      .select({
        email: user.email,
        name: user.name,
        stripeCustomerId: customerProfiles.stripeCustomerId,
      })
      .from(user)
      .innerJoin(customerProfiles, eq(customerProfiles.userId, user.id))
      .where(eq(user.id, input.userId));
    if (!customer) throw new Error(`No customer profile for user ${input.userId}`);

    const preset = input.planId ? await activePreset(tx, input.planId) : null;
    if (input.planId && !preset) throw new BillingError("PLAN_NOT_AVAILABLE");
    const limitUsdCents = preset?.limitUsdCents ?? input.limitUsdCents ?? 0;

    // Locking the account serialises checkouts of one customer.
    const account = await lockLimitAccount(tx, input.userId);
    const terms = await termsForCustomer(tx, input.userId);
    const problem = checkLimitAmount(limitUsdCents, account.grantedUsdCents, terms, {
      preset: preset !== null,
    });
    if (problem) throw new BillingError(problem);
    const ecb = await latestFxRate(tx);
    if (!ecb) throw new BillingError("NO_EXCHANGE_RATE");
    const quote = quoteDeposit(limitUsdCents, terms, { date: ecb.date, usdToEur: ecb.usdToEur });

    const stale = await replacePendingCheckouts(tx, input.userId);
    const [deposit] = await tx
      .insert(deposits)
      .values({
        userId: input.userId,
        planId: preset?.id ?? null,
        grantsLimitUsdCents: quote.limitUsdCents,
        depositUsdCents: quote.depositUsdCents,
        ecbRate: quote.ecbRate,
        fxMarginPercent: quote.fxMarginPercent,
        appliedRate: quote.appliedRate,
        amountEurCents: quote.amountEurCents,
      })
      .returning({ id: deposits.id });
    return {
      depositId: deposit!.id,
      amountEurCents: quote.amountEurCents,
      customer,
      staleSessions: stale,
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

/**
 * An earlier unpaid checkout is replaced by the new one; a bank transfer already promised is not.
 * Returns the replaced checkout sessions, to expire at the provider.
 */
async function replacePendingCheckouts(tx: Tx, userId: string): Promise<string[]> {
  const stale = await tx
    .select({
      id: deposits.id,
      sessionId: deposits.stripeCheckoutSessionId,
      method: deposits.paymentMethod,
    })
    .from(deposits)
    .where(and(eq(deposits.userId, userId), eq(deposits.status, "pending")));
  if (stale.some((d) => d.method === "bank_transfer")) throw new BillingError("TRANSFER_PENDING");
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
  return stale.flatMap((d) => (d.sessionId ? [d.sessionId] : []));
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
  // Money arrived, so the limit is granted even for a checkout that was replaced meanwhile.
  await grantDeposit(tx, deposit, { actorType: "stripe" });
  if (deposit.status !== "pending") {
    await queueBrokerMessage(tx, "broker.alert", {
      alert: "payment_for_closed_checkout",
      depositId: deposit.id,
      userId: deposit.userId,
      amountEurCents: deposit.amountEurCents,
    });
  }
}

/** Grants a paid deposit's limit once and tells the customer and the broker. */
async function grantDeposit(
  tx: Tx,
  deposit: Deposit,
  actor: { actorType: "stripe" | "admin"; actorId?: string },
) {
  await postEntry(tx, {
    userId: deposit.userId,
    kind: "grant",
    amountUsdCents: deposit.grantsLimitUsdCents,
    ...actor,
    depositId: deposit.id,
    idempotencyKey: `deposit:${deposit.id}:grant`,
  });
  const message = {
    depositId: deposit.id,
    amountEurCents: deposit.amountEurCents,
    limitUsdCents: deposit.grantsLimitUsdCents,
  };
  await queueCustomerMessage(tx, deposit.userId, "customer.deposit_succeeded", message);
  await queueBrokerMessage(tx, "broker.deposit_succeeded", { ...message, userId: deposit.userId });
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
 * Records a refund once, keyed by the refund ID, and revokes its limit. Both the /admin refund and
 * the webhook call this; whichever comes second changes nothing. Returns true if new.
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
    amountUsdCents: limitFor(input.amountEurCents, deposit),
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
  // Money left in the Stripe dashboard before support lowered BidManager (plan §4.6).
  if (input.origin === "stripe_dashboard") {
    await queueBrokerMessage(tx, "broker.alert", {
      alert: "refund_from_stripe_dashboard",
      depositId: deposit.id,
      userId: deposit.userId,
      amountEurCents: input.amountEurCents,
    });
  }
  return true;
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

/** What is left of a deposit (plan §4.3): payment − refunds − forfeits − applied. */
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
  return sum("payment") - sum("refund") - sum("forfeit") - sum("apply_to_purchase");
}

/** Closes a paid deposit with nothing left. */
async function refreshDepositStatus(tx: Tx, deposit: Deposit) {
  // Serialise with the customer's other money movements even when no ledger entry was needed.
  await lockLimitAccount(tx, deposit.userId);
  const closed = (await remainingEurCents(tx, deposit.id)) <= 0;
  await tx
    .update(deposits)
    .set({
      status: closed ? "closed" : "succeeded",
      closedAt: closed ? sql`coalesce(${deposits.closedAt}, now())` : null,
      updatedAt: sql`now()`,
    })
    .where(eq(deposits.id, deposit.id));
}

/* ───────────────────────────── Staff actions ───────────────────────────── */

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
 * Refunds a Stripe deposit from /admin. The amount is reserved under the deposit lock before the
 * provider is called. An uncertain provider failure keeps the reservation: retry the same key,
 * never release money that may have refunded. Both the response and the webhook reconcile the
 * reservation and record the refund atomically.
 *
 * The won-car check and the wait for BidManager to confirm (plan §4.6) join this flow with the
 * BidManager integration.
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
      amountUsdCents: limitFor(amount, deposit),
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

export interface ManualPaymentInput {
  userId: string;
  /** The bidding limit this payment buys (USD). */
  limitUsdCents: number;
  /** What the customer actually paid (EUR). */
  amountEurCents: number;
  /** Bank reference or receipt number. */
  reference: string;
  adminUserId: string;
  /** From the admin form, so a double click records one payment. */
  idempotencyKey: string;
}

/**
 * Money received outside Stripe, recorded by an admin (plan §4.3 "Manual payment"): a `succeeded`
 * deposit with `payment_method = manual` that grants its limit at once. Returns the deposit ID.
 */
export async function recordManualPayment(db: Db, input: ManualPaymentInput): Promise<number> {
  const reference = input.reference.trim();
  const amounts = [input.limitUsdCents, input.amountEurCents];
  if (!reference || amounts.some((n) => !Number.isSafeInteger(n) || n <= 0)) {
    throw new BillingError("INVALID_MANUAL_PAYMENT");
  }
  return db.transaction(async (tx) => {
    const account = await lockLimitAccount(tx, input.userId);
    const terms = await termsForCustomer(tx, input.userId);
    if (account.grantedUsdCents + input.limitUsdCents > terms.maxUsdCents) {
      throw new BillingError("LIMIT_ABOVE_MAXIMUM");
    }
    const [created] = await tx
      .insert(deposits)
      .values({
        userId: input.userId,
        grantsLimitUsdCents: input.limitUsdCents,
        depositUsdCents: scaleCents(input.limitUsdCents, terms.percent, 100),
        amountEurCents: input.amountEurCents,
        status: "succeeded",
        paymentMethod: "manual",
        manualReference: reference,
        idempotencyKey: input.idempotencyKey,
        recordedBy: input.adminUserId,
        succeededAt: sql`now()`,
      })
      .onConflictDoNothing({ target: deposits.idempotencyKey })
      .returning();
    if (!created) {
      const [existing] = await tx
        .select({ id: deposits.id })
        .from(deposits)
        .where(eq(deposits.idempotencyKey, input.idempotencyKey));
      return existing!.id;
    }
    await tx.insert(depositTransactions).values({
      depositId: created.id,
      kind: "payment",
      origin: "manual",
      amountEurCents: input.amountEurCents,
      idempotencyKey: `${input.idempotencyKey}:payment`,
      reason: reference,
      createdBy: input.adminUserId,
    });
    await grantDeposit(tx, created, { actorType: "admin", actorId: input.adminUserId });
    await audit(tx, input.adminUserId, "deposit.manual_payment", created.id, {
      limitUsdCents: input.limitUsdCents,
      amountEurCents: input.amountEurCents,
      reference,
    });
    return created.id;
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
