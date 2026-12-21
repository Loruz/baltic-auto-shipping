/**
 * Offline stand-in for BidManager (BIDDING_PROVIDER=fake, never in production). It keeps its
 * customers, bids and invoices in the `fake_bm_*` tables, so the demo pages in the web app and the
 * worker's polling see the same data (plan §6 "Bidding").
 */
import type { Db } from "@bas/db";
import { fakeBmBids, fakeBmCustomers, fakeBmInvoices } from "@bas/db/schema";
import { and, desc, eq, gte, or, sql } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import type {
  BiddingProvider,
  BmAccount,
  BmBid,
  BmBidLimits,
  BmCustomer,
  BmCustomerInput,
  BmInvoice,
  Page,
} from "./types.ts";

const PAGE_SIZE = 100;

/** The broker's auction accounts in the demo. The Canadian one is never assigned (C12). */
export const FAKE_ACCOUNTS: BmAccount[] = [
  { id: "fake-copart-usa", username: "baltic-copart", provider: "COPART", region: "USA" },
  { id: "fake-iaai-usa", username: "baltic-iaai", provider: "IAAI", region: "USA" },
  { id: "fake-copart-can", username: "baltic-copart-ca", provider: "COPART", region: "CAN" },
];

/** "7S2CKX3R": eight characters, like BidManager's own codes. */
function loginCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return [...randomBytes(8)].map((byte) => alphabet[byte % alphabet.length]).join("");
}

type FakeCustomerRow = typeof fakeBmCustomers.$inferSelect;
const toCustomer = (row: FakeCustomerRow): BmCustomer => ({
  id: row.id,
  code: row.code,
  email: row.email,
});

export class FakeBiddingProvider implements BiddingProvider {
  readonly name = "fake" as const;

  constructor(private readonly db: Db) {}

  async findCustomer(idOrCode: string): Promise<BmCustomer | null> {
    const wanted = idOrCode.trim();
    const [row] = await this.db
      .select()
      .from(fakeBmCustomers)
      .where(or(eq(fakeBmCustomers.id, wanted), eq(fakeBmCustomers.code, wanted.toUpperCase())));
    return row ? toCustomer(row) : null;
  }

  async createCustomer(input: BmCustomerInput): Promise<BmCustomer> {
    const [row] = await this.db
      .insert(fakeBmCustomers)
      .values({
        id: `fbm_${randomUUID()}`,
        name: input.name,
        email: input.email,
        phoneNumber: input.phoneNumber,
        address: input.address,
        code: loginCode(),
        active: input.active,
        bidLimits: input.bidLimits,
      })
      .returning();
    return toCustomer(row!);
  }

  async updateCustomer(id: string, update: { active: boolean; bidLimits: BmBidLimits }) {
    const rows = await this.db
      .update(fakeBmCustomers)
      .set({ active: update.active, bidLimits: update.bidLimits })
      .where(eq(fakeBmCustomers.id, id))
      .returning({ id: fakeBmCustomers.id });
    if (rows.length === 0) throw new Error(`Fake BidManager has no customer ${id}`);
  }

  async assignAccount(customerId: string, accountId: string) {
    const [row] = await this.db
      .select({ accountIds: fakeBmCustomers.accountIds })
      .from(fakeBmCustomers)
      .where(eq(fakeBmCustomers.id, customerId));
    if (!row) throw new Error(`Fake BidManager has no customer ${customerId}`);
    const accountIds = new Set(row.accountIds as string[]).add(accountId);
    await this.db
      .update(fakeBmCustomers)
      .set({ accountIds: [...accountIds] })
      .where(eq(fakeBmCustomers.id, customerId));
  }

  listAccounts(): Promise<BmAccount[]> {
    return Promise.resolve(FAKE_ACCOUNTS);
  }

  async listCustomerBids(customerId: string, page: number): Promise<Page<BmBid>> {
    const rows = await this.db
      .select()
      .from(fakeBmBids)
      .where(eq(fakeBmBids.customerId, customerId))
      .orderBy(desc(fakeBmBids.capturedAt), desc(fakeBmBids.id))
      .limit(PAGE_SIZE + 1)
      .offset((page - 1) * PAGE_SIZE);
    return {
      items: rows.slice(0, PAGE_SIZE).map((row) => ({
        id: row.id,
        provider: row.provider,
        providerRegion: row.providerRegion,
        lotNumber: row.lotNumber,
        amountUsd: row.bid,
        type: row.type,
        auctionPhase: row.auctionPhase,
        app: "WEB",
        auctionAccount: null,
        capturedAt: row.capturedAt,
      })),
      hasNextPage: rows.length > PAGE_SIZE,
    };
  }

  async listInvoices(startDate: string, page: number): Promise<Page<BmInvoice>> {
    const rows = await this.db
      .select()
      .from(fakeBmInvoices)
      .where(gte(fakeBmInvoices.createdAt, new Date(`${startDate}T00:00:00Z`)))
      .orderBy(desc(fakeBmInvoices.createdAt), desc(fakeBmInvoices.id))
      .limit(PAGE_SIZE + 1)
      .offset((page - 1) * PAGE_SIZE);
    return {
      items: rows.slice(0, PAGE_SIZE).map((row) => {
        const lot = (row.lot ?? {}) as { title?: string; imageUrl?: string };
        return {
          id: row.id,
          type: "LOT",
          wonByCustomerId: row.customerId,
          provider: row.provider,
          providerRegion: row.providerRegion,
          lotNumber: row.lotNumber,
          vin: row.vin,
          title: lot.title ?? null,
          imageUrl: lot.imageUrl ?? null,
          bidUsd: row.bid,
          totalUsd: row.total,
          dueUsd: row.open ? row.due : 0,
          dueAt: row.dueDate,
          open: row.open,
          canceled: row.canceled,
          status: row.canceled ? "CANCELED" : row.open ? "UNPAID" : "PAID",
          lot: row.lot,
        };
      }),
      hasNextPage: rows.length > PAGE_SIZE,
    };
  }
}

