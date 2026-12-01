import { describe, expect, it } from "vitest";
import { buyingPowerFor } from "./ledger.ts";
import { PAYMENT_PROVIDERS } from "./index.ts";
import { depositIdOfFakeSession } from "./fake.ts";

it("lists the payment providers selectable by PAYMENT_PROVIDER", () => {
  expect(PAYMENT_PROVIDERS).toEqual(["stripe", "fake"]);
});

describe("buyingPowerFor (plan §4.5 revoke amount)", () => {
  const basic = { amountEurCents: 135_000, grantsBuyingPowerUsdCents: 1_000_000 };

  it("uses the deposit's own ratio", () => {
    expect(buyingPowerFor(135_000, basic)).toBe(1_000_000);
    expect(buyingPowerFor(13_500, basic)).toBe(100_000);
  });

  it("rounds up to the next cent", () => {
    // 1 euro cent of €1,350 → $10,000 is 7.407… US cents.
    expect(buyingPowerFor(1, basic)).toBe(8);
  });
});

it("reads the deposit ID from a fake session ID", () => {
  expect(depositIdOfFakeSession("cs_fake_42_0123456789ab")).toBe(42);
  expect(depositIdOfFakeSession("cs_test_42")).toBeNull();
});
