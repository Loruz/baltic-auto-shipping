/**
 * What BidManager should have for one customer (plan §4.4 "Wanted state", "Wanted limits"),
 * always computed from the database at push time, so it can never drift from the ledger.
 */
import { limitAndPendingRefunds } from "@bas/billing";
import type { Db, Tx } from "@bas/db";
import { customerProfiles, wonCars } from "@bas/db/schema";
import { readSettings } from "@bas/db/settings";
import { and, eq, sql } from "drizzle-orm";
import type { BmBidLimits } from "./types.ts";

/** The customer's limit and what is taken from it, in USD cents. */
export interface LimitBreakdown {
  /** The limit their paid deposits give (limit_accounts.granted). */
  limitUsdCents: number;
  /** Refunds staff have started but not finished: taken off at once (plan §4.6). */
  pendingRefundsUsdCents: number;
  /**
   * Bids of won cars that still hold the limit (C6). BidManager holds a win itself until its
   * invoice is paid (plan §10 E2); with `limits.subtract_unsettled_wins` on, we hold every win
   * until staff settle it instead.
   */
  unsettledWinsUsdCents: number;
  /** What the customer can still bid with; may be below zero after a revoke. */
  availableUsdCents: number;
  /** The total we send to BidManager: the wins it holds itself are left in. */
  sentUsdCents: number;
}

export async function limitBreakdown(db: Db | Tx, userId: string): Promise<LimitBreakdown> {
  const settings = await readSettings(db, ["limits.subtract_unsettled_wins"]);
  const weHoldWins = settings["limits.subtract_unsettled_wins"];
  // One statement for the limit and the pending refunds, so both come from the same moment.
  const [limits, [wins]] = await Promise.all([
    limitAndPendingRefunds(db, userId),
    db
      .select({ total: sql<string>`coalesce(sum(${wonCars.bidUsdCents}), 0)` })
      .from(wonCars)
      .where(
        and(
          eq(wonCars.userId, userId),
          eq(wonCars.status, "unsettled"),
          weHoldWins ? undefined : eq(wonCars.invoiceOpen, true),
        ),
      ),
  ]);
  const { grantedUsdCents: limitUsdCents, pendingRefundsUsdCents } = limits;
  const unsettledWinsUsdCents = Number(wins?.total ?? 0);
  const availableUsdCents = limitUsdCents - pendingRefundsUsdCents - unsettledWinsUsdCents;
  return {
    limitUsdCents,
    pendingRefundsUsdCents,
    unsettledWinsUsdCents,
    availableUsdCents,
    sentUsdCents: weHoldWins ? availableUsdCents : limitUsdCents - pendingRefundsUsdCents,
  };
}

export interface WantedState {
  /** BidManager's on/off switch for the customer. */
  active: boolean;
  bidLimits: BmBidLimits;
  breakdown: LimitBreakdown;
}

/**
 * The limits BidManager enforces: all open bids and unpaid wins together are capped at the limit
 * we send, in whole dollars (plan §10 E1). Nothing else is limited.
 */
export function bidLimitsFor(sentUsdCents: number): BmBidLimits {
  return {
    perLotAmountLimit: null,
    activeLotsAmountLimit: Math.max(0, Math.floor(sentUsdCents / 100)),
    activeLotsCountLimit: null,
  };
}

/**
 * Switched on only when the customer isn't suspended and has something to bid with. We never rely
 * on a limit of 0 to stop bidding: the API doesn't say whether 0 means "none" or "no limit".
 */
export function isWantedActive(suspended: boolean, availableUsdCents: number): boolean {
  return !suspended && availableUsdCents >= 100;
}

export async function wantedState(db: Db | Tx, userId: string): Promise<WantedState> {
  const [breakdown, [profile]] = await Promise.all([
    limitBreakdown(db, userId),
    db
      .select({ suspendedAt: customerProfiles.suspendedAt })
      .from(customerProfiles)
      .where(eq(customerProfiles.userId, userId)),
  ]);
  return {
    // An unpaid win doesn't switch the customer off: BidManager already holds it, and a switched-off
    // customer can't sign in to see the invoice.
    active: isWantedActive(profile?.suspendedAt != null, breakdown.sentUsdCents),
    bidLimits: bidLimitsFor(breakdown.sentUsdCents),
    breakdown,
  };
}
