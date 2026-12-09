/**
 * Catalogue queries on Postgres (plan §3, B7, A2, M4): the search page, its facet counts, the lot
 * page and the home page rows. Hidden lots never appear; staff overrides of the document legend
 * win over the provider's value.
 */
import type { Db } from "@bas/db";
import { lotSales, lots, vehicles, yards } from "@bas/db/schema";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { DEFAULT_PAGE_SIZE, type AuctionSource, type CatalogueFilters } from "./params.ts";

/**
 * Bids close this long before the auction session starts (plan B12). M6 reads it from the
 * `bidding.cutoff_minutes` setting.
 */
export const BIDDING_CUTOFF_MINUTES = 60;
export const biddingCutoff = (saleAt: Date) =>
  new Date(saleAt.getTime() - BIDDING_CUTOFF_MINUTES * 60_000);

/** A lot still on the catalogue: open, visible, and not long past its sale date. */
const OPEN_GRACE = sql`interval '12 hours'`;
function openLots(now: Date): SQL {
  return and(
    isNull(lots.hiddenAt),
    inArray(lots.status, ["upcoming", "live"]),
    or(
      isNull(lots.saleAt),
      sql`${lots.saleAt} > ${now.toISOString()}::timestamptz - ${OPEN_GRACE}`,
    ),
  )!;
}

const MAKE = sql<string>`upper(trim(${vehicles.make}))`;
const MODEL = sql<string>`upper(trim(${vehicles.model}))`;
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/i;

type Facet = "sources" | "make" | "model" | "damages";

