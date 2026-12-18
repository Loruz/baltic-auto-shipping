import { describe, expect, it } from "vitest";
import { TEMPLATES } from "./index.ts";
import { renderMessage } from "./templates.ts";

const ctx = { siteUrl: "https://bas.example", customer: { name: "Rūta K", email: "ruta@x.lt" } };

const SAMPLE = {
  depositId: 7,
  amountEurCents: 96_900,
  limitUsdCents: 1_000_000,
  wonCarId: 3,
  title: "2019 Toyota Camry",
  provider: "COPART",
  lotNumber: "12345678",
  bidUsdCents: 450_000,
  dueAt: "2026-12-20T00:00:00.000Z",
  lotSource: "copart",
  availableUsdCents: 550_000,
  auction: "Manheim",
  note: "Dealer",
  requestId: 1,
  userId: "u1",
  alert: "refund_failed",
};

describe("renderMessage", () => {
  it("renders every template in both languages", () => {
    for (const template of TEMPLATES) {
      for (const locale of ["lt", "en"]) {
        const message = renderMessage(template, { ...SAMPLE, locale }, ctx);
        expect(message.subject.length).toBeGreaterThan(0);
        expect(message.text).not.toMatch(/undefined|\[object Object\]|NaN/);
      }
    }
  });

  it("writes the customer's email in their language", () => {
    const lt = renderMessage("customer.deposit_succeeded", { ...SAMPLE, locale: "lt" }, ctx);
    const en = renderMessage("customer.deposit_succeeded", { ...SAMPLE, locale: "en" }, ctx);
    expect(lt.subject).toContain("Užstatas gautas");
    expect(lt.text).toContain("https://bas.example/lt/account");
    expect(en.subject).toContain("Deposit received");
    expect(en.text).toContain("€969");
    expect(en.text).toContain("$10,000");
  });

  it("links a won car to our lot page only when the lot is in the catalogue", () => {
    const listed = renderMessage("customer.car_won", { ...SAMPLE, locale: "en" }, ctx);
    expect(listed.text).toContain("https://bas.example/en/lot/copart/12345678");
    const other = renderMessage(
      "customer.car_won",
      { ...SAMPLE, lotSource: null, locale: "en" },
      ctx,
    );
    expect(other.text).not.toContain("/lot/");
    expect(other.text).toContain("20 Dec 2026");
  });

  it("tells the broker who won, the due date and the limit left", () => {
    const { subject, text } = renderMessage("broker.car_won", SAMPLE, ctx);
    expect(subject).toBe("[BAS] Car won: 2019 Toyota Camry (COPART #12345678)");
    expect(text).toContain("Rūta K <ruta@x.lt> — https://bas.example/admin/customers/u1");
    expect(text).toContain("Available limit after the win: $5,500");
    expect(text).toContain("Invoice due: 20 Dec 2026");
  });

  it("lists an alert's details, with amounts formatted", () => {
    const { subject, text } = renderMessage(
      "broker.alert",
      { alert: "unmatched_bank_transfer", customerId: "cus_1", amountEurCents: 12_345 },
      ctx,
    );
    expect(subject).toBe("[BAS] Alert: Unmatched bank transfer");
    expect(text).toContain("customerId: cus_1");
    expect(text).toContain("amountEurCents: €123.45");
  });

  it("never puts a BidManager code in the bidding-ready email", () => {
    const { text } = renderMessage("customer.bidding_ready", { code: "SECRET", locale: "en" }, ctx);
    expect(text).not.toContain("SECRET");
  });

  it("refuses a template it doesn't know", () => {
    expect(() => renderMessage("customer.nope", {}, ctx)).toThrow(/Unknown template/);
  });
});
