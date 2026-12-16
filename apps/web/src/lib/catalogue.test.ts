import { messages } from "@bas/i18n";
import { describe, expect, it } from "vitest";
import {
  cardWhen,
  damageLabel,
  formatCountdown,
  formatSaleTime,
  fuelLabel,
  photoSize,
  shortEngine,
  titleCase,
  vehicleTitle,
} from "./catalogue";

const { en, lt } = messages;

describe("lot display helpers", () => {
  it("title-cases shouting makes but keeps short brands and mixed case", () => {
    expect(titleCase("ACURA")).toBe("Acura");
    expect(titleCase("MERCEDES-BENZ")).toBe("Mercedes-Benz");
    expect(titleCase("GMC")).toBe("GMC");
    expect(vehicleTitle({ year: 2019, make: "GMC", model: "TERRAIN", trim: "SLT" })).toBe(
      "2019 GMC Terrain SLT",
    );
    expect(vehicleTitle({ year: null, make: "Ford", model: null })).toBe("Ford");
  });

  it("shortens engines and maps provider values to labels", () => {
    expect(shortEngine("2.3L I-4 DI, DOHC, VVT, turbo, 270HP")).toBe("2.3L I-4 DI");
    expect(fuelLabel("Gas", lt.values)).toBe("Benzinas");
    expect(fuelLabel("Flexiblefuel", en.values)).toBe("Flex fuel");
    expect(damageLabel("Front end", lt.values)).toBe("Priekis");
    expect(damageLabel("Something new", lt.values)).toBe("Something new");
  });

  it("asks the auctions for smaller photos", () => {
    expect(photoSize("https://cs.copart.com/v1/x/abc_hrs.jpg", "thumb")).toBe(
      "https://cs.copart.com/v1/x/abc_thb.jpg",
    );
    expect(
      photoSize("https://vis.iaai.com/resizer?imageKeys=1~I1&width=845&height=633", "card"),
    ).toBe("https://vis.iaai.com/resizer?imageKeys=1~I1&width=640&height=480");
    expect(photoSize("https://example.test/a.jpg", "card")).toBe("https://example.test/a.jpg");
  });

  it("formats sale times in Vilnius in each language", () => {
    const at = new Date("2026-11-27T15:00:00Z"); // 17:00 in Vilnius
    expect(formatSaleTime(at, "en")).toBe("Fri 27 Nov, 17:00");
    expect(formatSaleTime(at, "lt")).toBe("lapkričio 27 d. (pn.), 17:00");
    expect(formatCountdown(3 * 3_600_000 + 12 * 60_000, en.lotCard)).toBe("3 h 12 min");
    expect(formatCountdown(40 * 60_000, lt.lotCard)).toBe("40 min.");
  });

  it("counts down to the live auction inside 24 hours", () => {
    const now = new Date("2026-11-26T12:00:00Z");
    const soon = { saleAt: new Date("2026-11-26T18:00:00Z"), status: "upcoming" };
    expect(cardWhen(soon, now, "en", en.lotCard)).toEqual({
      text: "Auction in 6 h 0 min",
      urgent: true,
    });
    const later = { saleAt: new Date("2026-11-30T15:00:00Z"), status: "upcoming" };
    expect(cardWhen(later, now, "en", en.lotCard)).toEqual({
      text: "Sale Mon 30 Nov, 17:00",
      urgent: false,
    });
    const closed = { saleAt: new Date("2026-11-26T12:30:00Z"), status: "upcoming" };
    expect(cardWhen(closed, now, "en", en.lotCard).text).toBe("Auction in 30 min");
    const started = { saleAt: new Date("2026-11-26T11:30:00Z"), status: "live" };
    expect(cardWhen(started, now, "en", en.lotCard).text).toBe("Auction under way");
    expect(cardWhen({ saleAt: null, status: "upcoming" }, now, "lt", lt.lotCard).text).toBe(
      "Data dar nepaskelbta",
    );
  });
});
