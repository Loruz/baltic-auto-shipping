/**
 * Reading results back from BidManager (plan §4.4 "Reading results back"). BidManager has no
 * webhooks, so the worker polls each customer's bids and the broker's invoices; an invoice made out
 * to our customer is a won car (C5).
 */
import type { Db, Tx } from "@bas/db";
import { requestBiddingSync } from "@bas/db/bidding-sync";
import { auctionBids, bidmanagerCustomers, lots, wonCars } from "@bas/db/schema";
import { queueBrokerMessage, queueCustomerMessage } from "@bas/notifications";
import { and, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { BiddingProvider, BmBid, BmInvoice } from "./types.ts";
import { limitBreakdown } from "./wanted.ts";

/** BidManager's provider names for the auctions our catalogue holds. */
const CATALOGUE_SOURCES: Record<string, "copart" | "iaai"> = { COPART: "copart", IAAI: "iaai" };

/** How far back each invoice poll looks; wins older than this are already stored. */
export const INVOICE_LOOKBACK_DAYS = 14;

const cents = (dollars: number | null) => (dollars === null ? null : Math.round(dollars * 100));

/** Our lot for a BidManager provider and lot number, when it is in the catalogue. */
async function catalogueLotId(db: Db | Tx, provider: string, lotNumber: string) {
  const source = CATALOGUE_SOURCES[provider.toUpperCase()];
  if (!source) return null;
  const [lot] = await db
    .select({ id: lots.id })
    .from(lots)
    .where(and(eq(lots.source, source), eq(lots.externalLotId, lotNumber)));
  return lot?.id ?? null;
}

/** Customers with a BidManager account: their external ID → our user ID. */
async function linkedCustomers(db: Db): Promise<Map<string, string>> {
  const rows = await db
    .select({ userId: bidmanagerCustomers.userId, externalId: bidmanagerCustomers.externalId })
    .from(bidmanagerCustomers)
    .where(isNotNull(bidmanagerCustomers.externalId));
  return new Map(rows.map((row) => [row.externalId!, row.userId]));
}

/**
 * The `bidmanager.bids` job: each customer's bids (see `pollCustomerBids`). Returns the number of
 * new bids stored.
 */
export async function pollBids(db: Db, provider: BiddingProvider): Promise<number> {
  let stored = 0;
  for (const [externalId, userId] of await linkedCustomers(db)) {
    stored += await pollOneCustomer(db, provider, externalId, userId);
  }
  return stored;
}

/**
 * One customer's bids, read fresh from BidManager now: before a refund pays out, after BidManager
 * confirmed the lower limit, so every bid that limit doesn't cap is known (plan §4.6).
 */
export async function pollCustomerBids(
  db: Db,
  provider: BiddingProvider,
  userId: string,
): Promise<number> {
  const [row] = await db
    .select({ externalId: bidmanagerCustomers.externalId })
    .from(bidmanagerCustomers)
    .where(eq(bidmanagerCustomers.userId, userId));
  return row?.externalId ? pollOneCustomer(db, provider, row.externalId, userId) : 0;
}

/**
 * Newest first, stopping at the first page with nothing new. The new bids are saved together,
 * after the last page is read: if a page or a write fails, nothing is saved and the next run starts
 * again from page 1, so older pages are never skipped.
 */
async function pollOneCustomer(
  db: Db,
  provider: BiddingProvider,
  externalId: string,
  userId: string,
): Promise<number> {
  const fresh: BmBid[] = [];
  for (let page = 1; ; page++) {
    const { items, hasNextPage } = await provider.listCustomerBids(externalId, page);
    const known = items.length
      ? await db
          .select({ externalId: auctionBids.externalId })
          .from(auctionBids)
          .where(
            inArray(
              auctionBids.externalId,
              items.map((bid) => bid.id),
            ),
          )
      : [];
    const knownIds = new Set(known.map((row) => row.externalId));
    const newOnPage = items.filter((bid) => !knownIds.has(bid.id));
    fresh.push(...newOnPage);
    if (!hasNextPage || newOnPage.length === 0) break;
  }
  if (fresh.length === 0) return 0;
  return db.transaction(async (tx) => {
    let stored = 0;
    for (const bid of fresh) {
      const inserted = await tx
        .insert(auctionBids)
        .values({
          externalId: bid.id,
          userId,
          provider: bid.provider,
          providerRegion: bid.providerRegion,
          lotNumber: bid.lotNumber,
          lotId: await catalogueLotId(tx, bid.provider, bid.lotNumber),
          amountUsdCents: cents(bid.amountUsd)!,
          bidType: bid.type,
          auctionPhase: bid.auctionPhase,
          app: bid.app,
          auctionAccount: bid.auctionAccount,
          capturedAt: bid.capturedAt,
        })
        .onConflictDoNothing({ target: auctionBids.externalId })
        .returning({ id: auctionBids.id });
      stored += inserted.length;
    }
    return stored;
  });
}

export interface InvoicePollResult {
  newWins: number;
  updated: number;
  cancelled: number;
  /** RELIST invoices the broker heard about for the first time. */
  relisted: number;
}

/**
 * Invoice types and statuses as the BidManager app shows them ("DUE SOON"); the API may spell them
 * with underscores (docs/phase-0/bidmanager-api.md, answer 12).
 */
const normalised = (value: string | null) =>
  (value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_]+/g, " ");
