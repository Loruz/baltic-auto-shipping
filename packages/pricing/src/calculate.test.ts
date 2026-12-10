/**
 * The calculator against a small card whose totals are worked out by hand in the comments.
 * Real broker invoices (plan §7.1, M5) replace these cases once the broker sends them (D4).
 */
import { describe, expect, it } from "vitest";
import {
  calculateLandedCost,
  maxBidForTarget,
  rateCardForLot,
  routeOptions,
  type LandedCostInput,
} from "./calculate.ts";
import { invertDecimal, scaleCents } from "./decimal.ts";
import type { FixedFee, FxRate, RateCard } from "./types.ts";

const NJ = 1;
const SAV = 2;
const KLJ = 3;
const usd = (dollars: number) => dollars * 100;

const fee = (overrides: Partial<FixedFee> & Pick<FixedFee, "code" | "currency">): FixedFee => ({
  label: overrides.code,
  amountCents: null,
  percent: null,
  vatRate: null,
  vehicleType: null,
  isOptional: false,
  inVatBase: false,
  ...overrides,
});

const card: RateCard = {
  id: 9,
  name: "Test card",
  ports: [
    { id: NJ, code: "US-NJ", name: "Newark", country: "US", kind: "us_export", isActive: true },
    { id: SAV, code: "US-SAV", name: "Savannah", country: "US", kind: "us_export", isActive: true },
    { id: KLJ, code: "LT-KLJ", name: "Klaipėda", country: "LT", kind: "eu_import", isActive: true },
    { id: 4, code: "US-OLD", name: "Closed", country: "US", kind: "us_export", isActive: false },
  ],
  feeBands: [
    {
      source: "copart",
      feeCode: "buyer_fee",
      priceFromCents: 0,
      priceToCents: usd(1000),
      flatUsdCents: usd(100),
      percent: null,
    },
    {
      source: "copart",
      feeCode: "buyer_fee",
      priceFromCents: usd(1000),
      priceToCents: null,
      flatUsdCents: null,
      percent: "10",
    },
    {
      source: "copart",
      feeCode: "gate_fee",
      priceFromCents: 0,
      priceToCents: null,
      flatUsdCents: usd(79),
      percent: null,
    },
    {
      source: "iaai",
      feeCode: "buyer_fee",
      priceFromCents: 0,
      priceToCents: null,
      flatUsdCents: usd(200),
      percent: "5.000",
    },
  ],
  towing: [
    { yardId: null, state: "TX", portId: NJ, vehicleType: "car", priceUsdCents: usd(500) },
    { yardId: null, state: "TX", portId: SAV, vehicleType: "car", priceUsdCents: usd(300) },
    { yardId: 7, state: null, portId: NJ, vehicleType: "car", priceUsdCents: usd(100) },
    { yardId: null, state: "TX", portId: NJ, vehicleType: "truck", priceUsdCents: usd(600) },
    { yardId: null, state: "TX", portId: 4, vehicleType: "car", priceUsdCents: usd(1) },
  ],
  ocean: [
    {
      fromPortId: NJ,
      toPortId: KLJ,
      vehicleType: "car",
      method: "container",
      priceUsdCents: usd(1000),
      transitDaysMin: null,
      transitDaysMax: null,
    },
    {
      fromPortId: SAV,
      toPortId: KLJ,
      vehicleType: "car",
      method: "container",
      priceUsdCents: usd(1300),
      transitDaysMin: null,
      transitDaysMax: null,
    },
    {
      fromPortId: SAV,
      toPortId: KLJ,
      vehicleType: "car",
      method: "roro",
      priceUsdCents: usd(1),
      transitDaysMin: null,
      transitDaysMax: null,
    },
    {
      fromPortId: NJ,
      toPortId: KLJ,
      vehicleType: "truck",
      method: "container",
      priceUsdCents: usd(1500),
      transitDaysMin: null,
      transitDaysMax: null,
    },
  ],
  fixedFees: [
    fee({ code: "broker_fee", currency: "EUR", amountCents: 45_000, vatRate: "21.00" }),
    fee({
      code: "customs_agent",
      currency: "EUR",
      amountCents: 15_000,
      vatRate: "21.00",
      inVatBase: true,
    }),
    fee({ code: "unloading", currency: "EUR", amountCents: 12_000, inVatBase: true }),
    fee({
      code: "unloading",
      currency: "EUR",
      amountCents: 20_000,
      inVatBase: true,
      vehicleType: "truck",
    }),
    fee({ code: "ev_surcharge", currency: "USD", amountCents: usd(200) }),
    fee({ code: "doc_courier", currency: "USD", amountCents: usd(20), isOptional: true }),
  ],
  taxes: [
    { code: "customs_duty", ratePercent: "10", basis: "CIF", notes: null },
    { code: "import_vat", ratePercent: "21.000", basis: "CIF + duty + fees", notes: null },
  ],
};
const fx: FxRate = { date: "2026-12-08", usdToEur: "0.9" };

