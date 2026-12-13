"use client";

import type { Locale } from "@bas/i18n";
import {
  AUCTION_SOURCES,
  VEHICLE_TYPES,
  calculateLandedCost,
  maxBidForTarget,
  routeOptions,
  type AuctionSource,
  type FxRate,
  type LandedCost as LandedCostResult,
  type RateCard,
  type VehicleType,
} from "@bas/pricing";
import { useId, useState } from "react";
import { ChoiceSelect } from "@/components/forms/ChoiceSelect";
import { fill } from "@/lib/fill";
import { formatDate, formatExchangeRate, formatMoney, parseWholeAmount } from "@/lib/money";
import { sourceName } from "@/lib/sources";
import { US_STATES } from "@bas/auctions/us-states";
import { costLineLabel, type CostMessages } from "./cost-labels";

/** What the calculator needs to know about the car. */
export interface CarFacts {
  source: AuctionSource;
  yardId: number | null;
  yardState: string | null;
  vehicleType: VehicleType;
}

/**
 * The landed-cost card (screen design "Lot page", LandedCost). On a lot page the car is fixed by
 * `car`; on /calculator the customer picks the auction, yard state and vehicle type.
 */
export function LandedCost({
  card,
  fx,
  locale,
  m,
  car,
  initialBidUsdCents,
  electric = false,
}: {
  card: RateCard;
  fx: FxRate;
  locale: Locale;
  m: CostMessages;
  car?: CarFacts;
  initialBidUsdCents: number;
  /** The car runs on electricity, so the EV handling option starts ticked. */
  electric?: boolean;
}) {
  const id = useId();
  const [facts, setFacts] = useState<CarFacts>(
    car ?? { source: "copart", yardId: null, yardState: "TX", vehicleType: "car" },
  );
  const [bidText, setBidText] = useState(String(initialBidUsdCents / 100));
  const [chosenPortId, setChosenPortId] = useState<number | null>(null);
  const [ev, setEv] = useState(electric);

  const bidUsdCents = parseWholeAmount(bidText) ?? 0;
  const routes = routeOptions(card, facts);
  const input = { ...facts, exportPortId: chosenPortId ?? undefined, options: { ev } };
  const result = calculateLandedCost({ ...input, bidUsdCents }, card, fx);
  const evFee = card.fixedFees.find(
    (fee) =>
      fee.code === "ev_surcharge" &&
      (fee.vehicleType === null || fee.vehicleType === facts.vehicleType),
  );
  const usd = (cents: number) => formatMoney(cents, "USD", locale);
  // Routes come cheapest first, so the first complete one is the cheapest.
  const portChoices = routes.map((route, i) => {
    const port = route.exportPort.name;
    const complete = route.towingUsdCents !== null && route.oceanUsdCents !== null;
    const label = !complete
      ? fill(m.portOnRequest, { port })
      : i === 0
        ? fill(m.cheapest, { port })
        : port;
    return { value: String(route.exportPort.id), label };
  });

  return (
    <section className="bas-cost" aria-labelledby={`${id}-title`}>
      <div className="bas-cost__head">
        <h2 id={`${id}-title`} className="m-0 text-heading-s">
          {m.title}
        </h2>
        <span className="bas-lot__meta">{fill(m.atBid, { bid: usd(bidUsdCents) })}</span>
      </div>

      {!car && (
        <CarPicker
          id={id}
          facts={facts}
          states={[...new Set(card.towing.flatMap((r) => (r.state ? [r.state] : [])))].sort()}
          m={m}
          onChange={(change) => {
            setFacts({ ...facts, ...change });
            setChosenPortId(null);
          }}
        />
      )}

      <div className="bas-field">
        <label htmlFor={`${id}-bid`}>{m.bid}</label>
        <div className="bas-input">
          <input
            id={`${id}-bid`}
            inputMode="numeric"
            className="bas-num"
            value={bidText}
            onChange={(event) => setBidText(event.target.value)}
          />
          <span className="bas-input__affix">$</span>
        </div>
      </div>
      {portChoices.length > 0 && (
        <div className="bas-field">
          <label htmlFor={`${id}-port`}>{m.exportPort}</label>
          <ChoiceSelect
            id={`${id}-port`}
            value={String(result.exportPort?.id ?? routes[0]!.exportPort.id)}
            onChange={(value) => setChosenPortId(Number(value))}
            choices={portChoices}
          />
        </div>
      )}
      {evFee && (
        <label className="bas-toggle">
          <input type="checkbox" checked={ev} onChange={(event) => setEv(event.target.checked)} />
          <span className="bas-toggle__price">
            {formatMoney(evFee.amountCents ?? 0, evFee.currency, locale)}
          </span>
          <span className="bas-toggle__label">{m.ev}</span>
        </label>
      )}

      <CostBreakdown result={result} source={facts.source} m={m} locale={locale} />
      <ReverseBid
        id={id}
        m={m}
        locale={locale}
        reverse={(targetEurCents) => maxBidForTarget(input, card, fx, targetEurCents)}
      />
    </section>
  );
}

