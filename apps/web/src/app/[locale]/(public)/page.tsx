import {
  catalogueQuery,
  HOME_TABS,
  homeLots,
  parseCatalogueParams,
  popularMakes,
  type HomeTab,
} from "@bas/search";
import { BadgeEuro, Gavel, ShieldCheck } from "lucide-react";
import type { Route } from "next";
import Image from "next/image";
import Link from "next/link";
import { FilterForm } from "@/components/catalogue/FilterForm";
import { FormSelect } from "@/components/catalogue/FormSelect";
import { LotCard } from "@/components/catalogue/LotCard";
import { searchHref, titleCase } from "@/lib/catalogue";
import { fill, resolveLocale } from "@/lib/locale";
import { formatNumber } from "@/lib/money";
import { getDb } from "@/server/db";

const SECTION_TITLE = "m-0 text-heading-l";

// Home (screen design "Home"): hero with the car finder, the IAA partner section, how it works,
// popular makes and lot rows with tabs.
export default async function HomePage({ params, searchParams }: PageProps<"/[locale]">) {
  const { locale, t } = await resolveLocale(params);
  const h = t.home;
  const { tab: tabParam } = await searchParams;
  const tab: HomeTab = HOME_TABS.includes(tabParam as HomeTab) ? (tabParam as HomeTab) : "closing";
  const now = new Date();
  const { db } = getDb();
  const [finderMakes, lots] = await Promise.all([
    popularMakes(db, { now, limit: 80 }),
    homeLots(db, tab, { now }),
  ]);
  // The tiles are the most common makes, the same list the finder offers.
  const makes = finderMakes.slice(0, 6);
  const years = Array.from({ length: 30 }, (_, i) => now.getFullYear() + 1 - i);
  const seeAll: Record<HomeTab, string> = {
    closing: catalogueQuery(parseCatalogueParams({ sale: "24h" })),
    new: catalogueQuery(parseCatalogueParams({ sort: "newest" })),
    run_drive: catalogueQuery(parseCatalogueParams({ runDrive: "1" })),
    sold: "",
  };

  return (
    <main>
      <section className="bas-grad relative overflow-hidden" style={{ paddingBlock: "72px 88px" }}>
        <div className="bas-wrap relative flex flex-wrap items-center gap-12">
          <div className="bas-on-dark flex min-w-0 flex-[3_1_480px] flex-col gap-[22px]">
            <span className="bas-eyebrow">{h.eyebrow}</span>
            <h1 className="m-0 max-w-[640px] text-balance font-display text-[40px] font-bold leading-[44px] tracking-[-0.025em] md:text-[48px] md:leading-[52px]">
              {h.title}
            </h1>
            <p className="m-0 max-w-[560px] text-lg leading-7 text-[color:var(--ds-ink-muted)]">
              {h.intro}
            </p>
            <div className="flex flex-wrap gap-3">
              <Link className="bas-btn bas-btn--light h-[52px] px-7" href={searchHref(locale)}>
                {h.browse}
              </Link>
              <a className="bas-btn bas-btn--outline-light h-[52px] px-6" href="#how">
                {h.howItWorks}
              </a>
            </div>
            <div className="flex flex-wrap gap-2.5 pt-1.5">
              <span className="bas-pill">
                <BadgeEuro className="bas-icon" aria-hidden="true" />
                {h.pillLanded}
              </span>
              <span className="bas-pill">
                <Gavel className="bas-icon" aria-hidden="true" />
                {h.pillWeBid}
              </span>
              <span className="bas-pill">
                <ShieldCheck className="bas-icon" aria-hidden="true" />
                {h.pillDeposit}
              </span>
            </div>
          </div>

          <FilterForm
            id="home-finder"
            action={`/${locale}/search`}
            className="bas-finder flex max-w-[440px] flex-[2_1_340px] flex-col gap-3.5 rounded-lg border border-line bg-surface-raised px-6 pb-6 pt-7 shadow-[var(--ds-shadow-overlay)]"
          >
            <div className="flex items-baseline justify-between">
              <h2 className="m-0 font-display text-xl font-semibold">{h.finderTitle}</h2>
              <Link className="bas-link text-sm" href={searchHref(locale)}>
                {h.advanced}
              </Link>
            </div>
            <div className="bas-field">
              <label htmlFor="cf-make">{h.make}</label>
              <FormSelect
                id="cf-make"
                name="make"
                anyLabel={h.anyMake}
                options={[...finderMakes]
                  .sort((a, b) => a.value.localeCompare(b.value))
                  .map((m) => ({ value: m.value, label: titleCase(m.value) }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  ["yearFrom", h.yearFrom],
                  ["yearTo", h.yearTo],
                ] as const
              ).map(([name, label]) => (
                <div key={name} className="bas-field">
                  <label htmlFor={`cf-${name}`}>{label}</label>
                  <FormSelect
                    id={`cf-${name}`}
                    name={name}
                    anyLabel={h.any}
                    options={years.map((y) => ({ value: String(y), label: String(y) }))}
                  />
                </div>
              ))}
            </div>
            <button type="submit" className="bas-btn bas-btn--primary bas-btn--block">
              {h.show}
            </button>
          </FilterForm>
        </div>
      </section>

      <section id="iaa" className="border-b border-line bg-surface-raised py-12">
        <div className="bas-wrap flex flex-wrap items-center gap-10">
          <div className="flex flex-[1_1_340px] justify-center">
            <span className="bas-partner bas-partner--lg">
              <Image
                src="/brand/iaa-market-alliance.webp"
                alt={t.header.partnerAlt}
                width={298}
                height={72}
              />
            </span>
          </div>
          <div className="flex min-w-0 flex-[2_1_420px] flex-col gap-3">
            <span className="bas-label" style={{ color: "var(--ds-sea)" }}>
              {h.partnerLabel}
            </span>
            <h2 className={`${SECTION_TITLE} text-balance`}>{h.partnerTitle}</h2>
            <p className="m-0 max-w-[620px] text-[17px] leading-[26px] text-ink-muted">
              {h.partnerText}
            </p>
          </div>
        </div>
      </section>

      <section id="how" className="bg-sand py-16">
        <div className="bas-wrap flex flex-col gap-7">
          <div>
            <h2 className={`${SECTION_TITLE} mb-1.5`}>{h.stepsTitle}</h2>
            <p className="m-0 text-ink-muted">{h.stepsIntro}</p>
          </div>
          <ol className="bas-step-grid m-0 list-none p-0">
            {(
              [
                [h.step1Title, h.step1],
                [h.step2Title, h.step2],
                [h.step3Title, h.step3],
                [h.step4Title, h.step4],
              ] as const
            ).map(([title, text], i) => (
              <li key={title} className="bas-step">
                <b>{i + 1}</b>
                <h3 className="m-0 text-heading-s">{title}</h3>
                <p className="m-0 text-ink-muted">{text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {makes.length > 0 && (
        <section className="pb-2 pt-12">
          <div className="bas-wrap flex flex-col gap-5">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 className={SECTION_TITLE}>{h.makesTitle}</h2>
              <Link className="bas-link" href={searchHref(locale)}>
                {h.allMakes}
              </Link>
            </div>
            <div className="bas-make-grid">
              {makes.map((m) => (
                <Link
                  key={m.value}
                  className="bas-make"
                  href={searchHref(locale, catalogueQuery(parseCatalogueParams({ make: m.value })))}
                >
                  <span className="font-display text-[22px] font-bold leading-7 tracking-[-0.01em]">
                    {titleCase(m.value)}
                  </span>
                  <span className="bas-num text-sm text-ink-subtle">
                    {fill(h.makeLots, { count: formatNumber(m.count, locale) })}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      <section id="lots" className="pb-16 pt-12">
        <div className="bas-wrap flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className={SECTION_TITLE}>{h.lotsTitle}</h2>
            <div className="flex flex-wrap items-center gap-4">
              <nav className="bas-tabs" aria-label={h.tabs}>
                {HOME_TABS.map((which) => (
                  <Link
                    key={which}
                    className="bas-tab inline-flex items-center no-underline"
                    aria-current={which === tab ? "page" : undefined}
                    href={`/${locale}?tab=${which}#lots` as Route}
                    scroll={false}
                  >
                    {h[`tab_${which}`]}
                  </Link>
                ))}
              </nav>
              {tab !== "sold" && (
                <Link className="bas-link" href={searchHref(locale, seeAll[tab])}>
                  {h.seeAll}
                </Link>
              )}
            </div>
          </div>
          {lots.length === 0 ? (
            <p className="m-0 text-ink-muted">{h.empty}</p>
          ) : (
            <div className="bas-lot-grid">
              {lots.map((lot) => (
                <LotCard
                  key={`${lot.id}-${lot.saleAt?.getTime()}`}
                  lot={lot}
                  locale={locale}
                  t={t}
                  now={now}
                />
              ))}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
