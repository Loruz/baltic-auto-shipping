import { LOCALES, isLocale, messages } from "@bas/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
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

// Every customer page; the route groups add the site header and footer, or the sign-in layout.
export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  return (
    <html lang={locale} className={fontVariables}>
      <body className="flex min-h-screen flex-col">{children}</body>
    </html>
  );
}
