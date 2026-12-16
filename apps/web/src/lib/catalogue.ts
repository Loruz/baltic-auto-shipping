/**
 * Display helpers for lots: titles, sale times in Vilnius, countdowns and labels for provider
 * values. Pure functions, so cards render the same on the server and in tests.
 */
import type { Locale, Messages } from "@bas/i18n";
import type { Route } from "next";
import { fill } from "./locale";
import { formatNumber } from "./money";

export { photoSize } from "./photos";
export { sourceName } from "./sources";

const TZ = "Europe/Vilnius";

/** "ACURA" → "Acura"; short all-capital names (BMW, GMC) and mixed case stay as they are. */
export function titleCase(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .trim()
    .split(/(\s+|-|\/)/)
    .map((word) =>
      word.length <= 3 || word !== word.toUpperCase() || !/[A-Z]/.test(word)
        ? word
        : word[0] + word.slice(1).toLowerCase(),
    )
    .join("");
}

/** "SALVAGE CERTIFICATE" → "Salvage certificate" (provider document names). */
export function sentenceCase(text: string | null | undefined): string {
  const t = text?.trim().toLowerCase();
  return t ? t[0]!.toUpperCase() + t.slice(1) : "";
}

export function vehicleTitle(v: {
  year: number | null;
  make: string | null;
  model: string | null;
  trim?: string | null;
}): string {
  return [v.year, titleCase(v.make), titleCase(v.model), titleCase(v.trim)]
    .filter(Boolean)
    .join(" ");
}

/**
 * A bid's or won car's title: our catalogue's vehicle, else BidManager's invoice title, else the
 * caller's fallback ("Lot 12345678").
 */
export function bidCarTitle(
  row: { vehicle: Parameters<typeof vehicleTitle>[0] | null; title: string | null },
  fallback: string,
): string {
  return (row.vehicle && vehicleTitle(row.vehicle)) || row.title || fallback;
}

/** "84 432 mi"; null without a reading. */
export const formatOdometer = (value: number | null, unit: string, locale: Locale) =>
  value === null ? null : `${formatNumber(value, locale)} ${unit}`;

export const yardLabel = (city: string | null, state: string | null) =>
  [titleCase(city), state].filter(Boolean).join(", ");

/** "2.3L I-4 DI, DOHC, VVT, turbo, 270HP" → "2.3L I-4 DI". */
export const shortEngine = (engine: string | null) => engine?.split(",")[0]?.trim() || null;

type Values = Messages["values"];

export function fuelLabel(fuel: string | null, t: Values): string | null {
  if (!fuel) return null;
  const f = fuel.toLowerCase();
  const key: keyof Values["fuel"] = /^gas/.test(f)
    ? "gasoline"
    : f.includes("diesel")
      ? "diesel"
      : f.includes("hybrid")
        ? "hybrid"
        : f.includes("electric")
          ? "electric"
          : f.includes("flex")
            ? "flex"
            : "other";
  return t.fuel[key];
}

export function transmissionLabel(value: string | null, t: Values): string | null {
  const v = value?.toLowerCase();
  if (!v || v === "none") return null;
  return v.startsWith("auto")
    ? t.transmission.automatic
    : v.startsWith("man")
      ? t.transmission.manual
      : value;
}

/** The provider's damage text, translated when we know it. */
export function damageLabel(value: string | null, t: Values): string | null {
  if (!value) return null;
  return (t.damage as Record<string, string>)[value.trim().toLowerCase()] ?? value;
}

export function sellerLabel(value: string | null, t: Values): string | null {
  if (!value) return null;
  return (t.seller as Record<string, string>)[value.toLowerCase()] ?? titleCase(value);
}

export function runConditionLabel(value: string | null, t: Values): string | null {
  return value ? ((t.runCondition as Record<string, string>)[value] ?? null) : null;
}

/** "Fri 27 Nov, 17:00" / "lapkričio 27 d. (pn.), 17:00", in Vilnius time. */
export function formatSaleTime(date: Date, locale: Locale): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat(locale === "lt" ? "lt-LT" : "en-GB", {
      weekday: "short",
      day: "numeric",
      month: locale === "lt" ? "long" : "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: TZ,
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  const time = `${parts.hour}:${parts.minute}`;
  return locale === "lt"
    ? `${parts.month} ${parts.day} d. (${parts.weekday}.), ${time}`
    : `${parts.weekday} ${parts.day} ${parts.month}, ${time}`;
}

/** "3 h 12 min" / "3 val. 12 min."; under an hour just the minutes. */
export function formatCountdown(ms: number, t: Messages["lotCard"]): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? fill(t.hours, { h, m }) : fill(t.minutes, { m });
}

export function formatAgo(date: Date, now: Date, t: Messages["lot"]): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return t.agoJustNow;
  if (minutes < 120) return fill(t.agoMinutes, { m: minutes });
  return fill(t.agoHours, { h: Math.floor(minutes / 60) });
}

/**
 * The time line on a card: a countdown to the live auction when it is under 24 hours away
 * (shown in the accent colour), otherwise the sale time.
 */
export function cardWhen(
  lot: { saleAt: Date | null; status: string; soldPriceUsdCents?: number | null },
  now: Date,
  locale: Locale,
  t: Messages["lotCard"],
): { text: string; urgent: boolean } {
  if (!lot.saleAt) return { text: t.dateTba, urgent: false };
  if (lot.soldPriceUsdCents !== undefined) {
    return { text: fill(t.soldOn, { date: formatSaleTime(lot.saleAt, locale) }), urgent: false };
  }
  const left = lot.saleAt.getTime() - now.getTime();
  if (left <= 0) return { text: t.auctionStarted, urgent: false };
  if (left < 86_400_000)
    return { text: fill(t.auctionIn, { time: formatCountdown(left, t) }), urgent: true };
  return { text: fill(t.sale, { date: formatSaleTime(lot.saleAt, locale) }), urgent: false };
}

export const lotHref = (locale: Locale, source: string, externalLotId: string) =>
  `/${locale}/lot/${source}/${encodeURIComponent(externalLotId)}` as Route;

export const searchHref = (locale: Locale, query = "") =>
  `/${locale}/search${query ? `?${query}` : ""}` as Route;

/** The lot on the auction's own site (photos and the live auction are there). */
export function auctionUrl(source: string, externalLotId: string): string {
  return source === "iaai"
    ? `https://www.iaai.com/Search?Keyword=${encodeURIComponent(externalLotId)}`
    : `https://www.copart.com/lot/${encodeURIComponent(externalLotId)}`;
}
