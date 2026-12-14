import { describe, expect, it } from "vitest";
import {
  checkLimitAmount,
  depositTerms,
  quoteDeposit,
  type DepositSettings,
} from "./deposit-price.ts";

const settings: DepositSettings = {
  "deposit.percent": 10,
  "deposit.fx_margin_percent": 2,
  "deposit.custom_min_usd": 2000,
  "deposit.custom_max_usd": 100000,
  "deposit.custom_step_usd": 500,
};
const terms = depositTerms(settings);
const ecb = { date: "2026-12-11", usdToEur: "0.950000" };

describe("quoteDeposit (plan §4.3 price of a deposit)", () => {
  it("prices the plan's example: $10,000 at 10 %, ECB 0.95 + 2 % → €969.00", () => {
    expect(quoteDeposit(1_000_000, terms, ecb)).toEqual({
      limitUsdCents: 1_000_000,
      depositUsdCents: 100_000,
      ecbRate: "0.950000",
      ecbRateDate: "2026-12-11",
      fxMarginPercent: "2",
      appliedRate: "0.969000",
      amountEurCents: 96_900,
    });
  });

  it("rounds the rate to six decimals and the euros to whole cents, half up", () => {
    // 0.923456 × 1.02 = 0.94192512 → 0.941925; $250.00 × 0.941925 = €235.48125 → €235.48
    const quote = quoteDeposit(250_000, terms, { date: "2026-12-11", usdToEur: "0.923456" });
    expect(quote).toMatchObject({ appliedRate: "0.941925", amountEurCents: 23_548 });
  });

  it("uses a dealer's deposit percentage and maximum", () => {
    const dealer = depositTerms(settings, {
      depositPercentOverride: "7.50",
      maxLimitUsdCentsOverride: 25_000_000,
    });
    expect(dealer).toMatchObject({ percent: "7.50", maxUsdCents: 25_000_000 });
    expect(quoteDeposit(1_000_000, dealer, ecb).depositUsdCents).toBe(75_000);
  });
});

describe("checkLimitAmount", () => {
  it("applies the minimum and the step to a custom amount", () => {
    expect(checkLimitAmount(150_000, 0, terms)).toBe("LIMIT_BELOW_MINIMUM");
    expect(checkLimitAmount(225_000, 0, terms)).toBe("LIMIT_NOT_A_STEP");
    expect(checkLimitAmount(250_000, 0, terms)).toBeNull();
  });

  it("lets a preset skip the minimum and the step, but never the maximum", () => {
    expect(checkLimitAmount(123_400, 0, terms, { preset: true })).toBeNull();
    expect(checkLimitAmount(1_000_000, 9_500_000, terms, { preset: true })).toBe(
      "LIMIT_ABOVE_MAXIMUM",
    );
  });

  it("counts a top-up against the maximum together with the current limit", () => {
    expect(checkLimitAmount(500_000, 9_500_000, terms)).toBeNull();
    expect(checkLimitAmount(550_000, 9_500_000, terms)).toBe("LIMIT_ABOVE_MAXIMUM");
  });
});
