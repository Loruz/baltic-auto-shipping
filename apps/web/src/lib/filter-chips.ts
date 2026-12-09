/**
 * The chips above the catalogue results: one per active filter, each removing that filter.
 * Pure, so the list is easy to read and test.
 */
import type { Messages } from "@bas/i18n";
import type { CatalogueFilters } from "@bas/search";
import { damageLabel, sourceName, titleCase } from "./catalogue";
import { fill } from "./fill";

export interface FilterChip {
  label: string;
  /** The filter change that removes this chip. */
  remove: Partial<CatalogueFilters>;
}

const without = <T>(list: T[], item: T) => list.filter((x) => x !== item);

export function activeFilterChips(
  filters: CatalogueFilters,
  t: Messages,
  formatNumber: (n: number) => string,
): FilterChip[] {
  const c = t.catalogue;
  const saleLabels = { "24h": c.sale24h, "7d": c.sale7d, tba: c.saleTba };
  const chips: FilterChip[] = [];
  const add = (label: string, remove: Partial<CatalogueFilters>) => chips.push({ label, remove });

  if (filters.q) add(fill(c.searchChip, { q: filters.q }), { q: undefined });
  for (const source of filters.sources) {
    add(sourceName(source), { sources: without(filters.sources, source) });
  }
  // Removing the make also removes its model.
  if (filters.make) add(titleCase(filters.make), { make: undefined, model: undefined });
  if (filters.model) add(titleCase(filters.model), { model: undefined });
  if (filters.yearFrom || filters.yearTo) {
    const years = { from: filters.yearFrom ?? "", to: filters.yearTo ?? "" };
    add(fill(c.yearChip, years), { yearFrom: undefined, yearTo: undefined });
  }
  if (filters.odometerMax !== undefined) {
    const value = formatNumber(filters.odometerMax);
    add(fill(c.odometerChip, { value }), { odometerMax: undefined });
  }
  for (const damage of filters.damages) {
    add(damageLabel(damage, t.values) ?? damage, { damages: without(filters.damages, damage) });
  }
  for (const window of filters.sale) {
    add(saleLabels[window], { sale: without(filters.sale, window) });
  }
  if (filters.runDrive) add(c.runDrive, { runDrive: false });

  return chips;
}
