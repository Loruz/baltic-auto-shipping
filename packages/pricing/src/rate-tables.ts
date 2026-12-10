/**
 * The rate-card tables as CSV, in the column layout of the broker templates
 * (`phase-0/rate-templates/`). Amounts are written in dollars or euros ("25.00"); unknown columns
 * such as `notes` are ignored, so a filled-in template imports as it is.
 */
import { parseCsv, toCsv, type CsvRecord } from "./csv.ts";
import { isDecimal } from "./decimal.ts";
import {
  AUCTION_SOURCES,
  CURRENCIES,
  SHIPPING_METHODS,
  TAX_CODES,
  VEHICLE_TYPES,
  type AuctionSource,
  type FeeBand,
  type FixedFee,
  type OceanRate,
  type Port,
  type TaxRate,
  type TowingRate,
} from "./types.ts";

export const RATE_TABLES = [
  "auction_fee_bands",
  "towing_rates",
  "ocean_rates",
  "fixed_fees",
  "tax_rates",
] as const;
export type RateTable = (typeof RATE_TABLES)[number];

export interface RateTableRows {
  auction_fee_bands: FeeBand;
  towing_rates: TowingRate;
  ocean_rates: OceanRate;
  fixed_fees: FixedFee;
  tax_rates: TaxRate;
}

/** A yard as a towing row names it: its auction and the auction's own yard code. */
export interface YardRef {
  id: number;
  source: AuctionSource;
  code: string;
}

/** What CSV cells refer to: ports by code, yards by auction + code. */
export interface CsvContext {
  ports: Port[];
  yards: YardRef[];
}

class CellError extends Error {
  constructor(header: string, problem: string) {
    super(`${header}: ${problem}`);
  }
}

/** "1 150.5" → 115050. Whole cents only, never a float. */
function parseAmount(text: string): number | undefined {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.replace(/\s/g, ""));
  if (!match) return undefined;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : undefined;
}

const FLAGS: Record<string, boolean> = {
  true: true,
  yes: true,
  "1": true,
  false: false,
  no: false,
  "0": false,
};

/** Typed reads of one CSV record; each throws a CellError naming the column. */
function cellReader(record: CsvRecord, context: CsvContext) {
  function required<T>(
    header: string,
    expected: string,
    parse: (text: string) => T | undefined,
  ): T {
    const text = record.cells[header] ?? "";
    if (text === "") throw new CellError(header, "is empty");
    const value = parse(text);
    if (value === undefined) throw new CellError(header, `"${text}" is not ${expected}`);
    return value;
  }
  const optional = <T>(header: string, expected: string, parse: (text: string) => T | undefined) =>
    (record.cells[header] ?? "") === "" ? null : required(header, expected, parse);

  const decimal = (text: string) => (isDecimal(text) ? text : undefined);
  const amount = "an amount like 25.00";
  const percent = "a number like 21 or 5.5";
  const choice =
    <T extends string>(list: readonly T[]) =>
    (text: string) =>
      list.find((item) => item.toLowerCase() === text.toLowerCase());

  return {
    text: (header: string) => required(header, "text", (text) => text),
    optionalText: (header: string) => optional(header, "text", (text) => text),
    money: (header: string) => required(header, amount, parseAmount),
    optionalMoney: (header: string) => optional(header, amount, parseAmount),
    percent: (header: string) => required(header, percent, decimal),
    optionalPercent: (header: string) => optional(header, percent, decimal),
    oneOf: <T extends string>(header: string, list: readonly T[]) =>
      required(header, `one of ${list.join(", ")}`, choice(list)),
    optionalOneOf: <T extends string>(header: string, list: readonly T[]) =>
      optional(header, `one of ${list.join(", ")}`, choice(list)),
    flag: (header: string) =>
      optional(header, "true or false", (text) => FLAGS[text.toLowerCase()]) ?? false,
    optionalDays: (header: string) =>
      optional(header, "a whole number", (text) => (/^\d+$/.test(text) ? Number(text) : undefined)),
    state: (header: string) =>
      optional(header, "a two-letter code", (text) =>
        /^[A-Za-z]{2}$/.test(text) ? text.toUpperCase() : undefined,
      ),
    port: (header: string) =>
      required(header, "a port code from the ports list", (text) =>
        context.ports.find((port) => port.code === text.toUpperCase()),
      ).id,
    yard: (sourceHeader: string, codeHeader: string) => {
      const code = optional(codeHeader, "text", (text) => text);
      if (code === null) return null;
      const source = required(sourceHeader, "copart or iaai", choice(AUCTION_SOURCES));
      const yard = context.yards.find((y) => y.source === source && y.code === code);
      if (!yard) throw new CellError(codeHeader, `no ${source} yard has the code "${code}"`);
      return yard;
    },
  };
}
type CellReader = ReturnType<typeof cellReader>;

