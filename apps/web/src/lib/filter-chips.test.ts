import { messages } from "@bas/i18n";
import { parseCatalogueParams } from "@bas/search";
import { describe, expect, it } from "vitest";
import { activeFilterChips } from "./filter-chips";

const chipsFor = (params: Record<string, string | string[]>) =>
  activeFilterChips(parseCatalogueParams(params), messages.en, String);

describe("activeFilterChips", () => {
  it("has no chips without filters", () => {
    expect(chipsFor({})).toEqual([]);
  });

  it("gives one chip per active filter, in the panel's order", () => {
    const chips = chipsFor({
      q: "camry",
      source: ["copart", "iaai"],
      make: "TOYOTA",
      model: "CAMRY",
      yearFrom: "2015",
      odometerMax: "90000",
      damage: "Front end",
      sale: "24h",
      runDrive: "1",
    });
    expect(chips.map((c) => c.label)).toEqual([
      "“camry”",
      "Copart",
      "IAAI",
      "Toyota",
      "Camry",
      "2015–",
      "Up to 90000 mi",
      "Front end",
      "Next 24 hours",
      "Run and drive only",
    ]);
  });

  it("removes just its own filter; the make chip takes the model with it", () => {
    const chips = chipsFor({ source: ["copart", "iaai"], make: "TOYOTA", model: "CAMRY" });
    expect(chips.find((c) => c.label === "IAAI")!.remove).toEqual({ sources: ["copart"] });
    expect(chips.find((c) => c.label === "Toyota")!.remove).toEqual({
      make: undefined,
      model: undefined,
    });
  });
});
