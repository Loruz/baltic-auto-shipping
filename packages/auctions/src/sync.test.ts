/** Lot sync against a real, freshly migrated Postgres, fed by the fixtures provider (plan §4.1, M3). */
import { createDb, type Db } from "@bas/db";
import { lotRaw, lotSales, lots, syncRuns, vehicles, yards } from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  findFixturesDir,
  FixturesProvider,
  markRemoved,
  recordSaleResults,
  syncChanges,
  syncRefresh,
  syncResults,
  upsertLots,
  type ProviderLot,
} from "./index.ts";

const baseUrl = process.env.DATABASE_URL;
const dir = findFixturesDir(import.meta.dirname);
const count = async (
  db: Db,
  table: typeof lots | typeof vehicles | typeof lotRaw | typeof lotSales | typeof yards,
) => (await db.select({ n: sql<number>`count(*)::int` }).from(table))[0]!.n;

describe.skipIf(!baseUrl)("lot sync against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "auctions_test");
    const created = createDb(scratch.url, { max: 4, onnotice: () => {} });
    db = created.db;
    close = async () => {
      await created.client.end();
      await scratch.drop();
    };
  });

  afterAll(async () => {
    await close?.();
  });

  beforeEach(async () => {
    await db.execute(sql`truncate lot_sales, lot_raw, lots, vehicles, yards, sync_runs cascade`);
  });

  const lotRow = async (lot: Pick<ProviderLot, "source" | "externalLotId">) =>
    (
      await db
        .select()
        .from(lots)
        .where(and(eq(lots.source, lot.source), eq(lots.externalLotId, lot.externalLotId)))
    )[0];

  it("loads the whole catalogue once; a second load changes nothing", async () => {
    const all = new FixturesProvider({ dir }).allLots();
    await upsertLots(db, "fixtures", all);
    const first = {
      lots: await count(db, lots),
      vehicles: await count(db, vehicles),
      raw: await count(db, lotRaw),
      sales: await count(db, lotSales),
      yards: await count(db, yards),
    };
    expect(first.lots).toBe(all.length);
    expect(first.raw).toBe(all.length);
    expect(first.sales).toBe(all.filter((l) => l.sale).length);
    expect(first.yards).toBeGreaterThan(10);

    await upsertLots(db, "fixtures", all);
    expect({
      lots: await count(db, lots),
      vehicles: await count(db, vehicles),
      raw: await count(db, lotRaw),
      sales: await count(db, lotSales),
      yards: await count(db, yards),
    }).toEqual(first);
  });

  it("never touches staff columns and keeps known values the provider stops sending", async () => {
    const [lot] = new FixturesProvider({ dir }).allLots().filter((l) => l.vehicle.make);
    await upsertLots(db, "fixtures", [lot!]);
    const row = (await lotRow(lot!))!;
    await db
      .update(lots)
      .set({ hiddenAt: new Date(), reviewedAt: new Date(), exportStatusOverride: "black" })
      .where(eq(lots.id, row.id));

    await upsertLots(db, "fixtures", [
      {
        ...lot!,
        vehicle: { ...lot!.vehicle, make: null },
        imageUrls: ["https://example.test/new.jpg"],
      },
    ]);
    const after = (await lotRow(lot!))!;
    expect(after.hiddenAt).not.toBeNull();
    expect(after.reviewedAt).not.toBeNull();
    expect(after.exportStatusOverride).toBe("black");
    expect(after.images).toEqual(["https://example.test/new.jpg"]); // B15: latest list wins
    const [vehicle] = await db.select().from(vehicles).where(eq(vehicles.id, after.vehicleId));
    expect(vehicle?.make).toBe(lot!.vehicle.make);
  });

  it("matches vehicles by VIN, keeps a known lot's vehicle without one, re-points on a new VIN", async () => {
    const [a, b] = new FixturesProvider({ dir }).allLots().filter((l) => l.vehicle.vin);
    await upsertLots(db, "fixtures", [a!]);
    const original = (await lotRow(a!))!.vehicleId;

    // Same VIN on another lot (a relist at the other auction) → same vehicle.
    await upsertLots(db, "fixtures", [{ ...b!, vehicle: { ...b!.vehicle, vin: a!.vehicle.vin } }]);
    expect((await lotRow(b!))!.vehicleId).toBe(original);

    // The VIN disappears → the lot keeps its vehicle; no new vehicle is made.
    const before = await count(db, vehicles);
    await upsertLots(db, "fixtures", [{ ...a!, vehicle: { ...a!.vehicle, vin: null } }]);
    expect((await lotRow(a!))!.vehicleId).toBe(original);
    expect(await count(db, vehicles)).toBe(before);

    // A different VIN → the lot moves to that vehicle; the old one stays.
    await upsertLots(db, "fixtures", [{ ...a!, vehicle: { ...a!.vehicle, vin: b!.vehicle.vin } }]);
    const moved = (await lotRow(a!))!.vehicleId;
    expect(moved).not.toBe(original);
    expect(await db.select().from(vehicles).where(eq(vehicles.id, original))).toHaveLength(1);
  });

  it("removes only open lots the provider names; a removed lot can come back", async () => {
    const all = new FixturesProvider({ dir }).allLots();
    const open = all.find((l) => l.status === "upcoming")!;
    const sold = all.find((l) => l.status === "sold")!;
    await upsertLots(db, "fixtures", [open, sold]);

    expect(
      await markRemoved(db, [open, sold, { source: "copart", externalLotId: "does-not-exist" }]),
    ).toBe(1);
    expect((await lotRow(open))!.status).toBe("removed");
    expect((await lotRow(sold))!.status).toBe("sold");

    await upsertLots(db, "fixtures", [open]); // relisted
    expect((await lotRow(open))!.status).toBe("upcoming");
  });

  it("sync.changes saves its cursor per page and resumes from it", async () => {
    const provider = new FixturesProvider({ dir });
    const first = await syncChanges(db, provider);
    expect(first.upserted).toBeGreaterThan(0);
    expect(await count(db, lots)).toBeGreaterThan(0);

    const second = await syncChanges(db, provider);
    expect(second).toMatchObject({ upserted: 0, removed: 0, cursorTo: first.cursorTo });
    const runs = await db.select().from(syncRuns).where(eq(syncRuns.feed, "changes"));
    expect(runs.map((r) => r.status)).toEqual(["succeeded", "succeeded"]);
    expect(runs[0]!.requestsUsed).toBeGreaterThan(0);
  });

  it("a failed run is recorded and keeps the cursor of the pages already saved", async () => {
    const provider = new FixturesProvider({ dir });
    provider.getLot = async () => {
      throw new Error("provider down");
    };
    await expect(syncChanges(db, provider)).rejects.toThrow("provider down");
    const [run] = await db.select().from(syncRuns);
    expect(run).toMatchObject({ status: "failed", cursorTo: null });
    expect(run?.error).toContain("provider down");
  });

  it("sync.refresh spends at most its budget, resumes a cut slice, and skips fresh slices", async () => {
    const now = new Date();
    const provider = new FixturesProvider({
      dir,
      firstSaleAt: new Date(now.getTime() + 2 * 3_600_000),
    });
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const [firstDay, lastDay] = [day(now), day(new Date(now.getTime() + 20 * 86_400_000))];
    const inWindow = provider
      .allLots()
      .filter((l) =>
        l.saleAt ? day(l.saleAt) >= firstDay && day(l.saleAt) <= lastDay : l.status === "upcoming",
      );

    const first = await syncRefresh(db, provider, { now, maxRequests: 3 });
    expect(provider.requestsUsed).toBe(3);
    expect(first.upserted).toBeGreaterThan(0);

    // Keep running until every slice is fresh.
    for (let i = 0; i < 40; i++) {
      const before = provider.requestsUsed;
      await syncRefresh(db, provider, { now, maxRequests: 3 });
      if (provider.requestsUsed === before) break;
    }
    const loaded = await db.select({ status: lots.status }).from(lots);
    expect(loaded.length).toBe(inWindow.length);

    const before = provider.requestsUsed;
    expect(await syncRefresh(db, provider, { now, maxRequests: 3 })).toEqual({
      slices: 0,
      upserted: 0,
    });
    expect(provider.requestsUsed).toBe(before);

    // A day later the slices selling within 2 days are due again, the later ones are not.
    const tomorrow = new Date(now.getTime() + 86_400_000 + 60_000);
    const due = await syncRefresh(db, provider, { now: tomorrow, maxRequests: 100 });
    expect(due.slices).toBeGreaterThan(0);
    expect(due.slices).toBeLessThanOrEqual(8); // up to 4 sale days per platform, never the later ones
  });

  it("an expired change cursor makes every refresh slice overdue", async () => {
    const now = new Date();
    const provider = new FixturesProvider({
      dir,
      firstSaleAt: new Date(now.getTime() + 3_600_000),
    });
    await syncRefresh(db, provider, { now, maxRequests: 1_000 });
    expect((await syncRefresh(db, provider, { now, maxRequests: 1_000 })).slices).toBe(0);

    const listChanges = provider.listChanges.bind(provider);
    provider.listChanges = async (cursor) => ({ ...(await listChanges(cursor)), expired: true });
    await syncChanges(db, provider, { maxPages: 1 });
    const redo = await syncRefresh(db, provider, { now: new Date(), maxRequests: 1_000 });
    expect(redo.slices).toBe(2 * 22); // every sale day plus the undated slice, per platform
  });

  it("sync.results records outcomes for known lots and closes open ones", async () => {
    const all = new FixturesProvider({ dir }).allLots();
    const open = all.find((l) => l.status === "upcoming" && l.saleAt)!;
    await upsertLots(db, "fixtures", [open]);

    expect(
      await recordSaleResults(db, [
        { ...open, outcome: "sold", finalPriceUsdCents: 420_000, soldAt: open.saleAt! },
        {
          source: "iaai",
          externalLotId: "unknown-lot",
          outcome: "sold",
          finalPriceUsdCents: 1,
          soldAt: new Date(),
        },
      ]),
    ).toBe(1);
    expect((await lotRow(open))!.status).toBe("sold");
    const [sale] = await db.select().from(lotSales);
    expect(sale).toMatchObject({ outcome: "sold", finalBidUsdCents: 420_000 });

    // The job reads results since its last run; recorded fixture sales are older than a week.
    const provider = new FixturesProvider({ dir });
    const run = await syncResults(db, provider, { now: new Date("2026-11-22T00:00:00Z") });
    expect(run.upserted).toBe(0); // only lots we know get results
  });
});
