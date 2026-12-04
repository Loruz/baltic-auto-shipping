import { expect, it } from "vitest";
import { formatMoney, parseMoneyInput } from "./money";

it("formats whole amounts without cents and keeps cents when present", () => {
  expect(formatMoney(135_000, "EUR", "en")).toBe("€1,350");
  expect(formatMoney(1_000_000, "USD", "en")).toBe("$10,000");
  expect(formatMoney(123_456, "EUR", "en")).toBe("€1,234.56");
  expect(formatMoney(135_000, "EUR", "lt").replace(/\s/g, " ")).toBe("1 350 €");
});

it("reads typed amounts as cents and refuses anything unclear", () => {
  expect(parseMoneyInput("1350")).toBe(135_000);
  expect(parseMoneyInput(" 1 350,5 € ")).toBe(135_050);
  expect(parseMoneyInput("$99.99")).toBe(9_999);
  for (const bad of ["", "0", "-5", "1,350.00", "12.345", "abc"]) {
    expect(parseMoneyInput(bad)).toBeNull();
  }
});
