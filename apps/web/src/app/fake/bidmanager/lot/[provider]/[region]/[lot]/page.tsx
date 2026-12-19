import { BIDMANAGER_PROVIDER, fakeInvoices, fakeOpenBids, type BmBidLimits } from "@bas/bidmanager";
import { getLotDetail } from "@bas/search";
import type { Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { vehicleTitle } from "@/lib/catalogue";
import { formatMoney } from "@/lib/money";
import { getDb } from "@/server/db";
import { fakeBidManagerCustomer } from "@/server/fake-bidmanager";
import {
  fakeBidManagerBidAction,
  fakeBidManagerInvoiceAction,
  fakeBidManagerWinAction,
} from "@/server/fake-bidmanager-actions";
import { SignInForm } from "../../../../SignInForm";

/** What the fake app says after a bid; the refusals are the ones BidManager gives (plan §4.4). */
const RESULTS: Record<string, { text: string; good: boolean }> = {
  OK: { text: "Bid placed.", good: true },
  WON: { text: "You won this lot. The auction sent an invoice due in 3 days.", good: true },
  INVALID: { text: "Enter a whole number of dollars.", good: false },
  SWITCHED_OFF: { text: "Bidding is switched off for this customer.", good: false },
  ABOVE_LOT_LIMIT: { text: "Refused: above your limit for one lot.", good: false },
  ABOVE_TOTAL_LIMIT: {
    text: "Refused: your open bids together would go over your limit.",
    good: false,
  },
  TOO_MANY_LOTS: { text: "Refused: you bid on as many lots at once as you may.", good: false },
};

const usd = (dollars: number) => formatMoney(dollars * 100, "USD", "en");

/** The fake of https://bidmanager.io/app/lot/{provider}/USA/{lot}: bid, or win the lot. */
export default async function FakeBidManagerLot({
  params,
  searchParams,
}: PageProps<"/fake/bidmanager/lot/[provider]/[region]/[lot]">) {
  const customer = await fakeBidManagerCustomer();
  const { provider, lot: rawLot } = await params;
  const lotNumber = decodeURIComponent(rawLot);
  const source = (Object.keys(BIDMANAGER_PROVIDER) as (keyof typeof BIDMANAGER_PROVIDER)[]).find(
    (key) => BIDMANAGER_PROVIDER[key] === provider,
  );
  if (!source) notFound();
  const { result } = await searchParams;
  const { db } = getDb();
  const lot = await getLotDetail(db, source, lotNumber);
  const title = lot ? vehicleTitle(lot.vehicle) : `${provider} lot ${lotNumber}`;
  const imageUrl = (lot?.images as string[] | null)?.[0] ?? "";
  const path = `/fake/bidmanager/lot/${provider}/USA/${encodeURIComponent(lotNumber)}`;

  const header = (
    <CardHeader>
      <CardTitle>
        <h1 className="text-heading-m">{title}</h1>
      </CardTitle>
      <CardDescription>
        {provider} · lot <span className="font-mono">{lotNumber}</span>
        {lot?.currentBidUsdCents
          ? ` · current bid ${formatMoney(lot.currentBidUsdCents, "USD", "en")}`
          : ""}
      </CardDescription>
    </CardHeader>
  );
  if (!customer) {
    return (
      <Card className="[--card-spacing:--spacing(6)]">
        {header}
        <CardContent>
          <SignInForm next={path} />
        </CardContent>
      </Card>
    );
  }

  const [bids, invoices] = await Promise.all([
    fakeOpenBids(db, customer.id),
    fakeInvoices(db, customer.id),
  ]);
  const myBid = bids.find((bid) => bid.provider === provider && bid.lotNumber === lotNumber);
  const invoice = invoices.find((i) => i.provider === provider && i.lotNumber === lotNumber);
  const limits = (customer.bidLimits ?? {}) as Partial<BmBidLimits>;
  const message = result ? RESULTS[String(result)] : undefined;
  const lotFields = (
    <>
      <input type="hidden" name="provider" value={provider} />
      <input type="hidden" name="lotNumber" value={lotNumber} />
    </>
  );

  return (
    <Card className="[--card-spacing:--spacing(6)]">
      {header}
      <CardContent className="space-y-5">
        {message && (
          <p
            role="status"
            className={`rounded-md px-3 py-2 text-body-s ${message.good ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}
          >
            {message.text}
          </p>
        )}
        <p className="text-body-s text-ink-muted">
          Signed in as {customer.name}. Limit for open bids and unpaid wins together:{" "}
          {limits.activeLotsAmountLimit == null ? "none" : usd(limits.activeLotsAmountLimit)}.
          {myBid ? ` Your bid: ${usd(myBid.bid)}.` : ""}
        </p>

        {invoice ? (
          <div className="space-y-3">
            <p className="text-body">
              Won for {usd(invoice.bid)}. Invoice {usd(invoice.total)},{" "}
              {invoice.canceled ? "cancelled" : invoice.open ? "unpaid" : "paid"}.
            </p>
            {invoice.open && !invoice.canceled && (
              <div className="grid grid-cols-2 gap-2">
                {(["paid", "overdue"] as const).map((change) => (
                  <form key={change} action={fakeBidManagerInvoiceAction}>
                    {lotFields}
                    <input type="hidden" name="change" value={change} />
                    <Button variant="outline" className="w-full">
                      {change === "paid" ? "Mark paid" : "Make overdue"}
                    </Button>
                  </form>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            <form action={fakeBidManagerBidAction} className="flex gap-2">
              {lotFields}
              <input
                name="amountUsd"
                type="number"
                min={1}
                step={1}
                required
                aria-label="Bid in USD"
                placeholder="Bid, USD"
                className="h-11 min-w-0 flex-1 rounded-md border border-line bg-surface px-3"
              />
              <Button>Place bid</Button>
            </form>
            {myBid && (
              <form action={fakeBidManagerWinAction}>
                {lotFields}
                <input type="hidden" name="bidUsd" value={myBid.bid} />
                <input type="hidden" name="title" value={title} />
                <input type="hidden" name="imageUrl" value={imageUrl} />
                <input type="hidden" name="vin" value={lot?.vehicle.vin ?? ""} />
                <Button variant="outline" className="w-full">
                  Win this lot at {usd(myBid.bid)}
                </Button>
              </form>
            )}
          </>
        )}
        <Link
          className="block text-center text-body-s text-brand underline"
          href={"/fake/bidmanager" as Route}
        >
          All my bids
        </Link>
      </CardContent>
    </Card>
  );
}
