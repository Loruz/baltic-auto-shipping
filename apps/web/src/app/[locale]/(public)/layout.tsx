import { isLocale } from "@bas/i18n";
import { notFound } from "next/navigation";
import { SiteChrome } from "@/components/site/SiteChrome";

/** Catalogue pages: they draw their own <main> with full-width bands. */
export default async function PublicLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <SiteChrome locale={locale}>{children}</SiteChrome>;
}
