/**
 * apibara vehicle record → ProviderLot (plan §4.1, trial findings in
 * docs/phase-0/apibara-trial-results.md). Only the normalised fields are mapped, the same for
 * Copart and IAAI; the whole record is kept as `raw`. Unmapped values become `unknown` / null.
 */
import type {
  AuctionSource,
  ExportStatus,
  LotStatus,
  ProviderLot,
  ProviderSale,
  ProviderYard,
  SaleOutcome,
  VehicleType,
} from "../types.ts";
import { US_STATES } from "../us-states.ts";

/* The parts of the record we read. Everything is optional: the provider adds and drops fields. */
interface Rec {
  vin?: string | null;
  platform?: string;
  lot_number?: string | number;
  year?: number | null;
  make?: string | null;
  model?: string | null;
  series?: string | null;
  type?: string | null;
  updated_at?: string | null;
  auction?: {
    state?: string | null;
    phase?: string | null;
    is_bidding_now?: boolean | null;
    auction_at?: string | null;
    last_sold_day?: string | null;
    last_sold_at?: string | null;
    outcome_status?: string | null;
    lot_removed?: boolean | null;
  };
  pricing?: {
    current_bid_usd?: number | null;
    buy_now_usd?: number | null;
    estimated_retail_value_usd?: number | null;
    sale_price_usd?: number | null;
    last_sold_price_usd?: number | null;
  };
  location?: { display?: string | null };
  facility?: {
    id?: number | string | null;
    state?: string | null;
    zip?: string | null;
    lat?: number | null;
    lng?: number | null;
    office_name?: string | null;
    city?: string | null;
    canonical?: { name?: string | null } | null;
  } | null;
  seller?: { name?: string | null; type?: string | null };
  condition?: {
    run_condition?: { label?: string | null } | null;
    has_key?: boolean | null;
    primary_damage?: string | null;
    secondary_damage?: string | null;
  };
  odometer?: { mi?: number | null };
  vehicle_specs?: {
    exterior_color?: string | null;
    engine?: { raw?: string | null } | null;
    transmission?: string | null;
    fuel_type?: string | null;
    drive_type?: string | null;
    body_style?: string | null;
  };
  sale_document?: {
    name?: string | null;
    raw_name?: string | null;
    issuing_state?: string | null;
    export?: boolean | null;
    registration?: boolean | null;
    sale_document_group?: string | null;
  };
  media?: {
    has_video?: boolean | null;
    has_360?: boolean | null;
    thumbs?: string[] | null;
    items?: { type?: string; thumb?: string; full?: string; large?: string }[] | null;
  };
  details?: { sale_status?: string | null } | null;
}

const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;

const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() && !/^(unknown|null|n\/a)$/i.test(v.trim()) ? v.trim() : null;

const date = (v: unknown): Date | null => {
  if (typeof v !== "string" || !v) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v);
  // IAAI's unscheduled placeholder is 31/12/1899.
  return Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000 ? null : d;
};

/** Whole dollars from the provider → cents; 0 and missing are "unknown". */
const usd = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};

export function saleOutcomeOf(raw: string | null | undefined): SaleOutcome {
  if (!raw) return "unknown";
  if (/on approval/i.test(raw)) return "on_approval";
  if (/not sold|no sale/i.test(raw)) return "not_sold";
  if (/cancel/i.test(raw)) return "cancelled";
  if (/sold/i.test(raw)) return "sold";
  return "unknown";
}

function statusOf(a: NonNullable<Rec["auction"]>, outcome: SaleOutcome): LotStatus {
  if (a.phase === "removed") return "removed";
  if (a.state === "finished") return outcome === "cancelled" ? "removed" : outcome;
  if (a.state === "open") return a.is_bidding_now ? "live" : "upcoming";
  return "unknown";
}

/** Document legend from `sale_document` (trial: export + registration booleans). */
export function exportStatusOf(doc: Rec["sale_document"]): ExportStatus {
  if (!doc || doc.sale_document_group === "pending") return "unknown";
  if (doc.export === false) return "black";
  if (doc.export === true) return doc.registration === false ? "red" : "green";
  return "unknown";
}

function vehicleTypeOf(type: string | null, body: string | null): VehicleType {
  const t = `${type ?? ""} ${body ?? ""}`.toUpperCase();
  if (/MOTORCYCLE|SCOOTER|DIRT BIKE/.test(t)) return "motorcycle";
  if (/\bATV\b|SNOWMOBILE|JET SKI|WATERCRAFT|UTV/.test(t)) return "atv";
  if (/TRAILER|MOTOR HOME|BOAT|RV\b|EQUIPMENT/.test(t)) return "other";
  if (/TRUCK|BOX|DUTY|BUS/.test(t) && !/PICKUP/.test(t)) return "truck";
  return "car";
}

function runConditionOf(label: string | null | undefined): ProviderLot["runCondition"] {
  if (!label) return null;
  if (/run/i.test(label)) return "run_and_drive";
  if (/start/i.test(label)) return "starts";
  if (/stationary/i.test(label)) return "stationary";
  return null;
}

