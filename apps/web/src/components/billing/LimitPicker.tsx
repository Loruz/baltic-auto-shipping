"use client";

import {
  activeLotsCountFor,
  checkLimitAmount,
  quoteDeposit,
  type DepositTerms,
  type EcbRate,
} from "@bas/billing/price";
import type { Locale, Messages } from "@bas/i18n";
import type { Route } from "next";
import Link from "next/link";
import { useState } from "react";
import { fill } from "@/lib/fill";
import { limitChoiceQuery, type LimitChoice } from "@/lib/limit-choice";
import { formatExchangeRate, formatMoney } from "@/lib/money";

export interface PresetOption {
  planId: number;
  name: string;
  limitUsdCents: number;
  activeLotsCountLimit: number | null;
}

interface LimitPickerProps {
  locale: Locale;
  m: Messages["plans"];
  presets: PresetOption[];
  terms: DepositTerms;
  ecb: EcbRate | null;
  /** The customer's limit now (0 when signed out): a choice is a top-up on top of it. */
  currentLimitUsdCents: number;
  defaultActiveLotsCount: number | null;
  signedIn: boolean;
}

type Selection = { kind: "preset"; planId: number } | { kind: "custom" };

/**
 * Screen "Plans and bidding limit": the presets, a custom limit slider and the price in euros at
 * today's rate (plan §4.3). The button carries the choice to the access page.
 */
