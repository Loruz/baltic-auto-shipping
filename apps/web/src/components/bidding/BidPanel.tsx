import { lotLink } from "@bas/bidmanager/links";
import type { Locale, Messages } from "@bas/i18n";
import { ExternalLink } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { formatCountdown, formatSaleTime } from "@/lib/catalogue";
import { fill } from "@/lib/fill";
import { formatMoney } from "@/lib/money";

/** What the panel needs to know about the signed-in customer (null when signed out). */
export interface BidderView {
  status: "none" | "setting_up" | "ready" | "off";
  availableUsdCents: number;
  activeLotsCount: number | null;
}

interface BidPanelProps {
  locale: Locale;
  t: Messages;
  lot: {
    source: "copart" | "iaai";
    externalLotId: string;
    saleAt: Date | null;
    open: boolean;
  };
  now: Date;
  bidder: BidderView | null;
  /** BidManager's lot deep-link template (plan §4.4), or the local fake app's. */
  lotLinkTemplate: string;
  /** Example price for "Get a bidding limit", from the Standard preset. */
  example: { limitUsdCents: number; depositUsdCents: number; amountEurCents: number } | null;
}

/**
 * Screen "Lot page": the live-auction time and the way to bid (plan §4.4 "Deep links"). Bidding
 * happens in BidManager, so the panel only links there once the customer's account is ready.
 */
export function BidPanel({ locale, t, lot, now, bidder, lotLinkTemplate, example }: BidPanelProps) {
  const L = t.lot;
  const usd = (cents: number) => formatMoney(cents, "USD", locale);
  const lotPath = `/${locale}/lot/${lot.source}/${encodeURIComponent(lot.externalLotId)}`;
  if (!lot.open) return null;

  return (
    <>
      <AuctionTime locale={locale} t={t} saleAt={lot.saleAt} now={now} />
      {!bidder ? (
        <Link
          className="bas-btn bas-btn--bid bas-btn--block h-[52px] text-base"
          href={`/${locale}/sign-in?next=${encodeURIComponent(lotPath)}` as Route}
        >
          {L.signInToBid}
        </Link>
      ) : bidder.status === "ready" ? (
        <>
          <dl className="m-0 grid gap-1.5 text-sm">
            <Row label={L.available}>{usd(Math.max(0, bidder.availableUsdCents))}</Row>
            <Row label={L.largestBid}>{usd(Math.max(0, bidder.availableUsdCents))}</Row>
            <Row label={L.carsAtOnce}>{bidder.activeLotsCount ?? L.noCap}</Row>
          </dl>
          <a
            className="bas-btn bas-btn--bid bas-btn--block h-[52px] gap-2 text-base"
            href={lotLink(lotLinkTemplate, lot.source, lot.externalLotId)}
          >
            {L.bidInBidManager}
            <ExternalLink className="size-[18px]" strokeWidth={1.75} aria-hidden />
          </a>
          <p className="m-0 text-[13px] leading-[18px] text-ink-subtle">{L.bidNote}</p>
        </>
      ) : bidder.status === "setting_up" || bidder.status === "off" ? (
        <>
          <p className="m-0 rounded-md bg-surface-sunken px-3.5 py-3 text-sm">
            {bidder.status === "off" ? L.accountOff : L.settingUp}
          </p>
          <button
            type="button"
            disabled
            className="bas-btn bas-btn--bid bas-btn--block h-[52px] text-base"
          >
            {L.bidInBidManager}
          </button>
        </>
      ) : (
        <>
          <p className="m-0 text-body">{L.buyPlan}</p>
          <Link
            className="bas-btn bas-btn--primary bas-btn--block h-[52px] text-base"
            href={`/${locale}/plans`}
          >
            {L.choosePlan}
          </Link>
          {example && (
            <p className="m-0 text-[13px] leading-[18px] text-ink-subtle">
              {fill(L.buyPlanExample, {
                limit: usd(example.limitUsdCents),
                deposit: usd(example.depositUsdCents),
                eur: formatMoney(example.amountEurCents, "EUR", locale, { withCents: true }),
              })}
            </p>
          )}
        </>
      )}
    </>
  );
}

/** "Live auction Tue 25 Nov, 18:00 · in 4 h 12 min", or the auction is under way. */
function AuctionTime({
  locale,
  t,
  saleAt,
  now,
}: {
  locale: Locale;
  t: Messages;
  saleAt: Date | null;
  now: Date;
}) {
  if (!saleAt) return <p className="m-0 text-sm text-ink-muted">{t.lot.noDate}</p>;
  const left = saleAt.getTime() - now.getTime();
  return (
    <div className="flex items-center justify-between gap-2.5 rounded-md bg-brand-soft px-3.5 py-2.5 text-sm">
      <span>
        {left > 0
          ? fill(t.lot.auctionAt, { date: formatSaleTime(saleAt, locale) })
          : t.lot.auctionStarted}
      </span>
      {left > 0 && left < 86_400_000 && (
        <strong className="whitespace-nowrap text-brand">
          {fill(t.lot.auctionIn, { time: formatCountdown(left, t.lotCard) })}
        </strong>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="bas-num m-0 font-semibold">{children}</dd>
    </div>
  );
}
