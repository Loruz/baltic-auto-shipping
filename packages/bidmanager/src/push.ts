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
import { BidManagerHttpError } from "./http.ts";
import type { BiddingProvider, BmCustomer } from "./types.ts";
import { wantedState } from "./wanted.ts";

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

/** A create started this recently may still be running in another process: leave it alone. */
export const CREATE_IN_FLIGHT_MS = 2 * 60_000;

/** A customer may exist in BidManager that we have no ID for: staff must resolve it by hand. */
export class UnconfirmedCreateError extends Error {
  constructor(startedAt: Date) {
    super(
      `Creating the BidManager customer started at ${startedAt.toISOString()} but its ID was ` +
        "never saved. Check BidManager for this customer, then link it or retry in /admin.",
    );
    this.name = "UnconfirmedCreateError";
  }
}

/**
 * One customer. A new BidManager customer is created outside any transaction, between two
 * committed writes: the "create started" mark, then the ID. BidManager has no unique field to
 * search by (docs/phase-0/bidmanager-api.md, answer 2), so the mark is what stops a retry from
 * creating a second customer. Returns false when another run holds the row.
 */
async function pushOne(db: Db, provider: BiddingProvider, userId: string): Promise<boolean> {
  const step = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        externalId: bidmanagerCustomers.externalId,
        pushedVersion: bidmanagerCustomers.pushedVersion,
        wantedVersion: bidmanagerCustomers.wantedVersion,
        createStartedAt: bidmanagerCustomers.createStartedAt,
        createInFlight: sql<boolean>`${bidmanagerCustomers.createStartedAt} > now() - ${CREATE_IN_FLIGHT_MS} * interval '1 millisecond'`,
      })
      .from(bidmanagerCustomers)
      .where(eq(bidmanagerCustomers.userId, userId))
      .for("update", { skipLocked: true });
    if (!row || row.pushedVersion >= row.wantedVersion) return "skip";
    if (row.externalId) return "update";
    if (row.createStartedAt) {
      if (row.createInFlight) return "skip";
      throw new UnconfirmedCreateError(row.createStartedAt);
    }
    // A customer with no limit and no account yet gets none.
    if (!(await wantedState(tx, userId)).active) return "update";
    await tx
      .update(bidmanagerCustomers)
      .set({ createStartedAt: sql`now()` })
      .where(eq(bidmanagerCustomers.userId, userId));
    return "create";
  });
  if (step === "skip") return false;
  if (step === "create") await createRemoteCustomer(db, provider, userId);
  return updateRemoteCustomer(db, provider, userId);
}

/**
 * POST /customers, then save the ID and code at once. If BidManager refused the request (HTTP 4xx)
 * nothing was created, so the mark is cleared and the next run tries again. After any other failure
 * (a timeout, a 5xx, a crash) the mark stays and the push stops for staff.
 */
async function createRemoteCustomer(db: Db, provider: BiddingProvider, userId: string) {
  const [contact, wanted] = await Promise.all([
    customerContact(db, userId),
    wantedState(db, userId),
  ]);
  let customer: BmCustomer;
  try {
    customer = await provider.createCustomer({
      ...contact,
      active: wanted.active,
      bidLimits: wanted.bidLimits,
    });
  } catch (error) {
    if (error instanceof BidManagerHttpError && error.status >= 400 && error.status < 500) {
      await db
        .update(bidmanagerCustomers)
        .set({ createStartedAt: null })
        .where(eq(bidmanagerCustomers.userId, userId));
    }
    throw error;
  }
  await db
    .update(bidmanagerCustomers)
    .set({ externalId: customer.id, code: customer.code, createStartedAt: null })
    .where(eq(bidmanagerCustomers.userId, userId));
}

/**
 * Sends the wanted switch and limits, assigns the auction accounts once, and records the version
 * BidManager confirmed. Under a row lock; errors roll back and are recorded by the caller.
 */
async function updateRemoteCustomer(
  db: Db,
  provider: BiddingProvider,
  userId: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(bidmanagerCustomers)
      .where(eq(bidmanagerCustomers.userId, userId))
      .for("update", { skipLocked: true });
    if (!row || row.pushedVersion >= row.wantedVersion) return false;

    const wanted = await wantedState(tx, userId);
    const { externalId } = row;
    let assigned = false;
    if (externalId) {
      // The switch and limits go first: if assigning the accounts below fails, a suspension or
      // refund has still reached BidManager.
      await provider.updateCustomer(externalId, {
        active: wanted.active,
        bidLimits: wanted.bidLimits,
      });
      if (!row.accountsAssignedAt) {
        // Assigned even while switched off, so a later switch-on finds them in place.
        for (const accountId of await accountsToAssign(tx, provider)) {
          await provider.assignAccount(externalId, accountId);
        }
        assigned = true;
      }
    }

    await tx
      .update(bidmanagerCustomers)
      .set({
        pushedVersion: row.wantedVersion,
        pushedAt: sql`now()`,
        pushedActive: externalId ? wanted.active : null,
        pushedLimits: externalId ? wanted.bidLimits : null,
        ...(assigned ? { accountsAssignedAt: sql`now()` } : {}),
        lastError: null,
        attempts: 0,
        updatedAt: sql`now()`,
      })
      .where(eq(bidmanagerCustomers.userId, userId));
    // The email links to the account page; the login code never leaves the site (C9).
    if (assigned && wanted.active) {
      await queueCustomerMessage(tx, userId, "customer.bidding_ready", {});
    }
    return true;
  });
}

/** Name, email, phone and address from the invoice details (shared with BidManager, plan §4.2). */
async function customerContact(db: Db | Tx, userId: string) {
  const [row] = await db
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
