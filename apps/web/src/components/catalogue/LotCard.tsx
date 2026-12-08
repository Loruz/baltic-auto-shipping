import type { Locale, Messages } from "@bas/i18n";
import type { LotCard as LotCardData } from "@bas/search";
import { Cog, Fuel, Gauge } from "lucide-react";
import Link from "next/link";
import {
  cardWhen,
  damageLabel,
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
    lot.odometer !== null
      ? `${lot.odometer.toLocaleString(locale === "lt" ? "lt-LT" : "en-GB")} ${lot.odometerUnit}`
      : null,
    yardLabel(lot.yardCity, lot.yardState) || null,
  ].filter(Boolean);
  const specs = [
    { icon: Fuel, text: fuelLabel(lot.fuel, t.values) },
    { icon: Cog, text: transmissionLabel(lot.transmission, t.values) },
    { icon: Gauge, text: shortEngine(lot.engine) },
  ].filter((s) => s.text);

  return (
    <article className="ll-lot">
      <PhotoCarousel
        images={lot.images.map((url) => photoSize(url, "card"))}
        total={lot.photoCount}
        title={title}
        labels={{ prev: c.prevPhoto, next: c.nextPhoto, noPhoto: c.noPhoto, photoOf: c.photoOf }}
      />
      <div className="ll-lot__body">
        <div className="ll-lot__chips">
          <span className="ll-chip-source">{sourceName(lot.source)}</span>
          {lot.runCondition === "run_and_drive" && (
            <span className="ll-badge ll-badge--plain">{c.runDrive}</span>
          )}
        </div>
        <div>
          <h3 className="ll-lot__title">
            <Link className="ll-lot__link" href={lotHref(locale, lot.source, lot.externalLotId)}>
              {title}
            </Link>
          </h3>
          <div className="ll-lot__meta">
            {[...meta, lot.source === "iaai" ? c.stock : c.lot].join(" · ")}{" "}
            <span className="ll-mono">{lot.externalLotId}</span>
          </div>
        </div>
        {specs.length > 0 && (
          <div className="ll-specs-icons">
            {specs.map(({ icon: Icon, text }) => (
              <span key={text}>
                <Icon className="ll-icon" aria-hidden="true" />
                {text}
              </span>
            ))}
          </div>
        )}
        <div className="ll-lot__specs">
          {lot.primaryDamage && <span>{damageLabel(lot.primaryDamage, t.values)}</span>}
          {lot.titleType && <span>{sentenceCase(lot.titleType)}</span>}
        </div>
        <div className="ll-lot__foot">
          <div>
            <div className="ll-label">{sold ? c.soldFor : c.currentBid}</div>
            <div className="ll-fig">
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
            className={when.urgent ? "ll-cutoff" : "ll-lot__meta"}
            style={{ textAlign: "right" }}
          >
            {when.text}
          </span>
        </div>
      </div>
    </article>
  );
}
