import type { Locale, Messages } from "@bas/i18n";
import { rateCardForLot } from "@bas/pricing";
import {
  biddingCutoff,
  catalogueQuery,
  getLotDetail,
  parseCatalogueParams,
  similarSales,
  vinHistory,
  type AuctionSource,
  type SaleRow,
} from "@bas/search";
import type { Metadata, Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { CopyValue, LotGallery } from "@/components/catalogue/LotGallery";
import { LandedCost, type CarFacts } from "@/components/pricing/LandedCost";
import {
  auctionUrl,
  damageLabel,
  formatAgo,
  formatCountdown,
  formatOdometer,
  formatSaleTime,
  fuelLabel,
  runConditionLabel,
  searchHref,
  sellerLabel,
  sentenceCase,
  shortEngine,
  sourceName,
  titleCase,
  transmissionLabel,
  vehicleTitle,
  yardLabel,
} from "@/lib/catalogue";
import { fill, resolveLocale } from "@/lib/locale";
import { formatDate, formatMoney } from "@/lib/money";
import { getLimitSummary } from "@/server/billing";
import { getDb } from "@/server/db";
import { getPricing } from "@/server/pricing";
import { getSession } from "@/server/session";

const SOURCES: AuctionSource[] = ["copart", "iaai"];

/** The route segment, decoded once; a malformed escape is just an unknown lot (404, not 500). */
function lotNumber(id: string): string | null {
  try {
    return decodeURIComponent(id);
  } catch {
    return null;
  }
}

const loadLot = cache(async (source: string, id: string) => {
  const number = lotNumber(id);
  return number && SOURCES.includes(source as AuctionSource)
    ? getLotDetail(getDb().db, source as AuctionSource, number)
    : null;
});

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/lot/[source]/[id]">): Promise<Metadata> {
  const { source, id } = await params;
  const { t } = await resolveLocale(params);
  const lot = await loadLot(source, id);
  if (!lot) return { title: t.lot.notFoundTitle };
  return { title: `${vehicleTitle(lot.vehicle)} · ${sourceName(lot.source)} ${lot.externalLotId}` };
}

/** Badge colours for the document legend (export status). */
const LEGEND_CLASS: Record<string, string> = {
  green: "bas-badge--success",
  red: "bas-badge--danger",
  double_red: "bas-badge--warning",
  black: "bas-badge--plain !bg-[color:var(--ds-ink)] !text-[color:var(--ds-surface-raised)]",
  unknown: "",
};

