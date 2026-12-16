/**
 * Refunds through support (plan §4.6). Staff never send money straight away:
 *   1. `reserveRefund` checks the customer's open commitments, reserves the amount (which lowers
 *      the limit at once) and asks BidManager to sync.
 *   2. Once BidManager confirms the lower limit, the customer's commitments are checked again with
 *      their bids read fresh (`refundHold`). Then `sendConfirmedRefunds` (worker job
 *      `refunds.send`) refunds a Stripe deposit; staff record a manual one with
 *      `recordManualRefund` after returning the money themselves.
 *   3. Until the money is sent, `cancelRefund` gives the limit back.
 */
import type { Db, Tx } from "@bas/db";
import { requestBiddingSync } from "@bas/db/bidding-sync";
import {
  bidmanagerCustomers,
  depositRefundRequests,
  depositTransactions,
  deposits,
  limitAccounts,
  wonCars,
} from "@bas/db/schema";
import { queueCustomerMessage } from "@bas/notifications";
import { and, asc, eq, gte, isNotNull, notExists, or, sql } from "drizzle-orm";
import {
  audit,
  checkDeduction,
  lockDeposit,
  pendingReservation,
  recordRefund,
  refreshDepositStatus,
  type StaffDepositAction,
} from "./deposits.ts";
import { BillingError } from "./errors.ts";
import { limitFor, postEntry } from "./ledger.ts";
import type { PaymentProvider } from "./types.ts";

/**
 * What the customer still owes or may still win (from @bas/bidmanager's `openCommitments`).
 * Billing decides with these facts but doesn't depend on the BidManager package.
 */
export interface OpenCommitments {
  unsettledWonCars: number;
  /** The highest bid on each lot whose auction hasn't ended, added up. */
  activeBidsUsdCents: number;
}

/**
 * Reads open commitments fresh for these customers (from @bas/bidmanager's `freshCommitments`:
 * their bids, then the broker's invoices, re-read from BidManager). Each customer gets their
 * commitments, or the `Error` that stopped their bids being read, so one customer's failure holds
 * back only their refunds. It throws only when something every customer needs fails. The worker
 * and the web app pass it in, so billing doesn't depend on the BidManager package.
 */
export type CommitmentsFor = (userIds: string[]) => Promise<Map<string, OpenCommitments | Error>>;

export interface LimitAndPendingRefunds {
  grantedUsdCents: number;
  /** The limit pending refund reservations take off, in USD cents. */
  pendingRefundsUsdCents: number;
}

/**
 * The granted limit and the pending refunds, read in one statement so both come from the same
 * moment: read apart, a refund completing in between would leave the old limit with its
 * reservation already gone, and the limit left would look larger than it is.
 */
export async function limitAndPendingRefunds(
  db: Db | Tx,
  userId: string,
): Promise<LimitAndPendingRefunds> {
  const rows = await db
    .select({
      grantedUsdCents: limitAccounts.grantedUsdCents,
      amountEurCents: depositRefundRequests.amountEurCents,
      depositEurCents: deposits.amountEurCents,
      grantsLimitUsdCents: deposits.grantsLimitUsdCents,
    })
    .from(limitAccounts)
    .leftJoin(deposits, eq(deposits.userId, limitAccounts.userId))
    .leftJoin(
      depositRefundRequests,
      and(eq(depositRefundRequests.depositId, deposits.id), pendingReservation),
    )
    .where(eq(limitAccounts.userId, userId));
  if (rows.length === 0) throw new Error(`No limit account for user ${userId}`);
  let pending = 0;
  for (const row of rows) {
    if (row.amountEurCents === null) continue;
    pending += limitFor(row.amountEurCents, {
      amountEurCents: row.depositEurCents!,
      grantsLimitUsdCents: row.grantsLimitUsdCents!,
    });
  }
  return { grantedUsdCents: rows[0]!.grantedUsdCents, pendingRefundsUsdCents: pending };
}

/** The limit pending refund reservations take off the customer, in USD cents. */
export async function pendingRefundsUsdCents(db: Db | Tx, userId: string): Promise<number> {
  return (await limitAndPendingRefunds(db, userId)).pendingRefundsUsdCents;
}

