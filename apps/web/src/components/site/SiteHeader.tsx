import type { Locale, Messages } from "@bas/i18n";
import { Search } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { fill } from "@/lib/locale";
import { formatMoney } from "@/lib/money";
import { LanguageLink, NavLinks } from "./HeaderLinks";

export interface HeaderAccount {
  name: string;
  /** Available buying power, or null without a plan. */
  /** The bidding limit; null until the first deposit is paid. */
  limitUsdCents: number | null;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("") || "?";

/** Design system "SiteHeader": night row with logo, partner mark, search and account; white nav row. */
export function SiteHeader({
  locale,
  t,
  account,
  query,
}: {
  locale: Locale;
  t: Messages;
  account: HeaderAccount | null;
  query?: string;
}) {
  const h = t.header;
  return (
    <header>
      <div className="bas-header__top">
        <div className="bas-wrap">
          <div className="bas-brandline">
            <Link className="bas-logo" href={`/${locale}`}>
              <Image
                src="/brand/baltic-logo.svg"
                alt={t.site.name}
                width={215}
                height={32}
                priority
              />
            </Link>
            <span className="bas-brandline__divider hidden sm:block" aria-hidden="true" />
            <span className="bas-partner hidden sm:inline-flex">
              <Image
                src="/brand/iaa-market-alliance.webp"
                alt={h.partnerAlt}
                width={132}
                height={32}
              />
            </span>
          </div>
          <form className="bas-header__search" role="search" action={`/${locale}/search`}>
            <label htmlFor="header-search" className="bas-sr-only">
              {h.searchLabel}
            </label>
            <input
              id="header-search"
              name="q"
              type="search"
              defaultValue={query}
              placeholder={h.searchPlaceholder}
              autoComplete="off"
            />
            <button className="bas-iconbtn" type="submit" aria-label={h.searchButton}>
              <Search className="bas-icon" aria-hidden="true" />
            </button>
          </form>
          <div className="bas-header__actions">
            {account ? (
              <Link className="bas-userchip" href={`/${locale}/account`}>
                <span className="bas-userchip__avatar">{initials(account.name)}</span>
                <span>
                  <span className="bas-userchip__name block">{account.name}</span>
                  {account.limitUsdCents !== null && (
                    <span className="bas-userchip__power">
                      {fill(h.limit, {
                        amount: formatMoney(account.limitUsdCents, "USD", locale),
                      })}
                    </span>
                  )}
                </span>
              </Link>
            ) : (
              <>
                <Link
                  className="bas-btn bas-btn--outline-light bas-btn--sm"
                  href={`/${locale}/sign-in`}
                >
                  {h.signIn}
                </Link>
                <Link className="bas-btn bas-btn--light bas-btn--sm" href={`/${locale}/sign-up`}>
                  {h.createAccount}
                </Link>
              </>
            )}
            <Suspense>
              <LanguageLink locale={locale} label={h.otherLanguage} short={h.otherLanguageShort} />
            </Suspense>
          </div>
        </div>
      </div>
      <NavLinks
        label={h.mainNav}
        links={[
          { href: `/${locale}/search`, label: h.navSearch, section: "search" },
          { href: `/${locale}/calculator`, label: h.navCalculator, section: "calculator" },
          { href: `/${locale}#how`, label: h.navHowItWorks, section: "how" },
          { href: `/${locale}/plans`, label: h.navPlans, section: "plans" },
        ]}
      />
    </header>
  );
}
