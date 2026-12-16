/**
 * Suspend and unsuspend (plan §4.6): support switches a customer off in BidManager, for an overdue
 * car or a chargeback. The push job sends `active = false` (§4.4).
 */
import type { Db } from "@bas/db";
import { requestBiddingSync } from "@bas/db/bidding-sync";
import { auditLog, customerProfiles } from "@bas/db/schema";
import { eq, sql } from "drizzle-orm";

export class SuspendError extends Error {
  constructor(readonly code: "REASON_REQUIRED" | "CUSTOMER_NOT_FOUND") {
    super(code);
    this.name = "SuspendError";
  }
}

export async function setSuspended(
  db: Db,
  input: { userId: string; suspended: boolean; reason?: string; staffUserId: string },
): Promise<void> {
  const reason = input.reason?.trim() ?? "";
  if (input.suspended && !reason) throw new SuspendError("REASON_REQUIRED");
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select({ suspendedAt: customerProfiles.suspendedAt })
      .from(customerProfiles)
      .where(eq(customerProfiles.userId, input.userId))
      .for("update");
    if (!before) throw new SuspendError("CUSTOMER_NOT_FOUND");
    if ((before.suspendedAt !== null) === input.suspended) return;
    await tx
      .update(customerProfiles)
      .set({
        suspendedAt: input.suspended ? sql`now()` : null,
        suspendedReason: input.suspended ? reason : null,
        updatedAt: sql`now()`,
      })
      .where(eq(customerProfiles.userId, input.userId));
    await requestBiddingSync(tx, input.userId);
    await tx.insert(auditLog).values({
      actorUserId: input.staffUserId,
      action: input.suspended ? "customer.suspend" : "customer.unsuspend",
      entityType: "customer",
      entityId: input.userId,
      after: input.suspended ? { reason } : {},
    });
  });
}
