/**
 * Lot data provider boundary (plan §4.1). The apibara adapter and the fixtures adapter both
 * implement `LotDataProvider`, selected by LOT_PROVIDER, and hand over lots already normalised
 * (./apibara/normalize.ts), so sync is written once.
 */
import type {
  auctionSource,
  exportStatus,
  lotStatus,
  saleOutcome,
  vehicleType,
} from "@bas/db/schema";

export type AuctionSource = (typeof auctionSource.enumValues)[number];
export type LotStatus = (typeof lotStatus.enumValues)[number];
export type SaleOutcome = (typeof saleOutcome.enumValues)[number];
export type ExportStatus = (typeof exportStatus.enumValues)[number];
export type VehicleType = (typeof vehicleType.enumValues)[number];

export interface ProviderLotRef {
  source: AuctionSource;
  externalLotId: string;
}

export interface ProviderVehicle {
  /** Only a valid 17-character VIN; anything else is null (§4.1 "Matching a lot to a vehicle"). */
  vin: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
  bodyStyle: string | null;
  vehicleType: VehicleType;
  engine: string | null;
  fuel: string | null;
  drive: string | null;
  transmission: string | null;
  color: string | null;
}

export interface ProviderYard {
  externalCode: string;
  name: string;
  city: string | null;
  state: string | null;
  zip: string | null;
  lat: number | null;
  lon: number | null;
}

export interface ProviderSale {
  outcome: SaleOutcome;
  finalPriceUsdCents: number | null;
  soldAt: Date;
}

export interface ProviderLot extends ProviderLotRef {
  vehicle: ProviderVehicle;
  yard: ProviderYard | null;
  status: LotStatus;
  /** Start of the auction session (UTC), not the moment the lot comes up. Null when unscheduled. */
  saleAt: Date | null;
  /** Miles; null when the provider sends its 0/1 "no reading" placeholder. */
  odometer: number | null;
  primaryDamage: string | null;
  secondaryDamage: string | null;
  hasKeys: boolean | null;
  runCondition: "run_and_drive" | "starts" | "stationary" | null;
  titleType: string | null;
  titleState: string | null;
  saleDocument: string | null;
  exportStatus: ExportStatus;
  sellerType: string | null;
  sellerName: string | null;
  currentBidUsdCents: number | null;
  buyNowUsdCents: number | null;
  estRetailUsdCents: number | null;
  onApproval: boolean | null;
  imageUrls: string[];
  hasVideo360: boolean;
  sourceUpdatedAt: Date | null;
  /** The finished sale, when the lot has ended. */
  sale: ProviderSale | null;
  /** The untouched provider record, stored in `lot_raw`. */
  raw: unknown;
}

export interface ProviderSaleResult extends ProviderLotRef, ProviderSale {}

/** One platform plus one sale day (YYYY-MM-DD, UTC), or that platform's undated lots. */
export type LotSlice =
  { source: AuctionSource; saleDay: string } | { source: AuctionSource; undated: true };

export interface ChangesPage {
  lots: ProviderLot[];
  /** Removed per the provider, with no record attached (a record wins: the lot may be relisted). */
  removed: ProviderLotRef[];
  /** Changed (e.g. rescheduled) without a record attached: fetch them one by one. */
  refetch: ProviderLotRef[];
  cursor: string;
  hasMore: boolean;
  /**
   * The saved cursor was older than the provider keeps (apibara: 410 `cursor_expired`, about 14
   * days). The feed restarted at the newest event, so changes were missed: sync marks every
   * refresh slice overdue (§4.1).
   */
  expired?: boolean;
}

export interface LotDataProvider {
  /** Stored in `lot_raw.provider` and `sync_runs.provider`. */
  readonly name: string;
  /** Billable requests this instance has made (quota tracking, `sync_runs.requests_used`). */
  readonly requestsUsed: number;
  /** The provider's own count of the plan's requests, from its last response; null if unknown. */
  readonly quota?: ProviderQuota | null;
  /** One page of the filtered change streams (terminal events, reschedules, new lots). */
  listChanges(cursor: string | null): Promise<ChangesPage>;
  /** One page of a refresh slice; `cursor: null` in the result means the slice is done. */
  listSlice(
    slice: LotSlice,
    cursor: string | null,
  ): Promise<{ lots: ProviderLot[]; cursor: string | null }>;
  getLot(ref: ProviderLotRef): Promise<ProviderLot | null>;
  getSaleResults(since: Date): Promise<ProviderSaleResult[]>;
}

export const LOT_PROVIDERS = ["apibara", "fixtures"] as const;
export type LotProviderName = (typeof LOT_PROVIDERS)[number];

/** A paid plan's request allowance as the provider reports it (apibara's quota headers). */
export interface ProviderQuota {
  used: number;
  remaining: number;
  limit: number;
  /** When the allowance resets (ISO time), if the provider says. */
  periodEnd: string | null;
}
