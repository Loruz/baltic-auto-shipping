/**
 * What the customer pages and /admin read about BidManager accounts, bids and won cars (plan §4.4,
 * §4.5), and the staff action that settles a won car.
 */
import type { OpenCommitments } from "@bas/billing";
import type { Db } from "@bas/db";
import { requestBiddingSync } from "@bas/db/bidding-sync";
import {
  auctionBids,
  auditLog,
  bidmanagerCustomers,
  lots,
  user,
  vehicles,
  wonCars,
  type wonCarStatus,
} from "@bas/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { pollCustomerBids, pollInvoices } from "./poll.ts";
import type { BiddingProvider } from "./types.ts";

export type WonCarStatus = (typeof wonCarStatus.enumValues)[number];

/* ───────────────────────────── The customer's BidManager account ───────────────────────────── */

export type BiddingAccessStatus = "none" | "setting_up" | "ready" | "off";

export interface BiddingAccess {
  status: BiddingAccessStatus;
  /** The login code, only for the signed-in customer's own pages (C9). */
  code: string | null;
}

/**
 * "ready" only once BidManager confirmed an active customer; never on our own data alone.
 * "setting_up" while the first push is pending; "off" when BidManager has the customer switched off.
 */
export async function biddingAccess(db: Db, userId: string): Promise<BiddingAccess> {
  const [row] = await db
    .select()
    .from(bidmanagerCustomers)
    .where(eq(bidmanagerCustomers.userId, userId));
  if (!row) return { status: "none", code: null };
  if (!row.externalId || row.pushedVersion === 0) {
    // A row with nothing to create yet (no limit) stays "none".
    return { status: row.pushedVersion >= row.wantedVersion ? "none" : "setting_up", code: null };
  }
  return { status: row.pushedActive ? "ready" : "off", code: row.code };
}

/** The customer's sync row for /admin "Customers": wanted vs confirmed, and the last error. */
export async function adminBiddingStatus(db: Db, userId: string) {
  const [row] = await db
    .select()
    .from(bidmanagerCustomers)
    .where(eq(bidmanagerCustomers.userId, userId));
  return row ?? null;
}

/* ───────────────────────────── My bids and cars ───────────────────────────── */

export type BidRowStatus = "active" | "pending" | "not_won";
export type CarRowStatus = "waiting" | "overdue" | "settled" | "closed";

export interface CatalogueVehicle {
  year: number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
}

interface RowBase {
  provider: string;
  lotNumber: string;
  /** Our catalogue lot, when we have it (for the link and the photo). */
  lotSource: "copart" | "iaai" | null;
  /** The car in our catalogue; the site formats its title the same way everywhere. */
  vehicle: CatalogueVehicle | null;
  /** BidManager's own title from the auction invoice, for cars outside our catalogue. */
  title: string | null;
  imageUrl: string | null;
  amountUsdCents: number;
}

export interface BidRow extends RowBase {
  kind: "bid";
  status: BidRowStatus;
  saleAt: Date | null;
}

export interface CarRow extends RowBase {
  kind: "car";
  id: number;
  status: CarRowStatus;
  dueAt: Date | null;
  dueUsdCents: number | null;
  invoiceOpen: boolean;
  settledAt: Date | null;
}

export type BidsAndCarsRow = BidRow | CarRow;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * Plan §4.4 "Bid status shown to the customer": Active while the sale hasn't ended (or, outside our
 * catalogue, for 3 days); Not won 24 hours after the sale ended (or after 14 days) with no won car.
 */
export function bidStatus(
  bid: { capturedAt: Date; lotStatus: string | null; saleAt: Date | null },
  now: Date,
): BidRowStatus {
  if (bid.lotStatus === null) {
    const age = now.getTime() - bid.capturedAt.getTime();
    if (age <= 3 * DAY) return "active";
    return age > 14 * DAY ? "not_won" : "pending";
  }
  if (bid.lotStatus === "upcoming" || bid.lotStatus === "live") return "active";
  const endedAt = bid.saleAt ?? bid.capturedAt;
  return now.getTime() - endedAt.getTime() > DAY ? "not_won" : "pending";
}

