import { expect, it } from "vitest";
import { formatMoney } from "./money";

it("formats whole amounts without cents and keeps cents when present", () => {
  expect(formatMoney(135_000, "EUR", "en")).toBe("€1,350");
  expect(formatMoney(1_000_000, "USD", "en")).toBe("$10,000");
  expect(formatMoney(123_456, "EUR", "en")).toBe("€1,234.56");
  expect(formatMoney(135_000, "EUR", "lt").replace(/\s/g, " ")).toBe("1 350 €");
});
