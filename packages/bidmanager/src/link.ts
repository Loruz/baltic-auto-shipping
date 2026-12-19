/**
 * Staff actions for a customer whose BidManager customer was made outside the push (plan §4.4,
 * docs/phase-0/bidmanager-api.md answers 2 and 10a):
 * - an account the broker created by hand before the platform, linked when its owner signs up;
 * - a create the push started but never confirmed, which may or may not exist in BidManager.
 */
import type { Db } from "@bas/db";
import { requestBiddingSync } from "@bas/db/bidding-sync";
import { auditLog, bidmanagerCustomers } from "@bas/db/schema";
import { eq, sql } from "drizzle-orm";
import type { BiddingProvider } from "./types.ts";

export class BiddingLinkError extends Error {
  constructor(
    readonly code:
      | "BM_CUSTOMER_NOT_FOUND"
      | "BM_CUSTOMER_LINKED_ELSEWHERE"
      | "BM_ALREADY_LINKED"
      | "BM_NO_CREATE_PENDING",
  ) {
    super(code);
    this.name = "BiddingLinkError";
  }
}

/**
 * Links the customer to the BidManager customer with this ID or login code. The next push sends our
 * switch and limits to it, so the customer's deposit must be recorded first: with no limit, the
 * account is switched off.
 *
 * A hand-made account already has the broker's auction accounts, so they aren't assigned again.
 * One the push created (an unconfirmed create) may not have them yet, so they are.
 */
export async function linkBiddingCustomer(
  db: Db,
  provider: BiddingProvider,
  input: { userId: string; idOrCode: string; staffUserId: string },
): Promise<void> {
  const remote = await provider.findCustomer(input.idOrCode);
  if (!remote) throw new BiddingLinkError("BM_CUSTOMER_NOT_FOUND");
  await db.transaction(async (tx) => {
    const [other] = await tx
      .select({ userId: bidmanagerCustomers.userId })
      .from(bidmanagerCustomers)
      .where(eq(bidmanagerCustomers.externalId, remote.id));
    if (other && other.userId !== input.userId) {
      throw new BiddingLinkError("BM_CUSTOMER_LINKED_ELSEWHERE");
    }
    await requestBiddingSync(tx, input.userId);
    const [row] = await tx
      .select()
      .from(bidmanagerCustomers)
      .where(eq(bidmanagerCustomers.userId, input.userId))
      .for("update");
    if (row!.externalId) throw new BiddingLinkError("BM_ALREADY_LINKED");
    const pushCreatedIt = row!.createStartedAt !== null;
    await tx
      .update(bidmanagerCustomers)
      .set({
        externalId: remote.id,
        code: remote.code,
        createStartedAt: null,
        accountsAssignedAt: pushCreatedIt ? null : sql`now()`,
        attempts: 0,
        lastError: null,
      })
      .where(eq(bidmanagerCustomers.userId, input.userId));
    await tx.insert(auditLog).values({
      actorUserId: input.staffUserId,
      action: "bidmanager.link",
      entityType: "user",
      entityId: input.userId,
      after: { externalId: remote.id, code: remote.code, unconfirmedCreate: pushCreatedIt },
    });
  });
}

/**
 * Staff checked BidManager and the unconfirmed create made no customer there: the next push
 * creates one.
 */
export async function retryBiddingCreate(
  db: Db,
  input: { userId: string; staffUserId: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    const cleared = await tx
      .update(bidmanagerCustomers)
      .set({ createStartedAt: null, attempts: 0, lastError: null, nextAttemptAt: sql`now()` })
      .where(
        sql`${bidmanagerCustomers.userId} = ${input.userId}
            and ${bidmanagerCustomers.externalId} is null
            and ${bidmanagerCustomers.createStartedAt} is not null`,
      )
      .returning({ userId: bidmanagerCustomers.userId });
    if (cleared.length === 0) throw new BiddingLinkError("BM_NO_CREATE_PENDING");
    await tx.insert(auditLog).values({
      actorUserId: input.staffUserId,
      action: "bidmanager.retry_create",
      entityType: "user",
      entityId: input.userId,
    });
  });
}
