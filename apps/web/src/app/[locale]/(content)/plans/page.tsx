import { depositOffer } from "@bas/billing";
import { LimitPicker } from "@/components/billing/LimitPicker";
import { ErrorNotice } from "@/components/billing/ErrorNotice";
import { fill, resolveLocale } from "@/lib/locale";
import { getDb } from "@/server/db";
import { getSession } from "@/server/session";

/** Screen "Plans and bidding limit" (plan §4.3, C2, C3). */
export default async function PlansPage({ params, searchParams }: PageProps<"/[locale]/plans">) {
  const { locale, t } = await resolveLocale(params);
  const { error } = await searchParams;
  const session = await getSession();
  const offer = await depositOffer(getDb().db, session?.user.id ?? null);
  const m = t.plans;
  const percent = { percent: offer.terms.percent };

  return (
    <div className="flex flex-col gap-14">
      <header className="flex max-w-3xl flex-col gap-3">
        <h1 className="text-heading-l">{m.title}</h1>
        <p className="text-body-l text-ink-muted">{fill(m.intro, percent)}</p>
      </header>

      <section aria-labelledby="pick-h" className="flex flex-col gap-5">
        <h2 id="pick-h" className="text-heading-m">
          {m.presetsTitle}
        </h2>
        <ErrorNotice code={error} t={t} />
        <LimitPicker
          locale={locale}
          m={m}
          presets={offer.presets}
          terms={offer.terms}
          ecb={offer.ecb}
          currentLimitUsdCents={offer.currentLimitUsdCents}
          defaultActiveLotsCount={offer.defaultActiveLotsCount}
          signedIn={session !== null}
        />
        <p className="m-0 text-body-s text-ink-subtle">{m.dealerNote}</p>
      </section>

      <section aria-labelledby="flow-h" className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <h2 id="flow-h" className="text-heading-m">
            {m.flowTitle}
          </h2>
          <p className="m-0 text-body text-ink-muted">{m.flowIntro}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <LimitState title={m.stateAvailable} text={m.stateAvailableText} tone="sea" />
          <LimitState title={m.stateWon} text={m.stateWonText} tone="brand" />
        </div>
      </section>

      <section aria-labelledby="deposit-h" className="flex flex-col gap-5">
        <h2 id="deposit-h" className="text-heading-m">
          {m.depositTitle}
        </h2>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <RuleCard title={m.payingTitle} text={m.payingText} />
          <RuleCard title={m.raisingTitle} text={fill(m.raisingText, percent)} />
          <RuleCard title={m.refundTitle} text={m.refundText} />
          <RuleCard title={m.unpaidTitle} text={m.unpaidText} warning />
        </div>
      </section>
    </div>
  );
}

/** One of the two states a limit amount can be in (design "How your limit moves"). */
function LimitState({ title, text, tone }: { title: string; text: string; tone: "sea" | "brand" }) {
  const colours = tone === "sea" ? "bg-sea-soft text-sea" : "bg-brand-soft text-brand";
  return (
    <div className={`flex flex-col gap-1.5 rounded-lg px-5 py-4 ${colours}`}>
      <strong className="text-heading-s">{title}</strong>
      <span className="text-body-s text-ink-muted">{text}</span>
    </div>
  );
}

function RuleCard({
  title,
  text,
  warning = false,
}: {
  title: string;
  text: string;
  warning?: boolean;
}) {
  return (
    <div
      className={`bas-card flex flex-col gap-3 p-6 ${warning ? "border-warning bg-warning-soft" : ""}`}
    >
      <h3 className="text-heading-s">{title}</h3>
      <p className={`m-0 text-body ${warning ? "text-ink" : "text-ink-muted"}`}>{text}</p>
    </div>
  );
}