/** Auction, yard state and vehicle type, for /calculator where no lot fixes them. */
function CarPicker({
  id,
  facts,
  states,
  m,
  onChange,
}: {
  id: string;
  facts: CarFacts;
  states: string[];
  m: CostMessages;
  onChange: (change: Partial<CarFacts>) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="bas-field">
        <label htmlFor={`${id}-source`}>{m.auction}</label>
        <ChoiceSelect
          id={`${id}-source`}
          value={facts.source}
          onChange={(value) => onChange({ source: value as AuctionSource })}
          choices={AUCTION_SOURCES.map((source) => ({ value: source, label: sourceName(source) }))}
        />
      </div>
      <div className="bas-field">
        <label htmlFor={`${id}-state`}>{m.state}</label>
        <ChoiceSelect
          id={`${id}-state`}
          value={facts.yardState ?? ""}
          onChange={(value) => onChange({ yardState: value })}
          choices={states.map((state) => ({
            value: state,
            label: US_STATES[state] ? `${US_STATES[state]} (${state})` : state,
          }))}
        />
      </div>
      <div className="bas-field">
        <label htmlFor={`${id}-type`}>{m.vehicleType}</label>
        <ChoiceSelect
          id={`${id}-type`}
          value={facts.vehicleType}
          onChange={(value) => onChange({ vehicleType: value as VehicleType })}
          choices={VEHICLE_TYPES.map((type) => ({ value: type, label: m.vehicleTypes[type] }))}
        />
      </div>
    </div>
  );
}

/** The line table, the total and the note on where the numbers come from. */
function CostBreakdown({
  result,
  source,
  m,
  locale,
}: {
  result: LandedCostResult;
  source: AuctionSource;
  m: CostMessages;
  locale: Locale;
}) {
  const label = (line: LandedCostResult["lines"][number]) =>
    costLineLabel(line, { result, source, m, locale });
  const eur = (cents: number) => formatMoney(cents, "EUR", locale, { withCents: true });
  const extras = result.extras.map(
    (line) => `${label(line)} ${formatMoney(line.amountCents ?? 0, line.currency, locale)}`,
  );
  const rateDate = formatDate(new Date(`${result.fx.date}T12:00:00Z`), locale);

  return (
    <>
      <div className="overflow-x-auto">
        <table>
          <tbody>
            {result.lines.map((line) => (
              <tr key={`${line.kind}:${line.code ?? ""}`}>
                <th scope="row">{label(line)}</th>
                <td className="bas-usd">
                  {line.currency === "USD" && line.amountCents !== null
                    ? formatMoney(line.amountCents, "USD", locale)
                    : ""}
                </td>
                <td>{line.eurCents === null ? m.onRequest : eur(line.eurCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="bas-cost__total">
        {result.totalEurCents === null ? (
          <>
            <span className="bas-label">{m.totalOnRequest}</span>
            <span className="text-sm text-ink-muted">{m.onRequestHelp}</span>
          </>
        ) : (
          <>
            <span className="bas-label">
              {fill(m.total, { port: result.destination?.name ?? "" })}
            </span>
            <span className="bas-fig bas-fig--xl">{eur(result.totalEurCents)}</span>
          </>
        )}
      </div>
      {extras.length > 0 && (
        <p className="bas-cost__note">{fill(m.extras, { list: extras.join(", ") })}</p>
      )}
      <p className="bas-cost__note">
        {fill(m.note, { date: rateDate, rate: formatExchangeRate(result.fx.usdToEur, locale) })}
      </p>
    </>
  );
}

/** "The most I'll pay delivered" → the highest bid that stays within it. */
function ReverseBid({
  id,
  m,
  locale,
  reverse,
}: {
  id: string;
  m: CostMessages;
  locale: Locale;
  reverse: (targetEurCents: number) => ReturnType<typeof maxBidForTarget>;
}) {
  const [targetText, setTargetText] = useState("");
  const target = parseWholeAmount(targetText);
  const answer = target === null ? null : reverse(target);

  return (
    // Stacked, not side by side: the lot page's column is too narrow for two fields in a row.
    <div className="flex flex-col gap-3 border-t border-line pt-3.5">
      <div className="bas-field min-w-0">
        <label htmlFor={`${id}-target`}>{m.target}</label>
        <div className="bas-input">
          <input
            id={`${id}-target`}
            inputMode="numeric"
            className="bas-num"
            value={targetText}
            onChange={(event) => setTargetText(event.target.value)}
          />
          <span className="bas-input__affix">€</span>
        </div>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3" aria-live="polite">
        <span className="bas-label">{m.maxBid}</span>
        {answer?.kind === "bid" ? (
          <span className="bas-fig">{formatMoney(answer.bidUsdCents, "USD", locale)}</span>
        ) : (
          <span className="text-sm text-ink-muted">
            {answer === null ? "—" : answer.kind === "not_possible" ? m.notPossible : m.unavailable}
          </span>
        )}
      </div>
    </div>
  );
}
