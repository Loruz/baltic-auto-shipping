import type { Locale } from "@bas/i18n";

const LOCALE_TAGS: Record<Locale, string> = { lt: "lt-LT", en: "en-GB" };

/** A plain count or reading in the reader's format: "84 432" / "84,432". */
export function formatNumber(n: number, locale: Locale): string {
  return n.toLocaleString(LOCALE_TAGS[locale]);
}

/** Integer cents → "1 350 €" / "€1,350". Cents are shown only when the amount has them. */
export function formatMoney(cents: number, currency: "EUR" | "USD", locale: Locale): string {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat(LOCALE_TAGS[locale], {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
}

export function formatDate(date: Date, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    dateStyle: "medium",
    timeZone: "Europe/Vilnius",
  }).format(date);
}

/**
 * A typed amount → integer cents, or null if it is not a plain positive amount. Accepts spaces as
 * thousands separators and "," or "." before at most two decimals: "1 350", "1350,50", "99.9".
 */
export function parseMoneyInput(text: string): number | null {
  const cleaned = text.replace(/[\s\u00a0\u202f€$]/g, "");
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

/** Date and time in Vilnius, for staff pages where the hour matters. */
export function formatDateTime(date: Date, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Vilnius",
  }).format(date);
}
