"use client";

import { isLocale, messages } from "@bas/i18n";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Unknown pages and lots (removed by the auction, or hidden by staff). */
export function NotFoundContent() {
  const segment = usePathname().split("/")[1] ?? "";
  const locale = isLocale(segment) ? segment : "lt";
  const t = messages[locale].notFound;
  return (
    <div className="flex flex-col items-start gap-4">
      <h1 className="m-0 text-heading-l">{t.title}</h1>
      <p className="m-0 text-ink-muted">{t.text}</p>
      <Link className="bas-btn bas-btn--primary" href={`/${locale}/search` as Route}>
        {t.back}
      </Link>
    </div>
  );
}
