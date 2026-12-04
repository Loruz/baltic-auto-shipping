import { LOCALES, isLocale, messages } from "@bas/i18n";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HeaderAccountLink } from "@/components/auth/HeaderAccountLink";
import { fontVariables } from "../fonts";
import "../globals.css";

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return {
    title: { default: messages[locale].site.name, template: `%s · ${messages[locale].site.name}` },
  };
}

// Design system "SiteHeader" (first part): dark brand row with the white logo. The search bar,
// buying power and the IAA Market Alliance lockup arrive with the catalogue (M4).
export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = messages[locale];

  return (
    <html lang={locale} className={fontVariables}>
      <body>
        <header className="bg-brand-deep text-white">
          <nav className="mx-auto grid max-w-[1240px] grid-cols-2 items-center gap-x-6 gap-y-3 px-4 py-3 sm:flex sm:gap-6 md:px-6">
            <Link href={`/${locale}`} className="col-span-2 w-fit shrink-0">
              <Image
                src="/brand/baltic-logo.svg"
                alt={t.site.name}
                width={215}
                height={32}
                priority
              />
            </Link>
            <Link href={`/${locale}/search`} className="text-body-strong hover:underline">
              {t.nav.search}
            </Link>
            <Link href={`/${locale}/plans`} className="text-body-strong hover:underline">
              {t.nav.plans}
            </Link>
            <HeaderAccountLink
              locale={locale}
              labels={{ account: t.nav.account, signIn: t.nav.signIn }}
            />
          </nav>
        </header>
        <main className="mx-auto max-w-[1240px] px-4 py-12 md:px-6">{children}</main>
      </body>
    </html>
  );
}
