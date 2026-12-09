"use client";

import type { Locale } from "@bas/i18n";
import type { Route } from "next";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

/** The white nav row; the current section is marked from the URL. */
export function NavLinks({
  label,
  links,
}: {
  label: string;
  links: { href: string; label: string; section: string }[];
}) {
  const path = usePathname();
  const section = path.split("/")[2] ?? "";
  return (
    <nav className="bas-header__nav" aria-label={label}>
      <div className="bas-wrap">
        {links.map((link) => (
          <Link
            key={link.href}
            href={link.href as Route}
            aria-current={
              link.section === section || (link.section === "search" && section === "lot")
                ? "page"
                : undefined
            }
          >
            {link.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

/** Switches language and keeps the page and its filters. */
export function LanguageLink({
  locale,
  label,
  short,
}: {
  locale: Locale;
  label: string;
  short: string;
}) {
  const path = usePathname();
  const query = useSearchParams().toString();
  const other: Locale = locale === "lt" ? "en" : "lt";
  const href = `/${other}${path.slice(locale.length + 1)}${query ? `?${query}` : ""}`;
  return (
    <Link
      href={href as Route}
      hrefLang={other}
      lang={other}
      aria-label={label}
      className="px-2 font-semibold text-on-brand no-underline"
    >
      {short}
    </Link>
  );
}
