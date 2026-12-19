import { describe, expect, it } from "vitest";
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

it("reads the deposit ID from a fake session ID", () => {
  expect(depositIdOfFakeSession("cs_fake_42_0123456789ab")).toBe(42);
  expect(depositIdOfFakeSession("cs_test_42")).toBeNull();
});
