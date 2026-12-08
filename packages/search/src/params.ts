/**
 * Catalogue filters ⇄ URL query. Every filter lives in the URL (GET form), so a search can be
 * shared, bookmarked and saved later (saved searches, M8) and works without JavaScript.
 */
import type { auctionSource } from "@bas/db/schema";

export type AuctionSource = (typeof auctionSource.enumValues)[number];

export const SALE_WINDOWS = ["24h", "7d", "tba"] as const;
export type SaleWindow = (typeof SALE_WINDOWS)[number];

export const SORTS = [
  "sale_soonest",
  "bid_lowest",
  "year_newest",
  "odometer_lowest",
  "newest",
] as const;
export type Sort = (typeof SORTS)[number];

export const DEFAULT_PAGE_SIZE = 24;

export interface CatalogueFilters {
  /** Header search: a VIN, a lot or stock number, or words matched against make, model and year. */
  q?: string;
  /** Empty means both auctions. */
  sources: AuctionSource[];
  make?: string;
  model?: string;
  yearFrom?: number;
  yearTo?: number;
  /** Miles. */
  odometerMax?: number;
  /** Provider damage values, as listed by the damage facet. */
  damages: string[];
  /** Several windows widen the match (OR). */
  sale: SaleWindow[];
  runDrive: boolean;
  sort: Sort;
  page: number;
}

type Params = Record<string, string | string[] | undefined>;

const list = (value: string | string[] | undefined): string[] =>
  (Array.isArray(value) ? value : value === undefined ? [] : [value])
    .map((v) => v.trim())
    .filter(Boolean);
const one = (value: string | string[] | undefined) => list(value)[0];
const int = (value: string | string[] | undefined, min: number, max: number) => {
  const text = one(value)?.replace(/[\s,.\u00a0\u202f]/g, "");
  if (!text || !/^\d+$/.test(text)) return undefined;
  const n = Number(text);
  return n >= min && n <= max ? n : undefined;
};

/** Reads `searchParams`; anything malformed is dropped rather than failing the page. */
export function parseCatalogueParams(params: Params): CatalogueFilters {
  const sources = list(params.source).filter((s): s is AuctionSource =>
    ["copart", "iaai"].includes(s),
  );
  const sort = one(params.sort);
  return {
    q: one(params.q)?.slice(0, 100),
    sources: [...new Set(sources)],
    make: one(params.make)?.slice(0, 60),
    model: one(params.make) ? one(params.model)?.slice(0, 60) : undefined,
    yearFrom: int(params.yearFrom, 1900, 2100),
    yearTo: int(params.yearTo, 1900, 2100),
    odometerMax: int(params.odometerMax, 0, 10_000_000),
    damages: [...new Set(list(params.damage).map((d) => d.slice(0, 80)))].slice(0, 20),
    sale: [...new Set(list(params.sale))].filter((s): s is SaleWindow =>
      (SALE_WINDOWS as readonly string[]).includes(s),
    ),
    runDrive: one(params.runDrive) === "1",
    sort: (SORTS as readonly string[]).includes(sort ?? "") ? (sort as Sort) : "sale_soonest",
    page: int(params.page, 1, 10_000) ?? 1,
  };
}

/** The query string for these filters (defaults left out), for links such as pages and chips. */
export function catalogueQuery(filters: CatalogueFilters, change: Partial<CatalogueFilters> = {}) {
  const f = { ...filters, ...change };
  const query = new URLSearchParams();
  if (f.q) query.set("q", f.q);
  for (const s of f.sources) query.append("source", s);
  if (f.make) query.set("make", f.make);
  if (f.make && f.model) query.set("model", f.model);
  if (f.yearFrom) query.set("yearFrom", String(f.yearFrom));
  if (f.yearTo) query.set("yearTo", String(f.yearTo));
  if (f.odometerMax !== undefined) query.set("odometerMax", String(f.odometerMax));
  for (const d of f.damages) query.append("damage", d);
  for (const s of f.sale) query.append("sale", s);
  if (f.runDrive) query.set("runDrive", "1");
  if (f.sort !== "sale_soonest") query.set("sort", f.sort);
  if (f.page > 1) query.set("page", String(f.page));
  return query.toString();
}