/** WHERE for the filters; `omit` leaves out one facet's own filter, for that facet's counts. */
function where(f: CatalogueFilters, now: Date, omit?: Facet): SQL {
  const parts: (SQL | undefined)[] = [openLots(now)];
  const q = f.q?.trim();
  if (q) {
    if (VIN.test(q)) parts.push(eq(vehicles.vin, q.toUpperCase()));
    else if (/^\d{5,12}$/.test(q)) parts.push(eq(lots.externalLotId, q));
    else {
      for (const word of q.split(/\s+/).slice(0, 6)) {
        const like = `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        parts.push(
          or(
            sql`${vehicles.make} ilike ${like}`,
            sql`${vehicles.model} ilike ${like}`,
            sql`${vehicles.trim} ilike ${like}`,
            /^\d{4}$/.test(word) ? eq(vehicles.year, Number(word)) : undefined,
          ),
        );
      }
    }
  }
  if (omit !== "sources" && f.sources.length > 0) parts.push(inArray(lots.source, f.sources));
  if (omit !== "make" && f.make) {
    parts.push(sql`${MAKE} = ${f.make.toUpperCase()}`);
  }
  // The make list ignores the model too, or it would offer only the chosen make.
  if (omit !== "model" && omit !== "make" && f.make && f.model) {
    parts.push(sql`${MODEL} = ${f.model.toUpperCase()}`);
  }
  if (f.yearFrom) parts.push(gte(vehicles.year, f.yearFrom));
  if (f.yearTo) parts.push(lte(vehicles.year, f.yearTo));
  if (f.odometerMax !== undefined) parts.push(lte(lots.odometer, f.odometerMax));
  if (omit !== "damages" && f.damages.length > 0) {
    parts.push(inArray(lots.primaryDamage, f.damages));
  }
  if (f.sale.length > 0) {
    const day = 86_400_000;
    parts.push(
      or(
        ...f.sale.map((w) =>
          w === "tba"
            ? isNull(lots.saleAt)
            : and(
                // From the bidding cutoff: a lot whose bidding closed is not "selling soon".
                gte(lots.saleAt, new Date(now.getTime() + BIDDING_CUTOFF_MINUTES * 60_000)),
                lte(lots.saleAt, new Date(now.getTime() + (w === "24h" ? 1 : 7) * day)),
              ),
        ),
      ),
    );
  }
  if (f.runDrive) parts.push(eq(lots.runCondition, "run_and_drive"));
  return and(...parts)!;
}

const ORDER: Record<CatalogueFilters["sort"], SQL[]> = {
  sale_soonest: [sql`${lots.saleAt} asc nulls last`, asc(lots.id)],
  bid_lowest: [sql`${lots.currentBidUsdCents} asc nulls last`, asc(lots.id)],
  year_newest: [sql`${vehicles.year} desc nulls last`, asc(lots.id)],
  odometer_lowest: [sql`${lots.odometer} asc nulls last`, asc(lots.id)],
  newest: [desc(lots.createdAt), desc(lots.id)],
};

/* ───────────────────────────── Cards ───────────────────────────── */

export interface LotCard {
  id: number;
  source: AuctionSource;
  externalLotId: string;
  year: number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
  odometer: number | null;
  odometerUnit: string;
  yardCity: string | null;
  yardState: string | null;
  primaryDamage: string | null;
  titleType: string | null;
  fuel: string | null;
  transmission: string | null;
  engine: string | null;
  runCondition: string | null;
  /** Up to 8 photo links; `photoCount` is the full number. */
  images: string[];
  photoCount: number;
  currentBidUsdCents: number | null;
  saleAt: Date | null;
  status: (typeof lots.$inferSelect)["status"];
  exportStatus: (typeof lots.$inferSelect)["exportStatus"];
  /** For sold rows: the final price recorded in the archive. */
  soldPriceUsdCents?: number | null;
}

const cardColumns = {
  id: lots.id,
  source: lots.source,
  externalLotId: lots.externalLotId,
  year: vehicles.year,
  make: vehicles.make,
  model: vehicles.model,
  trim: vehicles.trim,
  odometer: lots.odometer,
  odometerUnit: lots.odometerUnit,
  yardCity: yards.city,
  yardState: yards.state,
  primaryDamage: lots.primaryDamage,
  titleType: lots.titleType,
  fuel: vehicles.fuel,
  transmission: vehicles.transmission,
  engine: vehicles.engine,
  runCondition: lots.runCondition,
  imagesHead: sql<
    string[]
  >`coalesce((select jsonb_agg(e) from (select e from jsonb_array_elements_text(${lots.images}) e limit 8) s), '[]'::jsonb)`,
  photoCount: sql<number>`jsonb_array_length(${lots.images})`.mapWith(Number),
  currentBidUsdCents: lots.currentBidUsdCents,
  saleAt: lots.saleAt,
  status: lots.status,
  exportStatus: sql<
    LotCard["exportStatus"]
  >`coalesce(${lots.exportStatusOverride}, ${lots.exportStatus})`,
};

function toCard({
  imagesHead,
  ...row
}: Record<string, unknown> & { imagesHead: unknown }): LotCard {
  return { ...(row as unknown as LotCard), images: (imagesHead as string[]) ?? [] };
}

function cardQuery(db: Db) {
  return db
    .select(cardColumns)
    .from(lots)
    .innerJoin(vehicles, eq(vehicles.id, lots.vehicleId))
    .leftJoin(yards, eq(yards.id, lots.yardId));
}

export interface SearchResult {
  lots: LotCard[];
  total: number;
  page: number;
  pages: number;
}

export async function searchLots(
  db: Db,
  filters: CatalogueFilters,
  { now = new Date(), pageSize = DEFAULT_PAGE_SIZE } = {},
): Promise<SearchResult> {
  const condition = where(filters, now);
  const [counted] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(lots)
    .innerJoin(vehicles, eq(vehicles.id, lots.vehicleId))
    .where(condition);
  const total = counted?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(filters.page, pages);
  const rows = await cardQuery(db)
    .where(condition)
    .orderBy(...ORDER[filters.sort])
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { lots: rows.map(toCard), total, page, pages };
}

/* ───────────────────────────── Facets ───────────────────────────── */

export interface Facets {
  sources: Record<AuctionSource, number>;
  /** Upper-cased makes, most lots first. */
  makes: { value: string; count: number }[];
  /** Models of the chosen make. */
  models: { value: string; count: number }[];
  damages: { value: string; count: number }[];
}

/** Counts for the filter panel. Each facet ignores its own filter, so choices stay visible. */
export async function catalogueFacets(
  db: Db,
  filters: CatalogueFilters,
  { now = new Date() } = {},
): Promise<Facets> {
  const grouped = (value: SQL<string>, omit: Facet, limit: number) =>
    db
      .select({ value, count: sql<number>`count(*)::int` })
      .from(lots)
      .innerJoin(vehicles, eq(vehicles.id, lots.vehicleId))
      .where(and(where(filters, now, omit), sql`${value} is not null`, sql`${value} <> ''`))
      .groupBy(value)
      .orderBy(desc(sql`count(*)`), asc(value))
      .limit(limit);

  const [sources, makes, models, damages] = await Promise.all([
    db
      .select({ value: lots.source, count: sql<number>`count(*)::int` })
      .from(lots)
      .innerJoin(vehicles, eq(vehicles.id, lots.vehicleId))
      .where(where(filters, now, "sources"))
      .groupBy(lots.source),
    grouped(MAKE, "make", 200),
    filters.make ? grouped(MODEL, "model", 200) : Promise.resolve([]),
    grouped(sql<string>`${lots.primaryDamage}`, "damages", 12),
  ]);
  const bySource = { copart: 0, iaai: 0 };
  for (const s of sources) bySource[s.value] = s.count;
  return { sources: bySource, makes, models, damages };
}

/* ───────────────────────────── Lot page ───────────────────────────── */

export type LotDetail = NonNullable<Awaited<ReturnType<typeof getLotDetail>>>;

/** One lot by its auction and number; null when unknown or hidden by staff. */
export async function getLotDetail(db: Db, source: AuctionSource, externalLotId: string) {
  const [row] = await db
    .select({
      lot: lots,
      vehicle: vehicles,
      yard: yards,
    })
    .from(lots)
    .innerJoin(vehicles, eq(vehicles.id, lots.vehicleId))
    .leftJoin(yards, eq(yards.id, lots.yardId))
    .where(
      and(eq(lots.source, source), eq(lots.externalLotId, externalLotId), isNull(lots.hiddenAt)),
    );
  if (!row) return null;
  const { lot, vehicle, yard } = row;
  const [sale] = await db
    .select({
      saleAt: lotSales.saleAt,
      outcome: lotSales.outcome,
      finalBidUsdCents: lotSales.finalBidUsdCents,
    })
    .from(lotSales)
    .where(eq(lotSales.lotId, lot.id))
    .orderBy(desc(lotSales.saleAt))
    .limit(1);
  return {
    ...lot,
    exportStatus: lot.exportStatusOverride ?? lot.exportStatus,
    vehicle,
    yard,
    /** The lot's own latest result, once it has one. */
    sale: sale ?? null,
  };
}

export interface SaleRow {
  source: AuctionSource;
  externalLotId: string;
  saleAt: Date;
  outcome: (typeof lotSales.$inferSelect)["outcome"];
  finalBidUsdCents: number | null;
  odometer: number | null;
  primaryDamage: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
}

const saleColumns = {
  source: lots.source,
  externalLotId: lots.externalLotId,
  saleAt: lotSales.saleAt,
  outcome: lotSales.outcome,
  finalBidUsdCents: lotSales.finalBidUsdCents,
  odometer: sql<number | null>`coalesce(${lotSales.odometerAtSale}, ${lots.odometer})`,
  primaryDamage: lots.primaryDamage,
  year: vehicles.year,
  make: vehicles.make,
  model: vehicles.model,
};

/** Earlier sales of the same vehicle (same VIN), at either auction, newest first. */
export async function vinHistory(
  db: Db,
  vehicleId: number,
  excludeLotId: number,
): Promise<SaleRow[]> {
  return db
    .select(saleColumns)
    .from(lotSales)
    .innerJoin(lots, eq(lots.id, lotSales.lotId))
    .innerJoin(vehicles, eq(vehicles.id, lots.vehicleId))
    .where(and(eq(lots.vehicleId, vehicleId), ne(lots.id, excludeLotId), isNull(lots.hiddenAt)))
    .orderBy(desc(lotSales.saleAt))
    .limit(10);
}

export interface SimilarSales {
  rows: SaleRow[];
  /** Null below 3 sales: too few to show a range. */
  stats: { count: number; min: number; p25: number; avg: number; p75: number; max: number } | null;
  days: number;
  yearFrom: number | null;
  yearTo: number | null;
}

/** Sold prices of the same make and model, ±2 model years, over the last `days` (PriceRange). */
export async function similarSales(
  db: Db,
  vehicle: { make: string | null; model: string | null; year: number | null },
  {
    now = new Date(),
    days = 90,
    excludeLotId,
  }: { now?: Date; days?: number; excludeLotId?: number } = {},
): Promise<SimilarSales> {
  const span = {
    days,
    yearFrom: vehicle.year ? vehicle.year - 2 : null,
    yearTo: vehicle.year ? vehicle.year + 2 : null,
  };
  if (!vehicle.make || !vehicle.model) return { rows: [], stats: null, ...span };
  const condition = and(
    sql`${MAKE} = ${vehicle.make.trim().toUpperCase()}`,
    sql`${MODEL} = ${vehicle.model.trim().toUpperCase()}`,
    span.yearFrom ? gte(vehicles.year, span.yearFrom) : undefined,
    span.yearTo ? lte(vehicles.year, span.yearTo) : undefined,
    gte(lotSales.saleAt, new Date(now.getTime() - days * 86_400_000)),
    lte(lotSales.saleAt, now),
    eq(lotSales.outcome, "sold"),
    sql`${lotSales.finalBidUsdCents} > 0`,
    excludeLotId ? ne(lots.id, excludeLotId) : undefined,
    isNull(lots.hiddenAt),
  );
  const from = () =>
    db
      .select(saleColumns)
      .from(lotSales)
      .innerJoin(lots, eq(lots.id, lotSales.lotId))
      .innerJoin(vehicles, eq(vehicles.id, lots.vehicleId));
  const [rows, [stats]] = await Promise.all([
    from().where(condition).orderBy(desc(lotSales.saleAt)).limit(10),
    db
      .select({
        count: sql<number>`count(*)::int`,
        min: sql<number>`min(${lotSales.finalBidUsdCents})`.mapWith(Number),
        p25: sql<number>`percentile_cont(0.25) within group (order by ${lotSales.finalBidUsdCents})`.mapWith(
          Number,
        ),
        avg: sql<number>`avg(${lotSales.finalBidUsdCents})`.mapWith(Number),
        p75: sql<number>`percentile_cont(0.75) within group (order by ${lotSales.finalBidUsdCents})`.mapWith(
          Number,
        ),
        max: sql<number>`max(${lotSales.finalBidUsdCents})`.mapWith(Number),
      })
      .from(lotSales)
      .innerJoin(lots, eq(lots.id, lotSales.lotId))
      .innerJoin(vehicles, eq(vehicles.id, lots.vehicleId))
      .where(condition),
  ]);
  const round = (n: number) => Math.round(n / 100) * 100;
  return {
    rows,
    stats:
      stats && stats.count >= 3
        ? {
            count: stats.count,
            min: stats.min,
            p25: round(stats.p25),
            avg: round(stats.avg),
            p75: round(stats.p75),
            max: stats.max,
          }
        : null,
    ...span,
  };
}

/* ───────────────────────────── Home ───────────────────────────── */

export const HOME_TABS = ["closing", "new", "run_drive", "sold"] as const;
export type HomeTab = (typeof HOME_TABS)[number];

/** One home page row of lot cards. */
export async function homeLots(
  db: Db,
  tab: HomeTab,
  { now = new Date(), limit = 8 } = {},
): Promise<LotCard[]> {
  if (tab === "sold") {
    const rows = await db
      .select({
        ...cardColumns,
        soldPriceUsdCents: lotSales.finalBidUsdCents,
        soldAt: lotSales.saleAt,
      })
      .from(lotSales)
      .innerJoin(lots, eq(lots.id, lotSales.lotId))
      .innerJoin(vehicles, eq(vehicles.id, lots.vehicleId))
      .leftJoin(yards, eq(yards.id, lots.yardId))
      .where(
        and(
          isNull(lots.hiddenAt),
          eq(lotSales.outcome, "sold"),
          sql`${lotSales.finalBidUsdCents} > 0`,
          lte(lotSales.saleAt, now),
        ),
      )
      .orderBy(desc(lotSales.saleAt), desc(lots.id))
      .limit(limit);
    return rows.map(({ soldAt, ...row }) => ({ ...toCard(row), saleAt: soldAt }));
  }
  const open = openLots(now);
  const rows = await cardQuery(db)
    .where(
      tab === "closing"
        ? and(open, gte(lots.saleAt, new Date(now.getTime() + BIDDING_CUTOFF_MINUTES * 60_000)))
        : tab === "run_drive"
          ? and(open, eq(lots.runCondition, "run_and_drive"))
          : open,
    )
    .orderBy(...(tab === "new" ? [desc(lots.createdAt), desc(lots.id)] : ORDER.sale_soonest))
    .limit(limit);
  return rows.map(toCard);
}

/** Makes with the most open lots, for the home page tiles and the car finder. */
export async function popularMakes(db: Db, { now = new Date(), limit = 6 } = {}) {
  return db
    .select({ value: MAKE, count: sql<number>`count(*)::int` })
    .from(lots)
    .innerJoin(vehicles, eq(vehicles.id, lots.vehicleId))
    .where(and(openLots(now), sql`${vehicles.make} is not null`))
    .groupBy(MAKE)
    .orderBy(desc(sql`count(*)`), asc(MAKE))
    .limit(limit);
}
