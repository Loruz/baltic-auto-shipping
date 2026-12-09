/** Catalogue search: URL filters, and the queries on a scratch Postgres with the demo catalogue. */
import { findFixturesDir, FixturesProvider, upsertLots, type ProviderLot } from "@bas/auctions";
import { createDb, type Db } from "@bas/db";
import { lots } from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  catalogueFacets,
  catalogueQuery,
  getLotDetail,
  homeLots,
  parseCatalogueParams,
  popularMakes,
  searchLots,
  similarSales,
  vinHistory,
} from "./index.ts";

describe("parseCatalogueParams", () => {
  it("keeps valid filters, drops malformed ones and the model without a make", () => {
    const f = parseCatalogueParams({
      q: " bmw x5 ",
      source: ["iaai", "manheim", "iaai"],
      model: "X5",
      yearFrom: "2015",
      yearTo: "abc",
      odometerMax: "120 000",
      damage: ["Front end", "Hail"],
      sale: ["7d", "soon"],
      runDrive: "1",
      sort: "nope",
      page: "0",
    });
    expect(f).toEqual({
      q: "bmw x5",
      sources: ["iaai"],
      make: undefined,
      model: undefined,
      yearFrom: 2015,
      yearTo: undefined,
      odometerMax: 120_000,
      damages: ["Front end", "Hail"],
      sale: ["7d"],
      runDrive: true,
      sort: "sale_soonest",
      page: 1,
    });
  });

  it("writes the same filters back, defaults left out", () => {
    const f = parseCatalogueParams({ make: "FORD", model: "F-150", sale: ["24h", "tba"] });
    expect(catalogueQuery(f)).toBe("make=FORD&model=F-150&sale=24h&sale=tba");
    expect(catalogueQuery(f, { page: 3, sort: "year_newest" })).toBe(
      "make=FORD&model=F-150&sale=24h&sale=tba&sort=year_newest&page=3",
    );
  });
});

const baseUrl = process.env.DATABASE_URL;

