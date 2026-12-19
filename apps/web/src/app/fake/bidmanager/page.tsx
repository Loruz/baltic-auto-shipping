import { fakeInvoices, fakeOpenBids } from "@bas/bidmanager";
import type { BmBidLimits } from "@bas/bidmanager";
import type { Route } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/lib/money";
import { getDb } from "@/server/db";
import { fakeBidManagerCustomer } from "@/server/fake-bidmanager";
import { fakeBidManagerSignOutAction } from "@/server/fake-bidmanager-actions";
import { SignInForm } from "./SignInForm";

const usd = (dollars: number) => formatMoney(dollars * 100, "USD", "en");
const lotPath = (provider: string, lotNumber: string) =>
  `/fake/bidmanager/lot/${provider}/USA/${encodeURIComponent(lotNumber)}` as Route;

/** The fake BidManager app's home (BIDDING_PROVIDER=fake): the customer's limits, bids, invoices. */
export default async function FakeBidManagerHome({ searchParams }: PageProps<"/fake/bidmanager">) {
  const customer = await fakeBidManagerCustomer();
  const { error } = await searchParams;
  if (!customer) {
    return (
      <Card className="[--card-spacing:--spacing(6)]">
        <CardHeader>
          <CardTitle>
            <h1 className="text-heading-m">BidManager (test)</h1>
          </CardTitle>
          <CardDescription>Sign in with the code from your account page.</CardDescription>
        </CardHeader>
        <CardContent>
          <SignInForm error={error === "1"} />
        </CardContent>
      </Card>
    );
  }

  const { db } = getDb();
  const [bids, invoices] = await Promise.all([
    fakeOpenBids(db, customer.id),
    fakeInvoices(db, customer.id),
  ]);
  const limits = (customer.bidLimits ?? {}) as Partial<BmBidLimits>;

  return (
    <Card className="[--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle>
          <h1 className="text-heading-m">{customer.name}</h1>
        </CardTitle>
        <CardDescription>
          {customer.active ? "Bidding is on" : "Bidding is switched off"} · code{" "}
          <span className="font-mono">{customer.code}</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-body-s">
          <dt className="text-ink-muted">Largest bid on one lot</dt>
          <dd>{limitText(limits.perLotAmountLimit)}</dd>
          <dt className="text-ink-muted">Open bids and unpaid wins together</dt>
          <dd>{limitText(limits.activeLotsAmountLimit)}</dd>
          <dt className="text-ink-muted">Lots at once</dt>
          <dd>{limits.activeLotsCountLimit ?? "No limit"}</dd>
        </dl>
        <LotList
          title="Open bids"
          empty="No open bids. Use “Bid in BidManager” on a lot page."
          rows={bids.map((bid) => ({ ...bid, note: usd(bid.bid) }))}
        />
        <LotList
          title="Invoices"
          empty="No won lots yet."
          rows={invoices.map((invoice) => ({
            provider: invoice.provider,
            lotNumber: invoice.lotNumber,
            note: `${usd(invoice.total)} · ${invoice.canceled ? "cancelled" : invoice.open ? "unpaid" : "paid"}`,
          }))}
        />
        <form action={fakeBidManagerSignOutAction}>
          <Button variant="ghost" className="w-full">
            Sign out
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function LotList({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: { provider: string; lotNumber: string; note: string }[];
}) {
  return (
    <section className="space-y-2">
      <h2 className="text-label text-ink-muted">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-body-s text-ink-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line text-body-s">
          {rows.map((row) => (
            <li
              key={`${row.provider}:${row.lotNumber}`}
              className="flex justify-between gap-3 px-3 py-2"
            >
              <Link className="text-brand underline" href={lotPath(row.provider, row.lotNumber)}>
                {row.provider} {row.lotNumber}
              </Link>
              <span>{row.note}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** `null` is no limit, as in BidManager. */
function limitText(dollars: number | null | undefined): string {
  return dollars === null || dollars === undefined ? "No limit" : usd(dollars);
}
