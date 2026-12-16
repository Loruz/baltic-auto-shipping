/**
 * Bidding-limit ledger (plan §4.3 "Ledger"). Every entry changes `limit_accounts.granted` in the
 * same transaction; the total is a cache of the entries.
 */
import type { Db, Tx } from "@bas/db";
import { requestBiddingSync } from "@bas/db/bidding-sync";
import { limitAccounts, limitEntries, type actorType, type limitEntryKind } from "@bas/db/schema";
import { eq, sql } from "drizzle-orm";

export type EntryKind = (typeof limitEntryKind.enumValues)[number];
export type ActorType = (typeof actorType.enumValues)[number];

export interface LedgerEntry {
  userId: string;
  kind: EntryKind;
  amountUsdCents: number;
  actorType: ActorType;
  actorId?: string | null;
  depositId?: number | null;
  reason?: string | null;
  /** Makes the entry safe to repeat: a second post with the same key changes nothing. */
  idempotencyKey?: string | null;
}

/** +1 adds to the limit; −1 takes from it, capped at what is there. */
const DIRECTION: Record<EntryKind, 1 | -1> = {
  grant: 1,
  adjust_up: 1,
  revoke: -1,
  adjust_down: -1,
};

/**
 * Locks the account, writes the entry and updates the total. Returns the amount actually posted:
 * 0 when the idempotency key was already used, or when a capped revoke found nothing to take.
 */
export async function postEntry(tx: Tx, entry: LedgerEntry): Promise<number> {
  if (!Number.isSafeInteger(entry.amountUsdCents) || entry.amountUsdCents <= 0) {
    throw new Error(`Ledger amount must be a positive integer, got ${entry.amountUsdCents}`);
  }
  const account = await lockLimitAccount(tx, entry.userId);
  const direction = DIRECTION[entry.kind];
  const amount =
    direction === -1
      ? Math.min(entry.amountUsdCents, account.grantedUsdCents)
      : entry.amountUsdCents;
  if (amount === 0) return 0;

  const inserted = await tx
    .insert(limitEntries)
    .values({ ...entry, amountUsdCents: amount })
    .onConflictDoNothing({ target: limitEntries.idempotencyKey })
    .returning({ id: limitEntries.id });
  if (inserted.length === 0) return 0;

  await tx
    .update(limitAccounts)
    .set({
      grantedUsdCents: sql`${limitAccounts.grantedUsdCents} + ${direction * amount}`,
      updatedAt: sql`now()`,
    })
    .where(eq(limitAccounts.userId, entry.userId));
  // The BidManager limits follow the ledger (C4).
  await requestBiddingSync(tx, entry.userId);
  return amount;
}

/** Locks one customer's limit account; serialises their checkouts and money movements. */
export async function lockLimitAccount(tx: Tx, userId: string) {
  const [account] = await tx
    .select()
    .from(limitAccounts)
    .where(eq(limitAccounts.userId, userId))
    .for("update");
  if (!account) throw new Error(`No limit account for user ${userId}`);
  return account;
}

/** The customer's limit before won cars and pending refunds (`limit_accounts.granted`). */
export async function grantedLimit(db: Db | Tx, userId: string): Promise<number> {
  const [account] = await db
    .select({ granted: limitAccounts.grantedUsdCents })
    .from(limitAccounts)
    .where(eq(limitAccounts.userId, userId));
  if (!account) throw new Error(`No limit account for user ${userId}`);
  return account.granted;
}

/**
 * USD cents of limit that X euro cents of a deposit stand for (plan §4.3 "Revoke amount"), rounded
 * up. The ratio comes from the deposit itself, so later rate changes don't affect it.
 */
export function limitFor(
  eurCents: number,
  deposit: { amountEurCents: number; grantsLimitUsdCents: number },
): number {
  const product = BigInt(eurCents) * BigInt(deposit.grantsLimitUsdCents);
  const divisor = BigInt(deposit.amountEurCents);
  return Number((product + divisor - 1n) / divisor);
}
