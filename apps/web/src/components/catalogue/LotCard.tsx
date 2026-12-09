import type { Locale, Messages } from "@bas/i18n";
import type { LotCard as LotCardData } from "@bas/search";
import { Cog, Fuel, Gauge } from "lucide-react";
import Link from "next/link";
import {
  cardWhen,
  damageLabel,
  formatOdometer,
  fuelLabel,
  lotHref,
  photoSize,
  sentenceCase,
  shortEngine,
  sourceName,
  transmissionLabel,
  vehicleTitle,
  yardLabel,
} from "@/lib/catalogue";
import { formatMoney } from "@/lib/money";
import { PhotoCarousel } from "./PhotoCarousel";

/** Design system "LotCard v2": stretched title link, photo overlays, icon spec row. */
export function LotCard({
  lot,
  locale,
  t,
  now,
}: {
  lot: LotCardData;
  locale: Locale;
  t: Messages;
  now: Date;
}) {
  const c = t.lotCard;
  const title = vehicleTitle(lot) || `${sourceName(lot.source)} ${lot.externalLotId}`;
  const when = cardWhen(lot, now, locale, c);
  const sold = lot.soldPriceUsdCents !== undefined;
  const price = sold ? lot.soldPriceUsdCents : lot.currentBidUsdCents;
  const meta = [
    formatOdometer(lot.odometer, lot.odometerUnit, locale),
    yardLabel(lot.yardCity, lot.yardState) || null,
  ].filter(Boolean);
  const specs = [
    { icon: Fuel, text: fuelLabel(lot.fuel, t.values) },
    { icon: Cog, text: transmissionLabel(lot.transmission, t.values) },
    { icon: Gauge, text: shortEngine(lot.engine) },
  ].filter((s) => s.text);

  return (
    <article className="bas-lot">
      <PhotoCarousel
        images={lot.images.map((url) => photoSize(url, "card"))}
        total={lot.photoCount}
        title={title}
        href={lotHref(locale, lot.source, lot.externalLotId)}
        labels={{
          prev: c.prevPhoto,
          next: c.nextPhoto,
          noPhoto: c.noPhoto,
          photoOf: c.photoOf,
          viewAll: t.lot.viewAllPhotos,
        }}
      />
      <div className="bas-lot__body">
        <div className="bas-lot__chips">
          <span className="bas-chip-source">{sourceName(lot.source)}</span>
          {lot.runCondition === "run_and_drive" && (
            <span className="bas-badge bas-badge--plain">{c.runDrive}</span>
          )}
        </div>
        <div>
          <h3 className="bas-lot__title">
            <Link className="bas-lot__link" href={lotHref(locale, lot.source, lot.externalLotId)}>
              {title}
            </Link>
          </h3>
          <div className="bas-lot__meta">
            {[...meta, lot.source === "iaai" ? c.stock : c.lot].join(" · ")}{" "}
            <span className="bas-mono">{lot.externalLotId}</span>
          </div>
        </div>
        {specs.length > 0 && (
          <div className="bas-specs-icons">
            {specs.map(({ icon: Icon, text }) => (
              <span key={text}>
                <Icon className="bas-icon" aria-hidden="true" />
                {text}
              </span>
            ))}
          </div>
        )}
        <div className="bas-lot__specs">
          {lot.primaryDamage && <span>{damageLabel(lot.primaryDamage, t.values)}</span>}
          {lot.titleType && <span>{sentenceCase(lot.titleType)}</span>}
        </div>
        <div className="bas-lot__foot">
          <div>
            <div className="bas-label">{sold ? c.soldFor : c.currentBid}</div>
            <div className="bas-fig">
              {price ? (
                formatMoney(price, "USD", locale)
              ) : (
                <span className="whitespace-nowrap text-sm font-medium text-ink-muted">
                  {c.noBids}
                </span>
              )}
            </div>
          </div>
          <span
            className={when.urgent ? "bas-cutoff" : "bas-lot__meta"}
            style={{ textAlign: "right" }}
          >
            {when.text}
          </span>
        </div>
      </div>
    </article>
  );
}
