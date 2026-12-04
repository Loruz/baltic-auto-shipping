import { BILLING_ERRORS, billingSummary, plansFor, type PlanOffer } from "@bas/billing";
import type { Messages } from "@bas/i18n";
import { kycSummary } from "@bas/kyc";
import { Check, Circle } from "lucide-react";
import Link from "next/link";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { fill, resolveLocale } from "@/lib/locale";
import { formatMoney } from "@/lib/money";
import { startIdCheckAction, startPlanCheckoutAction } from "@/server/billing-actions";
import { getDb } from "@/server/db";
import { getSession } from "@/server/session";

type Customer = {
  emailVerified: boolean;
  kycApproved: boolean;
  plan: Awaited<ReturnType<typeof billingSummary>>["plan"];
};

/** What the button on one plan card does for this visitor. */
function offerState(offer: PlanOffer, customer: Customer | null) {
  if (!customer) return { kind: "sign-in" as const };
  const current = customer.plan;
  if (!current) return { kind: "choose" as const };
  if (current.planId === offer.planId) return { kind: "current" as const };
  const extra = offer.depositEurCents - current.depositEurCents;
  if (extra > 0 && offer.buyingPowerUsdCents > current.buyingPowerUsdCents) {
    return { kind: "upgrade" as const, extra };
  }
  return { kind: "lower" as const };
}

function errorMessage(code: string | string[] | undefined, t: Messages): string | null {
  if (typeof code !== "string") return null;
  const known = (BILLING_ERRORS as readonly string[]).includes(code);
  return known && code in t.billingErrors
    ? t.billingErrors[code as keyof Messages["billingErrors"]]
    : t.billingErrors.generic;
}

export default async function PlansPage({ params, searchParams }: PageProps<"/[locale]/plans">) {
  const { locale, t } = await resolveLocale(params);
  const { error } = await searchParams;
  const session = await getSession();
  const { db } = getDb();
  const offers = await plansFor(db, session?.user.id ?? null);

  let customer: Customer | null = null;
  if (session) {
    const [kyc, billing] = await Promise.all([
      kycSummary(db, session.user.id),
      billingSummary(db, session.user.id),
    ]);
    customer = {
      emailVerified: session.user.emailVerified,
      kycApproved: kyc.approvedAt !== null,
      plan: billing.plan,
    };
  }
  const message = errorMessage(error, t);
  const money = (cents: number, currency: "EUR" | "USD") => formatMoney(cents, currency, locale);

  return (
    <section className="space-y-8">
      <header className="max-w-3xl space-y-3">
        <h1 className="text-heading-l">{t.plans.title}</h1>
        <p className="text-body-l text-ink-muted">{t.plans.intro}</p>
        <p className="text-body-s text-ink-muted">{t.plans.currencyNote}</p>
      </header>

      {message && (
        <Alert variant="destructive" className="max-w-3xl">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}

      {customer && !customer.plan && (
        <Card className="max-w-3xl [--card-spacing:--spacing(6)]">
          <CardHeader>
            <CardTitle>
              <h2>{t.plans.stepsTitle}</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="space-y-3">
              <Step
                done={customer.emailVerified}
                label={t.plans.stepEmail}
                doneLabel={t.plans.stepDone}
              >
                {!customer.emailVerified && (
                  <Link href={`/${locale}/account`} className="text-brand underline">
                    {t.nav.account}
                  </Link>
                )}
              </Step>
              <Step
                done={customer.kycApproved}
                label={t.plans.stepKyc}
                doneLabel={t.plans.stepDone}
              >
                {!customer.kycApproved && (
                  <form action={startIdCheckAction}>
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="back" value="plans" />
                    <Button size="sm" variant="outline">
                      {t.account.kycStart}
                    </Button>
                  </form>
                )}
              </Step>
              <Step done={false} label={t.plans.stepPay} doneLabel={t.plans.stepDone} />
            </ol>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 md:grid-cols-3">
        {offers.map((offer) => {
          const state = offerState(offer, customer);
          return (
            <Card
              key={offer.planId}
              className={`[--card-spacing:--spacing(6)] ${state.kind === "current" ? "ring-2 ring-brand" : ""}`}
            >
              <CardHeader>
                <CardTitle>
                  <h2 className="text-heading-m">{offer.name}</h2>
                </CardTitle>
                {offer.isCustom && (
                  <span className="w-fit rounded-sm bg-brand-soft px-2 py-0.5 text-body-s">
                    {t.plans.custom}
                  </span>
                )}
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="text-label text-ink-muted">{t.plans.buyingPower}</p>
                  <p className="text-display-l text-brand">
                    {money(offer.buyingPowerUsdCents, "USD")}
                  </p>
                </div>
                <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-body">
                  <dt className="text-ink-muted">{t.plans.deposit}</dt>
                  <dd className="text-body-strong">{money(offer.depositEurCents, "EUR")}</dd>
                  <dt className="text-ink-muted">{t.plans.activeBids}</dt>
                  <dd className="text-body-strong">{offer.maxActiveBids}</dd>
                  <dt className="text-ink-muted">{t.plans.perLotCap}</dt>
                  <dd className="text-body-strong">
                    {offer.maxBidPerLotUsdCents === null
                      ? t.plans.noPerLotCap
                      : money(offer.maxBidPerLotUsdCents, "USD")}
                  </dd>
                </dl>
              </CardContent>
              <CardFooter className="mt-auto">
                {state.kind === "sign-in" && (
                  <Button asChild className="w-full">
                    <Link
                      href={`/${locale}/sign-in?next=${encodeURIComponent(`/${locale}/plans`)}`}
                    >
                      {t.plans.signUpToChoose}
                    </Link>
                  </Button>
                )}
                {(state.kind === "choose" || state.kind === "upgrade") && (
                  <form action={startPlanCheckoutAction} className="w-full">
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="planId" value={offer.planId} />
                    <Button className="w-full">
                      {state.kind === "upgrade"
                        ? fill(t.plans.upgrade, { amount: money(state.extra, "EUR") })
                        : `${t.plans.choose} ${offer.name}`}
                    </Button>
                  </form>
                )}
                {state.kind === "current" && (
                  <p className="w-full text-center text-body-strong text-brand">
                    {t.plans.current}
                  </p>
                )}
                {state.kind === "lower" && (
                  <p className="w-full text-center text-body-s text-ink-muted">{t.plans.lower}</p>
                )}
              </CardFooter>
            </Card>
          );
        })}
      </div>
    </section>
  );
}

function Step({
  done,
  label,
  doneLabel,
  children,
}: {
  done: boolean;
  label: string;
  doneLabel: string;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-3">
      {done ? (
        <Check className="size-5 text-success" strokeWidth={2} aria-label={doneLabel} />
      ) : (
        <Circle className="size-5 text-ink-subtle" strokeWidth={1.75} aria-hidden />
      )}
      <span className={done ? "text-ink-muted line-through" : "text-body-strong"}>{label}</span>
      {children}
    </li>
  );
}