const invoiceType = (invoice: BmInvoice) => normalised(invoice.type) || "LOT";

/** Only a LOT invoice is a win; RELIST, DEPOSIT, REGISTRATION and the rest are fees. */
const isWonCarInvoice = (invoice: BmInvoice) =>
  invoiceType(invoice) === "LOT" && invoice.lotNumber !== null;

/** The `canceled` flag or the CANCELED status: either one cancels the win. */
const isCancelled = (invoice: BmInvoice): boolean =>
  invoice.canceled || normalised(invoice.status) === "CANCELED";

/**
 * The `bidmanager.invoices` job: the broker's invoices of the last two weeks. A new invoice for one
 * of our customers becomes a won car; a known one updates its payment status; a cancelled one
 * frees the limit it held. Invoices for other BidManager customers are ignored.
 */
export async function pollInvoices(
  db: Db,
  provider: BiddingProvider,
  { now = new Date() } = {},
): Promise<InvoicePollResult> {
  const customers = await linkedCustomers(db);
  const startDate = new Date(now.getTime() - INVOICE_LOOKBACK_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const result: InvoicePollResult = { newWins: 0, updated: 0, cancelled: 0, relisted: 0 };
  for (let page = 1; ; page++) {
    const { items, hasNextPage } = await provider.listInvoices(startDate, page);
    for (const invoice of items) {
      const userId = invoice.wonByCustomerId && customers.get(invoice.wonByCustomerId);
      if (!userId) continue;
      if (invoiceType(invoice) === "RELIST") {
        if (await db.transaction((tx) => alertRelist(tx, userId, invoice))) result.relisted += 1;
        continue;
      }
      if (!isWonCarInvoice(invoice)) continue;
      const outcome = await db.transaction((tx) => saveWonCar(tx, userId, invoice));
      if (outcome) result[outcome] += 1;
    }
    if (!hasNextPage) break;
  }
  return result;
}

/** Stores one invoice. Safe to repeat: each step is keyed on the invoice ID. */
async function saveWonCar(
  tx: Tx,
  userId: string,
  invoice: BmInvoice,
): Promise<"newWins" | "updated" | "cancelled" | null> {
  const invoiceFields = {
    invoiceTotalUsdCents: cents(invoice.totalUsd),
    dueUsdCents: cents(invoice.dueUsd),
    dueAt: invoice.dueAt,
    invoiceOpen: invoice.open,
    invoiceStatus: invoice.status,
    updatedAt: sql`now()`,
  };
  const [existing] = await tx
    .select({ id: wonCars.id, status: wonCars.status })
    .from(wonCars)
    .where(eq(wonCars.invoiceExternalId, invoice.id))
    .for("update");

  if (!existing) {
    const [car] = await tx
      .insert(wonCars)
      .values({
        invoiceExternalId: invoice.id,
        userId,
        provider: invoice.provider,
        providerRegion: invoice.providerRegion,
        lotNumber: invoice.lotNumber!,
        lotId: await catalogueLotId(tx, invoice.provider, invoice.lotNumber!),
        vin: invoice.vin,
        title: invoice.title,
        imageUrl: invoice.imageUrl,
        bidUsdCents: cents(invoice.bidUsd)!,
        invoiceLot: invoice.lot ?? null,
        status: isCancelled(invoice) ? "cancelled" : "unsettled",
        ...invoiceFields,
      })
      .returning();
    if (isCancelled(invoice)) return null;
    await requestBiddingSync(tx, userId);
    const message = {
      wonCarId: car!.id,
      title: car!.title,
      provider: car!.provider,
      lotNumber: car!.lotNumber,
      bidUsdCents: car!.bidUsdCents,
      dueAt: car!.dueAt?.toISOString() ?? null,
      // Our lot page exists only for catalogue lots (plan §4.8: "the lot link, if any").
      lotSource: car!.lotId === null ? null : CATALOGUE_SOURCES[car!.provider.toUpperCase()],
    };
    await queueCustomerMessage(tx, userId, "customer.car_won", message);
    const { availableUsdCents } = await limitBreakdown(tx, userId);
    await queueBrokerMessage(tx, "broker.car_won", { ...message, userId, availableUsdCents });
    return "newWins";
  }

  if (isCancelled(invoice) && existing.status === "unsettled") {
    await tx
      .update(wonCars)
      .set({
        ...invoiceFields,
        status: "cancelled",
        closedAt: sql`now()`,
        closeReason: "The auction cancelled the invoice",
      })
      .where(eq(wonCars.id, existing.id));
    await requestBiddingSync(tx, userId);
    await queueBrokerMessage(tx, "broker.alert", {
      alert: "won_car_cancelled",
      wonCarId: existing.id,
      userId,
    });
    return "cancelled";
  }
  await tx.update(wonCars).set(invoiceFields).where(eq(wonCars.id, existing.id));
  return "updated";
}

/**
 * A RELIST invoice for one of our customers: most likely the auction charged a relist fee because
 * a won car wasn't paid in time, but how BidManager shows this is not confirmed (answer 12a). The
 * won car is left as it is; the broker hears once per invoice and decides.
 */
async function alertRelist(tx: Tx, userId: string, invoice: BmInvoice): Promise<boolean> {
  // Once per invoice: the alert rows themselves record that the broker was told.
  const [told] = await tx.execute<{ id: number }>(sql`
    select 1 as id from notifications
    where template = 'broker.alert' and payload->>'relistInvoiceId' = ${invoice.id}
    limit 1`);
  if (told) return false;
  const [car] = invoice.lotNumber
    ? await tx
        .select({ id: wonCars.id })
        .from(wonCars)
        .where(and(eq(wonCars.userId, userId), eq(wonCars.lotNumber, invoice.lotNumber)))
    : [];
  return (
    (await queueBrokerMessage(tx, "broker.alert", {
      alert: "won_car_relisted",
      relistInvoiceId: invoice.id,
      wonCarId: car?.id ?? null,
      userId,
      provider: invoice.provider,
      lotNumber: invoice.lotNumber,
      dueUsdCents: cents(invoice.dueUsd),
    })) > 0
  );
}

/** The `won_cars.overdue` job: tells the broker once per car whose invoice is past due. */
export async function alertOverdueWonCars(db: Db, { now = new Date() } = {}): Promise<number> {
  return db.transaction(async (tx) => {
    const overdue = await tx
      .update(wonCars)
      .set({ overdueAlertedAt: now })
      .where(
        and(
          eq(wonCars.status, "unsettled"),
          eq(wonCars.invoiceOpen, true),
          lt(wonCars.dueAt, now),
          isNull(wonCars.overdueAlertedAt),
        ),
      )
      .returning();
    for (const car of overdue) {
      await queueBrokerMessage(tx, "broker.car_overdue", {
        wonCarId: car.id,
        userId: car.userId,
        title: car.title,
        lotNumber: car.lotNumber,
        dueAt: car.dueAt?.toISOString() ?? null,
      });
    }
    return overdue.length;
  });
}
