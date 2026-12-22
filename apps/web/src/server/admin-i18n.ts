import "server-only";
import { DEFAULT_LOCALE, isLocale, messages, type Locale, type Messages } from "@bas/i18n";
import { cookies } from "next/headers";

/** The staff member's console language (plan §5): Lithuanian unless they switched to English. */
export const ADMIN_LOCALE_COOKIE = "bas_admin_locale";

export type AdminMessages = Messages["admin"];

export async function adminI18n(): Promise<{ locale: Locale; t: AdminMessages }> {
  const value = (await cookies()).get(ADMIN_LOCALE_COOKIE)?.value ?? "";
  const locale = isLocale(value) ? value : DEFAULT_LOCALE;
  return { locale, t: messages[locale].admin };
}

/** "prieš 6 minutes" / "6 minutes ago", with the language's own plural forms. */
export function timeAgo(date: Date, locale: Locale, now = new Date()): string {
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ["day", 86_400],
    ["hour", 3_600],
    ["minute", 60],
  ];
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
  }
  return rtf.format(0, "minute");
}
