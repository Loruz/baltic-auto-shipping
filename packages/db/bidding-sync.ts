/**
 * Marks a customer's BidManager state as changed (plan §4.4 "Wanted state"). Call it in the same
 * transaction as the change: a limit entry, a refund reservation, a won car found, settled or
 * closed, a suspension or an override. The `bidmanager.push` job then sends the new state.
 * It lives here, not in @bas/bidmanager, so billing and customers can call it without depending on
 * the BidManager package.
 */
import { sql } from "drizzle-orm";
import type { Db, Tx } from "./client.ts";
import { bidmanagerCustomers } from "./schema.ts";

/** Returns the new `wanted_version`, which already includes the caller's change. */
export async function requestBiddingSync(tx: Db | Tx, userId: string): Promise<number> {
  const [row] = await tx
    .insert(bidmanagerCustomers)
    .values({ userId })
    .onConflictDoUpdate({
      target: bidmanagerCustomers.userId,
      set: {
        wantedVersion: sql`${bidmanagerCustomers.wantedVersion} + 1`,
        nextAttemptAt: sql`now()`,
        updatedAt: sql`now()`,
      },
    })
    .returning({ wantedVersion: bidmanagerCustomers.wantedVersion });
  return row!.wantedVersion;
}