const texasCar: LandedCostInput = {
  source: "copart",
  bidUsdCents: usd(5000),
  yardId: null,
  yardState: "TX",
  vehicleType: "car",
};
const amounts = (input: LandedCostInput, rateCard = card) =>
  Object.fromEntries(
    calculateLandedCost(input, rateCard, fx).lines.map((l) => [
      `${l.kind}${l.code ? `:${l.code}` : ""}`,
      l.eurCents,
    ]),
  );
const total = (input: LandedCostInput, rateCard = card) =>
  calculateLandedCost(input, rateCard, fx).totalEurCents;

describe("calculateLandedCost", () => {
  it("adds every line of a Copart car from Texas", () => {
    const result = calculateLandedCost(texasCar, card, fx);
    // CIF: (5000 + 500 buyer fee + 79 gate + 500 towing to NJ + 1000 ocean) × 0.9 = €6 371.10
    // duty 10 % = 637.11; VAT base 6 371.10 + 637.11 + 150 agent + 120 unloading = 7 278.21
    // VAT 21 % = 1 528.4241 → 1 528.42; fees 450 + 94.50 + 150 + 31.50 + 120
    expect(amounts(texasCar)).toEqual({
      hammer: 450_000,
      "auction_fee:buyer_fee": 45_000,
      "auction_fee:gate_fee": 7_110,
      towing: 45_000,
      ocean: 90_000,
      customs_duty: 63_711,
      import_vat: 152_842,
      "fee:broker_fee": 45_000,
      "fee_vat:broker_fee": 9_450,
      "fee:customs_agent": 15_000,
      "fee_vat:customs_agent": 3_150,
      "fee:unloading": 12_000,
    });
    expect(result.totalEurCents).toBe(938_263);
    expect(result.exportPort?.code).toBe("US-NJ");
    expect(result.destination?.code).toBe("LT-KLJ");
    expect(result.extras).toMatchObject([{ kind: "fee", code: "doc_courier", eurCents: 1_800 }]);
    expect(result.lines.find((l) => l.kind === "import_vat")?.percent).toBe("21.000");
  });

  it("charges IAAI's flat-plus-percent fee and not Copart's gate fee", () => {
    const fees = amounts({ ...texasCar, source: "iaai", bidUsdCents: usd(1000) });
    expect(fees["auction_fee:buyer_fee"]).toBe(scaleCents(usd(200) + usd(50), "0.9"));
    expect(fees).not.toHaveProperty("auction_fee:gate_fee");
  });

  it("uses the band that starts at the bid, not the one that ends there", () => {
    const buyerFee = (dollars: number) =>
      amounts({ ...texasCar, bidUsdCents: usd(dollars) })["auction_fee:buyer_fee"];
    expect(buyerFee(0)).toBe(9_000); // $100 flat
    expect(buyerFee(999)).toBe(9_000);
    expect(buyerFee(1000)).toBe(9_000); // 10 % of $1 000
    expect(buyerFee(1001)).toBe(9_009);
  });

  it("prices a fee as on request when no band holds the bid", () => {
    const capped: RateCard = {
      ...card,
      feeBands: [
        ...card.feeBands,
        {
          source: "copart",
          feeCode: "late_fee",
          priceFromCents: 0,
          priceToCents: usd(1000),
          flatUsdCents: usd(10),
          percent: null,
        },
      ],
    };
    expect(amounts({ ...texasCar, bidUsdCents: usd(999) }, capped)["auction_fee:late_fee"]).toBe(
      900,
    );
    const result = calculateLandedCost(texasCar, capped, fx);
    expect(result.lines.find((l) => l.code === "late_fee")?.amountCents).toBeNull();
    expect(result.totalEurCents).toBeNull();
  });

  it("picks the cheapest complete route and skips inactive ports", () => {
    expect(routeOptions(card, texasCar).map((r) => r.exportPort.code)).toEqual(["US-NJ", "US-SAV"]);
    // A yard's own rate wins over its state's: $100 to NJ.
    expect(amounts({ ...texasCar, yardId: 7 }).towing).toBe(9_000);
  });

  it("follows the customer's export port even when it costs more", () => {
    const result = calculateLandedCost({ ...texasCar, exportPortId: SAV }, card, fx);
    expect(result.exportPort?.code).toBe("US-SAV");
    expect(amounts({ ...texasCar, exportPortId: SAV })).toMatchObject({
      towing: 27_000,
      ocean: 117_000,
    });
  });

  it("gives no total when towing or ocean has no rate", () => {
    const result = calculateLandedCost({ ...texasCar, yardState: "CA" }, card, fx);
    expect(result.exportPort).toBeNull();
    expect(amounts({ ...texasCar, yardState: "CA" })).toMatchObject({
      towing: null,
      ocean: null,
      customs_duty: null,
      import_vat: null,
    });
    expect(result.totalEurCents).toBeNull();
  });

  it("adds the EV fee only when the option is ticked, outside the VAT base", () => {
    const withEv = calculateLandedCost({ ...texasCar, options: { ev: true } }, card, fx);
    expect(withEv.lines.find((l) => l.code === "ev_surcharge")?.eurCents).toBe(18_000);
    expect(withEv.totalEurCents).toBe(938_263 + 18_000);
  });

  it("uses a vehicle type's own rates and fee rows", () => {
    const truck = amounts({ ...texasCar, vehicleType: "truck" });
    expect(truck).toMatchObject({ towing: 54_000, ocean: 135_000, "fee:unloading": 20_000 });
  });

  it("gives the same result from the rows one lot needs", () => {
    for (const input of [
      texasCar,
      { ...texasCar, yardId: 7 },
      { ...texasCar, source: "iaai" as const },
    ]) {
      const narrow = rateCardForLot(card, input);
      expect(calculateLandedCost(input, narrow, fx)).toEqual(calculateLandedCost(input, card, fx));
    }
    const californian = rateCardForLot(card, { source: "iaai", yardId: null, yardState: "CA" });
    expect([californian.towing, californian.feeBands.map((b) => b.source)]).toEqual([[], ["iaai"]]);
  });

  it("gives no total when a tax rate is missing", () => {
    const noVat: RateCard = { ...card, taxes: card.taxes.filter((t) => t.code !== "import_vat") };
    expect(total(texasCar, noVat)).toBeNull();
  });
});

