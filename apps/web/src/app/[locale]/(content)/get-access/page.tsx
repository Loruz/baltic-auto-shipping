import {
  activeLotsCountFor,
  checkLimitAmount,
  depositOffer,
  quoteDeposit,
  type DepositOffer,
} from "@bas/billing";
import { onboardingStatus, type OnboardingStatus } from "@bas/customers";
import type { Locale, Messages } from "@bas/i18n";
import { kycSummary, type KycSummary } from "@bas/kyc";
import { Check } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { ErrorNotice, errorMessage } from "@/components/billing/ErrorNotice";
import {
  InvoiceDetailsForm,
  type InvoiceFormValues,
} from "@/components/billing/InvoiceDetailsForm";
import { Button } from "@/components/ui/button";
import { limitChoiceQuery, parseLimitChoice, type LimitChoice } from "@/lib/limit-choice";
import { fill, resolveLocale } from "@/lib/locale";
import { formatExchangeRate, formatMoney } from "@/lib/money";
import {
  acceptTermsAction,
  startDepositAction,
  startIdCheckAction,
} from "@/server/billing-actions";
import { getLimitSummary } from "@/server/billing";
import { getDb } from "@/server/db";
import { requireUser } from "@/server/session";

const STEPS = ["account", "kyc", "invoice", "terms", "deposit"] as const;
type Step = (typeof STEPS)[number];

/** Which steps are done (plan §4.2); the deposit step is never "done" here. */
function doneSteps(status: OnboardingStatus): Record<Step, boolean> {
  return {
    account: status.emailVerified,
    kyc: status.kycApproved,
    invoice: status.invoiceDetailsComplete,
    terms: status.termsAccepted,
    deposit: false,
  };
}

/** The step to show: the one asked for if it is done or next, otherwise the first open one. */
function currentStep(asked: unknown, done: Record<Step, boolean>): Step {
  const firstOpen = STEPS.find((step) => !done[step]) ?? "deposit";
  const wanted = STEPS.find((step) => step === asked);
  return wanted && (done[wanted] || wanted === firstOpen) ? wanted : firstOpen;
}

/** The preset the customer picked; the middle preset when they came here without picking. */
function pickedPreset(offer: DepositOffer, choice: LimitChoice | null) {
  if (!choice) return offer.presets[Math.floor(offer.presets.length / 2)];
  if ("planId" in choice) return offer.presets.find((p) => p.planId === choice.planId);
  return undefined;
}

/** The limit to buy, its price, and whether it is allowed (plan §4.3). */
function selectedLimit(offer: DepositOffer, choice: LimitChoice | null) {
  const preset = pickedPreset(offer, choice);
  const customUsdCents = choice && "limitUsd" in choice ? choice.limitUsd * 100 : 0;
  const limitUsdCents = preset?.limitUsdCents ?? customUsdCents;
  const resolved: LimitChoice = preset
    ? { planId: preset.planId }
    : { limitUsd: limitUsdCents / 100 };
  const problem = checkLimitAmount(limitUsdCents, offer.currentLimitUsdCents, offer.terms, {
    preset: preset !== undefined,
  });
  const quote = offer.ecb && !problem ? quoteDeposit(limitUsdCents, offer.terms, offer.ecb) : null;
  return { choice: resolved, limitUsdCents, problem, quote };
}

