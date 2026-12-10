/**
 * Landed-cost calculator (plan §4.6, B9): one pure function over a rate card and an exchange rate.
 * It runs on the server and in the browser (the lot page and /calculator recalculate as you type).
 */
import { scaleCents } from "./decimal.ts";
import type {
  AuctionSource,
  Currency,
  FeeBand,
  FixedFee,
  FxRate,
  Port,
  RateCard,
  TaxCode,
  VehicleType,
} from "./types.ts";

/** Klaipėda: the destination when the customer picks none. */
export const DEFAULT_DESTINATION_CODE = "LT-KLJ";

/** The reverse calculator's upper limit when the plan has no per-lot cap (plan §4.6). */
export const REVERSE_LIMIT_USD_CENTS = 250_000_00;

export interface LandedCostOptions {
  /** Electric or hybrid: adds the `ev_surcharge` fee. */
  ev?: boolean;
}

/** Fixed fees that apply only when the customer ticks the matching option. */
export const OPTION_FEES: Readonly<Record<string, keyof LandedCostOptions>> = {
  ev_surcharge: "ev",
};

export interface LandedCostInput {
  source: AuctionSource;
  bidUsdCents: number;
  yardId: number | null;
  /** Two-letter state or province of the yard; the towing fallback when the yard has no rate. */
  yardState: string | null;
  vehicleType: VehicleType;
  /** The customer's export port; without one the cheapest towing + ocean route is used. */
  exportPortId?: number;
  destinationPortId?: number;
  options?: LandedCostOptions;
}

/** What decides the route: where the car is, what it is and where it goes. */
export type RouteInput = Pick<
  LandedCostInput,
  "yardId" | "yardState" | "vehicleType" | "destinationPortId"
>;

export type CostLineKind =
  "hammer" | "auction_fee" | "towing" | "ocean" | "customs_duty" | "import_vat" | "fee" | "fee_vat";

export interface CostLine {
  kind: CostLineKind;
  /** The fee code for `auction_fee`, `fee` and `fee_vat` lines. */
  code?: string;
  /** The rate card's own name for `fee` and `fee_vat` lines. */
  label?: string;
  /** The rate behind duty, import VAT and fee VAT lines ("21.000"). */
  percent?: string;
  currency: Currency;
  /** In `currency`. Null when the rate card has no rate for it: "price on request". */
  amountCents: number | null;
  eurCents: number | null;
}

/** One way to ship the car: towing to a US port, then ocean freight to the destination. */
export interface Route {
  exportPort: Port;
  towingUsdCents: number | null;
  oceanUsdCents: number | null;
}

export interface LandedCost {
  lines: CostLine[];
  /** Optional fees: shown as possible extras, never in the total. */
  extras: CostLine[];
  /** Sum of the EUR lines; null when any line is "price on request". */
  totalEurCents: number | null;
  exportPort: Port | null;
  destination: Port | null;
  rateCardId: number;
  fx: FxRate;
}

const isComplete = (route: Route) => route.towingUsdCents !== null && route.oceanUsdCents !== null;
const routeCost = (route: Route) => (route.towingUsdCents ?? 0) + (route.oceanUsdCents ?? 0);

/** Sum of the lines' EUR amounts, or null when one of them is missing. */
function sumEur(lines: CostLine[]): number | null {
  let total = 0;
  for (const line of lines) {
    if (line.eurCents === null) return null;
    total += line.eurCents;
  }
  return total;
}

export function destinationPort(card: RateCard, destinationPortId?: number): Port | null {
  return (
    card.ports.find((port) =>
      destinationPortId === undefined
        ? port.code === DEFAULT_DESTINATION_CODE
        : port.id === destinationPortId,
    ) ?? null
  );
}

/** Towing to one port: the yard's own rate wins over its state's rate. */
function towingTo(card: RateCard, input: RouteInput, portId: number): number | null {
  const rates = card.towing.filter(
    (rate) => rate.portId === portId && rate.vehicleType === input.vehicleType,
  );
  const yardRate = rates.find((rate) => input.yardId !== null && rate.yardId === input.yardId);
  const stateRate = rates.find((rate) => rate.yardId === null && rate.state === input.yardState);
  return (yardRate ?? stateRate)?.priceUsdCents ?? null;
}

