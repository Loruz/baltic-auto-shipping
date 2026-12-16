import { LOCALES, isLocale, messages } from "@bas/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SiteFooter } from "@/components/site/SiteFooter";
import { SiteHeader, type HeaderAccount } from "@/components/site/SiteHeader";
import { getBiddingView } from "@/server/bidding";
import { getSession } from "@/server/session";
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

/** The signed-in customer's name and available bidding limit for the header. */
async function headerAccount(): Promise<HeaderAccount | null> {
  const session = await getSession();
  if (!session) return null;
  const { wanted } = await getBiddingView(session.user.id);
  return {
    name: session.user.name || session.user.email,
    // What the customer can bid with now; hidden until the first deposit is paid.
    limitUsdCents:
      wanted.breakdown.limitUsdCents > 0 ? Math.max(0, wanted.breakdown.availableUsdCents) : null,
  };
}

// Design system "SiteHeader" and the footer around every customer page. Pages draw their own
// <main>: full-width bands on the catalogue pages, a centred column elsewhere.
export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = messages[locale];

  return (
    <html lang={locale} className={fontVariables}>
      <body className="flex min-h-screen flex-col">
        <SiteHeader locale={locale} t={t} account={await headerAccount()} />
        <div className="flex-1">{children}</div>
        <SiteFooter locale={locale} t={t} />
      </body>
    </html>
  );
}