/** Screen "Get bidding access" (onboarding): the steps before the first deposit and the payment. */
export default async function GetAccessPage({
  params,
  searchParams,
}: PageProps<"/[locale]/get-access">) {
  const { locale, t } = await resolveLocale(params);
  const query = await searchParams;
  const pickedChoice = parseLimitChoice(query);
  const here = `/${locale}/get-access${pickedChoice ? `?${limitChoiceQuery(pickedChoice)}` : ""}`;
  const { user } = await requireUser(locale, here);
  const { db } = getDb();
  const [status, kyc, offer, limit] = await Promise.all([
    onboardingStatus(db, user.id),
    kycSummary(db, user.id),
    depositOffer(db, user.id),
    getLimitSummary(user.id),
  ]);

  const done = doneSteps(status);
  const step = currentStep(query.step, done);
  const selection = selectedLimit(offer, pickedChoice);
  const choiceQuery = limitChoiceQuery(selection.choice);
  const stepHref = (target: Step) => `/${locale}/get-access?${choiceQuery}&step=${target}`;
  const nextOpen = STEPS.find((s) => s !== step && !done[s]) ?? "deposit";
  const m = t.access;
  const notes: Record<Step, [string, string]> = {
    account: [m.stepAccount, m.stepAccountNote],
    kyc: [m.stepKyc, m.stepKycNote],
    invoice: [m.stepInvoice, m.stepInvoiceNote],
    terms: [m.stepTerms, m.stepTermsNote],
    deposit: [m.stepDeposit, m.stepDepositNote],
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1.5">
        <h1 className="text-heading-l">{m.title}</h1>
        <p className="m-0 text-body-l text-ink-muted">{m.intro}</p>
      </header>
      <ErrorNotice code={query.error} t={t} />

      <div className="flex flex-wrap items-start gap-6">
        <nav
          aria-label={m.stepsLabel}
          className="flex max-w-[260px] flex-[1_1_220px] flex-col gap-0.5"
        >
          {STEPS.map((target, index) => {
            const reachable = done[target] || target === STEPS.find((s) => !done[s]);
            const [label, note] = notes[target];
            return (
              <StepLink
                key={target}
                href={reachable ? stepHref(target) : null}
                current={target === step}
                done={done[target]}
                number={index + 1}
                label={label}
                note={note}
                doneLabel={m.done}
              />
            );
          })}
        </nav>

        <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-6">
          {status.suspended ? (
            <Panel title={m.title}>
              <p className="m-0 text-body">{m.suspended}</p>
            </Panel>
          ) : (
            <>
              {step === "account" && (
                <Panel title={m.emailTitle}>
                  <p className="m-0 text-body">{fill(m.emailText, { email: user.email })}</p>
                  <Link href={`/${locale}/account`} className="bas-btn bas-btn--secondary w-fit">
                    {t.nav.account}
                  </Link>
                </Panel>
              )}
              {step === "kyc" && (
                <KycPanel locale={locale} t={t} kyc={kyc} choice={selection.choice} />
              )}
              {step === "invoice" && (
                <Panel title={m.invoiceTitle} intro={m.invoiceText}>
                  {status.invoice.invoiceDetailsLockedAt ? (
                    <p className="m-0 text-body">{m.invoiceLocked}</p>
                  ) : (
                    <InvoiceDetailsForm
                      locale={locale}
                      t={t}
                      initial={invoiceFormValues(status)}
                      nextHref={stepHref(nextOpen)}
                    />
                  )}
                </Panel>
              )}
              {step === "terms" && (
                <Panel title={m.termsTitle}>
                  <ul className="m-0 flex flex-col gap-2 pl-5 text-body">
                    {m.terms.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  <form action={acceptTermsAction} className="flex flex-col gap-4">
                    <ChoiceFields locale={locale} choice={selection.choice} />
                    <input type="hidden" name="version" value={status.currentTermsVersion} />
                    <label className="flex cursor-pointer items-start gap-3 text-body">
                      <input
                        type="checkbox"
                        name="accepted"
                        required
                        className="mt-1 size-[18px] accent-[var(--ds-brand)]"
                      />
                      <span>{fill(m.termsAccept, { version: status.currentTermsVersion })}</span>
                    </label>
                    <Button type="submit" className="w-fit">
                      {m.termsContinue}
                    </Button>
                  </form>
                </Panel>
              )}
              {step === "deposit" && (
                <PayPanel
                  locale={locale}
                  t={t}
                  ready={status.ready}
                  selection={selection}
                  awaitingTransfer={limit.awaitingTransfer !== null}
                  hasRate={offer.ecb !== null}
                />
              )}
            </>
          )}
        </div>

        <Summary
          locale={locale}
          t={t}
          offer={offer}
          selection={selection}
          carsAtOnce={activeLotsCountFor(
            offer.currentLimitUsdCents + selection.limitUsdCents,
            offer.presets,
            null,
            offer.defaultActiveLotsCount,
          )}
        />
      </div>
    </div>
  );
}

/** The stored details as form values; a private person's name comes from the account name. */
function invoiceFormValues(status: OnboardingStatus): InvoiceFormValues {
  const p = status.invoice;
  const [first = "", ...rest] = status.accountName.trim().split(/\s+/);
  return {
    type: p.type,
    firstName: p.firstName ?? first,
    lastName: p.lastName ?? rest.join(" "),
    companyName: p.companyName ?? "",
    companyCode: p.companyCode ?? "",
    vatNumber: p.vatNumber ?? "",
    contactPerson: p.contactPerson ?? "",
    street: p.street ?? "",
    city: p.city ?? "",
    postcode: p.postcode ?? "",
    country: p.country ?? "LT",
    phone: p.phone ?? "",
  };
}

/** The choice travels with every form, so the customer's limit survives each step. */
function ChoiceFields({ locale, choice }: { locale: Locale; choice: LimitChoice }) {
  return (
    <>
      <input type="hidden" name="locale" value={locale} />
      {"planId" in choice ? (
        <input type="hidden" name="plan" value={choice.planId} />
      ) : (
        <input type="hidden" name="limit" value={choice.limitUsd} />
      )}
    </>
  );
}

function Panel({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="bas-card flex flex-col gap-[18px] p-6">
      <div>
        <h2 className="text-heading-m">{title}</h2>
        {intro && <p className="m-0 mt-1 text-body-s text-ink-muted">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

function StepLink({
  href,
  current,
  done,
  number,
  label,
  note,
  doneLabel,
}: {
  href: string | null;
  current: boolean;
  done: boolean;
  number: number;
  label: string;
  note: string;
  doneLabel: string;
}) {
  const dot = done
    ? "bg-success-soft text-success"
    : current
      ? "bg-brand text-on-brand"
      : "bg-surface-sunken text-ink-muted";
  const body = (
    <>
      <span
        className={`grid size-7 flex-none place-items-center rounded-full text-[13px] font-semibold ${dot}`}
      >
        {done ? <Check className="size-4" strokeWidth={2.25} aria-label={doneLabel} /> : number}
      </span>
      <span className="flex flex-col">
        <span className="text-body-strong">{label}</span>
        <span className="text-body-s text-ink-subtle">{note}</span>
      </span>
    </>
  );
  const row = `flex min-h-11 items-center gap-3 rounded-md px-3 py-2.5 ${current ? "bg-brand-soft" : ""}`;
  return href ? (
    <Link
      href={href as Route}
      aria-current={current ? "step" : undefined}
      className={`${row} hover:bg-brand-soft`}
    >
      {body}
    </Link>
  ) : (
    <span className={`${row} opacity-70`}>{body}</span>
  );
}

function KycPanel({
  locale,
  t,
  kyc,
  choice,
}: {
  locale: Locale;
  t: Messages;
  kyc: KycSummary;
  choice: LimitChoice;
}) {
  const status = kyc.latest?.status;
  const inProgress = status === "created" || status === "pending";
  return (
    <Panel title={t.access.kycTitle}>
      <p className="m-0 text-body">
        {inProgress ? t.account.kycPending : status ? t.account.kycDeclined : t.access.kycText}
      </p>
      <form action={startIdCheckAction}>
        <ChoiceFields locale={locale} choice={choice} />
        <Button type="submit" variant={status ? "outline" : "default"}>
          {status ? t.account.kycRetry : t.account.kycStart}
        </Button>
      </form>
    </Panel>
  );
}

function PayPanel({
  locale,
  t,
  ready,
  selection,
  awaitingTransfer,
  hasRate,
}: {
  locale: Locale;
  t: Messages;
  ready: boolean;
  selection: ReturnType<typeof selectedLimit>;
  awaitingTransfer: boolean;
  hasRate: boolean;
}) {
  const m = t.access;
  const blocker = awaitingTransfer
    ? t.account.transferWaiting
    : selection.problem
      ? errorMessage(selection.problem, t)
      : !hasRate
        ? t.plans.noRate
        : null;
  return (
    <Panel title={m.payTitle} intro={m.payText}>
      {blocker ? (
        <>
          <p className="m-0 text-body">{blocker}</p>
          <Link href={`/${locale}/plans`} className="bas-btn bas-btn--secondary w-fit">
            {m.changeLimit}
          </Link>
        </>
      ) : (
        <form action={startDepositAction} className="flex flex-col gap-3">
          <ChoiceFields locale={locale} choice={selection.choice} />
          <button
            type="submit"
            disabled={!ready}
            className="bas-btn bas-btn--bid bas-btn--block h-[52px] text-base"
          >
            {fill(m.payButton, {
              amount: formatMoney(selection.quote!.amountEurCents, "EUR", locale, {
                withCents: true,
              }),
            })}
          </button>
          <p className="m-0 text-body-s text-ink-subtle">{m.payNote}</p>
        </form>
      )}
    </Panel>
  );
}

function Summary({
  locale,
  t,
  offer,
  selection,
  carsAtOnce,
}: {
  locale: Locale;
  t: Messages;
  offer: DepositOffer;
  selection: ReturnType<typeof selectedLimit>;
  carsAtOnce: number | null;
}) {
  const usd = (cents: number) => formatMoney(cents, "USD", locale);
  const { quote } = selection;
  return (
    <aside
      aria-labelledby="summary-h"
      className="sticky top-4 min-w-0 max-w-[360px] flex-[1_1_300px]"
    >
      <section className="bas-card flex flex-col gap-3.5 p-6 shadow-[var(--ds-shadow-raised)]">
        <h2 id="summary-h" className="text-heading-s">
          {t.access.summaryTitle}
        </h2>
        <div className="bas-fig bas-fig--xl">{usd(selection.limitUsdCents)}</div>
        <dl className="m-0 grid gap-2 text-body-s">
          <SummaryRow label={t.plans.carsLabel}>
            {carsAtOnce === null ? t.plans.noCap : carsAtOnce}
          </SummaryRow>
          {quote && (
            <>
              <SummaryRow label={fill(t.plans.depositPercent, { percent: offer.terms.percent })}>
                {usd(quote.depositUsdCents)}
              </SummaryRow>
              <SummaryRow label={t.access.rateFixed}>
                $1 = €{formatExchangeRate(quote.appliedRate, locale)}
              </SummaryRow>
            </>
          )}
        </dl>
        {quote && (
          <div className="bas-cost__total border-t border-line pt-3">
            <span className="bas-label">{t.plans.youPay}</span>
            <span className="bas-fig bas-fig--xl">
              {formatMoney(quote.amountEurCents, "EUR", locale, { withCents: true })}
            </span>
          </div>
        )}
        <Link href={`/${locale}/plans`} className="text-body-strong text-brand">
          {t.access.changeLimit}
        </Link>
      </section>
    </aside>
  );
}

function SummaryRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="bas-num m-0 font-semibold">{children}</dd>
    </div>
  );
}
