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

/** What a cell should hold, for "… is not <expected>". */
export type CellExpectation =
  | { kind: "text" | "amount" | "percent" | "flag" | "days" | "state" | "port" | "auction" }
  | { kind: "oneOf"; options: string[] };

/** What is wrong with one cell, or with how a row's cells fit together. */
export type CellIssue =
  | { code: "empty" }
  | { code: "invalid"; value: string; expected: CellExpectation }
  | { code: "unknownYard"; auction: string; yardCode: string }
  | { code: "flatOrPercent" }
  | { code: "amountOrPercent" }
  | { code: "priceToAbove" }
  | { code: "stateOrYard" };

/**
 * One problem in an uploaded table, as data, so each language can word it (the web app's admin
 * messages). `errors` in a ReadResult holds the same problems in English.
 */
export type RateTableProblem =
  | { kind: "columns"; columns: string[] }
  | { kind: "cell"; line: number; column: string; issue: CellIssue }
  | { kind: "repeats"; line: number; earlier: number }
  | { kind: "overlap"; fee: string; from: string; next: string }
  | { kind: "more"; count: number };

class CellError extends Error {
  constructor(
    readonly column: string,
    readonly issue: CellIssue,
  ) {
    super(`${column}: ${issue.code}`);
  }
}

class RepeatError extends Error {
  constructor(readonly earlier: number) {
    super(`repeats line ${earlier}`);
  }
}

const EXPECTED_EN: Record<Exclude<CellExpectation["kind"], "oneOf">, string> = {
  text: "text",
  amount: "an amount like 25.00",
  percent: "a number like 21 or 5.5",
  flag: "true or false",
  days: "a whole number",
  state: "a two-letter code",
  port: "a port code from the ports list",
  auction: "copart or iaai",
};

function issueEnglish(column: string, issue: CellIssue): string {
  switch (issue.code) {
    case "empty":
      return `${column}: is empty`;
    case "invalid": {
      const expected =
        issue.expected.kind === "oneOf"
          ? `one of ${issue.expected.options.join(", ")}`
          : EXPECTED_EN[issue.expected.kind];
      return `${column}: "${issue.value}" is not ${expected}`;
    }
    case "unknownYard":
      return `${column}: no ${issue.auction} yard has the code "${issue.yardCode}"`;
    case "flatOrPercent":
      return `${column}: give flat_usd, percent or both`;
    case "amountOrPercent":
      return `${column}: give amount, percent or both`;
    case "priceToAbove":
      return `${column}: must be above price_from_usd (empty means no limit)`;
    case "stateOrYard":
      return `${column}: give a state, or an auction and yard_code`;
  }
}

/** A problem in English: the wording `errors` carries and the tests check. */
export function rateProblemEnglish(problem: RateTableProblem): string {
  switch (problem.kind) {
    case "columns":
      return `The first line should name the columns: ${problem.columns.join(", ")}`;
    case "cell":
      return `Line ${problem.line}, ${issueEnglish(problem.column, problem.issue)}`;
    case "repeats":
      return `Line ${problem.line}, repeats line ${problem.earlier}`;
    case "overlap":
      return `${problem.fee}: the band from ${problem.from} overlaps the band from ${problem.next}`;
    case "more":
      return `…and ${problem.count} more problems`;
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
    expected: CellExpectation,
    parse: (text: string) => T | undefined,
  ): T {
    const text = record.cells[header] ?? "";
    if (text === "") throw new CellError(header, { code: "empty" });
    const value = parse(text);
    if (value === undefined)
      throw new CellError(header, { code: "invalid", value: text, expected });
    return value;
  }
  const optional = <T>(
    header: string,
    expected: CellExpectation,
    parse: (text: string) => T | undefined,
  ) => ((record.cells[header] ?? "") === "" ? null : required(header, expected, parse));

  const decimal = (text: string) => (isDecimal(text) ? text : undefined);
  const amount: CellExpectation = { kind: "amount" };
  const percent: CellExpectation = { kind: "percent" };
  const textual: CellExpectation = { kind: "text" };
  const choice =
    <T extends string>(list: readonly T[]) =>
    (text: string) =>
      list.find((item) => item.toLowerCase() === text.toLowerCase());

  return {
    text: (header: string) => required(header, textual, (text) => text),
    optionalText: (header: string) => optional(header, textual, (text) => text),
    money: (header: string) => required(header, amount, parseAmount),
    optionalMoney: (header: string) => optional(header, amount, parseAmount),
    percent: (header: string) => required(header, percent, decimal),
    optionalPercent: (header: string) => optional(header, percent, decimal),
    oneOf: <T extends string>(header: string, list: readonly T[]) =>
      required(header, { kind: "oneOf", options: [...list] }, choice(list)),
    optionalOneOf: <T extends string>(header: string, list: readonly T[]) =>
      optional(header, { kind: "oneOf", options: [...list] }, choice(list)),
    flag: (header: string) =>
      optional(header, { kind: "flag" }, (text) => FLAGS[text.toLowerCase()]) ?? false,
    optionalDays: (header: string) =>
      optional(header, { kind: "days" }, (text) => (/^\d+$/.test(text) ? Number(text) : undefined)),
    state: (header: string) =>
      optional(header, { kind: "state" }, (text) =>
        /^[A-Za-z]{2}$/.test(text) ? text.toUpperCase() : undefined,
      ),
    port: (header: string) =>
      required(header, { kind: "port" }, (text) =>
        context.ports.find((port) => port.code === text.toUpperCase()),
      ).id,
    yard: (sourceHeader: string, codeHeader: string) => {
      const code = optional(codeHeader, textual, (text) => text);
      if (code === null) return null;
      const source = required(sourceHeader, { kind: "auction" }, choice(AUCTION_SOURCES));
      const yard = context.yards.find((y) => y.source === source && y.code === code);
      if (!yard) {
        throw new CellError(codeHeader, { code: "unknownYard", auction: source, yardCode: code });
      }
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
  /** Checks across rows. */
  check?(rows: Row[]): RateTableProblem[];
}

const dollars = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));
const portCode = (context: CsvContext, id: number) =>
  context.ports.find((port) => port.id === id)?.code ?? `#${id}`;