/**
 * Step 1. Refused while a won car is unsettled, or when the customer's active bids would be
 * above the limit left after the refund (so a full refund needs no active bids at all).
 * The same key again returns without doing anything twice.
 */
export async function reserveRefund(
  db: Db,
  input: StaffDepositAction & { commitments: OpenCommitments },
): Promise<void> {
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(depositRefundRequests)
      .where(eq(depositRefundRequests.idempotencyKey, input.idempotencyKey));
    if (existing) {
      if (existing.depositId !== input.depositId) {
        throw new Error("Refund idempotency key was already used for another deposit");
      }
      return;
    }
    // One refund decision per customer at a time: two refunds on different deposits must each
    // see the other's reservation when they work out the limit left.
    const [owner] = await tx
      .select({ userId: deposits.userId })
      .from(deposits)
      .where(eq(deposits.id, input.depositId));
    if (!owner) throw new BillingError("DEPOSIT_NOT_FOUND");
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`refund:${owner.userId}`}))`);
    const { deposit, amount } = await checkDeduction(tx, input.depositId, input.amountEurCents);
    if (input.commitments.unsettledWonCars > 0) {
      throw new BillingError("REFUND_BLOCKED_WON_CARS");
    }
    const now = await limitAndPendingRefunds(tx, deposit.userId);
    const limitAfter = now.grantedUsdCents - now.pendingRefundsUsdCents - limitFor(amount, deposit);
    if (input.commitments.activeBidsUsdCents > Math.max(0, limitAfter)) {
      throw new BillingError("REFUND_BLOCKED_ACTIVE_BIDS");
    }

    const biddingVersion = await requestBiddingSync(tx, deposit.userId);
    await tx.insert(depositRefundRequests).values({
      idempotencyKey: input.idempotencyKey,
      depositId: deposit.id,
      amountEurCents: amount,
      biddingVersion,
      createdBy: input.adminUserId,
    });
    await audit(tx, input.adminUserId, "deposit.refund_reserved", deposit.id, {
      amountEurCents: amount,
      idempotencyKey: input.idempotencyKey,
    });
  });
}

/**
 * Why money for a confirmed reservation must not go out yet, or null when it may. Checked after
 * BidManager confirmed the lower limit, with fresh commitments: a bid placed before the limit came
 * down, or a win found since the reservation, holds it. The pending reservations, this one
 * included, are already off the limit.
 */
export async function refundHold(
  db: Db | Tx,
  userId: string,
  commitments: OpenCommitments,
): Promise<"REFUND_BLOCKED_WON_CARS" | "REFUND_BLOCKED_ACTIVE_BIDS" | null> {
  if (commitments.unsettledWonCars > 0) return "REFUND_BLOCKED_WON_CARS";
  const now = await limitAndPendingRefunds(db, userId);
  const limitLeft = now.grantedUsdCents - now.pendingRefundsUsdCents;
  return commitments.activeBidsUsdCents > Math.max(0, limitLeft)
    ? "REFUND_BLOCKED_ACTIVE_BIDS"
    : null;
}

/** BidManager confirmed every change up to and including the reservation. */
const confirmedByBidManager = gte(
  bidmanagerCustomers.pushedVersion,
  depositRefundRequests.biddingVersion,
);

/**
 * A last guard in the statement that starts the send, for a win stored after `refundHold` ran.
 * Once a send has started, it is finished: the provider may already be moving the money.
 */
const noNewWinBlocksSending = or(
  isNotNull(depositRefundRequests.sentAt),
  notExists(
    sql`(select 1 from ${deposits} join ${wonCars} on ${wonCars.userId} = ${deposits.userId}
          where ${deposits.id} = ${depositRefundRequests.depositId}
            and ${wonCars.status} = 'unsettled')`,
  ),
)!;

/**
 * Step 2 for Stripe deposits (worker job `refunds.send`). Before the first send, fresh
 * commitments are checked (`refundHold`); a held refund waits, and is checked again next run,
 * until the car is settled, the auction ends or staff cancel it. Every confirmed reservation is
 * looked at, retries of started sends first, so held ones never crowd out the rest; `limit` caps
 * the sends per run. A provider failure keeps the
 * reservation, marked sent: the next run retries with the same key and amount, so the provider
 * refunds once. The response and the `refund.created` webhook both complete it.
 */
export async function sendConfirmedRefunds(
  db: Db,
  provider: PaymentProvider,
  { commitmentsFor, limit = 10 }: { commitmentsFor: CommitmentsFor; limit?: number },
): Promise<{
  sent: number;
  held: { idempotencyKey: string; reason: string }[];
  failed: { idempotencyKey: string; error: string }[];
}> {
  const due = await db
    .select({
      idempotencyKey: depositRefundRequests.idempotencyKey,
      sentAt: depositRefundRequests.sentAt,
      userId: deposits.userId,
    })
    .from(depositRefundRequests)
    .innerJoin(deposits, eq(deposits.id, depositRefundRequests.depositId))
    .innerJoin(bidmanagerCustomers, eq(bidmanagerCustomers.userId, deposits.userId))
    .where(
      and(pendingReservation, isNotNull(deposits.stripePaymentIntentId), confirmedByBidManager),
    )
    .orderBy(sql`${depositRefundRequests.sentAt} is null`, asc(depositRefundRequests.createdAt));
  let sent = 0;
  const held: { idempotencyKey: string; reason: string }[] = [];
  const failed: { idempotencyKey: string; error: string }[] = [];
  const toCheck = [...new Set(due.filter((r) => !r.sentAt).map((r) => r.userId))];
  let commitments = new Map<string, OpenCommitments | Error>();
  if (toCheck.length > 0) {
    try {
      commitments = await commitmentsFor(toCheck);
    } catch (error) {
      // Nothing could be read: no new send starts; retries of started sends still go ahead.
      const shared = error instanceof Error ? error : new Error(String(error));
      commitments = new Map(toCheck.map((userId) => [userId, shared]));
    }
  }
  for (const { idempotencyKey, sentAt, userId } of due) {
    if (sent >= limit) break;
    try {
      if (!sentAt) {
        const fresh = commitments.get(userId) ?? new Error(`No commitments read for ${userId}`);
        if (fresh instanceof Error) {
          failed.push({ idempotencyKey, error: fresh.message });
          continue;
        }
        const reason = await refundHold(db, userId, fresh);
        if (reason) {
          held.push({ idempotencyKey, reason });
          continue;
        }
      }
      if (await sendRefund(db, provider, idempotencyKey)) sent += 1;
    } catch (error) {
      failed.push({
        idempotencyKey,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { sent, held, failed };
}

async function sendRefund(db: Db, provider: PaymentProvider, idempotencyKey: string) {
  // Marking it sent first means staff can no longer cancel money that may already be moving.
  // The won-car check runs again in this statement, in case a win arrived since the list.
  const [request] = await db
    .update(depositRefundRequests)
    .set({ sentAt: sql`coalesce(${depositRefundRequests.sentAt}, now())` })
    .where(
      and(
        eq(depositRefundRequests.idempotencyKey, idempotencyKey),
        pendingReservation,
        noNewWinBlocksSending,
      ),
    )
    .returning();
  if (!request) return false;
  const [deposit] = await db.select().from(deposits).where(eq(deposits.id, request.depositId));
  const paymentObjectId = deposit?.stripePaymentIntentId;
  if (!paymentObjectId) throw new Error(`Deposit ${request.depositId} has no Stripe payment`);

  const { refundObjectId } = await provider.refund(
    paymentObjectId,
    request.amountEurCents,
    idempotencyKey,
  );
  await db.transaction(async (tx) => {
    const isNew = await recordRefund(tx, {
      refundObjectId,
      paymentObjectId,
      amountEurCents: request.amountEurCents,
      origin: "platform",
      createdBy: request.createdBy,
      refundRequestKey: idempotencyKey,
    });
    if (isNew) {
      await audit(tx, request.createdBy, "deposit.refund", request.depositId, {
        amountEurCents: request.amountEurCents,
        refundObjectId,
      });
    }
  });
  return true;
}

/**
 * Step 2 for a manual payment: staff returned the money outside Stripe, after BidManager confirmed
 * the lower limit, and record it here with the bank reference. The deposit page checks
 * `refundHold` before it tells staff to pay; recording is never refused once BidManager confirmed,
 * because by then the money has usually left and the ledger must show it.
 */
export async function recordManualRefund(
  db: Db,
  input: { idempotencyKey: string; reference: string; adminUserId: string },
): Promise<void> {
  const reference = input.reference.trim();
  if (!reference) throw new BillingError("REASON_REQUIRED");
  await db.transaction(async (tx) => {
    const request = await lockPendingRequest(tx, input.idempotencyKey);
    const deposit = await lockDeposit(tx, eq(deposits.id, request.depositId));
    if (!deposit) throw new BillingError("DEPOSIT_NOT_FOUND");
    if (deposit.stripePaymentIntentId)
      throw new Error("A Stripe deposit is refunded by the worker");
    const [confirmed] = await tx
      .select({ ok: sql<boolean>`true` })
      .from(bidmanagerCustomers)
      .where(
        and(
          eq(bidmanagerCustomers.userId, deposit.userId),
          gte(bidmanagerCustomers.pushedVersion, request.biddingVersion),
        ),
      );
    if (!confirmed) throw new BillingError("REFUND_NOT_CONFIRMED");

    const [row] = await tx
      .insert(depositTransactions)
      .values({
        depositId: deposit.id,
        kind: "refund",
        origin: "manual",
        amountEurCents: request.amountEurCents,
        idempotencyKey: `${input.idempotencyKey}:refund`,
        reason: reference,
        createdBy: input.adminUserId,
      })
      .returning({ id: depositTransactions.id });
    await tx
      .update(depositRefundRequests)
      .set({ sentAt: sql`now()`, completedAt: sql`now()` })
      .where(eq(depositRefundRequests.idempotencyKey, input.idempotencyKey));
    await postEntry(tx, {
      userId: deposit.userId,
      kind: "revoke",
      amountUsdCents: limitFor(request.amountEurCents, deposit),
      actorType: "admin",
      actorId: input.adminUserId,
      depositId: deposit.id,
      reason: reference,
      idempotencyKey: `deposit-tx:${row!.id}`,
    });
    await refreshDepositStatus(tx, deposit);
    await queueCustomerMessage(tx, deposit.userId, "customer.refund_done", {
      depositId: deposit.id,
      amountEurCents: request.amountEurCents,
    });
    await audit(tx, input.adminUserId, "deposit.refund", deposit.id, {
      amountEurCents: request.amountEurCents,
      reference,
    });
  });
}

/** Step 3: before the money is sent, staff may cancel; the limit comes back in BidManager. */
export async function cancelRefund(
  db: Db,
  input: { idempotencyKey: string; adminUserId: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    const request = await lockPendingRequest(tx, input.idempotencyKey);
    if (request.sentAt) throw new BillingError("REFUND_ALREADY_SENT");
    await tx
      .update(depositRefundRequests)
      .set({ cancelledAt: sql`now()`, cancelledBy: input.adminUserId })
      .where(eq(depositRefundRequests.idempotencyKey, input.idempotencyKey));
    const [deposit] = await tx
      .select({ userId: deposits.userId })
      .from(deposits)
      .where(eq(deposits.id, request.depositId));
    await requestBiddingSync(tx, deposit!.userId);
    await audit(tx, input.adminUserId, "deposit.refund_cancelled", request.depositId, {
      amountEurCents: request.amountEurCents,
    });
  });
}

async function lockPendingRequest(tx: Tx, idempotencyKey: string) {
  const [request] = await tx
    .select()
    .from(depositRefundRequests)
    .where(and(eq(depositRefundRequests.idempotencyKey, idempotencyKey), pendingReservation))
    .for("update");
  if (!request) throw new BillingError("REFUND_NOT_PENDING");
  return request;
}

/** Where a pending reservation stands, for the admin deposit page. */
export type RefundStage = "waiting_for_bidmanager" | "sending" | "record_manual_refund";

export function refundStage(request: { confirmed: boolean; manual: boolean }): RefundStage {
  if (!request.confirmed) return "waiting_for_bidmanager";
  return request.manual ? "record_manual_refund" : "sending";
}
