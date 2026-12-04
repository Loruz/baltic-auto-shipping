import type { Locale } from "@bas/i18n";

const LOCALE_TAGS: Record<Locale, string> = { lt: "lt-LT", en: "en-GB" };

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
