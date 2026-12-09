import type { Locale, Messages } from "@bas/i18n";
import type { CatalogueFilters, Facets } from "@bas/search";
import Link from "next/link";
import { damageLabel, searchHref, sourceName, titleCase } from "@/lib/catalogue";
import { formatNumber } from "@/lib/money";
import { FilterForm } from "../FilterForm";
import { FormSelect } from "../FormSelect";

interface CheckboxOption {
  value: string;
  label: string;
  /** Lots matching this option; left out where counts don't apply. */
  count?: number;
}

/** A titled list of checkboxes that all submit under one name (auction, damage, sale date). */
function CheckboxGroup({
  legend,
  name,
  options,
  checked,
  locale,
}: {
  legend: string;
  name: string;
  options: CheckboxOption[];
  checked: string[];
  locale: Locale;
}) {
  return (
    <fieldset className="m-0 flex flex-col gap-2.5 border-0 p-0">
      <legend className="bas-label mb-2.5">{legend}</legend>
      {options.map((option) => (
        <label key={option.value} className="bas-check">
          <input
            type="checkbox"
            name={name}
            value={option.value}
            defaultChecked={checked.includes(option.value)}
          />
          {option.label}
          {option.count !== undefined && (
            <span className="bas-num ml-auto text-[13px] text-ink-subtle">
              {formatNumber(option.count, locale)}
            </span>
          )}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * A whole-number input (year, odometer); like every filter, it applies with "Show cars". Give it
 * `srLabel` when no visible <label htmlFor={id}> names it.
 */
function NumberField({
  id,
  name,
  value,
  placeholder,
  unit,
  srLabel,
}: {
  id: string;
  name: string;
  value: number | undefined;
  placeholder: string;
  unit?: string;
  srLabel?: string;
}) {
  return (
    <div className="bas-input">
      {srLabel && (
        <label htmlFor={id} className="bas-sr-only">
          {srLabel}
        </label>
      )}
      <input
        id={id}
        name={name}
        inputMode="numeric"
        placeholder={placeholder}
        defaultValue={value ?? ""}
        className="bas-num"
      />
      {unit && <span className="bas-input__affix">{unit}</span>}
    </div>
  );
}

/** "Toyota (51)" options for the make and model selects. */
const facetOptions = (facet: Facets["makes"], locale: Locale) =>
  facet.map(({ value, count }) => ({
    value,
    label: `${titleCase(value)} (${formatNumber(count, locale)})`,
  }));

/** The catalogue's filter column (screen design "Catalogue"). */
export function FilterPanel({
  filters,
  facets,
  locale,
  t,
}: {
  filters: CatalogueFilters;
  facets: Facets;
  locale: Locale;
  t: Messages;
}) {
  const c = t.catalogue;
  const sources: CheckboxOption[] = (["copart", "iaai"] as const).map((source) => ({
    value: source,
    label: sourceName(source),
    count: facets.sources[source],
  }));
  // An active damage outside the top list keeps its box, or the next submit would drop it.
  const extraDamages = filters.damages
    .filter((damage) => !facets.damages.some((f) => f.value === damage))
    .map((value) => ({ value, count: 0 }));
  const damages: CheckboxOption[] = [...facets.damages, ...extraDamages].map((d) => ({
    value: d.value,
    label: damageLabel(d.value, t.values) ?? d.value,
    count: d.count,
  }));
  const saleWindows: CheckboxOption[] = [
    { value: "24h", label: c.sale24h },
    { value: "7d", label: c.sale7d },
    { value: "tba", label: c.saleTba },
  ];

  return (
    <FilterForm
      action={`/${locale}/search`}
      className="bas-filters flex max-w-full flex-[1_1_260px] flex-col gap-6 rounded-lg border border-line bg-surface-raised p-6 md:max-w-[300px]"
    >
      <div className="flex items-baseline justify-between">
        <h2 className="m-0 text-heading-s">{c.filters}</h2>
        <Link className="bas-link text-sm" href={searchHref(locale)}>
          {c.reset}
        </Link>
      </div>
      {filters.q && <input type="hidden" name="q" value={filters.q} />}

      <CheckboxGroup
        legend={c.auction}
        name="source"
        options={sources}
        checked={filters.sources}
        locale={locale}
      />

      <div className="bas-field">
        <label htmlFor="f-make">{c.make}</label>
        <FormSelect
          id="f-make"
          name="make"
          defaultValue={filters.make?.toUpperCase()}
          currentLabel={titleCase(filters.make)}
          anyLabel={c.anyMake}
          options={facetOptions(facets.makes, locale)}
        />
      </div>
      <div className="bas-field">
        <label htmlFor="f-model">{c.model}</label>
        <FormSelect
          id="f-model"
          name="model"
          defaultValue={filters.model?.toUpperCase()}
          currentLabel={titleCase(filters.model)}
          anyLabel={c.anyModel}
          disabled={!filters.make}
          options={facetOptions(facets.models, locale)}
        />
      </div>

      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="bas-label mb-1.5">{c.year}</legend>
        <div className="grid grid-cols-2 gap-2">
          <NumberField
            id="f-year-from"
            name="yearFrom"
            srLabel={c.yearFrom}
            value={filters.yearFrom}
            placeholder="1985"
          />
          <NumberField
            id="f-year-to"
            name="yearTo"
            srLabel={c.yearTo}
            value={filters.yearTo}
            placeholder={String(new Date().getFullYear() + 1)}
          />
        </div>
      </fieldset>
      <div className="bas-field">
        <label htmlFor="f-odometer">{c.odometer}</label>
        <NumberField
          id="f-odometer"
          name="odometerMax"
          value={filters.odometerMax}
          placeholder={formatNumber(200_000, locale)}
          unit="mi"
        />
      </div>

      {damages.length > 0 && (
        <CheckboxGroup
          legend={c.damage}
          name="damage"
          options={damages}
          checked={filters.damages}
          locale={locale}
        />
      )}
      <CheckboxGroup
        legend={c.saleDate}
        name="sale"
        options={saleWindows}
        checked={filters.sale}
        locale={locale}
      />
      <label className="bas-check">
        <input type="checkbox" name="runDrive" value="1" defaultChecked={filters.runDrive} />
        {c.runDrive}
      </label>

      {/* Stays in view while the long panel scrolls, so applying never needs a scroll down. */}
      <div className="sticky bottom-4">
        <button
          type="submit"
          className="bas-btn bas-btn--primary bas-btn--block shadow-[var(--ds-shadow-raised)]"
        >
          {c.apply}
        </button>
      </div>
    </FilterForm>
  );
}
