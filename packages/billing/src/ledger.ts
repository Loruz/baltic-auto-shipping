/**
 * Buying-power ledger (plan §4.5 "Ledger rules"). Every entry changes the account totals in the
 * same transaction; the totals are a cache of the entries.
 */
import type { Tx } from "@bas/db";
import { buyingPowerAccounts, buyingPowerEntries, type buyingPowerEntryKind } from "@bas/db/schema";
import { eq, sql } from "drizzle-orm";
import type { actorType } from "@bas/db/schema";

export type EntryKind = (typeof buyingPowerEntryKind.enumValues)[number];
export type ActorType = (typeof actorType.enumValues)[number];

export interface LedgerEntry {
  userId: string;
  kind: EntryKind;
  amountUsdCents: number;
  actorType: ActorType;
  actorId?: string | null;
  depositId?: number | null;
  bidId?: number | null;
  reason?: string | null;
  /** Makes the entry safe to repeat: a second post with the same key changes nothing. */
  idempotencyKey?: string | null;
}

/** Column changes per kind. Revoke and adjust_down are capped at the current `granted`. */
const EFFECTS: Record<EntryKind, { granted?: 1 | -1; reserved?: 1 | -1; consumed?: 1 | -1 }> = {
  grant: { granted: 1 },
  adjust_up: { granted: 1 },
  revoke: { granted: -1 },
  adjust_down: { granted: -1 },
  reserve: { reserved: 1 },
  release: { reserved: -1 },
  consume: { reserved: -1, consumed: 1 },
  restore: { consumed: -1 },
};

/**
 * Locks the account, writes the entry and updates the totals. Returns the amount actually posted:
 * 0 when the idempotency key was already used, or when a capped revoke found nothing to take.
 */
export async function postEntry(tx: Tx, entry: LedgerEntry): Promise<number> {
  if (!Number.isSafeInteger(entry.amountUsdCents) || entry.amountUsdCents <= 0) {
    throw new Error(`Ledger amount must be a positive integer, got ${entry.amountUsdCents}`);
  }
  const [account] = await tx
    .select()
    .from(buyingPowerAccounts)
    .where(eq(buyingPowerAccounts.userId, entry.userId))
    .for("update");
  if (!account) throw new Error(`No buying-power account for user ${entry.userId}`);

  const effect = EFFECTS[entry.kind];
  const amount =
    effect.granted === -1
      ? Math.min(entry.amountUsdCents, account.grantedUsdCents)
      : entry.amountUsdCents;
  if (amount === 0) return 0;

  const inserted = await tx
    .insert(buyingPowerEntries)
    .values({ ...entry, amountUsdCents: amount })
    .onConflictDoNothing({ target: buyingPowerEntries.idempotencyKey })
    .returning({ id: buyingPowerEntries.id });
  if (inserted.length === 0) return 0;

  const delta = (sign: 1 | -1 | undefined) => (sign ?? 0) * amount;
  await tx
    .update(buyingPowerAccounts)
    .set({
      grantedUsdCents: sql`${buyingPowerAccounts.grantedUsdCents} + ${delta(effect.granted)}`,
      reservedUsdCents: sql`${buyingPowerAccounts.reservedUsdCents} + ${delta(effect.reserved)}`,
      consumedUsdCents: sql`${buyingPowerAccounts.consumedUsdCents} + ${delta(effect.consumed)}`,
      updatedAt: sql`now()`,
    })
    .where(eq(buyingPowerAccounts.userId, entry.userId));
  return amount;
}

/**
 * USD cents of buying power that X euro cents of a deposit stand for (plan §4.5), rounded up.
 * The ratio comes from the deposit itself, so later plan price changes don't affect it.
 */
export function buyingPowerFor(
  eurCents: number,
  deposit: { amountEurCents: number; grantsBuyingPowerUsdCents: number },
): number {
  const product = BigInt(eurCents) * BigInt(deposit.grantsBuyingPowerUsdCents);
  const divisor = BigInt(deposit.amountEurCents);
  return Number((product + divisor - 1n) / divisor);
}
