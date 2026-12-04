import { describe, expect, it } from "vitest";
import tokens from "@/styles/design-tokens.json";
import { cn, TYPE_STYLES } from "./utils";

describe("cn", () => {
  it("knows exactly the design-system type styles", () => {
    const fromTokens = tokens.type.groups.flatMap((g) => g.styles.map((s) => s.name));
    expect(TYPE_STYLES).toEqual(fromTokens);
  });

  it("keeps a type style next to a text colour", () => {
    expect(cn("text-heading-m text-foreground")).toBe("text-heading-m text-foreground");
    expect(cn("text-body-strong", "text-primary-foreground")).toBe(
      "text-body-strong text-primary-foreground",
    );
  });

  it("still lets a later type style win over an earlier one", () => {
    expect(cn("text-body", "text-heading-s")).toBe("text-heading-s");
  });
});

it("fills message placeholders and leaves unknown ones", async () => {
  const { fill } = await import("./locale");
  expect(fill("{name} plan · {bids} bids {x}", { name: "Pro", bids: 10 })).toBe(
    "Pro plan · 10 bids {x}",
  );
});
