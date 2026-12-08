"use client";

import { isLocale, messages } from "@bas/i18n";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Unknown pages and lots (removed by the auction, or hidden by staff) inside the site layout. */
export default function NotFound() {
  const segment = usePathname().split("/")[1] ?? "";
  const locale = isLocale(segment) ? segment : "lt";
  const t = messages[locale].notFound;
  return (
    <main className="ll-wrap flex flex-col items-start gap-4 py-16">
      <h1 className="m-0 font-display text-[30px] font-bold leading-9">{t.title}</h1>
      <p className="m-0 text-ink-muted">{t.text}</p>
      <Link className="ll-btn ll-btn--primary" href={`/${locale}/search` as Route}>
        {t.back}
      </Link>
    </main>
  );
}