describe.skipIf(!baseUrl)("catalogue queries against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;
  let all: ProviderLot[];
  const now = new Date();
  const none = parseCatalogueParams({});
  const isOpen = (l: ProviderLot) =>
    (l.status === "upcoming" || l.status === "live") &&
    (l.saleAt === null || l.saleAt.getTime() > now.getTime() - 12 * 3_600_000);

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "search_test");
    const created = createDb(scratch.url, { max: 4, onnotice: () => {} });
    db = created.db;
    close = async () => {
      await created.client.end();
      await scratch.drop();
    };
    all = new FixturesProvider({
      dir: findFixturesDir(import.meta.dirname),
      firstSaleAt: new Date(now.getTime() + 2 * 3_600_000),
    }).allLots();
    await upsertLots(db, "fixtures", all);
  });

  afterAll(async () => {
    await close?.();
  });

  it("lists open lots, soonest sale first and undated last", async () => {
    const result = await searchLots(db, none, { now, pageSize: 500 });
    expect(result.total).toBe(all.filter(isOpen).length);
    const dates = result.lots.map((l) => l.saleAt?.getTime() ?? Infinity);
    expect(dates).toEqual([...dates].sort((a, b) => a - b));
    expect(result.lots.every((l) => l.status === "upcoming" || l.status === "live")).toBe(true);
    expect(Math.max(...result.lots.map((l) => l.images.length))).toBeLessThanOrEqual(8);
    expect(result.lots.some((l) => l.photoCount > 0)).toBe(true);
  });

  it("pages, and clamps a page past the end", async () => {
    const page2 = await searchLots(db, { ...none, page: 2 }, { now, pageSize: 10 });
    expect(page2.page).toBe(2);
    expect(page2.lots).toHaveLength(10);
    const far = await searchLots(db, { ...none, page: 999 }, { now, pageSize: 10 });
    expect(far.page).toBe(far.pages);
  });

  it("finds a lot by VIN or number, and by make and model words", async () => {
    const lot = all.find((l) => isOpen(l) && l.vehicle.vin && l.vehicle.make && l.vehicle.model)!;
    const byVin = await searchLots(db, { ...none, q: lot.vehicle.vin!.toLowerCase() }, { now });
    expect(byVin.lots.map((l) => l.externalLotId)).toContain(lot.externalLotId);
    const byNumber = await searchLots(db, { ...none, q: lot.externalLotId }, { now });
    expect(byNumber.lots.map((l) => l.externalLotId)).toEqual([lot.externalLotId]);
    const words = `${lot.vehicle.make!.toLowerCase()} ${lot.vehicle.model!.split(" ")[0]}`;
    const byWords = await searchLots(db, { ...none, q: words }, { now, pageSize: 500 });
    expect(byWords.lots.map((l) => l.externalLotId)).toContain(lot.externalLotId);
  });

  it("filters by auction, make, damage, sale window and run-and-drive", async () => {
    const open = all.filter(isOpen);
    const iaai = await searchLots(db, { ...none, sources: ["iaai"] }, { now });
    expect(iaai.total).toBe(open.filter((l) => l.source === "iaai").length);

    const make = open.find((l) => l.vehicle.make)!.vehicle.make!;
    const byMake = await searchLots(db, { ...none, make: make.toLowerCase() }, { now });
    expect(byMake.total).toBe(
      open.filter((l) => l.vehicle.make?.trim().toUpperCase() === make.trim().toUpperCase()).length,
    );

    const damage = open.find((l) => l.primaryDamage)!.primaryDamage!;
    const byDamage = await searchLots(db, { ...none, damages: [damage] }, { now });
    expect(byDamage.total).toBe(open.filter((l) => l.primaryDamage === damage).length);

    const soon = await searchLots(db, { ...none, sale: ["24h"] }, { now, pageSize: 500 });
    expect(soon.total).toBeGreaterThan(0);
    for (const l of soon.lots) {
      const ahead = l.saleAt!.getTime() - now.getTime();
      expect(ahead).toBeLessThanOrEqual(86_400_000);
      expect(ahead).toBeGreaterThanOrEqual(60 * 60_000); // bidding still open
    }
    const tba = await searchLots(db, { ...none, sale: ["tba"] }, { now });
    expect(tba.total).toBe(open.filter((l) => l.saleAt === null).length);

    const rd = await searchLots(db, { ...none, runDrive: true }, { now });
    expect(rd.total).toBe(open.filter((l) => l.runCondition === "run_and_drive").length);
  });

  it("counts facets, each ignoring its own filter", async () => {
    const open = all.filter(isOpen);
    const facets = await catalogueFacets(db, { ...none, sources: ["copart"] }, { now });
    expect(facets.sources).toEqual({
      copart: open.filter((l) => l.source === "copart").length,
      iaai: open.filter((l) => l.source === "iaai").length,
    });
    expect(facets.models).toEqual([]);

    const top = (await catalogueFacets(db, none, { now })).makes[0]!;
    expect(top.value).toBe(top.value.toUpperCase());
    const withMake = await catalogueFacets(db, { ...none, make: top.value }, { now });
    const modelTotal = withMake.models.reduce((n, m) => n + m.count, 0);
    expect(modelTotal).toBeGreaterThan(0);
    expect(modelTotal).toBeLessThanOrEqual(top.count);
    expect(withMake.makes[0]).toEqual(top); // the make list ignores the chosen make
    const model = withMake.models[0]!.value;
    const withModel = await catalogueFacets(db, { ...none, make: top.value, model }, { now });
    expect(withModel.makes).toEqual(withMake.makes); // ...and the chosen model
  });

  it("hides lots staff hid, and the legend override wins", async () => {
    const lot = all.find(isOpen)!;
    const [row] = await db
      .update(lots)
      .set({ exportStatusOverride: "black" })
      .where(eq(lots.externalLotId, lot.externalLotId))
      .returning({ id: lots.id });
    expect((await getLotDetail(db, lot.source, lot.externalLotId))?.exportStatus).toBe("black");

    await db.update(lots).set({ hiddenAt: new Date() }).where(eq(lots.id, row!.id));
    expect(await getLotDetail(db, lot.source, lot.externalLotId)).toBeNull();
    expect((await searchLots(db, { ...none, q: lot.externalLotId }, { now })).total).toBe(0);
    await db
      .update(lots)
      .set({ hiddenAt: null, exportStatusOverride: null })
      .where(eq(lots.id, row!.id));
  });

  it("leaves sales of hidden lots out of the VIN history", async () => {
    const sold = all.find((l) => l.sale)!;
    const [row] = await db
      .select({ id: lots.id, vehicleId: lots.vehicleId })
      .from(lots)
      .where(eq(lots.externalLotId, sold.externalLotId));
    const shows = async () =>
      (await vinHistory(db, row!.vehicleId, -1)).some(
        (h) => h.externalLotId === sold.externalLotId,
      );
    expect(await shows()).toBe(true);
    await db.update(lots).set({ hiddenAt: new Date() }).where(eq(lots.id, row!.id));
    expect(await shows()).toBe(false);
    await db.update(lots).set({ hiddenAt: null }).where(eq(lots.id, row!.id));
  });

  it("fills the home rows and popular makes", async () => {
    const closing = await homeLots(db, "closing", { now });
    expect(closing.length).toBeGreaterThan(0);
    expect(closing.every((l) => l.saleAt && l.saleAt.getTime() > now.getTime())).toBe(true);
    const sold = await homeLots(db, "sold", { now: new Date(now.getTime() + 365 * 86_400_000) });
    expect(sold.length).toBeGreaterThan(0);
    expect(sold.every((l) => (l.soldPriceUsdCents ?? 0) > 0)).toBe(true);
    const makes = await popularMakes(db, { now });
    expect(makes.length).toBeGreaterThan(0);
    expect(makes[0]!.count).toBeGreaterThanOrEqual(makes.at(-1)!.count);
  });

  it("summarises similar sales only when there are enough", async () => {
    const [top] = await db.execute<{ make: string; model: string; n: number }>(sql`
      select upper(trim(v.make)) make, upper(trim(v.model)) model, count(*)::int n
      from lot_sales s join lots l on l.id = s.lot_id join vehicles v on v.id = l.vehicle_id
      where s.outcome = 'sold' and s.final_bid_usd_cents > 0
      group by 1, 2 order by 3 desc limit 1`);
    const far = new Date(now.getTime() + 365 * 86_400_000);
    const found = await similarSales(
      db,
      { make: top!.make, model: top!.model, year: null },
      { now: far, days: 3650 },
    );
    expect(found.rows.length).toBe(Math.min(top!.n, 10));
    if (top!.n >= 3) {
      expect(found.stats!.min).toBeLessThanOrEqual(found.stats!.avg);
      expect(found.stats!.avg).toBeLessThanOrEqual(found.stats!.max);
    } else {
      expect(found.stats).toBeNull();
    }
    const nothing = await similarSales(db, { make: null, model: "X", year: 2020 }, { now });
    expect(nothing).toMatchObject({ rows: [], stats: null });
  });
});