/** Bands of one fee must not overlap: each starts at or after the previous one ends. */
function overlappingBands(bands: FeeBand[]): RateTableProblem[] {
  const problems: RateTableProblem[] = [];
  const group = (band: FeeBand) => `${band.source} ${band.feeCode}`;
  const sorted = [...bands].sort(
    (a, b) => group(a).localeCompare(group(b)) || a.priceFromCents - b.priceFromCents,
  );
  sorted.forEach((band, i) => {
    const next = sorted[i + 1];
    if (!next || group(next) !== group(band)) return;
    if (band.priceToCents === null || band.priceToCents > next.priceFromCents)
      problems.push({
        kind: "overlap",
        fee: group(band),
        from: dollars(band.priceFromCents),
        next: dollars(next.priceFromCents),
      });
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
        throw new CellError("flat_usd", { code: "flatOrPercent" });
      if (band.priceToCents !== null && band.priceToCents <= band.priceFromCents)
        throw new CellError("price_to_usd", { code: "priceToAbove" });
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
      if (!yard && !state) throw new CellError("state", { code: "stateOrYard" });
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
        throw new CellError("amount", { code: "amountOrPercent" });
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
  | { ok: true; rows: RateTableRows[T][] }
  | { ok: false; errors: string[]; problems: RateTableProblem[] };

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
  const failed = (problems: RateTableProblem[]): ReadResult<T> => ({
    ok: false,
    problems,
    errors: problems.map(rateProblemEnglish),
  });
  if (!spec.headers.some((header) => headers.includes(header)))
    return failed([{ kind: "columns", columns: spec.headers }]);

  const rows: RateTableRows[T][] = [];
  const problems: RateTableProblem[] = [];
  const seen = new Map<string, number>();
  for (const record of records) {
    try {
      const row = spec.read(cellReader(record, context));
      const key = spec.key?.(row);
      const earlier = key === undefined ? undefined : seen.get(key);
      if (earlier !== undefined) throw new RepeatError(earlier);
      if (key !== undefined) seen.set(key, record.line);
      rows.push(row);
    } catch (error) {
      if (error instanceof CellError) {
        problems.push({
          kind: "cell",
          line: record.line,
          column: error.column,
          issue: error.issue,
        });
      } else if (error instanceof RepeatError) {
        problems.push({ kind: "repeats", line: record.line, earlier: error.earlier });
      } else {
        throw error;
      }
    }
  }
  if (problems.length === 0) problems.push(...(spec.check?.(rows) ?? []));
  if (problems.length > MAX_ERRORS) {
    problems.splice(MAX_ERRORS, Infinity, { kind: "more", count: problems.length - MAX_ERRORS });
  }
  return problems.length ? failed(problems) : { ok: true, rows };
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
