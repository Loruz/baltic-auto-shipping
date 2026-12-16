import { isLocale } from "@bas/i18n";
import { notFound } from "next/navigation";
import { SiteChrome } from "@/components/site/SiteChrome";

/** Account and plan pages sit in the centred content column. */
export default async function ContentLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <SiteChrome locale={locale}>
      <main className="mx-auto max-w-[1440px] px-4 py-12 md:px-6">{children}</main>
    </SiteChrome>
  );
}
