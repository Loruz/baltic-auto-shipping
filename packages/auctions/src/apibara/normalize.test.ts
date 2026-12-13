/** The mapping rules of plan §4.1 and the trial findings, on recorded apibara responses. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findFixturesDir, FixturesProvider } from "../fixtures.ts";
import { exportStatusOf, normalizeVehicle, saleOutcomeOf } from "./normalize.ts";

const dir = findFixturesDir(import.meta.dirname);
const records = (file: string) =>
  (JSON.parse(readFileSync(join(dir, file), "utf8")) as { body: { data: unknown[] } }).body.data;

describe("normalizeVehicle", () => {
  it("maps an unscheduled Copart lot and treats a 0 odometer as unknown", () => {
    const lot = normalizeVehicle(records("02-vehicles-copart-open.json")[0])!;
    expect(lot).toMatchObject({
      source: "copart",
      externalLotId: "58031866",
      status: "upcoming",
      saleAt: null,
      odometer: null,
      currentBidUsdCents: 150_000,
      exportStatus: "green",
      titleState: "NJ",
      hasVideo360: true,
      yard: { externalCode: "31", state: "NJ", zip: "08028" },
      vehicle: { vin: "5J8YD8H88TL003202", year: 2026, make: "ACURA", vehicleType: "car" },
    });
    expect(lot.imageUrls[0]).toMatch(/_hrs\.jpg$/);
    expect(lot.sellerName).toBeNull(); // "unknown" is not a name
  });

  it("maps an IAAI lot with a reading, keys and a stationary condition", () => {
    const lot = normalizeVehicle(records("04-vehicles-iaai-open.json")[0])!;
    expect(lot).toMatchObject({
      source: "iaai",
      odometer: 85_231,
      hasKeys: true,
      runCondition: "stationary",
      primaryDamage: "Front end",
      yard: { externalCode: "662", state: "OH", city: "Grove City" },
    });
  });

  it("treats an ended lot with a 2029 date as sold on its sale day", () => {
    const lot = normalizeVehicle(records("29-vehicles-copart-ended.json")[0])!;
    expect(lot.status).toBe("sold");
    expect(lot.sale).toEqual({
      outcome: "sold",
      finalPriceUsdCents: 1_250_000,
      soldAt: new Date("2026-08-30T00:00:00Z"),
    });
    expect(lot.saleAt).toEqual(lot.sale!.soldAt);
  });

  it("refuses records that are not lots and drops invalid VINs", () => {
    expect(normalizeVehicle({ platform: "manheim", lot_number: "1" })).toBeNull();
    const lot = normalizeVehicle({
      ...(records("02-vehicles-copart-open.json")[0] as object),
      vin: "ABC",
    });
    expect(lot?.vehicle.vin).toBeNull();
  });

  it("keeps US yards only", () => {
    const record = records("02-vehicles-copart-open.json")[0] as { facility: object };
    const inState = (state: string) =>
      normalizeVehicle({ ...record, facility: { ...record.facility, state } });
    expect(inState("tx")?.yard?.state).toBe("TX");
    expect(inState("ON")).toBeNull();
  });

  it("maps outcomes and documents, unknown when unsure", () => {
    expect(saleOutcomeOf("Sold on Approval")).toBe("on_approval");
    expect(saleOutcomeOf("Not Sold")).toBe("not_sold");
    expect(saleOutcomeOf("Sold")).toBe("sold");
    expect(saleOutcomeOf("Mystery")).toBe("unknown");
    expect(exportStatusOf({ export: false, registration: false })).toBe("black");
    expect(exportStatusOf({ export: true, registration: false })).toBe("red");
    expect(
      exportStatusOf({ export: true, registration: true, sale_document_group: "pending" }),
    ).toBe("unknown");
  });
});

describe("FixturesProvider", () => {
  it("loads every recorded lot once and re-bases sale dates", async () => {
    const recorded = new FixturesProvider({ dir });
    expect(recorded.allLots().length).toBeGreaterThan(300);

    const firstSaleAt = new Date("2027-01-10T10:00:00Z");
    const demo = new FixturesProvider({ dir, firstSaleAt });
    const upcoming = demo.allLots().filter((l) => l.status === "upcoming" && l.saleAt);
    expect(Math.min(...upcoming.map((l) => l.saleAt!.getTime()))).toBe(firstSaleAt.getTime());
    expect(demo.allLots().some((l) => l.status === "upcoming" && l.saleAt === null)).toBe(true);
  });

  it("pages the change feed and counts every call as a request", async () => {
    const provider = new FixturesProvider({ dir });
    const first = await provider.listChanges(null);
    expect(first.lots.length + first.removed.length + first.refetch.length).toBeGreaterThan(0);
    const again = await provider.listChanges(first.cursor);
    expect(again).toMatchObject({ lots: [], removed: [], refetch: [], hasMore: false });
    expect(provider.requestsUsed).toBe(2);
  });
});

describe("fixturesFirstSaleAt", () => {
  it("is the next 17:00 UTC", async () => {
    const { fixturesFirstSaleAt } = await import("../provider.ts");
    expect(fixturesFirstSaleAt(new Date("2026-12-07T09:00:00Z"))).toEqual(
      new Date("2026-12-07T17:00:00Z"),
    );
    expect(fixturesFirstSaleAt(new Date("2026-12-07T17:00:00Z"))).toEqual(
      new Date("2026-12-08T17:00:00Z"),
    );
  });
});
