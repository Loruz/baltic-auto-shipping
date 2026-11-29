import { resolveLocale } from "@/lib/locale";

export default async function HomePage({ params }: PageProps<"/[locale]">) {
  const { t } = await resolveLocale(params);
  return <h1 className="text-display-l text-brand">{t.site.tagline}</h1>;
}