interface TableSpec<Row> {
  headers: string[];
  read(cells: CellReader): Row;
  write(row: Row, context: CsvContext): (string | number | null)[];
  /** Rows that must not repeat, like the table's unique index. */
  key?(row: Row): string;
  /** Checks across rows; returns problems as text. */
  check?(rows: Row[]): string[];
}

const dollars = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));
const portCode = (context: CsvContext, id: number) =>
  context.ports.find((port) => port.id === id)?.code ?? `#${id}`;

/** Bands of one fee must not overlap: each starts at or after the previous one ends. */
function overlappingBands(bands: FeeBand[]): string[] {
  const problems: string[] = [];
  const group = (band: FeeBand) => `${band.source} ${band.feeCode}`;
  const sorted = [...bands].sort(
    (a, b) => group(a).localeCompare(group(b)) || a.priceFromCents - b.priceFromCents,
  );
  sorted.forEach((band, i) => {
    const next = sorted[i + 1];
    if (!next || group(next) !== group(band)) return;
    if (band.priceToCents === null || band.priceToCents > next.priceFromCents)
      problems.push(
        `${band.source} ${band.feeCode}: the band from ${dollars(band.priceFromCents)} overlaps the band from ${dollars(next.priceFromCents)}`,
      );
  });
  return problems;
}

const SPECS: { [T in RateTable]: TableSpec<RateTableRows[T]> } = {
  auction_fee_bands: {
    headers: ["source", "fee_code", "price_from_usd", "price_to_usd", "flat_usd", "percent"],
    read: (c) => {
      const band: FeeBand = {
        source: c.oneOf("source", AUCTION_SOURCES),
        feeCode: c.text("fee_code").toLowerCase(),
        priceFromCents: c.money("price_from_usd"),
        priceToCents: c.optionalMoney("price_to_usd"),
        flatUsdCents: c.optionalMoney("flat_usd"),
        percent: c.optionalPercent("percent"),
      };
      if (band.flatUsdCents === null && band.percent === null)
        throw new CellError("flat_usd", "give flat_usd, percent or both");
      if (band.priceToCents !== null && band.priceToCents <= band.priceFromCents)
        throw new CellError("price_to_usd", "must be above price_from_usd (empty means no limit)");
      return band;
    },
    write: (b) => [
      b.source,
      b.feeCode,
      dollars(b.priceFromCents),
      dollars(b.priceToCents),
      dollars(b.flatUsdCents),
      b.percent,
    ],
    check: overlappingBands,
  },
  towing_rates: {
    headers: ["auction", "yard_code", "state", "export_port_code", "vehicle_type", "price_usd"],
    read: (c) => {
      const yard = c.yard("auction", "yard_code");
      const state = c.state("state");
      if (!yard && !state)
        throw new CellError("state", "give a state, or an auction and yard_code");
      return {
        yardId: yard?.id ?? null,
        state,
        portId: c.port("export_port_code"),
        vehicleType: c.optionalOneOf("vehicle_type", VEHICLE_TYPES) ?? "car",
        priceUsdCents: c.money("price_usd"),
      };
    },
    write: (r, context) => {
      const yard = context.yards.find((y) => y.id === r.yardId);
      return [
        yard?.source ?? "",
        yard?.code ?? "",
        r.state,
        portCode(context, r.portId),
        r.vehicleType,
        dollars(r.priceUsdCents),
      ];
    },
    key: (r) => `${r.yardId ?? r.state} ${r.portId} ${r.vehicleType}`,
  },
  ocean_rates: {
    headers: [
      "from_port_code",
      "to_port_code",
      "vehicle_type",
      "method",
      "price_usd",
      "transit_days_min",
      "transit_days_max",
    ],
    read: (c) => ({
      fromPortId: c.port("from_port_code"),
      toPortId: c.port("to_port_code"),
      vehicleType: c.optionalOneOf("vehicle_type", VEHICLE_TYPES) ?? "car",
      method: c.optionalOneOf("method", SHIPPING_METHODS) ?? "container",
      priceUsdCents: c.money("price_usd"),
      transitDaysMin: c.optionalDays("transit_days_min"),
      transitDaysMax: c.optionalDays("transit_days_max"),
    }),
    write: (r, context) => [
      portCode(context, r.fromPortId),
      portCode(context, r.toPortId),
      r.vehicleType,
      r.method,
      dollars(r.priceUsdCents),
      r.transitDaysMin,
      r.transitDaysMax,
    ],
    key: (r) => `${r.fromPortId} ${r.toPortId} ${r.vehicleType} ${r.method}`,
  },
  fixed_fees: {
    headers: [
      "code",
      "label",
      "currency",
      "amount",
      "percent",
      "vat_rate_percent",
      "vehicle_type",
      "is_optional",
      "in_vat_base",
    ],
    read: (c) => {
      const fee: FixedFee = {
        code: c.text("code").toLowerCase(),
        label: c.text("label"),
        currency: c.oneOf("currency", CURRENCIES),
        amountCents: c.optionalMoney("amount"),
        percent: c.optionalPercent("percent"),
        vatRate: c.optionalPercent("vat_rate_percent"),
        vehicleType: c.optionalOneOf("vehicle_type", VEHICLE_TYPES),
        isOptional: c.flag("is_optional"),
        inVatBase: c.flag("in_vat_base"),
      };
      if (fee.amountCents === null && fee.percent === null)
        throw new CellError("amount", "give amount, percent or both");
      return fee;
    },
    write: (f) => [
      f.code,
      f.label,
      f.currency,
      dollars(f.amountCents),
      f.percent,
      f.vatRate,
      f.vehicleType,
      String(f.isOptional),
      String(f.inVatBase),
    ],
    key: (f) => `${f.code} ${f.vehicleType ?? "all"}`,
  },
  tax_rates: {
    headers: ["code", "rate_percent", "basis", "notes"],
    read: (c) => ({
      code: c.oneOf("code", TAX_CODES),
      ratePercent: c.percent("rate_percent"),
      basis: c.text("basis"),
      notes: c.optionalText("notes"),
    }),
    write: (t) => [t.code, t.ratePercent, t.basis, t.notes],
    key: (t) => t.code,
  },
};

