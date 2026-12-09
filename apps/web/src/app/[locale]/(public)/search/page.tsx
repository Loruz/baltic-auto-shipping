import {
  catalogueFacets,
  catalogueQuery,
  parseCatalogueParams,
  searchLots,
  type CatalogueFilters,
} from "@bas/search";
import type { Metadata } from "next";
import Link from "next/link";
import { LotCard } from "@/components/catalogue/LotCard";
import { Pagination } from "@/components/catalogue/Pagination";
import { FilterPanel } from "@/components/catalogue/search/FilterPanel";
import { ResultsToolbar } from "@/components/catalogue/search/ResultsToolbar";
import { searchHref } from "@/lib/catalogue";
import { activeFilterChips } from "@/lib/filter-chips";
import { resolveLocale } from "@/lib/locale";
import { formatNumber } from "@/lib/money";
import { getDb } from "@/server/db";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/search">): Promise<Metadata> {
  const { t } = await resolveLocale(params);
  return { title: t.catalogue.metaTitle };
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

  /** This search with one change; any change goes back to page 1 unless it sets the page. */
  const linkWith = (change: Partial<CatalogueFilters>) =>
    searchHref(locale, catalogueQuery(filters, { page: 1, ...change }));
  const chips = activeFilterChips(filters, t, (n) => formatNumber(n, locale)).map((chip) => ({
    label: chip.label,
    href: linkWith(chip.remove),
  }));

  return (
    <main className="mx-auto flex max-w-[1240px] flex-col gap-6 px-4 pb-16 pt-8 md:px-6">
      <div className="flex flex-col gap-1.5">
        <nav aria-label={c.breadcrumb} className="flex gap-2 text-sm text-ink-subtle">
          <Link className="bas-link font-normal" href={`/${locale}`}>
            {c.home}
          </Link>
          <span aria-hidden="true">/</span>
          <span>{c.crumb}</span>
        </nav>
        <h1 className="m-0 text-heading-l">{c.title}</h1>
      </div>

      <div className="flex flex-wrap items-start gap-8">
        <FilterPanel
          // Redrawn whenever the filters change, so ticks match the address after Reset or a chip.
          key={catalogueQuery({ ...filters, page: 1 })}
          filters={filters}
          facets={facets}
          locale={locale}
          t={t}
        />

        <section
          aria-label={c.results_label}
          className="flex min-w-0 flex-[999_1_560px] flex-col gap-5"
        >
          <ResultsToolbar
            total={result.total}
            totalText={formatNumber(result.total, locale)}
            chips={chips}
            sort={filters.sort}
            t={t}
          />

          {result.lots.length === 0 ? (
            <div className="bas-card items-start">
              <h2>{c.noResults}</h2>
              <p className="m-0 text-ink-muted">{c.noResultsHelp}</p>
              <Link className="bas-btn bas-btn--secondary bas-btn--sm" href={searchHref(locale)}>
                {c.reset}
              </Link>
            </div>
          ) : (
            <div className="bas-lot-grid">
              {result.lots.map((lot) => (
                <LotCard key={lot.id} lot={lot} locale={locale} t={t} now={now} />
              ))}
            </div>
          )}

          <Pagination
            page={result.page}
            pages={result.pages}
            hrefFor={(page) => linkWith({ page })}
            labels={{ nav: c.pages, previous: c.previous, next: c.next }}
          />
        </section>
      </div>
    </main>
  );
}
