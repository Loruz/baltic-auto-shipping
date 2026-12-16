/**
 * "Request access to other auctions" (plan §4.6, C10). The customer asks; support agrees any fee
 * outside the platform, then assigns a BidManager auction account or declines.
 */
import type { Db, Tx } from "@bas/db";
import { accessRequests, auditLog, bidmanagerCustomers, user } from "@bas/db/schema";
import { queueBrokerMessage, queueCustomerMessage } from "@bas/notifications";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { BiddingProvider } from "./types.ts";

export type AccessRequestStatus = (typeof accessRequests.$inferSelect)["status"];
const OPEN: AccessRequestStatus[] = ["new", "in_progress"];

export class AccessRequestError extends Error {
  constructor(
    readonly code:
      | "REQUEST_NOT_OPEN"
      | "NO_BIDMANAGER_CUSTOMER"
      | "AUCTION_REQUIRED"
      | "ACCOUNT_NOT_ALLOWED"
      | "GRANT_UNRESOLVED",
  ) {
    super(code);
    this.name = "AccessRequestError";
  }
}

/** The customer's form: which auction, and a note. The broker hears at once. */
export async function requestAuctionAccess(
  db: Db,
  input: { userId: string; auction: string; note?: string },
): Promise<number> {
  const auction = input.auction.trim().slice(0, 120);
  if (!auction) throw new AccessRequestError("AUCTION_REQUIRED");
  const note = input.note?.trim().slice(0, 1_000) || null;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(accessRequests)
      .values({ userId: input.userId, auction, note })
      .returning({ id: accessRequests.id });
    await queueBrokerMessage(tx, "broker.access_request", {
      requestId: row!.id,
      userId: input.userId,
      auction,
      note,
    });
    return row!.id;
  });
}

/** The customer's own requests, newest first, for the account page. */
export async function customerAccessRequests(db: Db, userId: string) {
  return db
    .select({
      id: accessRequests.id,
      auction: accessRequests.auction,
      status: accessRequests.status,
      createdAt: accessRequests.createdAt,
    })
    .from(accessRequests)
    .where(eq(accessRequests.userId, userId))
    .orderBy(desc(accessRequests.createdAt));
}

export interface AdminAccessRequestRow {
  id: number;
  userId: string;
  customerName: string;
  customerEmail: string;
  auction: string;
  note: string | null;
  status: AccessRequestStatus;
  grantedAccountId: string | null;
  staffNotes: string | null;
  createdAt: Date;
  handledAt: Date | null;
  /** Granting needs the customer's BidManager account. */
  hasBidManagerCustomer: boolean;
}

export async function adminAccessRequests(
  db: Db,
  { open = false, limit = 200 } = {},
): Promise<AdminAccessRequestRow[]> {
  const rows = await db
    .select({
      request: accessRequests,
      customerName: user.name,
      customerEmail: user.email,
      externalId: bidmanagerCustomers.externalId,
    })
    .from(accessRequests)
    .innerJoin(user, eq(user.id, accessRequests.userId))
    .leftJoin(bidmanagerCustomers, eq(bidmanagerCustomers.userId, accessRequests.userId))
    .where(open ? inArray(accessRequests.status, OPEN) : undefined)
    .orderBy(desc(accessRequests.createdAt))
    .limit(limit);
  return rows.map(({ request, customerName, customerEmail, externalId }) => ({
    id: request.id,
    userId: request.userId,
    customerName,
    customerEmail,
    auction: request.auction,
    note: request.note,
    status: request.status,
    grantedAccountId: request.grantedAccountId,
    staffNotes: request.staffNotes,
    createdAt: request.createdAt,
    handledAt: request.handledAt,
    hasBidManagerCustomer: externalId !== null,
  }));
}