function yardOf(r: Rec): ProviderYard | null {
  const f = r.facility;
  if (!f || f.id === null || f.id === undefined) return null;
  const state = text(f.state)?.toUpperCase() ?? null;
  return {
    externalCode: String(f.id),
    name:
      text(f.canonical?.name) ?? text(f.office_name) ?? text(r.location?.display) ?? String(f.id),
    city: text(f.city),
    state: state && /^[A-Z]{2}$/.test(state) ? state : null,
    zip: text(f.zip),
    lat: typeof f.lat === "number" ? f.lat : null,
    lon: typeof f.lng === "number" ? f.lng : null,
  };
}

function imagesOf(media: Rec["media"]): string[] {
  const items = (media?.items ?? [])
    .filter((i) => i.type === "image")
    .map((i) => i.large ?? i.full ?? i.thumb)
    .filter((u): u is string => typeof u === "string" && u.startsWith("https://"));
  return items.length > 0 ? items : (media?.thumbs ?? []).filter((u) => u.startsWith("https://"));
}

/**
 * Null when the record is not a usable lot: no platform or lot number, or a yard outside the US
 * (Copart's feed also carries its Canadian yards, and the broker has US auction accounts only).
 */
export function normalizeVehicle(record: unknown): ProviderLot | null {
  const r = record as Rec;
  if ((r.platform !== "copart" && r.platform !== "iaai") || !r.lot_number) return null;
  const source: AuctionSource = r.platform;
  const a = r.auction ?? {};
  const p = r.pricing ?? {};
  const doc = r.sale_document;
  const outcome = saleOutcomeOf(a.outcome_status);
  const yard = yardOf(r);
  if (yard?.state && !Object.hasOwn(US_STATES, yard.state)) return null;

  let sale: ProviderSale | null = null;
  const finished = a.state === "finished" && a.phase !== "removed";
  // IAAI's auction_at on a sold record is when apibara noticed the sale: use last_sold_day.
  const soldAt = date(a.last_sold_at) ?? date(a.last_sold_day);
  if (finished && soldAt) {
    sale = {
      outcome,
      finalPriceUsdCents: usd(p.sale_price_usd) ?? usd(p.last_sold_price_usd),
      soldAt,
    };
  }

  const status = statusOf(a, outcome);
  const auctionAt = date(a.auction_at);
  // An ended lot with a future date (seen: 2029) is treated as ended at its sale day.
  const saleAt =
    status === "upcoming" || status === "live"
      ? auctionAt
      : (soldAt ?? (auctionAt && auctionAt < new Date() ? auctionAt : null));

  const vin = text(r.vin)?.toUpperCase() ?? null;
  const miles = r.odometer?.mi;
  const sellerType = text(r.seller?.type);
  const saleStatus = text(r.details?.sale_status);

  return {
    source,
    externalLotId: String(r.lot_number),
    vehicle: {
      vin: vin && VIN.test(vin) ? vin : null,
      year: typeof r.year === "number" && r.year > 1900 ? r.year : null,
      make: text(r.make),
      model: text(r.model),
      trim: text(r.series),
      bodyStyle: text(r.vehicle_specs?.body_style),
      vehicleType: vehicleTypeOf(text(r.type), text(r.vehicle_specs?.body_style)),
      engine: text(r.vehicle_specs?.engine?.raw),
      fuel: text(r.vehicle_specs?.fuel_type),
      drive: text(r.vehicle_specs?.drive_type),
      transmission: text(r.vehicle_specs?.transmission),
      color: text(r.vehicle_specs?.exterior_color),
    },
    yard,
    status,
    saleAt,
    // Missing readings come back as 0 (Copart) or 1 (IAAI).
    odometer: typeof miles === "number" && miles > 1 ? Math.round(miles) : null,
    primaryDamage: text(r.condition?.primary_damage),
    secondaryDamage: text(r.condition?.secondary_damage),
    hasKeys: typeof r.condition?.has_key === "boolean" ? r.condition.has_key : null,
    runCondition: runConditionOf(r.condition?.run_condition?.label),
    titleType: text(doc?.name),
    titleState: /^[A-Z]{2}$/.test(doc?.issuing_state ?? "") ? doc!.issuing_state! : null,
    saleDocument: text(doc?.raw_name),
    exportStatus: exportStatusOf(doc),
    sellerType,
    sellerName: text(r.seller?.name),
    currentBidUsdCents: usd(p.current_bid_usd),
    buyNowUsdCents: usd(p.buy_now_usd),
    estRetailUsdCents: usd(p.estimated_retail_value_usd),
    onApproval:
      outcome === "on_approval" || (saleStatus ? /approval|minimum bid/i.test(saleStatus) : null),
    imageUrls: imagesOf(r.media),
    hasVideo360: Boolean(r.media?.has_video || r.media?.has_360),
    sourceUpdatedAt: date(r.updated_at),
    sale,
    raw: record,
  };
}