/* ───────────────────── The demo "app": what a customer does inside BidManager ───────────────────── */

export async function fakeCustomerByCode(db: Db, code: string) {
  const [row] = await db
    .select()
    .from(fakeBmCustomers)
    .where(eq(fakeBmCustomers.code, code.trim().toUpperCase()));
  return row ?? null;
}

/** Lots the customer has bid on that have no invoice yet, with their highest bid. */
export async function fakeOpenBids(db: Db, customerId: string) {
  const rows = await db.execute<{ lot_number: string; provider: string; bid: number }>(sql`
    select b.provider, b.lot_number, max(b.bid)::int as bid
    from ${fakeBmBids} b
    where b.customer_id = ${customerId}
      and not exists (select 1 from ${fakeBmInvoices} i
                      where i.provider = b.provider and i.lot_number = b.lot_number)
    group by b.provider, b.lot_number`);
  return rows.map((row) => ({ provider: row.provider, lotNumber: row.lot_number, bid: row.bid }));
}

export type FakeBidResult =
  | { ok: true }
  | {
      ok: false;
      reason: "SWITCHED_OFF" | "ABOVE_LOT_LIMIT" | "ABOVE_TOTAL_LIMIT" | "TOO_MANY_LOTS";
    };

/**
 * BidManager refuses a bid that breaks the customer's limits; `null` is no limit. Like BidManager,
 * a won lot counts toward the limits until its invoice is paid (plan §10 E2).
 */
export async function fakePlaceBid(
  db: Db,
  input: { customerId: string; provider: string; lotNumber: string; amountUsd: number },
): Promise<FakeBidResult> {
  const [customer] = await db
    .select()
    .from(fakeBmCustomers)
    .where(eq(fakeBmCustomers.id, input.customerId));
  if (!customer?.active) return { ok: false, reason: "SWITCHED_OFF" };
  const limits = (customer.bidLimits ?? {}) as Partial<BmBidLimits>;
  const above = (amount: number, limit: number | null | undefined) =>
    limit !== null && limit !== undefined && amount > limit;
  if (above(input.amountUsd, limits.perLotAmountLimit)) {
    return { ok: false, reason: "ABOVE_LOT_LIMIT" };
  }
  const others = (await fakeOpenBids(db, customer.id)).filter(
    (bid) => !(bid.provider === input.provider && bid.lotNumber === input.lotNumber),
  );
  const unpaidWins = await db
    .select({ bid: fakeBmInvoices.bid })
    .from(fakeBmInvoices)
    .where(
      and(
        eq(fakeBmInvoices.customerId, customer.id),
        eq(fakeBmInvoices.open, true),
        eq(fakeBmInvoices.canceled, false),
      ),
    );
  const held = [...others, ...unpaidWins];
  const total = held.reduce((sum, item) => sum + item.bid, 0) + input.amountUsd;
  if (above(total, limits.activeLotsAmountLimit)) {
    return { ok: false, reason: "ABOVE_TOTAL_LIMIT" };
  }
  if (above(held.length + 1, limits.activeLotsCountLimit)) {
    return { ok: false, reason: "TOO_MANY_LOTS" };
  }
  await db.insert(fakeBmBids).values({
    id: `fbid_${randomUUID()}`,
    customerId: customer.id,
    provider: input.provider,
    providerRegion: "USA",
    lotNumber: input.lotNumber,
    bid: input.amountUsd,
    type: "BID",
    auctionPhase: "LIVE",
  });
  return { ok: true };
}

/** The auction's buyer fees in the demo invoice: a flat $839, like the example lot (plan §4.7). */
const DEMO_FEES_USD = 839;

/** "Win this lot": the auction sends an invoice due in three days. */
export async function fakeWinLot(
  db: Db,
  input: {
    customerId: string;
    provider: string;
    lotNumber: string;
    bidUsd: number;
    vin?: string | null;
    title?: string | null;
    imageUrl?: string | null;
  },
) {
  const total = input.bidUsd + DEMO_FEES_USD;
  await db
    .insert(fakeBmInvoices)
    .values({
      id: `finv_${input.provider}_${input.lotNumber}`,
      customerId: input.customerId,
      provider: input.provider,
      providerRegion: "USA",
      lotNumber: input.lotNumber,
      vin: input.vin ?? null,
      lot: { title: input.title ?? null, imageUrl: input.imageUrl ?? null },
      bid: input.bidUsd,
      total,
      due: total,
      dueDate: new Date(Date.now() + 3 * 86_400_000),
    })
    .onConflictDoNothing();
}

/** The customer's auction invoices, newest first, for the fake app's home page. */
export async function fakeInvoices(db: Db, customerId: string) {
  return db
    .select()
    .from(fakeBmInvoices)
    .where(eq(fakeBmInvoices.customerId, customerId))
    .orderBy(desc(fakeBmInvoices.createdAt));
}

/** Demo tools: the auction invoice is paid, or its due date has passed. */
export async function fakeMarkInvoice(db: Db, invoiceId: string, change: "paid" | "overdue") {
  await db
    .update(fakeBmInvoices)
    .set(change === "paid" ? { open: false } : { dueDate: new Date(Date.now() - 86_400_000) })
    .where(eq(fakeBmInvoices.id, invoiceId));
}
