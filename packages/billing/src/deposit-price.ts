/**
 * The price of a deposit (plan §4.3 "Price of a deposit", C2, C3). Pure, so the plans page, the
 * checkout and the tests share one calculation:
 *   limit (USD) → deposit in USD (percentage) → EUR at the ECB rate plus the broker's margin.
 */
import type { Settings } from "@bas/db/settings";
import { addPercent, scaleCents } from "@bas/pricing";

/** The settings the price depends on, as read by `readSettings`. */
export const DEPOSIT_SETTING_KEYS = [
  "deposit.percent",
  "deposit.fx_margin_percent",
  "deposit.custom_min_usd",
  "deposit.custom_max_usd",
  "deposit.custom_step_usd",
] as const;
export type DepositSettings = Settings<(typeof DEPOSIT_SETTING_KEYS)[number]>;

/** Per-customer overrides staff set for dealers (customer_profiles). Null = the setting applies. */
export interface DepositOverrides {
  depositPercentOverride: string | null;
  maxLimitUsdCentsOverride: number | null;
}

/** Everything that decides one customer's deposit price and allowed limits. */
export interface DepositTerms {
  /** Deposit as a percentage of the limit: "10". */
  percent: string;
  /** Margin over the ECB rate: "2". */
  fxMarginPercent: string;
  minUsdCents: number;
  maxUsdCents: number;
  stepUsdCents: number;
}

const DOLLAR = 100;

export function depositTerms(
  settings: DepositSettings,
  overrides: DepositOverrides | null = null,
): DepositTerms {
  return {
    percent: overrides?.depositPercentOverride ?? String(settings["deposit.percent"]),
    fxMarginPercent: String(settings["deposit.fx_margin_percent"]),
    minUsdCents: settings["deposit.custom_min_usd"] * DOLLAR,
    maxUsdCents: overrides?.maxLimitUsdCentsOverride ?? settings["deposit.custom_max_usd"] * DOLLAR,
    stepUsdCents: settings["deposit.custom_step_usd"] * DOLLAR,
  };
}

export type LimitProblem = "LIMIT_BELOW_MINIMUM" | "LIMIT_ABOVE_MAXIMUM" | "LIMIT_NOT_A_STEP";

/**
 * Checks an amount of limit to buy, for a first deposit or a top-up. A custom amount (and a custom
 * top-up) follows the minimum and the step; a preset is the broker's own amount and skips them.
 * Either way the new total must stay within the maximum.
 */
export function checkLimitAmount(
  addUsdCents: number,
  currentLimitUsdCents: number,
  terms: DepositTerms,
  { preset = false } = {},
): LimitProblem | null {
  if (!Number.isSafeInteger(addUsdCents) || addUsdCents <= 0) return "LIMIT_BELOW_MINIMUM";
  if (!preset && addUsdCents < terms.minUsdCents) return "LIMIT_BELOW_MINIMUM";
  if (!preset && addUsdCents % terms.stepUsdCents !== 0) return "LIMIT_NOT_A_STEP";
  if (currentLimitUsdCents + addUsdCents > terms.maxUsdCents) return "LIMIT_ABOVE_MAXIMUM";
  return null;
}

/** The ECB reference rate the quote uses (fx_rates, fetched daily by `fx.fetch`). */
export interface EcbRate {
  date: string;
  usdToEur: string;
}

export interface DepositQuote {
  limitUsdCents: number;
  depositUsdCents: number;
  ecbRate: string;
  ecbRateDate: string;
  fxMarginPercent: string;
  /** ecb × (1 + margin / 100), six decimals. */
  appliedRate: string;
  amountEurCents: number;
}

/**
 * Example from the plan: a $10,000 limit at 10 % is $1,000; at ECB 0.95 plus 2 % the rate is
 * 0.969, so the customer pays €969.00. Each step rounds half up.
 */
export function quoteDeposit(
  limitUsdCents: number,
  terms: DepositTerms,
  ecb: EcbRate,
): DepositQuote {
  const depositUsdCents = scaleCents(limitUsdCents, terms.percent, 100);
  const appliedRate = addPercent(ecb.usdToEur, terms.fxMarginPercent);
  return {
    limitUsdCents,
    depositUsdCents,
    ecbRate: ecb.usdToEur,
    ecbRateDate: ecb.date,
    fxMarginPercent: terms.fxMarginPercent,
    appliedRate,
    amountEurCents: scaleCents(depositUsdCents, appliedRate),
  };
}

/** A preset's limit and how many cars it allows at once. */
export interface PresetLimit {
  limitUsdCents: number;
  activeLotsCountLimit: number | null;
}

/**
 * Cars a customer can bid on at once (plan §4.3): their override if staff set one, otherwise the
 * count of the largest preset at or below their limit, otherwise the site default (null = no cap).
 */
export function activeLotsCountFor(
  limitUsdCents: number,
  presets: readonly PresetLimit[],
  override: number | null,
  fallback: number | null,
): number | null {
  if (override !== null) return override;
  const fitting = presets
    .filter((preset) => preset.limitUsdCents <= limitUsdCents)
    .sort((a, b) => b.limitUsdCents - a.limitUsdCents)[0];
  return fitting ? fitting.activeLotsCountLimit : fallback;
}
