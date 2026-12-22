import type { Locale } from "@bas/i18n";

const LOCALE_TAGS: Record<Locale, string> = { lt: "lt-LT", en: "en-GB" };

/** A plain count or reading in the reader's format: "84 432" / "84,432". */
export function formatNumber(n: number, locale: Locale): string {
  return n.toLocaleString(LOCALE_TAGS[locale]);
}

/**
 * Integer cents → "1 350 €" / "€1,350". Cents are shown only when the amount has them, unless
 * `withCents` asks for them always (a column of amounts that should line up).
 */
export function formatMoney(
  cents: number,
  currency: "EUR" | "USD",
  locale: Locale,
  { withCents = false } = {},
): string {
  const whole = !withCents && cents % 100 === 0;
  return new Intl.NumberFormat(LOCALE_TAGS[locale], {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
}

/** "pirmadienis, 2026 m. gruodžio 22 d." / "Monday 22 December 2026", in Vilnius. */
export function formatLongDate(date: Date, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    dateStyle: "full",
    timeZone: "Europe/Vilnius",
  }).format(date);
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

/**
 * A typed whole amount (a bid in dollars, a budget in euros) → integer cents, or null. Spaces and
 * commas are thousands separators: "12 500", "12,500". Zero is allowed.
 */
export function parseWholeAmount(text: string): number | null {
  const digits = text.replace(/[\s,\u00a0\u202f€$]/g, "");
  return /^\d{1,9}$/.test(digits) ? Number(digits) * 100 : null;
}

/** "0.921999" → "€0.9220": an exchange rate to four decimals. */
export function formatExchangeRate(usdToEur: string, locale: Locale): string {
  return new Intl.NumberFormat(LOCALE_TAGS[locale], {
    style: "currency",
    currency: "EUR",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  }).format(Number(usdToEur));
}
