/**
 * Read models for the customer pages (plans, get bidding access, account) and /admin.
 * They only read; every change goes through deposits.ts.
 */
import type { Db, Tx } from "@bas/db";
import { customerProfiles, deposits, plans } from "@bas/db/schema";
import { readSettings } from "@bas/db/settings";
import { latestFxRate } from "@bas/pricing/server";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  activeLotsCountFor,
  DEPOSIT_SETTING_KEYS,
  depositTerms,
  quoteDeposit,
  type DepositQuote,
  type DepositTerms,
  type EcbRate,
  type PresetLimit,
} from "./deposit-price.ts";
import { remainingEurCents, termsForCustomer } from "./deposits.ts";
import { grantedLimit } from "./ledger.ts";
import type { PaymentMethod } from "./types.ts";

export interface Preset extends PresetLimit {
  planId: number;
  code: string;
  name: string;
}

/** The active public presets, smallest limit first. */
export async function activePresets(db: Db | Tx): Promise<Preset[]> {
  return db
    .select({
      planId: plans.id,
      code: plans.code,
      name: plans.name,
      limitUsdCents: plans.limitUsdCents,
      activeLotsCountLimit: plans.activeLotsCountLimit,
    })
    .from(plans)
    .where(and(eq(plans.isActive, true), eq(plans.isPublic, true)))
    .orderBy(asc(plans.sortOrder), asc(plans.limitUsdCents));
}

export interface DepositOffer {
  presets: (Preset & { quote: DepositQuote | null })[];
  /** The visitor's terms: the site settings, with their dealer overrides when signed in. */
  terms: DepositTerms;
  /** Today's ECB rate; null until the worker has fetched one (no price can be shown then). */
  ecb: EcbRate | null;
  /** Their limit now, so a page can offer a top-up within the maximum. 0 when signed out. */
  currentLimitUsdCents: number;
  /** Cars at once when no preset fits (site setting); null = no cap. */
  defaultActiveLotsCount: number | null;
}

/** Everything the plans page and the deposit step show, priced at today's rate. */
export async function depositOffer(db: Db, userId: string | null): Promise<DepositOffer> {
  const [presets, fx, settings] = await Promise.all([
    activePresets(db),
    latestFxRate(db),
    readSettings(db, [...DEPOSIT_SETTING_KEYS, "limits.default_active_lots_count"]),
  ]);
  const terms = userId ? await termsForCustomer(db, userId) : depositTerms(settings);
  const ecb = fx ? { date: fx.date, usdToEur: fx.usdToEur } : null;
  return {
    presets: presets.map((preset) => ({
      ...preset,
      quote: ecb ? quoteDeposit(preset.limitUsdCents, terms, ecb) : null,
    })),
    terms,
    ecb,
    currentLimitUsdCents: userId ? await grantedLimit(db, userId) : 0,
    defaultActiveLotsCount: settings["limits.default_active_lots_count"],
  };
}

export interface DepositSummary {
  id: number;
  status: (typeof deposits.$inferSelect)["status"];
  /** The preset's name, or null for a custom amount or a manual payment. */
  planName: string | null;
  grantsLimitUsdCents: number;
  amountEurCents: number;
  appliedRate: string | null;
  paymentMethod: PaymentMethod | null;
  /** What is left of a paid deposit after refunds and forfeits; 0 otherwise. */
  remainingEurCents: number;
  createdAt: Date;
  succeededAt: Date | null;
  checkoutSessionId: string | null;
}

export interface LimitSummary {
  /** The customer's bidding limit (sum of paid deposits, minus refunds and forfeits). */
  limitUsdCents: number;
  /** Cars they can bid on at once; null = no cap. */
  activeLotsCount: number | null;
  /** Newest first; abandoned checkouts are left out. */
  deposits: DepositSummary[];
  /** A bank transfer the customer still has to make. */
  awaitingTransfer: DepositSummary | null;
}

export async function limitSummary(db: Db, userId: string): Promise<LimitSummary> {
  const [limitUsdCents, presets, settings, [profile], rows] = await Promise.all([
    grantedLimit(db, userId),
    activePresets(db),
    readSettings(db, ["limits.default_active_lots_count"]),
    db
      .select({ override: customerProfiles.activeLotsCountOverride })
      .from(customerProfiles)
      .where(eq(customerProfiles.userId, userId)),
    db
      .select({ deposit: deposits, planName: plans.name })
      .from(deposits)
      .leftJoin(plans, eq(plans.id, deposits.planId))
      .where(
        and(
          eq(deposits.userId, userId),
          // A replaced or abandoned checkout never took money; the customer doesn't need to see it.
          sql`${deposits.status} <> 'canceled'`,
        ),
      )
      .orderBy(desc(deposits.createdAt), desc(deposits.id)),
  ]);

  const depositList: DepositSummary[] = [];
  for (const { deposit, planName } of rows) {
    depositList.push({
      ...toDepositSummary(deposit, planName),
      remainingEurCents:
        deposit.status === "succeeded" ? await remainingEurCents(db, deposit.id) : 0,
    });
  }
  return {
    limitUsdCents,
    activeLotsCount: activeLotsCountFor(
      limitUsdCents,
      presets,
      profile?.override ?? null,
      settings["limits.default_active_lots_count"],
    ),
    deposits: depositList,
    awaitingTransfer:
      depositList.find((d) => d.status === "pending" && d.paymentMethod === "bank_transfer") ??
      null,
  };
}

function toDepositSummary(
  deposit: typeof deposits.$inferSelect,
  planName: string | null,
): DepositSummary {
  return {
    id: deposit.id,
    status: deposit.status,
    planName,
    grantsLimitUsdCents: deposit.grantsLimitUsdCents,
    amountEurCents: deposit.amountEurCents,
    appliedRate: deposit.appliedRate,
    paymentMethod: deposit.paymentMethod,
    remainingEurCents: 0,
    createdAt: deposit.createdAt,
    succeededAt: deposit.succeededAt,
    checkoutSessionId: deposit.stripeCheckoutSessionId,
  };
}

/** The deposit behind a checkout session, only if it belongs to this user (checkout pages). */
export async function depositForCheckout(db: Db, sessionId: string, userId: string) {
  const [row] = await db
    .select({ deposit: deposits, planName: plans.name })
    .from(deposits)
    .leftJoin(plans, eq(plans.id, deposits.planId))
    .where(and(eq(deposits.stripeCheckoutSessionId, sessionId), eq(deposits.userId, userId)));
  return row ? toDepositSummary(row.deposit, row.planName) : null;
}
