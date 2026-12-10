/**
 * A rate card as the calculator reads it (plan §4.6, schema "Pricing"). Field names follow the
 * database rows; percentages and exchange rates stay decimal strings, money stays integer cents.
 */

export const AUCTION_SOURCES = ["copart", "iaai"] as const;
export type AuctionSource = (typeof AUCTION_SOURCES)[number];

export const VEHICLE_TYPES = ["car", "motorcycle", "truck", "atv", "other"] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

export const PORT_KINDS = ["us_export", "eu_import"] as const;
export type PortKind = (typeof PORT_KINDS)[number];

export const SHIPPING_METHODS = ["container", "roro"] as const;
export type ShippingMethod = (typeof SHIPPING_METHODS)[number];

export const CURRENCIES = ["USD", "EUR"] as const;
export type Currency = (typeof CURRENCIES)[number];

export interface Port {
  id: number;
  code: string;
  name: string;
  country: string;
  kind: PortKind;
  isActive: boolean;
}

/** One price band of an auction fee: `price_from ≤ bid < price_to` (null `to` = no limit). */
export interface FeeBand {
  source: AuctionSource;
  feeCode: string;
  priceFromCents: number;
  priceToCents: number | null;
  flatUsdCents: number | null;
  /** "5.000" means 5 % of the bid. */
  percent: string | null;
}

/** Yard (or, when `yardId` is null, the whole state) → US export port. */
export interface TowingRate {
  yardId: number | null;
  state: string | null;
  portId: number;
  vehicleType: VehicleType;
  priceUsdCents: number;
}

export interface OceanRate {
  fromPortId: number;
  toPortId: number;
  vehicleType: VehicleType;
  method: ShippingMethod;
  priceUsdCents: number;
  transitDaysMin: number | null;
  transitDaysMax: number | null;
}

/** Broker fee, customs agent, unloading, EV handling… */
export interface FixedFee {
  code: string;
  label: string;
  currency: Currency;
  amountCents: number | null;
  /** Percent of the bid, added to `amountCents`. */
  percent: string | null;
  /** VAT charged on this fee, shown as its own line ("21.00"). */
  vatRate: string | null;
  /** Null: every vehicle type. A row for the exact type wins over the null row. */
  vehicleType: VehicleType | null;
  /** Shown under "possible extras" and left out of the total. */
  isOptional: boolean;
  /** Part of the import-VAT base (confirm each fee with the customs agent). */
  inVatBase: boolean;
}

export const TAX_CODES = ["customs_duty", "import_vat"] as const;
export type TaxCode = (typeof TAX_CODES)[number];

export interface TaxRate {
  code: TaxCode;
  ratePercent: string;
  basis: string;
  notes: string | null;
}

export interface RateCard {
  id: number;
  name: string;
  ports: Port[];
  feeBands: FeeBand[];
  towing: TowingRate[];
  ocean: OceanRate[];
  fixedFees: FixedFee[];
  taxes: TaxRate[];
}

/** The ECB reference rate used for every USD → EUR conversion in one quote. */
export interface FxRate {
  /** YYYY-MM-DD */
  date: string;
  /** EUR for one USD, e.g. "0.865052". */
  usdToEur: string;
}
