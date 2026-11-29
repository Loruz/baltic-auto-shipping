import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildTokensCss, type DesignTokens } from "./build-tokens";

const real = JSON.parse(
  readFileSync(new URL("../src/styles/design-tokens.json", import.meta.url), "utf8"),
) as DesignTokens;

const tiny: DesignTokens = {
  name: "Test",
  color: {
    themes: [{ id: "light" }, { id: "dark" }],
    tokens: [
      { name: "brand", value: { light: "#204D85", dark: "#8DB4E8" } },
      { name: "link", value: "{brand}" },
    ],
  },
  type: {
    families: { sans: "Plex, sans-serif" },
    groups: [
      {
        name: "Figures",
        family: "sans",
        styles: [{ name: "figure-m", fontSize: "20px", lineHeight: "26px", fontWeight: 600 }],
      },
    ],
  },
  spacing: { tokens: [{ name: "space-1", value: "4px" }] },
  radius: { tokens: [{ name: "radius-md", value: "8px" }] },
  shadow: { tokens: [] },
};

describe("buildTokensCss", () => {
  const css = buildTokensCss(tiny);

  it("prefixes every variable with --ds-", () => {
    expect(css).toContain("--ds-brand: #204D85;");
    expect(css).toContain("--ds-radius-md: 8px;");
    expect(css).not.toMatch(/^\s+--(?!ds-)/m);
  });

  it("emits the dark theme under .dark and falls back to the first theme", () => {
    expect(css).toMatch(/\.dark \{[^}]*--ds-brand: #8DB4E8;/);
    expect(css).toMatch(/\.dark \{[^}]*--ds-link: var\(--ds-brand\);/);
  });

  it("turns figure styles into tabular-number utilities", () => {
    expect(css).toMatch(/@utility text-figure-m \{[^}]*tabular-nums/);
  });

  it("rejects invalid token names", () => {
    const bad = { ...tiny, spacing: { tokens: [{ name: "bad name", value: "1px" }] } };
    expect(() => buildTokensCss(bad)).toThrow(/Invalid token name/);
  });

  it("gives every real colour token a light and a dark value", () => {
    const out = buildTokensCss(real);
    const [rootBlock, darkBlock] = out.split(".dark {");
    for (const { name } of real.color.tokens) {
      expect(rootBlock).toContain(`--ds-${name}:`);
      expect(darkBlock).toContain(`--ds-${name}:`);
    }
  });
});
