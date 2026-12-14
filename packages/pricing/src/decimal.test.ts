import { describe, expect, it } from "vitest";
import { addPercent, invertDecimal, scaleCents } from "./decimal.ts";

describe("addPercent (a margin on an exchange rate)", () => {
  it("adds the percentage and keeps six decimals", () => {
    expect(addPercent("0.95", "2")).toBe("0.969000");
    expect(addPercent("0.950000", "2.00")).toBe("0.969000");
    expect(addPercent("0.923456", "0")).toBe("0.923456");
  });

  it("rounds half up at the last digit", () => {
    // 0.923456 × 1.02 = 0.94192512
    expect(addPercent("0.923456", "2")).toBe("0.941925");
    // 0.5 × 1.025 = 0.5125 → 0.513 at three decimals
    expect(addPercent("0.5", "2.5", 3)).toBe("0.513");
  });
});

it("keeps the existing helpers' rounding", () => {
  expect(scaleCents(10_000, "21.000", 100)).toBe(2_100);
  expect(invertDecimal("1.1561")).toBe("0.864977");
});
