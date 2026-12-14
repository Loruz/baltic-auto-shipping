import { describe, expect, it } from "vitest";
import { activeLotsCountFor } from "./deposit-price.ts";
import { limitFor } from "./ledger.ts";
import { PAYMENT_PROVIDERS } from "./index.ts";
import { depositIdOfFakeSession } from "./fake.ts";

it("lists the payment providers selectable by PAYMENT_PROVIDER", () => {
  expect(PAYMENT_PROVIDERS).toEqual(["stripe", "fake"]);
});

describe("limitFor (plan §4.3 revoke amount)", () => {
  const standard = { amountEurCents: 96_900, grantsLimitUsdCents: 1_000_000 };

  it("uses the deposit's own ratio", () => {
    expect(limitFor(96_900, standard)).toBe(1_000_000);
    expect(limitFor(9_690, standard)).toBe(100_000);
  });

  it("rounds up to the next cent", () => {
    // 1 euro cent of €969 → $10,000 is 10.31… US cents.
    expect(limitFor(1, standard)).toBe(11);
  });
});

describe("activeLotsCountFor (plan §4.3 cars at once)", () => {
  const presets = [
    { limitUsdCents: 500_000, activeLotsCountLimit: 2 },
    { limitUsdCents: 1_000_000, activeLotsCountLimit: 5 },
    { limitUsdCents: 2_500_000, activeLotsCountLimit: 10 },
  ];

  it("takes the largest preset at or below the limit", () => {
    expect(activeLotsCountFor(1_000_000, presets, null, null)).toBe(5);
    expect(activeLotsCountFor(1_750_000, presets, null, null)).toBe(5);
    expect(activeLotsCountFor(9_000_000, presets, null, null)).toBe(10);
  });

  it("falls back to the site default below every preset, and a staff override wins", () => {
    expect(activeLotsCountFor(200_000, presets, null, 1)).toBe(1);
    expect(activeLotsCountFor(200_000, presets, null, null)).toBeNull();
    expect(activeLotsCountFor(2_500_000, presets, 25, null)).toBe(25);
  });
});

it("reads the deposit ID from a fake session ID", () => {
  expect(depositIdOfFakeSession("cs_fake_42_0123456789ab")).toBe(42);
  expect(depositIdOfFakeSession("cs_test_42")).toBeNull();
});