export function LimitPicker({
  locale,
  m,
  presets,
  terms,
  ecb,
  currentLimitUsdCents,
  defaultActiveLotsCount,
  signedIn,
}: LimitPickerProps) {
  const roomUsdCents = terms.maxUsdCents - currentLimitUsdCents;
  const fits = (limitUsdCents: number, preset: boolean) =>
    checkLimitAmount(limitUsdCents, currentLimitUsdCents, terms, { preset }) === null;
  const firstFitting = presets.find((p) => fits(p.limitUsdCents, true));
  const [selection, setSelection] = useState<Selection>(
    firstFitting ? { kind: "preset", planId: firstFitting.planId } : { kind: "custom" },
  );
  const [customUsdCents, setCustomUsdCents] = useState(
    Math.min(Math.max(terms.minUsdCents, 1_000_000), roomUsdCents),
  );

  const preset =
    selection.kind === "preset" ? presets.find((p) => p.planId === selection.planId) : undefined;
  const limitUsdCents = preset?.limitUsdCents ?? customUsdCents;
  const allowed = fits(limitUsdCents, preset !== undefined);
  const quote = ecb && allowed ? quoteDeposit(limitUsdCents, terms, ecb) : null;
  const usd = (cents: number) => formatMoney(cents, "USD", locale);
  const eur = (cents: number) => formatMoney(cents, "EUR", locale, { withCents: true });
  const carsAtOnce = activeLotsCountFor(
    currentLimitUsdCents + limitUsdCents,
    presets,
    null,
    defaultActiveLotsCount,
  );

  const choice: LimitChoice = preset
    ? { planId: preset.planId }
    : { limitUsd: Math.round(customUsdCents / 100) };
  const accessPath = `/${locale}/get-access?${limitChoiceQuery(choice)}`;
  const continueHref = signedIn
    ? accessPath
    : `/${locale}/sign-up?next=${encodeURIComponent(accessPath)}`;
  const ring = "border-2 border-brand shadow-[var(--ds-shadow-raised)]";

  if (roomUsdCents < terms.minUsdCents && !firstFitting) {
    return <p className="bas-card p-6 text-body">{m.atMaximum}</p>;
  }

  return (
    <div className="flex flex-col gap-5">
      {currentLimitUsdCents > 0 && (
        <p className="m-0 text-body text-ink-muted">
          {fill(m.currentLimit, { amount: usd(currentLimitUsdCents), max: usd(terms.maxUsdCents) })}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {presets.map((option) => {
          const selected = selection.kind === "preset" && selection.planId === option.planId;
          const presetQuote = ecb ? quoteDeposit(option.limitUsdCents, terms, ecb) : null;
          return (
            <button
              key={option.planId}
              type="button"
              disabled={!fits(option.limitUsdCents, true)}
              aria-pressed={selected}
              onClick={() => setSelection({ kind: "preset", planId: option.planId })}
              className={`bas-card flex min-h-11 flex-col gap-2.5 p-5 text-left disabled:opacity-45 ${selected ? ring : ""}`}
            >
              <span className="text-heading-s">{option.name}</span>
              <span>
                <span className="bas-label block">{m.limit}</span>
                <span className="bas-fig">{usd(option.limitUsdCents)}</span>
              </span>
              <span className="text-body-s text-ink-muted">
                {option.activeLotsCountLimit === null
                  ? m.noCap
                  : fill(m.carsAtOnce, { count: option.activeLotsCountLimit })}
              </span>
              {presetQuote && (
                <span className="bas-num text-body-strong">
                  {m.deposit} {usd(presetQuote.depositUsdCents)} · {eur(presetQuote.amountEurCents)}
                </span>
              )}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={selection.kind === "custom"}
          onClick={() => setSelection({ kind: "custom" })}
          className={`bas-card flex min-h-11 flex-col gap-2.5 p-5 text-left ${selection.kind === "custom" ? ring : ""}`}
        >
          <span className="text-heading-s">{m.customTitle}</span>
          <span>
            <span className="bas-label block">{m.limit}</span>
            <span className="bas-fig">
              {fill(m.customRange, {
                min: usd(terms.minUsdCents),
                max: usd(terms.maxUsdCents),
                step: usd(terms.stepUsdCents),
              })}
            </span>
          </span>
          <span className="text-body-strong">
            {fill(m.depositPercent, { percent: terms.percent })}
          </span>
        </button>
      </div>

      <section className="bas-card flex flex-col gap-4 p-6" aria-labelledby="limit-label">
        <label id="limit-label" htmlFor="limit-range" className="text-body-strong">
          {currentLimitUsdCents > 0 ? m.topUpLabel : m.customLabel}
        </label>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
          <span className="bas-fig bas-fig--xl min-w-[170px]">{usd(limitUsdCents)}</span>
          <input
            id="limit-range"
            type="range"
            className="h-7 min-w-0 flex-[1_1_360px] accent-[var(--ds-brand)]"
            min={terms.minUsdCents / 100}
            max={Math.max(terms.minUsdCents, roomUsdCents) / 100}
            step={terms.stepUsdCents / 100}
            value={limitUsdCents / 100}
            onChange={(event) => {
              setSelection({ kind: "custom" });
              setCustomUsdCents(Number(event.target.value) * 100);
            }}
          />
        </div>
        <dl className="m-0 grid gap-4 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-4">
          <Figure label={fill(m.depositPercent, { percent: terms.percent })}>
            {quote ? usd(quote.depositUsdCents) : "—"}
          </Figure>
          <Figure
            label={m.rate}
            note={
              quote &&
              fill(m.rateNote, {
                ecb: formatExchangeRate(quote.ecbRate, locale),
                margin: terms.fxMarginPercent,
              })
            }
          >
            {quote ? `$1 = €${formatExchangeRate(quote.appliedRate, locale)}` : "—"}
          </Figure>
          <Figure label={m.carsLabel}>{carsAtOnce === null ? m.noCap : carsAtOnce}</Figure>
          <Figure label={m.youPay} large>
            {quote ? eur(quote.amountEurCents) : "—"}
          </Figure>
        </dl>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-md bg-brand-soft px-4 py-3.5">
          <span className="min-w-0 flex-[1_1_420px] text-body">{ecb ? m.rateFixed : m.noRate}</span>
          {quote && (
            <Link className="bas-btn bas-btn--primary" href={continueHref as Route}>
              {signedIn
                ? fill(currentLimitUsdCents > 0 ? m.addLimit : m.continueWith, {
                    amount: usd(limitUsdCents),
                  })
                : m.signUpToChoose}
            </Link>
          )}
        </div>
      </section>
    </div>
  );
}

function Figure({
  label,
  note,
  large = false,
  children,
}: {
  label: string;
  note?: string | null;
  large?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="bas-label">{label}</dt>
      <dd className={`m-0 mt-0.5 ${large ? "bas-fig bas-fig--xl" : "bas-num text-figure-m"}`}>
        {children}
      </dd>
      {note && <span className="text-body-s text-ink-subtle">{note}</span>}
    </div>
  );
}
