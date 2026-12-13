import type { Metadata } from "next";
import { LandedCost } from "@/components/pricing/LandedCost";
import { resolveLocale } from "@/lib/locale";
import { getPricing } from "@/server/pricing";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/calculator">): Promise<Metadata> {
  const { t } = await resolveLocale(params);
  return { title: t.cost.metaTitle };
}

/** Plan §4.6, B9: the landed-cost calculator for a car not picked from the catalogue yet. */
export default async function CalculatorPage({ params }: PageProps<"/[locale]/calculator">) {
  const { locale, t } = await resolveLocale(params);
  const pricing = await getPricing();

  return (
    <main className="mx-auto flex max-w-[720px] flex-col gap-6 px-4 pb-16 pt-8 md:px-6">
      <div className="flex flex-col gap-2">
        <h1 className="m-0 text-heading-l">{t.cost.pageTitle}</h1>
        <p className="m-0 text-ink-muted">{t.cost.pageIntro}</p>
      </div>
      {pricing ? (
        <LandedCost
          card={pricing.card}
          fx={pricing.fx}
          locale={locale}
          m={t.cost}
          initialBidUsdCents={500_000}
        />
      ) : (
        <p className="bas-card m-0">{t.cost.noRates}</p>
      )}
    </main>
  );
}
