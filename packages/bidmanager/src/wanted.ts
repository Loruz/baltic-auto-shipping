/**
 * What BidManager should have for one customer (plan §4.4 "Wanted state", "Wanted limits"),
 * always computed from the database at push time, so it can never drift from the ledger.
 */
import { activeLotsCountFor, activePresets, limitAndPendingRefunds } from "@bas/billing";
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
  /** Bids of won cars that aren't settled yet (C6). */
  unsettledWinsUsdCents: number;
  /** What the customer can bid with in BidManager; may be below zero after a revoke. */
  availableUsdCents: number;
}

export async function limitBreakdown(db: Db | Tx, userId: string): Promise<LimitBreakdown> {
  // One statement for the limit and the pending refunds, so both come from the same moment.
  const [limits, settings, [wins]] = await Promise.all([
    limitAndPendingRefunds(db, userId),
    readSettings(db, ["limits.subtract_unsettled_wins"]),
    db
      .select({ total: sql<string>`coalesce(sum(${wonCars.bidUsdCents}), 0)` })
      .from(wonCars)
      .where(and(eq(wonCars.userId, userId), eq(wonCars.status, "unsettled"))),
  ]);
  const { grantedUsdCents: limitUsdCents, pendingRefundsUsdCents: refundsUsdCents } = limits;
  const unsettledWinsUsdCents = settings["limits.subtract_unsettled_wins"]
    ? Number(wins?.total ?? 0)
    : 0;
  return {
    limitUsdCents,
    pendingRefundsUsdCents: refundsUsdCents,
    unsettledWinsUsdCents,
    availableUsdCents: limitUsdCents - refundsUsdCents - unsettledWinsUsdCents,
  };
}

export interface WantedState {
  /** BidManager's on/off switch for the customer. */
  active: boolean;
  bidLimits: BmBidLimits;
  breakdown: LimitBreakdown;
  activeLotsCount: number | null;
}

/**
 * The limits BidManager enforces: one lot and all open bids together are both capped at the
 * available limit, in whole dollars (plan §10 E1); the count is left out when there is no cap.
 */
export function bidLimitsFor(
  availableUsdCents: number,
  activeLotsCount: number | null,
): BmBidLimits {
  const dollars = Math.max(0, Math.floor(availableUsdCents / 100));
  return {
    perLotAmountLimit: dollars,
    activeLotsAmountLimit: dollars,
    ...(activeLotsCount === null ? {} : { activeLotsCountLimit: activeLotsCount }),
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
  const [breakdown, presets, settings, [profile]] = await Promise.all([
    limitBreakdown(db, userId),
    activePresets(db),
    readSettings(db, ["limits.default_active_lots_count"]),
    db
      .select({
        suspendedAt: customerProfiles.suspendedAt,
        override: customerProfiles.activeLotsCountOverride,
      })
      .from(customerProfiles)
      .where(eq(customerProfiles.userId, userId)),
  ]);
  const activeLotsCount = activeLotsCountFor(
    breakdown.limitUsdCents,
    presets,
    profile?.override ?? null,
    settings["limits.default_active_lots_count"],
  );
  return {
    active: isWantedActive(profile?.suspendedAt != null, breakdown.availableUsdCents),
    bidLimits: bidLimitsFor(breakdown.availableUsdCents, activeLotsCount),
    breakdown,
    activeLotsCount,
  };
}