/**
 * Support's answer. "in_progress" only saves notes; "declined" closes the request; "granted"
 * assigns the auction account in BidManager, then records it and emails the customer.
 *
 * A grant first saves the account on the open request, then calls BidManager. If BidManager
 * assigned it but the answer was lost, the request stays open with that account: it can't be
 * declined (the customer may already have access, and the API can't take it away), only granted
 * again with the same account, which is safe to repeat. Only US accounts are granted (C12).
 */
export async function answerAccessRequest(
  db: Db,
  provider: BiddingProvider,
  input:
    | {
        requestId: number;
        staffUserId: string;
        staffNotes?: string;
        status: "in_progress" | "declined";
      }
    | {
        requestId: number;
        staffUserId: string;
        staffNotes?: string;
        status: "granted";
        accountId: string;
      },
): Promise<void> {
  if (input.status === "granted") {
    const account = (await provider.listAccounts()).find((a) => a.id === input.accountId);
    if (!account || !isUsAccount(account)) throw new AccessRequestError("ACCOUNT_NOT_ALLOWED");
  }

  // Locks the open request and checks it. A grant also saves its account before BidManager is
  // called, so a lost answer can't be followed by a decline.
  const claim = async (tx: Tx) => {
    const [row] = await tx
      .select({ request: accessRequests, externalId: bidmanagerCustomers.externalId })
      .from(accessRequests)
      .leftJoin(bidmanagerCustomers, eq(bidmanagerCustomers.userId, accessRequests.userId))
      .where(eq(accessRequests.id, input.requestId))
      .for("update", { of: accessRequests });
    if (!row || !OPEN.includes(row.request.status)) {
      throw new AccessRequestError("REQUEST_NOT_OPEN");
    }
    const attempted = row.request.grantedAccountId;
    if (
      attempted &&
      (input.status === "declined" || (input.status === "granted" && input.accountId !== attempted))
    ) {
      throw new AccessRequestError("GRANT_UNRESOLVED");
    }
    if (input.status === "granted") {
      if (!row.externalId) throw new AccessRequestError("NO_BIDMANAGER_CUSTOMER");
      await tx
        .update(accessRequests)
        .set({ grantedAccountId: input.accountId, updatedAt: sql`now()` })
        .where(eq(accessRequests.id, input.requestId));
    }
    return row;
  };

  const finish = async (tx: Tx, found: Awaited<ReturnType<typeof claim>>) => {
    const closes = input.status !== "in_progress";
    const [updated] = await tx
      .update(accessRequests)
      .set({
        status: input.status,
        staffNotes: input.staffNotes?.trim() || found.request.staffNotes,
        handledBy: input.staffUserId,
        handledAt: closes ? sql`now()` : null,
        updatedAt: sql`now()`,
      })
      .where(and(eq(accessRequests.id, input.requestId), inArray(accessRequests.status, OPEN)))
      .returning({ id: accessRequests.id });
    // Another grant of the same account finished first: it already recorded and emailed.
    if (!updated) throw new AccessRequestError("REQUEST_NOT_OPEN");
    if (input.status === "granted") {
      await queueCustomerMessage(tx, found.request.userId, "customer.access_granted", {
        requestId: input.requestId,
        auction: found.request.auction,
      });
    }
    await tx.insert(auditLog).values({
      actorUserId: input.staffUserId,
      action: `access_request.${input.status}`,
      entityType: "access_request",
      entityId: String(input.requestId),
      before: { status: found.request.status },
      after: {
        status: input.status,
        ...(input.status === "granted" ? { accountId: input.accountId } : {}),
      },
    });
  };

  if (input.status !== "granted") {
    // Check and write under one lock: a grant either waits and finds the request closed, or has
    // already saved its account, which refuses the decline.
    await db.transaction(async (tx) => finish(tx, await claim(tx)));
    return;
  }
  const found = await db.transaction(claim);
  await provider.assignAccount(found.externalId!, input.accountId);
  await db.transaction(async (tx) => finish(tx, found));
}

/** Only US auction accounts are ever assigned (C12). */
export const isUsAccount = (account: { region: string }) => account.region.toUpperCase() === "USA";
