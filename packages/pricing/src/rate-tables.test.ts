import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv.ts";
import { RATE_TABLES, readRateTable, writeRateTable, type CsvContext } from "./rate-tables.ts";

const context: CsvContext = {
  ports: [
    { id: 1, code: "US-NJ", name: "Newark", country: "US", kind: "us_export", isActive: true },
    { id: 2, code: "US-SAV", name: "Savannah", country: "US", kind: "us_export", isActive: true },
    { id: 3, code: "US-HOU", name: "Houston", country: "US", kind: "us_export", isActive: true },
    { id: 4, code: "US-LA", name: "Los Angeles", country: "US", kind: "us_export", isActive: true },
    { id: 5, code: "LT-KLJ", name: "Klaipėda", country: "LT", kind: "eu_import", isActive: true },
  ],
  yards: [{ id: 70, source: "copart", code: "123" }],
};

describe("parseCsv", () => {
  it("reads quoted cells, doubled quotes and line breaks inside quotes", () => {
    const file = parseCsv(
      '\uFEFFCode,Label\r\nbroker_fee,"Fee, ""all in"""\r\n\r\nagent,"two\nlines"\n',
    );
    expect(file.headers).toEqual(["code", "label"]);
    expect(file.records).toEqual([
      { line: 2, cells: { code: "broker_fee", label: 'Fee, "all in"' } },
      { line: 4, cells: { code: "agent", label: "two\nlines" } },
    ]);
  });
});

describe("rate tables as CSV", () => {
  it("imports every file of the example card and writes it back unchanged", () => {
    for (const table of RATE_TABLES) {
      const csv = readFileSync(
        new URL(`../example-rate-card/${table}.csv`, import.meta.url),
        "utf8",
      );
      const read = readRateTable(table, csv, context);
      if (!read.ok) throw new Error(read.errors.join("\n"));
      const again = readRateTable(table, writeRateTable(table, read.rows, context), context);
      expect(again).toEqual(read);
    }
  });

  it("names the line and column of each problem", () => {
    const csv = [
      "source,fee_code,price_from_usd,price_to_usd,flat_usd,percent",
      "copart,buyer_fee,0,100,25,",
      "ebay,buyer_fee,0,,25,",
      "copart,gate_fee,0,,,",
      "copart,env_fee,100,50,5,",
      "copart,env_fee,0,,abc,",
    ].join("\n");
    expect(readRateTable("auction_fee_bands", csv, context)).toMatchObject({
      ok: false,
      errors: [
        'Line 3, source: "ebay" is not one of copart, iaai',
        "Line 4, flat_usd: give flat_usd, percent or both",
        "Line 5, price_to_usd: must be above price_from_usd (empty means no limit)",
        'Line 6, flat_usd: "abc" is not an amount like 25.00',
      ],
      // The same problems as data, for the admin page to word in Lithuanian or English.
      problems: [
        {
          kind: "cell",
          line: 3,
          column: "source",
          issue: {
            code: "invalid",
            value: "ebay",
            expected: { kind: "oneOf", options: ["copart", "iaai"] },
          },
        },
        { kind: "cell", line: 4, column: "flat_usd", issue: { code: "flatOrPercent" } },
        { kind: "cell", line: 5, column: "price_to_usd", issue: { code: "priceToAbove" } },
        {
          kind: "cell",
          line: 6,
          column: "flat_usd",
          issue: { code: "invalid", value: "abc", expected: { kind: "amount" } },
        },
      ],
    });
  });

  it("refuses overlapping bands of one fee", () => {
    const csv =
      "source,fee_code,price_from_usd,price_to_usd,flat_usd\ncopart,buyer_fee,0,,25\ncopart,buyer_fee,100,200,30\niaai,buyer_fee,0,,25";
    expect(readRateTable("auction_fee_bands", csv, context)).toMatchObject({
      ok: false,
      errors: ["copart buyer_fee: the band from 0.00 overlaps the band from 100.00"],
    });
  });

  it("refuses repeated rows and unknown ports or yards", () => {
    const csv = [
      "auction,yard_code,state,export_port_code,vehicle_type,price_usd",
      ",,TX,US-HOU,car,350",
      ",,TX,US-HOU,,400",
      "copart,999,,US-HOU,car,325",
      "copart,123,,US-XX,car,325",
      ",,,US-HOU,car,1",
    ].join("\n");
    expect(readRateTable("towing_rates", csv, context)).toMatchObject({
      ok: false,
      errors: [
        "Line 3, repeats line 2",
        'Line 4, yard_code: no copart yard has the code "999"',
        'Line 5, export_port_code: "US-XX" is not a port code from the ports list',
        "Line 6, state: give a state, or an auction and yard_code",
      ],
    });
  });

  it("writes a yard's auction and code for yard rates", () => {
    const csv = "auction,yard_code,state,export_port_code,price_usd\ncopart,123,,us-nj,325";
    const read = readRateTable("towing_rates", csv, context);
    expect(read).toEqual({
      ok: true,
      rows: [{ yardId: 70, state: null, portId: 1, vehicleType: "car", priceUsdCents: 32_500 }],
    });
    if (read.ok)
      expect(writeRateTable("towing_rates", read.rows, context)).toContain(
        "copart,123,,US-NJ,car,325.00",
      );
  });

  it("asks for the column names when the first line is not a header", () => {
    expect(readRateTable("tax_rates", "customs_duty,0,CIF", context)).toMatchObject({
      ok: false,
      errors: ["The first line should name the columns: code, rate_percent, basis, notes"],
    });
  });
});