function oceanFrom(
  card: RateCard,
  input: RouteInput,
  fromPortId: number,
  toPortId: number,
): number | null {
  const rate = card.ocean.find(
    (r) =>
      r.fromPortId === fromPortId &&
      r.toPortId === toPortId &&
      r.vehicleType === input.vehicleType &&
      r.method === "container",
  );
  return rate?.priceUsdCents ?? null;
}

/**
 * Every active US export port with its towing and ocean prices, cheapest complete route first.
 * Routes with a missing rate come last, so the export-port picker can still list them.
 */
export function routeOptions(card: RateCard, input: RouteInput): Route[] {
  const destination = destinationPort(card, input.destinationPortId);
  const routes = card.ports
    .filter((port) => port.kind === "us_export" && port.isActive)
    .map((exportPort) => ({
      exportPort,
      towingUsdCents: towingTo(card, input, exportPort.id),
      oceanUsdCents: destination ? oceanFrom(card, input, exportPort.id, destination.id) : null,
    }));
  return routes.sort(
    (a, b) =>
      Number(isComplete(b)) - Number(isComplete(a)) ||
      routeCost(a) - routeCost(b) ||
      a.exportPort.code.localeCompare(b.exportPort.code),
  );
}

function chooseRoute(card: RateCard, input: LandedCostInput): Route | null {
  const routes = routeOptions(card, input);
  if (input.exportPortId === undefined) {
    const cheapest = routes[0];
    return cheapest && isComplete(cheapest) ? cheapest : null;
  }
  return routes.find((route) => route.exportPort.id === input.exportPortId) ?? null;
}

/** The band of `feeCode` that holds the bid: `price_from ≤ bid < price_to`. */
export function feeBandFor(
  bands: FeeBand[],
  source: AuctionSource,
  feeCode: string,
  bidUsdCents: number,
): FeeBand | undefined {
  return bands.find(
    (band) =>
      band.source === source &&
      band.feeCode === feeCode &&
      band.priceFromCents <= bidUsdCents &&
      (band.priceToCents === null || bidUsdCents < band.priceToCents),
  );
}

const percentOf = (cents: number, percent: string | null) =>
  percent === null ? 0 : scaleCents(cents, percent, 100);

/** The fee codes of one auction, in rate-card order. */
function auctionFeeCodes(card: RateCard, source: AuctionSource): string[] {
  return [...new Set(card.feeBands.filter((b) => b.source === source).map((band) => band.feeCode))];
}

/** One row per fee code: the row for this vehicle type, otherwise the row for every type. */
function applicableFees(card: RateCard, input: LandedCostInput): FixedFee[] {
  const codes = [...new Set(card.fixedFees.map((fee) => fee.code))];
  return codes.flatMap((code) => {
    const option = OPTION_FEES[code];
    if (option && !input.options?.[option]) return [];
    const rows = card.fixedFees.filter((fee) => fee.code === code);
    const fee =
      rows.find((row) => row.vehicleType === input.vehicleType) ??
      rows.find((row) => row.vehicleType === null);
    return fee ? [fee] : [];
  });
}

