/**
 * The `bidmanager.push` job (plan §4.4): sends each changed customer's wanted state to BidManager
 * and records the version BidManager confirmed. A page never shows the account as ready on our own
 * data alone; it waits for `pushed_version > 0` with an external ID.
 */
import type { Db, Tx } from "@bas/db";
import { bidmanagerCustomers, customerProfiles, user } from "@bas/db/schema";
import { readSettings } from "@bas/db/settings";
import { queueCustomerMessage } from "@bas/notifications";
import { and, asc, eq, lt, lte, sql } from "drizzle-orm";
import { isUsAccount } from "./access.ts";
import type { BiddingProvider, BmCustomer } from "./types.ts";
import { wantedState, type WantedState } from "./wanted.ts";

/** Waits after the 1st, 2nd and later failures: 30 s, 2 min, then every 10 min. */
export const PUSH_BACKOFF_MS = [30_000, 120_000, 600_000] as const;

export const backoffAfter = (attempts: number) =>
  PUSH_BACKOFF_MS[Math.min(attempts, PUSH_BACKOFF_MS.length) - 1] ?? PUSH_BACKOFF_MS[0];

export interface PushResult {
  pushed: number;
  failed: { userId: string; error: string }[];
}

/**
 * Pushes every customer whose wanted state is ahead of what BidManager confirmed. "Due" uses the
 * database clock, the same clock that sets `next_attempt_at`: the app's clock can be behind it
 * (or cut to milliseconds), which would skip a change made a moment ago.
 */
export async function pushBiddingAccounts(
  db: Db,
  provider: BiddingProvider,
  { limit = 50 } = {},
): Promise<PushResult> {
  const due = await db
    .select({ userId: bidmanagerCustomers.userId })
    .from(bidmanagerCustomers)
    .where(
      and(
        lt(bidmanagerCustomers.pushedVersion, bidmanagerCustomers.wantedVersion),
        lte(bidmanagerCustomers.nextAttemptAt, sql`now()`),
      ),
    )
    .orderBy(asc(bidmanagerCustomers.nextAttemptAt))
    .limit(limit);

  const result: PushResult = { pushed: 0, failed: [] };
  for (const { userId } of due) {
    try {
      if (await pushOne(db, provider, userId)) result.pushed += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await recordFailure(db, userId, message);
      result.failed.push({ userId, error: message });
    }
  }
  return result;
}

/**
 * One customer, under a row lock so two runs never create the same customer twice. Returns false
 * when another run holds the row. Errors roll back and are recorded by the caller.
 */
async function pushOne(db: Db, provider: BiddingProvider, userId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(bidmanagerCustomers)
      .where(eq(bidmanagerCustomers.userId, userId))
      .for("update", { skipLocked: true });
    if (!row || row.pushedVersion >= row.wantedVersion) return false;

    const wanted = await wantedState(tx, userId);
    let externalId = row.externalId;
    let created = false;
    if (!externalId) {
      // Look the customer up even when they should now be inactive: an earlier run may have
      // created them and failed before saving the ID, and that account must be switched off.
      // A customer with no limit and no account yet gets none.
      const customer = await ensureRemoteCustomer(tx, provider, userId, wanted);
      if (customer) {
        externalId = customer.id;
        created = wanted.active;
        await tx
          .update(bidmanagerCustomers)
          .set({ externalId: customer.id, code: customer.code })
          .where(eq(bidmanagerCustomers.userId, userId));
      }
    }
    if (externalId) {
      // The switch and limits go first: if assigning the accounts below fails, a suspension or
      // refund has still reached BidManager.
      await provider.updateCustomer(externalId, {
        active: wanted.active,
        bidLimits: wanted.bidLimits,
      });
    }
    if (externalId && !row.externalId) {
      // Assigned even while switched off: the ID is saved only with its accounts, so a later
      // switch-on (which skips this step) never leaves the customer without them.
      for (const accountId of await accountsToAssign(tx, provider)) {
        await provider.assignAccount(externalId, accountId);
      }
    }

    await tx
      .update(bidmanagerCustomers)
      .set({
        pushedVersion: row.wantedVersion,
        pushedAt: sql`now()`,
        pushedActive: externalId ? wanted.active : null,
        pushedLimits: externalId ? wanted.bidLimits : null,
        lastError: null,
        attempts: 0,
        updatedAt: sql`now()`,
      })
      .where(eq(bidmanagerCustomers.userId, userId));
    // The email links to the account page; the login code never leaves the site (C9).
    if (created) await queueCustomerMessage(tx, userId, "customer.bidding_ready", {});
    return true;
  });
}

/**
 * Finds the customer by email first: an earlier run may have created them and crashed before
 * saving the ID (the API has no search by our own ID). Otherwise creates them, but only when they
 * should be active; returns null when there is nothing to set up.
 */
async function ensureRemoteCustomer(
  tx: Tx,
  provider: BiddingProvider,
  userId: string,
  wanted: WantedState,
): Promise<BmCustomer | null> {
  const [account] = await tx.select({ email: user.email }).from(user).where(eq(user.id, userId));
  if (!account) throw new Error(`No user ${userId}`);
  const existing = await provider.findCustomerByEmail(account.email);
  if (existing) return existing;
  if (!wanted.active) return null;
  const contact = await customerContact(tx, userId);
  return provider.createCustomer({
    ...contact,
    active: wanted.active,
    bidLimits: wanted.bidLimits,
  });
}

/** Name, email, phone and address from the invoice details (shared with BidManager, plan §4.2). */
async function customerContact(tx: Tx, userId: string) {
  const [row] = await tx
    .select({ email: user.email, accountName: user.name, profile: customerProfiles })
    .from(user)
    .innerJoin(customerProfiles, eq(customerProfiles.userId, user.id))
    .where(eq(user.id, userId));
  if (!row) throw new Error(`No customer profile for user ${userId}`);
  const p = row.profile;
  const name =
    p.type === "company"
      ? p.companyName
      : [p.firstName, p.lastName].filter(Boolean).join(" ") || null;
  const cityLine = [p.postcode, p.city].filter(Boolean).join(" ");
  const address = [p.street, cityLine, p.country].filter(Boolean).join(", ");
  return {
    name: name || row.accountName,
    email: row.email,
    phoneNumber: p.phone ?? undefined,
    address: address || undefined,
  };
}

/**
 * Every US account the API key sees, narrowed to the setting's list when it has one. A Canadian
 * account is never assigned, even if it is listed (C12).
 */
async function accountsToAssign(tx: Tx, provider: BiddingProvider): Promise<string[]> {
  const { "bidmanager.account_ids": configured } = await readSettings(tx, [
    "bidmanager.account_ids",
  ]);
  return (await provider.listAccounts())
    .filter(isUsAccount)
    .map((account) => account.id)
    .filter((id) => configured.length === 0 || configured.includes(id));
}

async function recordFailure(db: Db, userId: string, error: string) {
  const [row] = await db
    .select({ attempts: bidmanagerCustomers.attempts })
    .from(bidmanagerCustomers)
    .where(eq(bidmanagerCustomers.userId, userId));
  const attempts = (row?.attempts ?? 0) + 1;
  await db
    .update(bidmanagerCustomers)
    .set({
      attempts,
      lastError: error.slice(0, 1000),
      nextAttemptAt: sql`now() + ${backoffAfter(attempts)} * interval '1 millisecond'`,
      updatedAt: sql`now()`,
    })
    .where(eq(bidmanagerCustomers.userId, userId));
}