describe("maxBidForTarget", () => {
  const { bidUsdCents: _bid, ...lot } = texasCar;

  it("finds the bid back from its own total", () => {
    expect(maxBidForTarget(lot, card, fx, 938_263)).toEqual({
      kind: "bid",
      bidUsdCents: usd(5000),
    });
    expect(maxBidForTarget(lot, card, fx, 938_262)).toEqual({
      kind: "bid",
      bidUsdCents: usd(4999),
    });
  });

  it("stops at the plan's per-lot limit", () => {
    expect(maxBidForTarget(lot, card, fx, 99_999_999, usd(3000))).toEqual({
      kind: "bid",
      bidUsdCents: usd(3000),
    });
  });

  it("says when even a $0 bid is over the target, or when rates are missing", () => {
    expect(maxBidForTarget(lot, card, fx, 100)).toEqual({ kind: "not_possible" });
    expect(maxBidForTarget({ ...lot, yardState: "CA" }, card, fx, 99_999_999)).toEqual({
      kind: "unavailable",
    });
  });
});

describe("decimal helpers", () => {
  it("rounds half up to whole cents", () => {
    expect(scaleCents(5, "0.5")).toBe(3);
    expect(scaleCents(15, "0.1")).toBe(2);
    expect(scaleCents(14, "0.1")).toBe(1);
    expect(scaleCents(10_000, "21.000", 100)).toBe(2_100);
  });

  it("inverts the ECB rate to six decimals", () => {
    expect(invertDecimal("1.1561")).toBe("0.864977");
    expect(invertDecimal("0.5")).toBe("2.000000");
  });
});