function SalesTable({ rows, locale, t }: { rows: SaleRow[]; locale: Locale; t: Messages }) {
  const result = (r: SaleRow) =>
    r.outcome === "sold" && r.finalBidUsdCents
      ? formatMoney(r.finalBidUsdCents, "USD", locale)
      : r.outcome === "on_approval"
        ? t.lot.onApproval
        : r.outcome === "not_sold"
          ? t.lot.notSold
          : "";
  return (
    <div className="overflow-x-auto">
      <table className="bas-hist">
        <thead>
          <tr>
            <th>{t.lot.colDate}</th>
            <th>{t.lot.colAuction}</th>
            <th>{t.lot.colDetails}</th>
            <th>{t.lot.colResult}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.source}${r.externalLotId}${r.saleAt.toISOString()}`}>
              <td className="whitespace-nowrap">{formatDate(r.saleAt, locale)}</td>
              <td>{sourceName(r.source)}</td>
              <td className="text-ink-muted">
                {[
                  vehicleTitle(r),
                  formatOdometer(r.odometer, "mi", locale),
                  damageLabel(r.primaryDamage, t.values),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </td>
              <td className="whitespace-nowrap font-semibold">{result(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Lot page (screen design "Lot page + max bid"). Bidding arrives in M6; until then the panel shows
// the auction state and the way to a plan, and the landed-cost card works from a typed bid.
export default async function LotPage({
  params,
  searchParams,
}: PageProps<"/[locale]/lot/[source]/[id]">) {
  const { locale, t } = await resolveLocale(params);
  const { source, id } = await params;
  const { history } = await searchParams;
  const lot = await loadLot(source, id);
  if (!lot) notFound();

  const L = t.lot;
  const v = lot.vehicle;
  const now = new Date();
  const { db } = getDb();
  const session = await getSession();
  const [vinRows, similar, limit, pricing] = await Promise.all([
    vinHistory(db, lot.vehicleId, lot.id),
    similarSales(db, v, { now, excludeLotId: lot.id }),
    session ? getLimitSummary(session.user.id) : Promise.resolve(null),
    getPricing(),
  ]);

  const title = vehicleTitle(v) || `${sourceName(lot.source)} ${lot.externalLotId}`;
  const src = sourceName(lot.source);
  const numberLabel = lot.source === "iaai" ? L.stockNumber : L.lotNumber;
  const odometer = formatOdometer(lot.odometer, lot.odometerUnit, locale);
  const titleDoc = lot.titleType
    ? `${sentenceCase(lot.titleType)}${lot.titleState ? ` (${lot.titleState})` : ""}`
    : null;
  const open = lot.status === "upcoming" || lot.status === "live";
  const cutoff = lot.saleAt ? biddingCutoff(lot.saleAt) : null;
  const left = cutoff ? cutoff.getTime() - now.getTime() : null;
  const tab = history === "vin" ? "vin" : "similar";
  const hasLimit = limit !== null && limit.limitUsdCents > 0;
  const lotPath = `/${locale}/lot/${lot.source}/${encodeURIComponent(lot.externalLotId)}`;
  const makeQuery = parseCatalogueParams({ make: v.make ?? undefined });
  const money = (cents: number) => formatMoney(cents, "USD", locale);
  const historyRows = tab === "vin" ? vinRows : similar.rows;

  const facts: [string, string | null][] = [
    [L.primaryDamage, damageLabel(lot.primaryDamage, t.values)],
    [L.secondaryDamage, damageLabel(lot.secondaryDamage, t.values)],
    [L.odometer, odometer],
    [L.runCondition, runConditionLabel(lot.runCondition, t.values)],
    [L.keys, lot.hasKeys === null ? null : lot.hasKeys ? L.keysYes : L.keysNo],
    [L.engine, shortEngine(v.engine)],
    [L.transmission, transmissionLabel(v.transmission, t.values)],
    [L.drive, v.drive ? titleCase(v.drive) : null],
    [L.fuel, fuelLabel(v.fuel, t.values)],
    [L.color, v.color ? titleCase(v.color) : null],
    [L.bodyStyle, v.bodyStyle ? titleCase(v.bodyStyle) : null],
    [L.titleDoc, titleDoc],
  ];

  const car: CarFacts = {
    source: lot.source,
    yardId: lot.yardId,
    yardState: lot.yard?.state ?? null,
    vehicleType: v.vehicleType,
  };

  const stats = similar.stats;
  const pos = (cents: number) =>
    stats && stats.max > stats.min ? ((cents - stats.min) / (stats.max - stats.min)) * 100 : 50;

  return (
    <>
      <section className="border-b border-line bg-surface-raised">
        <div className="bas-wrap flex flex-col gap-2.5 pt-4">
          <nav
            aria-label={t.catalogue.breadcrumb}
            className="flex flex-wrap gap-2 text-sm text-ink-subtle"
          >
            <Link className="bas-link font-normal" href={searchHref(locale)}>
              {t.catalogue.crumb}
            </Link>
            {v.make && (
              <>
                <span aria-hidden="true">/</span>
                <Link
                  className="bas-link font-normal"
                  href={searchHref(locale, catalogueQuery(makeQuery))}
                >
                  {titleCase(v.make)}
                </Link>
              </>
            )}
            {v.make && v.model && (
              <>
                <span aria-hidden="true">/</span>
                <Link
                  className="bas-link font-normal"
                  href={searchHref(locale, catalogueQuery({ ...makeQuery, model: v.model }))}
                >
                  {titleCase(v.model)}
                </Link>
              </>
            )}
            <span aria-hidden="true">/</span>
            <span>
              {lot.source === "iaai" ? t.lotCard.stock : t.lotCard.lot} {lot.externalLotId}
            </span>
          </nav>
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
            <h1 className="m-0 text-heading-l">{title}</h1>
            <span className="bas-chip-source">{src}</span>
            {lot.runCondition === "run_and_drive" && (
              <span className="bas-badge bas-badge--plain">{t.lotCard.runDrive}</span>
            )}
            {lot.sellerType && (
              <span className="bas-badge bas-badge--plain">
                {sellerLabel(lot.sellerType, t.values)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-x-[18px] gap-y-1.5 text-sm text-ink-muted">
            {v.vin && (
              <span>
                VIN <span className="bas-mono text-ink">{v.vin}</span>
              </span>
            )}
            {lot.yard && (
              <span>
                {fill(L.yard, { name: yardLabel(lot.yard.city, lot.yard.state) || lot.yard.name })}
              </span>
            )}
            {odometer && <span>{odometer}</span>}
            {titleDoc && <span>{titleDoc}</span>}
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line py-2.5">
            <nav className="bas-tabs" aria-label={L.history}>
              {(["similar", "vin"] as const).map((which) => (
                <Link
                  key={which}
                  className="bas-tab inline-flex items-center no-underline"
                  aria-current={tab === which ? "page" : undefined}
                  href={`${lotPath}${which === "vin" ? "?history=vin" : ""}#history` as Route}
                  scroll={false}
                >
                  {which === "vin" ? L.vinTab : L.similarTab}
                </Link>
              ))}
            </nav>
            <div className="flex flex-wrap items-center gap-2.5 text-sm">
              <span
                className={`bas-badge ${LEGEND_CLASS[lot.exportStatus] ?? ""}`}
                title={L.legend}
              >
                {t.values.exportStatus[lot.exportStatus]}
              </span>
              {lot.status === "sold" && (
                <span className="bas-badge bas-badge--info">{L.soldBadge}</span>
              )}
              {lot.saleAt && (
                <span className="rounded-md bg-surface-sunken px-2.5 py-1.5 font-semibold">
                  {fill(L.saleAt, { date: formatSaleTime(lot.saleAt, locale) })}
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      <main className="bas-wrap" style={{ paddingBlock: "24px 64px" }}>
        <div className="flex flex-wrap items-start gap-6">
          <div className="flex min-w-0 flex-[5_1_460px] flex-col gap-5">
            <div className="bas-card p-4">
              <LotGallery
                images={lot.images}
                title={title}
                labels={{
                  prev: t.lotCard.prevPhoto,
                  next: t.lotCard.nextPhoto,
                  noPhoto: t.lotCard.noPhoto,
                  photoOf: t.lotCard.photoOf,
                  viewAll: L.viewAllPhotos,
                  zoomIn: L.zoomIn,
                  zoomOut: L.zoomOut,
                  close: L.closePhotos,
                  dialogTitle: L.photosDialog,
                }}
              />
              <div className="flex flex-wrap justify-between gap-2 text-[13px] text-ink-subtle">
                <span>{fill(L.photosFrom, { source: src })}</span>
                <a
                  className="bas-link"
                  href={auctionUrl(lot.source, lot.externalLotId)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {fill(L.viewAtAuction, { source: src })}
                </a>
              </div>
            </div>

            <section className="bas-card" id="history" aria-labelledby="history-h">
              <h2 id="history-h">
                {tab === "vin" ? L.vinTitle : fill(L.similarTitle, { days: similar.days })}
              </h2>
              {historyRows.length > 0 ? (
                <SalesTable rows={historyRows} locale={locale} t={t} />
              ) : (
                <p className="m-0 text-ink-muted">{tab === "vin" ? L.noVinHistory : L.noSimilar}</p>
              )}
            </section>
          </div>

          <div className="flex min-w-0 flex-[3_1_280px] flex-col gap-5">
            {stats && (
              <section className="bas-card" aria-labelledby="pr-h">
                <h2 id="pr-h">{L.rangeTitle}</h2>
                <div className="bas-range">
                  <div className="bas-range__figs">
                    <div>
                      <b>{money(stats.min)}</b>
                      <span>{L.rangeLow}</span>
                    </div>
                    <div>
                      <b>{money(stats.avg)}</b>
                      <span>{L.rangeAvg}</span>
                    </div>
                    <div>
                      <b>{money(stats.max)}</b>
                      <span>{L.rangeHigh}</span>
                    </div>
                  </div>
                  <div
                    className="bas-range__bar"
                    role="img"
                    aria-label={fill(L.rangeLabel, {
                      low: money(stats.min),
                      high: money(stats.max),
                      avg: money(stats.avg),
                    })}
                  >
                    <span
                      className="bas-range__band"
                      style={{ left: `${pos(stats.p25)}%`, right: `${100 - pos(stats.p75)}%` }}
                    />
                    <span className="bas-range__avg" style={{ left: `${pos(stats.avg)}%` }} />
                  </div>
                  <p className="bas-range__note">
                    {fill(L.rangeNote, {
                      count: stats.count,
                      years: similar.yearFrom ? `${similar.yearFrom}–${similar.yearTo}` : "",
                      make: titleCase(v.make),
                      model: titleCase(v.model),
                      days: similar.days,
                    })}
                  </p>
                </div>
              </section>
            )}

            <section className="bas-card gap-0" aria-label={numberLabel}>
              <dl className="bas-facts">
                <div>
                  <dt>{numberLabel}</dt>
                  <dd>
                    <CopyValue
                      value={lot.externalLotId}
                      label={fill(L.copy, { what: numberLabel })}
                      copied={L.copied}
                    />
                  </dd>
                </div>
                {v.vin && (
                  <div>
                    <dt>VIN</dt>
                    <dd>
                      <CopyValue
                        value={v.vin}
                        label={fill(L.copy, { what: "VIN" })}
                        copied={L.copied}
                      />
                    </dd>
                  </div>
                )}
                {(lot.sellerName || lot.sellerType) && (
                  <div>
                    <dt>{L.seller}</dt>
                    <dd>{lot.sellerName ?? sellerLabel(lot.sellerType, t.values)}</dd>
                  </div>
                )}
              </dl>
            </section>

            <section className="bas-card gap-1" aria-labelledby="cond-h">
              <h2 id="cond-h" className="mb-1">
                {L.conditionTitle}
              </h2>
              <dl className="bas-facts">
                {facts
                  .filter(([, value]) => value)
                  .map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
              </dl>
            </section>
          </div>

          <aside
            aria-label={L.bidTitle}
            className="flex min-w-0 max-w-[420px] flex-[3_1_320px] flex-col gap-4"
          >
            <section className="bas-card gap-4" style={{ boxShadow: "var(--ds-shadow-raised)" }}>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className="bas-label">
                    {lot.status === "sold"
                      ? t.lotCard.soldFor
                      : fill(L.currentBidAt, { source: src })}
                  </div>
                  <div className="bas-fig bas-fig--xl">
                    {lot.status === "sold" && lot.sale?.finalBidUsdCents ? (
                      money(lot.sale.finalBidUsdCents)
                    ) : lot.currentBidUsdCents ? (
                      money(lot.currentBidUsdCents)
                    ) : (
                      <span className="text-xl">{t.lotCard.noBids}</span>
                    )}
                  </div>
                </div>
                <span className="bas-lot__meta text-right">
                  {fill(L.updated, { ago: formatAgo(lot.syncedAt, now, L) })}
                </span>
              </div>

              {open && cutoff && left !== null && (
                <div
                  className="flex items-center justify-between gap-2.5 rounded-md px-3.5 py-2.5 text-sm"
                  style={{
                    background: left > 0 ? "var(--ds-accent-soft)" : "var(--ds-surface-sunken)",
                  }}
                >
                  <span>
                    {fill(left > 0 ? L.closesAt : L.closedAt, {
                      date: formatSaleTime(cutoff, locale),
                    })}
                  </span>
                  {left > 0 && left < 86_400_000 && (
                    <strong className="whitespace-nowrap" style={{ color: "var(--ds-accent)" }}>
                      {formatCountdown(left, t.lotCard)}
                    </strong>
                  )}
                </div>
              )}
              {open && !lot.saleAt && <p className="m-0 text-sm text-ink-muted">{L.noDate}</p>}

              {open && (
                <>
                  {hasLimit && (
                    <dl className="m-0 flex justify-between text-sm">
                      <dt className="text-ink-muted">{L.available}</dt>
                      <dd className="bas-num m-0 font-semibold">
                        {money(limit?.limitUsdCents ?? 0)}
                      </dd>
                    </dl>
                  )}
                  {!session ? (
                    <Link
                      className="bas-btn bas-btn--bid bas-btn--block h-[52px] text-base"
                      href={`/${locale}/sign-in?next=${encodeURIComponent(lotPath)}` as Route}
                    >
                      {L.signInToBid}
                    </Link>
                  ) : !hasLimit ? (
                    <>
                      <p className="m-0 text-sm">{L.buyPlan}</p>
                      <Link
                        className="bas-btn bas-btn--primary bas-btn--block"
                        href={`/${locale}/plans`}
                      >
                        {L.choosePlan}
                      </Link>
                    </>
                  ) : (
                    <p className="m-0 rounded-md bg-brand-soft px-3.5 py-2.5 text-sm text-brand">
                      {L.bidSoon}
                    </p>
                  )}
                  <p className="m-0 text-[13px] leading-[18px] text-ink-subtle">{L.bidNote}</p>
                </>
              )}
            </section>
            {open &&
              (pricing ? (
                <LandedCost
                  card={rateCardForLot(pricing.card, car)}
                  fx={pricing.fx}
                  locale={locale}
                  m={t.cost}
                  car={car}
                  // Whole dollars: the current bid, else what similar cars sold for, else $1 000.
                  initialBidUsdCents={
                    Math.round((lot.currentBidUsdCents || similar.stats?.avg || 100_000) / 100) *
                    100
                  }
                  electric={/electric|hybrid/i.test(v.fuel ?? "")}
                />
              ) : (
                <p className="bas-cost__note px-1">{t.cost.noRates}</p>
              ))}
          </aside>
        </div>
      </main>
    </>
  );
}