export type ReadResult<T extends RateTable> =
  { ok: true; rows: RateTableRows[T][] } | { ok: false; errors: string[] };

/** At most this many problems are listed; the rest are summed up in one line. */
const MAX_ERRORS = 20;

/** Reads one table from CSV; every problem is reported with its line number. */
export function readRateTable<T extends RateTable>(
  table: T,
  text: string,
  context: CsvContext,
): ReadResult<T> {
  const spec = SPECS[table] as TableSpec<RateTableRows[T]>;
  const { headers, records } = parseCsv(text);
  if (!spec.headers.some((header) => headers.includes(header)))
    return {
      ok: false,
      errors: [`The first line should name the columns: ${spec.headers.join(", ")}`],
    };

  const rows: RateTableRows[T][] = [];
  const errors: string[] = [];
  const seen = new Map<string, number>();
  for (const record of records) {
    try {
      const row = spec.read(cellReader(record, context));
      const key = spec.key?.(row);
      const earlier = key === undefined ? undefined : seen.get(key);
      if (earlier !== undefined) throw new Error(`repeats line ${earlier}`);
      if (key !== undefined) seen.set(key, record.line);
      rows.push(row);
    } catch (error) {
      errors.push(`Line ${record.line}, ${(error as Error).message}`);
    }
  }
  if (errors.length === 0) errors.push(...(spec.check?.(rows) ?? []));
  if (errors.length > MAX_ERRORS)
    errors.splice(MAX_ERRORS, Infinity, `…and ${errors.length - MAX_ERRORS} more problems`);
  return errors.length ? { ok: false, errors } : { ok: true, rows };
}

export function writeRateTable<T extends RateTable>(
  table: T,
  rows: RateTableRows[T][],
  context: CsvContext,
): string {
  const spec = SPECS[table] as TableSpec<RateTableRows[T]>;
  const cells = rows.map((row) =>
    spec.write(row, context).map((cell) => (cell === null ? "" : String(cell))),
  );
  return toCsv(spec.headers, cells);
}

export const rateTableHeaders = (table: RateTable) => SPECS[table].headers;