export function carStatus(
  car: { status: WonCarStatus; invoiceOpen: boolean; dueAt: Date | null },
  now: Date,
): CarRowStatus {
  if (car.status === "settled") return "settled";
  if (car.status !== "unsettled") return "closed";
  return car.invoiceOpen && car.dueAt && car.dueAt < now ? "overdue" : "waiting";
}

const catalogueVehicle = {
  year: vehicles.year,
  make: vehicles.make,
  model: vehicles.model,
  trim: vehicles.trim,
};
const firstImage = sql<string | null>`${lots.images}->>0`;

/** Won cars first, then each lot's highest bid, newest first. */
export async function bidsAndCars(
  db: Db,
  userId: string,
  { now = new Date() } = {},
): Promise<BidsAndCarsRow[]> {
  const cars = await db
    .select({
      car: wonCars,
      lotSource: lots.source,
      vehicle: catalogueVehicle,
      catalogueImage: firstImage,
    })
    .from(wonCars)
    .leftJoin(lots, eq(lots.id, wonCars.lotId))
    .leftJoin(vehicles, eq(vehicles.id, lots.vehicleId))
    .where(eq(wonCars.userId, userId))
    .orderBy(desc(wonCars.createdAt));
  const carRows: CarRow[] = cars.map(({ car, lotSource, vehicle, catalogueImage }) => ({
    kind: "car",
    id: car.id,
    provider: car.provider,
    lotNumber: car.lotNumber,
    lotSource,
    vehicle,
    title: car.title,
    imageUrl: car.imageUrl ?? catalogueImage,
    amountUsdCents: car.bidUsdCents,
    status: carStatus(car, now),
    dueAt: car.dueAt,
    dueUsdCents: car.dueUsdCents,
    invoiceOpen: car.invoiceOpen,
    settledAt: car.settledAt,
  }));
  const won = new Set(cars.map(({ car }) => `${car.provider}:${car.lotNumber}`));

  const bids = await db
    .selectDistinctOn([auctionBids.provider, auctionBids.lotNumber], {
      provider: auctionBids.provider,
      lotNumber: auctionBids.lotNumber,
      amountUsdCents: auctionBids.amountUsdCents,
      capturedAt: auctionBids.capturedAt,
      lotSource: lots.source,
      lotStatus: lots.status,
      saleAt: lots.saleAt,
      vehicle: catalogueVehicle,
      imageUrl: firstImage,
    })
    .from(auctionBids)
    .leftJoin(lots, eq(lots.id, auctionBids.lotId))
    .leftJoin(vehicles, eq(vehicles.id, lots.vehicleId))
    .where(eq(auctionBids.userId, userId))
    .orderBy(auctionBids.provider, auctionBids.lotNumber, desc(auctionBids.amountUsdCents));
  const bidRows: BidRow[] = bids
    .filter((bid) => !won.has(`${bid.provider}:${bid.lotNumber}`))
    .sort((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime())
    .map((bid) => ({
      kind: "bid",
      provider: bid.provider,
      lotNumber: bid.lotNumber,
      lotSource: bid.lotSource,
      vehicle: bid.vehicle,
      title: null,
      imageUrl: bid.imageUrl,
      amountUsdCents: bid.amountUsdCents,
      status: bidStatus(bid, now),
      saleAt: bid.saleAt,
    }));
  return [...carRows, ...bidRows];
}

/**
 * What blocks a refund (plan §4.6): won cars not settled yet, and the active bids (by the same
 * status rules the customer sees on "My bids and cars").
 */
export async function openCommitments(
  db: Db,
  userId: string,
  { now = new Date() } = {},
): Promise<OpenCommitments> {
  const rows = await bidsAndCars(db, userId, { now });
  return {
    unsettledWonCars: rows.filter(
      (row) => row.kind === "car" && (row.status === "waiting" || row.status === "overdue"),
    ).length,
    activeBidsUsdCents: rows
      .filter((row) => row.kind === "bid" && row.status === "active")
      .reduce((sum, row) => sum + row.amountUsdCents, 0),
  };
}

/**
 * `openCommitments` read fresh from BidManager, for refunds whose lower limit BidManager confirmed
 * (billing's `CommitmentsFor`). Every customer's bids are read first, then the broker's invoices
 * once: an auction that ends between the two reads is then caught either as an active bid or as a
 * won car. (A win with no invoice yet still isn't seen: plan §4.6 counts Active bids only.)
 * A customer whose bids can't be read gets the `Error` instead, and the others still get their
 * commitments. Only a failed invoice read throws, since every customer's won cars need it.
 */
export async function freshCommitments(
  db: Db,
  provider: BiddingProvider,
  userIds: string[],
): Promise<Map<string, OpenCommitments | Error>> {
  const result = new Map<string, OpenCommitments | Error>();
  const polled: string[] = [];
  for (const userId of userIds) {
    try {
      await pollCustomerBids(db, provider, userId);
      polled.push(userId);
    } catch (error) {
      result.set(userId, error instanceof Error ? error : new Error(String(error)));
    }
  }
  if (polled.length === 0) return result;
  await pollInvoices(db, provider);
  for (const userId of polled) result.set(userId, await openCommitments(db, userId));
  return result;
}

/* ───────────────────────────── Won cars in /admin ───────────────────────────── */

export interface AdminWonCarRow {
  id: number;
  userId: string;
  customerName: string;
  customerEmail: string;
  provider: string;
  lotNumber: string;
  /** The car in our catalogue, when the lot is there. */
  vehicle: CatalogueVehicle | null;
  title: string | null;
  vin: string | null;
  bidUsdCents: number;
  dueUsdCents: number | null;
  dueAt: Date | null;
  invoiceOpen: boolean;
  status: WonCarStatus;
  overdue: boolean;
  settledAt: Date | null;
  createdAt: Date;
}

/**
 * Won cars, newest first. `open` keeps those still waiting to be settled; `userId` keeps one
 * customer's.
 */
export async function adminWonCars(
  db: Db,
  {
    open = false,
    userId,
    now = new Date(),
    limit = 200,
  }: { open?: boolean; userId?: string; now?: Date; limit?: number } = {},
): Promise<AdminWonCarRow[]> {
  const rows = await db
    .select({
      car: wonCars,
      customerName: user.name,
      customerEmail: user.email,
      vehicle: catalogueVehicle,
    })
    .from(wonCars)
    .innerJoin(user, eq(user.id, wonCars.userId))
    .leftJoin(lots, eq(lots.id, wonCars.lotId))
    .leftJoin(vehicles, eq(vehicles.id, lots.vehicleId))
    .where(
      and(
        open ? eq(wonCars.status, "unsettled") : undefined,
        userId ? eq(wonCars.userId, userId) : undefined,
      ),
    )
    .orderBy(desc(wonCars.createdAt))
    .limit(limit);
  return rows.map(({ car, customerName, customerEmail, vehicle }) => ({
    id: car.id,
    userId: car.userId,
    customerName,
    customerEmail,
    vehicle,
    provider: car.provider,
    lotNumber: car.lotNumber,
    title: car.title,
    vin: car.vin,
    bidUsdCents: car.bidUsdCents,
    dueUsdCents: car.dueUsdCents,
    dueAt: car.dueAt,
    invoiceOpen: car.invoiceOpen,
    status: car.status,
    overdue: carStatus(car, now) === "overdue",
    settledAt: car.settledAt,
    createdAt: car.createdAt,
  }));
}

/**
 * Support marks a car settled once the car and everything that comes with it is paid (C6). Its bid
 * stops holding the limit, so BidManager gets the higher limit. Returns false if it wasn't open.
 */
export async function settleWonCar(
  db: Db,
  input: { wonCarId: number; adminUserId: string },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [car] = await tx
      .update(wonCars)
      .set({
        status: "settled",
        settledAt: sql`now()`,
        settledBy: input.adminUserId,
        updatedAt: sql`now()`,
      })
      .where(and(eq(wonCars.id, input.wonCarId), eq(wonCars.status, "unsettled")))
      .returning();
    if (!car) return false;
    await requestBiddingSync(tx, car.userId);
    await tx.insert(auditLog).values({
      actorUserId: input.adminUserId,
      action: "won_car.settle",
      entityType: "won_car",
      entityId: String(car.id),
      after: { status: "settled" },
    });
    return true;
  });
}