export function calculateLandedCost(
  input: LandedCostInput,
  card: RateCard,
  fx: FxRate,
): LandedCost {
  const bid = input.bidUsdCents;
  const toEur = (cents: number) => scaleCents(cents, fx.usdToEur);
  const line = (
    kind: CostLineKind,
    currency: Currency,
    amountCents: number | null,
    extra: Pick<CostLine, "code" | "label" | "percent"> = {},
  ): CostLine => ({
    kind,
    currency,
    amountCents,
    eurCents: amountCents === null ? null : currency === "EUR" ? amountCents : toEur(amountCents),
    ...extra,
  });

  // Customs value (CIF): the car, its auction fees and its way to Europe.
  const route = chooseRoute(card, input);
  const cifLines = [
    line("hammer", "USD", bid),
    ...auctionFeeCodes(card, input.source).map((code) => {
      const band = feeBandFor(card.feeBands, input.source, code, bid);
      const amount = band ? (band.flatUsdCents ?? 0) + percentOf(bid, band.percent) : null;
      return line("auction_fee", "USD", amount, { code });
    }),
    line("towing", "USD", route?.towingUsdCents ?? null),
    line("ocean", "USD", route?.oceanUsdCents ?? null),
  ];
  const customsValue = sumEur(cifLines);

  const feeAmount = (fee: FixedFee) =>
    (fee.amountCents ?? 0) + percentOf(fee.currency === "USD" ? bid : toEur(bid), fee.percent);
  const feeLine = (fee: FixedFee) =>
    line("fee", fee.currency, feeAmount(fee), { code: fee.code, label: fee.label });
  /** The fee, then its VAT as a line of its own when the fee carries VAT. */
  const feeLines = (fee: FixedFee): CostLine[] => {
    if (!fee.vatRate || Number(fee.vatRate) === 0) return [feeLine(fee)];
    const vat = scaleCents(feeAmount(fee), fee.vatRate, 100);
    const about = { code: fee.code, label: fee.label, percent: fee.vatRate };
    return [feeLine(fee), line("fee_vat", fee.currency, vat, about)];
  };
  const fees = applicableFees(card, input);
  const charged = fees.filter((fee) => !fee.isOptional);
  const extras = fees.filter((fee) => fee.isOptional).flatMap(feeLines);

  const tax = (code: TaxCode, base: number | null) => {
    const rate = card.taxes.find((t) => t.code === code);
    const amount = rate && base !== null ? scaleCents(base, rate.ratePercent, 100) : null;
    return line(code, "EUR", amount, rate ? { percent: rate.ratePercent } : {});
  };
  const duty = tax("customs_duty", customsValue);
  const feesInVatBase = sumEur(charged.filter((fee) => fee.inVatBase).map(feeLine));
  const vatBase =
    customsValue === null || duty.eurCents === null || feesInVatBase === null
      ? null
      : customsValue + duty.eurCents + feesInVatBase;
  const importVat = tax("import_vat", vatBase);

  const lines = [...cifLines, duty, importVat, ...charged.flatMap(feeLines)];
  return {
    lines,
    extras,
    totalEurCents: sumEur(lines),
    exportPort: route?.exportPort ?? null,
    destination: destinationPort(card, input.destinationPortId),
    rateCardId: card.id,
    fx,
  };
}

/**
 * Only the rows one lot can use (its auction's fees, its yard's and state's towing), so a lot page
 * sends the browser a few rows instead of the whole card. Results are the same as with `card`.
 */
export function rateCardForLot(
  card: RateCard,
  lot: Pick<LandedCostInput, "source" | "yardId" | "yardState">,
): RateCard {
  return {
    ...card,
    feeBands: card.feeBands.filter((band) => band.source === lot.source),
    towing: card.towing.filter((rate) =>
      rate.yardId === null ? rate.state === lot.yardState : rate.yardId === lot.yardId,
    ),
  };
}

export type ReverseResult =
  | { kind: "bid"; bidUsdCents: number }
  /** Even a $0 bid costs more than the target. */
  | { kind: "not_possible" }
  /** A rate is missing ("price on request"), so no total exists to aim at. */
  | { kind: "unavailable" };

/**
 * "I want to pay at most € X delivered" → the highest whole-dollar bid whose total stays within it
 * (plan §4.6 "Reverse calculator"). Binary search between $0 and `limitUsdCents`.
 */
export function maxBidForTarget(
  input: Omit<LandedCostInput, "bidUsdCents">,
  card: RateCard,
  fx: FxRate,
  targetEurCents: number,
  limitUsdCents = REVERSE_LIMIT_USD_CENTS,
): ReverseResult {
  const totalAt = (dollars: number) =>
    calculateLandedCost({ ...input, bidUsdCents: dollars * 100 }, card, fx).totalEurCents;
  const atZero = totalAt(0);
  if (atZero === null) return { kind: "unavailable" };
  if (atZero > targetEurCents) return { kind: "not_possible" };

  let low = 0; // total(low) ≤ target
  let high = Math.floor(limitUsdCents / 100);
  if ((totalAt(high) ?? Infinity) <= targetEurCents)
    return { kind: "bid", bidUsdCents: high * 100 };
  // Invariant: total(low) ≤ target < total(high).
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if ((totalAt(middle) ?? Infinity) <= targetEurCents) low = middle;
    else high = middle;
  }
  return { kind: "bid", bidUsdCents: low * 100 };
}
