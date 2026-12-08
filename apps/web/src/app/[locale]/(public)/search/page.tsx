import {
  catalogueFacets,
  catalogueQuery,
  parseCatalogueParams,
  searchLots,
  SORTS,
  type CatalogueFilters,
} from "@bas/search";
import type { Metadata } from "next";
import Link from "next/link";
import { FILTER_FORM_ID, FilterForm } from "@/components/catalogue/FilterForm";
import { FormSelect } from "@/components/catalogue/FormSelect";
import { LotCard } from "@/components/catalogue/LotCard";
import { damageLabel, searchHref, titleCase } from "@/lib/catalogue";
import { fill, resolveLocale } from "@/lib/locale";
import { getDb } from "@/server/db";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/search">): Promise<Metadata> {
  const { t } = await resolveLocale(params);
  return { title: t.catalogue.metaTitle };
}

/** Page numbers around the current one, with gaps: 1 … 4 5 6 … 24. */
function pageList(page: number, pages: number): (number | "gap")[] {
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
  const sorted = [...keep].sort((a, b) => a - b);
  return sorted.flatMap((p, i) => (i > 0 && p - sorted[i - 1]! > 1 ? ["gap" as const, p] : [p]));
}

// Catalogue (screen design "Catalogue"): filters on the left, lot cards on the right.
export default async function SearchPage({ params, searchParams }: PageProps<"/[locale]/search">) {
  const { locale, t } = await resolveLocale(params);
  const c = t.catalogue;
  const filters = parseCatalogueParams(await searchParams);
  const now = new Date();
  const { db } = getDb();
  const [result, facets] = await Promise.all([
    searchLots(db, filters, { now }),
    catalogueFacets(db, filters, { now }),
  ]);
  const action = `/${locale}/search`;
  const href = (change: Partial<CatalogueFilters>) =>
    searchHref(locale, catalogueQuery(filters, { page: 1, ...change }));
  const number = (n: number) => n.toLocaleString(locale === "lt" ? "lt-LT" : "en-GB");

  const chips: { label: string; href: ReturnType<typeof searchHref> }[] = [
    ...(filters.q
      ? [{ label: fill(c.searchChip, { q: filters.q }), href: href({ q: undefined }) }]
      : []),
    ...filters.sources.map((s) => ({
      label: s === "iaai" ? "IAAI" : "Copart",
      href: href({ sources: filters.sources.filter((x) => x !== s) }),
    })),
    ...(filters.make
      ? [{ label: titleCase(filters.make), href: href({ make: undefined, model: undefined }) }]
      : []),
    ...(filters.model
      ? [{ label: titleCase(filters.model), href: href({ model: undefined }) }]
      : []),
    ...(filters.yearFrom || filters.yearTo
      ? [
          {
            label: fill(c.yearChip, { from: filters.yearFrom ?? "", to: filters.yearTo ?? "" }),
            href: href({ yearFrom: undefined, yearTo: undefined }),
          },
        ]
      : []),
    ...(filters.odometerMax !== undefined
      ? [
          {
            label: fill(c.odometerChip, { value: number(filters.odometerMax) }),
            href: href({ odometerMax: undefined }),
          },
        ]
      : []),
    ...filters.damages.map((d) => ({
      label: damageLabel(d, t.values) ?? d,
      href: href({ damages: filters.damages.filter((x) => x !== d) }),
    })),
    ...filters.sale.map((s) => ({
      label: { "24h": c.sale24h, "7d": c.sale7d, tba: c.saleTba }[s],
      href: href({ sale: filters.sale.filter((x) => x !== s) }),
    })),
    ...(filters.runDrive ? [{ label: c.runDrive, href: href({ runDrive: false }) }] : []),
  ];

  return (
    <main className="mx-auto flex max-w-[1240px] flex-col gap-6 px-4 pb-16 pt-8 md:px-6">
      <div className="flex flex-col gap-1.5">
        <nav aria-label={c.breadcrumb} className="flex gap-2 text-sm text-ink-subtle">
          <Link className="ll-link font-normal" href={`/${locale}`}>
            {c.home}
          </Link>
          <span aria-hidden="true">/</span>
          <span>{c.crumb}</span>
        </nav>
        <h1 className="m-0 font-display text-[30px] font-bold leading-9 tracking-[-0.015em]">
          {c.title}
        </h1>
      </div>

      <div className="flex flex-wrap items-start gap-8">
        <FilterForm
          // Redrawn whenever the filters change, so ticks match the address after Reset or a chip.
          key={catalogueQuery({ ...filters, page: 1 })}
          action={action}
          className="ll-filters flex max-w-full flex-[1_1_260px] flex-col gap-6 rounded-lg border border-line bg-surface-raised p-6 md:max-w-[300px]"
        >
          <div className="flex items-baseline justify-between">
            <h2 className="m-0 font-display text-[17px] font-semibold leading-6">{c.filters}</h2>
            <Link className="ll-link text-sm" href={searchHref(locale)}>
              {c.reset}
            </Link>
          </div>
          {filters.q && <input type="hidden" name="q" value={filters.q} />}

          <fieldset className="m-0 flex flex-col gap-2.5 border-0 p-0">
            <legend className="ll-label mb-2.5">{c.auction}</legend>
            {(["copart", "iaai"] as const).map((s) => (
              <label key={s} className="ll-check">
                <input
                  type="checkbox"
                  name="source"
                  value={s}
                  defaultChecked={filters.sources.includes(s)}
                />
                {s === "iaai" ? "IAAI" : "Copart"}
                <span className="ll-num ml-auto text-[13px] text-ink-subtle">
                  {number(facets.sources[s])}
                </span>
              </label>
            ))}
          </fieldset>

          <div className="ll-field">
            <label htmlFor="f-make">{c.make}</label>
            <FormSelect
              id="f-make"
              name="make"
              defaultValue={filters.make?.toUpperCase()}
              anyLabel={c.anyMake}
              options={facets.makes.map((m) => ({
                value: m.value,
                label: `${titleCase(m.value)} (${number(m.count)})`,
              }))}
            />
          </div>
          <div className="ll-field">
            <label htmlFor="f-model">{c.model}</label>
            <FormSelect
              id="f-model"
              name="model"
              defaultValue={filters.model?.toUpperCase()}
              anyLabel={c.anyModel}
              disabled={!filters.make}
              options={facets.models.map((m) => ({
                value: m.value,
                label: `${titleCase(m.value)} (${number(m.count)})`,
              }))}
            />
          </div>

          <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
            <legend className="ll-label mb-1.5">{c.year}</legend>
            <div className="grid grid-cols-2 gap-2">
              <div className="ll-input">
                <label htmlFor="y1" className="ll-sr-only">
                  {c.yearFrom}
                </label>
                <input
                  id="y1"
                  name="yearFrom"
                  inputMode="numeric"
                  placeholder="1985"
                  defaultValue={filters.yearFrom ?? ""}
                  className="ll-num"
                />
              </div>
              <div className="ll-input">
                <label htmlFor="y2" className="ll-sr-only">
                  {c.yearTo}
                </label>
                <input
                  id="y2"
                  name="yearTo"
                  inputMode="numeric"
                  placeholder={String(new Date().getFullYear() + 1)}
                  defaultValue={filters.yearTo ?? ""}
                  className="ll-num"
                />
              </div>
            </div>
          </fieldset>
          <div className="ll-field">
            <label htmlFor="f-odo">{c.odometer}</label>
            <div className="ll-input">
              <input
                id="f-odo"
                name="odometerMax"
                inputMode="numeric"
                placeholder="200 000"
                defaultValue={filters.odometerMax ?? ""}
                className="ll-num"
              />
              <span className="ll-input__affix">mi</span>
            </div>
          </div>

          {facets.damages.length > 0 && (
            <fieldset className="m-0 flex flex-col gap-2.5 border-0 p-0">
              <legend className="ll-label mb-2.5">{c.damage}</legend>
              {facets.damages.map((d) => (
                <label key={d.value} className="ll-check">
                  <input
                    type="checkbox"
                    name="damage"
                    value={d.value}
                    defaultChecked={filters.damages.includes(d.value)}
                  />
                  {damageLabel(d.value, t.values)}
                  <span className="ll-num ml-auto text-[13px] text-ink-subtle">
                    {number(d.count)}
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          <fieldset className="m-0 flex flex-col gap-2.5 border-0 p-0">
            <legend className="ll-label mb-2.5">{c.saleDate}</legend>
            {(
              [
                ["24h", c.sale24h],
                ["7d", c.sale7d],
                ["tba", c.saleTba],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="ll-check">
                <input
                  type="checkbox"
                  name="sale"
                  value={value}
                  defaultChecked={filters.sale.includes(value)}
                />
                {label}
              </label>
            ))}
          </fieldset>
          <label className="ll-check">
            <input type="checkbox" name="runDrive" value="1" defaultChecked={filters.runDrive} />
            {c.runDrive}
          </label>
          <button type="submit" className="ll-btn ll-btn--primary ll-btn--block">
            {c.apply}
          </button>
        </FilterForm>

        <section
          aria-label={c.results_label}
          className="flex min-w-0 flex-[999_1_560px] flex-col gap-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">
                {result.total === 1
                  ? c.resultOne
                  : fill(c.results, { count: number(result.total) })}
              </span>
              {chips.map((chip) => (
                <Link
                  key={chip.href + chip.label}
                  className="ll-chip"
                  href={chip.href}
                  aria-label={fill(c.removeFilter, { name: chip.label })}
                >
                  {chip.label} <span aria-hidden="true">×</span>
                </Link>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="sort" className="text-sm text-ink-muted">
                {c.sortBy}
              </label>
              <FormSelect
                key={filters.sort}
                id="sort"
                name="sort"
                form={FILTER_FORM_ID}
                submitOnChange
                size="sm"
                defaultValue={filters.sort}
                className="w-auto font-semibold"
                options={SORTS.map((s) => ({ value: s, label: c[`sort_${s}`] }))}
              />
            </div>
          </div>

          {result.lots.length === 0 ? (
            <div className="ll-card items-start">
              <h2>{c.noResults}</h2>
              <p className="m-0 text-ink-muted">{c.noResultsHelp}</p>
              <Link className="ll-btn ll-btn--secondary ll-btn--sm" href={searchHref(locale)}>
                {c.reset}
              </Link>
            </div>
          ) : (
            <div
              className="grid gap-6"
              style={{ gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }}
            >
              {result.lots.map((lot) => (
                <LotCard key={lot.id} lot={lot} locale={locale} t={t} now={now} />
              ))}
            </div>
          )}

          {result.pages > 1 && (
            <nav aria-label={c.pages} className="flex flex-wrap justify-center gap-2 pt-2">
              {result.page > 1 ? (
                <Link
                  className="ll-btn ll-btn--secondary ll-btn--sm"
                  href={href({ page: result.page - 1 })}
                >
                  {c.previous}
                </Link>
              ) : (
                <span
                  className="ll-btn ll-btn--secondary ll-btn--sm opacity-45"
                  aria-disabled="true"
                >
                  {c.previous}
                </span>
              )}
              {pageList(result.page, result.pages).map((p, i) =>
                p === "gap" ? (
                  <span key={`gap${i}`} className="self-center text-ink-subtle">
                    …
                  </span>
                ) : (
                  <Link
                    key={p}
                    className={`ll-btn ll-btn--sm ${p === result.page ? "ll-btn--primary" : "ll-btn--secondary"}`}
                    href={href({ page: p })}
                    aria-current={p === result.page ? "page" : undefined}
                  >
                    {p}
                  </Link>
                ),
              )}
              {result.page < result.pages ? (
                <Link
                  className="ll-btn ll-btn--secondary ll-btn--sm"
                  href={href({ page: result.page + 1 })}
                >
                  {c.next}
                </Link>
              ) : (
                <span
                  className="ll-btn ll-btn--secondary ll-btn--sm opacity-45"
                  aria-disabled="true"
                >
                  {c.next}
                </span>
              )}
            </nav>
          )}
        </section>
      </div>
    </main>
  );
}
