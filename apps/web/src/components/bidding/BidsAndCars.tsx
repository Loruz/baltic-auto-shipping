import type { BidsAndCarsRow } from "@bas/bidmanager";
import type { Locale, Messages } from "@bas/i18n";
import type { Route } from "next";
import Link from "next/link";
import { bidCarTitle, lotHref } from "@/lib/catalogue";
import { fill } from "@/lib/fill";
import { formatDate, formatMoney } from "@/lib/money";

export type BidsTab = "all" | "bid" | "car";
const TABS: BidsTab[] = ["all", "bid", "car"];

/** Badge colour per status (design system StatusBadge). */
const BADGE: Record<string, string> = {
  active: "bas-badge--bid",
  pending: "",
  not_won: "",
  waiting: "bas-badge--success",
  overdue: "bas-badge--danger",
  settled: "bas-badge--info",
  closed: "",
};

/** Screen "Account": the customer's bids and won cars, read back from BidManager (plan §4.4). */
export function BidsAndCars({
  locale,
  t,
  rows,
  tab,
}: {
  locale: Locale;
  t: Messages;
  rows: BidsAndCarsRow[];
  tab: BidsTab;
}) {
  const a = t.account;
  const shown = tab === "all" ? rows : rows.filter((row) => row.kind === tab);
  const tabLabel: Record<BidsTab, string> = { all: a.tabAll, bid: a.tabBids, car: a.tabCars };

  return (
    <section
      id="bids"
      aria-labelledby="bids-h"
      className="bas-card overflow-hidden p-0 lg:col-span-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-5">
        <div>
          <h2 id="bids-h" className="text-heading-m">
            {a.bidsTitle}
          </h2>
          <p className="m-0 mt-0.5 text-body-s text-ink-subtle">{a.bidsUpdated}</p>
        </div>
        <nav className="bas-tabs" aria-label={a.bidsTitle}>
          {TABS.map((key) => (
            <Link
              key={key}
              href={`/${locale}/account${key === "all" ? "" : `?show=${key}`}#bids` as Route}
              aria-current={tab === key ? "page" : undefined}
              className="bas-tab"
            >
              {tabLabel[key]}
            </Link>
          ))}
        </nav>
      </div>
      {shown.length === 0 ? (
        <p className="m-0 px-6 pb-6 text-body text-ink-muted">{a.noBids}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-body-s tabular-nums">
            <thead className="bg-surface-sunken text-label text-ink-muted">
              <tr>
                <th className="py-2.5 pr-3 pl-6 font-semibold">{a.colCar}</th>
                <th className="px-3 py-2.5 font-semibold">{a.colAuction}</th>
                <th className="px-3 py-2.5 text-right font-semibold">{a.colHighestBid}</th>
                <th className="px-3 py-2.5 font-semibold">{a.colStatus}</th>
                <th className="py-2.5 pr-6 pl-3 font-semibold">{a.colNext}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr
                  key={`${row.kind}:${row.provider}:${row.lotNumber}`}
                  className="border-t border-line align-middle"
                >
                  <td className="py-3.5 pr-3 pl-6">
                    <CarCell locale={locale} t={t} row={row} />
                  </td>
                  <td className="px-3 py-3.5 whitespace-nowrap">
                    {row.kind === "bid" && row.saleAt
                      ? formatDate(row.saleAt, locale)
                      : row.kind === "car" && row.dueAt
                        ? formatDate(row.dueAt, locale)
                        : "–"}
                  </td>
                  <td className="px-3 py-3.5 text-right font-semibold whitespace-nowrap">
                    {formatMoney(row.amountUsdCents, "USD", locale)}
                  </td>
                  <td className="px-3 py-3.5">
                    <span className={`bas-badge ${BADGE[row.status] ?? ""}`}>
                      {row.kind === "bid" ? a.bidStatus[row.status] : a.carStatus[row.status]}
                    </span>
                  </td>
                  <td className="min-w-[200px] py-3.5 pr-6 pl-3 text-ink-muted">
                    {nextStep(row, locale, a)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function CarCell({ locale, t, row }: { locale: Locale; t: Messages; row: BidsAndCarsRow }) {
  const title = bidsRowTitle(row, t);
  return (
    <div className="flex items-center gap-3.5">
      <div className="h-16 w-[88px] flex-none overflow-hidden rounded-md bg-surface-sunken">
        {row.imageUrl && (
          // Lot photos are the auction's own links (B15); nothing is stored or resized.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={row.imageUrl} alt="" className="size-full object-cover" loading="lazy" />
        )}
      </div>
      <div>
        {row.lotSource ? (
          <Link
            href={lotHref(locale, row.lotSource, row.lotNumber)}
            className="font-semibold text-ink no-underline"
          >
            {title}
          </Link>
        ) : (
          <span className="font-semibold">{title}</span>
        )}
        <div className="bas-lot__meta">
          {row.provider} <span className="bas-mono">{row.lotNumber}</span>
        </div>
      </div>
    </div>
  );
}

/** The row's title, with "Lot 12345678" in the customer's language as the fallback. */
export function bidsRowTitle(row: BidsAndCarsRow, t: Messages): string {
  return bidCarTitle(row, fill(t.account.lotNumber, { number: row.lotNumber }));
}

/** One line on what happens next for this bid or car (screen design "My bids and cars"). */
function nextStep(row: BidsAndCarsRow, locale: Locale, a: Messages["account"]): string {
  if (row.kind === "bid") {
    return { active: a.nextActive, pending: a.nextPending, not_won: a.nextNotWon }[row.status];
  }
  const date = (d: Date | null) => (d ? formatDate(d, locale) : "–");
  switch (row.status) {
    case "settled":
      return fill(a.nextSettled, { date: date(row.settledAt) });
    case "closed":
      return a.nextClosed;
    case "overdue":
      return fill(a.nextOverdue, { date: date(row.dueAt) });
    case "waiting":
      return row.invoiceOpen
        ? fill(a.nextWaiting, {
            amount: formatMoney(row.dueUsdCents ?? 0, "USD", locale),
            date: date(row.dueAt),
          })
        : a.nextPaid;
  }
}
