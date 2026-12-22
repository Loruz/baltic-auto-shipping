import { messages } from "@bas/i18n";
import { readRateTable } from "@bas/pricing";
import { describe, expect, it } from "vitest";
import { rateProblemText } from "./rate-problems";

describe("rate table problems in the console language", () => {
  it("words each problem the package reports, in Lithuanian", () => {
    const csv =
      "source,fee_code,price_from_usd,price_to_usd,flat_usd,percent\nebay,buyer_fee,0,,25,\ncopart,env_fee,0,,,";
    const read = readRateTable("auction_fee_bands", csv, { ports: [], yards: [] });
    if (read.ok) throw new Error("expected problems");
    expect(read.problems.map((p) => rateProblemText(p, messages.lt.admin))).toEqual([
      "2 eilutė, source: „ebay“ nėra viena iš: copart, iaai",
      "3 eilutė, flat_usd: nurodykite flat_usd, percent arba abu",
    ]);
    // English matches the package's own wording.
    expect(read.problems.map((p) => rateProblemText(p, messages.en.admin))).toEqual(read.errors);
  });
});
