/**
 * The BidManager integration against a real, freshly migrated Postgres and the fake BidManager
 * (plan §4.4, §4.5, §7.1 M6–M7).
 */
import { recordManualPayment } from "@bas/billing";
import { setSuspended } from "@bas/customers";
import { createDb, type Db } from "@bas/db";
import {
  accessRequests,
  bidmanagerCustomers,
  fakeBmCustomers,
  notifications,
  siteSettings,
  wonCars,
} from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { BROKER_EMAILS_SETTING } from "@bas/notifications";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AccessRequestError,
  FakeBiddingProvider,
  alertOverdueWonCars,
  answerAccessRequest,
  freshCommitments,
  openCommitments,
  requestAuctionAccess,
  biddingAccess,
  bidsAndCars,
  fakeMarkInvoice,
  fakePlaceBid,
  fakeWinLot,
  limitBreakdown,
  pollBids,
  pollInvoices,
  pushBiddingAccounts,
  settleWonCar,
} from "./index.ts";

const baseUrl = process.env.DATABASE_URL;

describe.skipIf(!baseUrl)("BidManager integration against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;
  let provider: FakeBiddingProvider;

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "bidmanager_test");
    const created = createDb(scratch.url, { max: 4, onnotice: () => {} });
    db = created.db;
    close = async () => {
      await created.client.end();
      await scratch.drop();
    };
    provider = new FakeBiddingProvider(db);
    await db
      .insert(siteSettings)
      .values({ key: BROKER_EMAILS_SETTING, value: ["broker@demo.invalid"] });
  });

  afterAll(async () => {
    await close?.();
  });

  /** A customer with invoice details and a $10,000 limit (a manual payment grants it at once). */
  async function customerWithLimit(limitUsdCents = 1_000_000) {
    const id = randomUUID();
    await db.execute(
      sql`insert into "user"(id, name, email, email_verified) values (${id}, 'Tomas M', ${`${id}@demo.invalid`}, true)`,
    );
    await db.execute(sql`update customer_profiles
      set first_name = 'Tomas', last_name = 'Mažeika', street = 'Savanorių pr. 1', city = 'Kaunas',
          postcode = 'LT-44146', country = 'LT', phone = '+37061234567'
      where user_id = ${id}`);
    await recordManualPayment(db, {
      userId: id,
      limitUsdCents,
      amountEurCents: Math.round(limitUsdCents * 0.0969),
      reference: "test",
      adminUserId: id,
      idempotencyKey: randomUUID(),
    });
    return id;
  }

  const row = async (userId: string) =>
    (await db.select().from(bidmanagerCustomers).where(eq(bidmanagerCustomers.userId, userId)))[0]!;
  const remote = async (userId: string) => {
    const { externalId } = await row(userId);
    return (await db.select().from(fakeBmCustomers).where(eq(fakeBmCustomers.id, externalId!)))[0]!;
  };
  const push = async () => {
    const result = await pushBiddingAccounts(db, provider);
    expect(result.failed).toEqual([]);
    return result;
  };
  const messages = (userId: string, template: string) =>
    db
      .select()
      .from(notifications)
      .where(and(eq(notifications.template, template), eq(notifications.userId, userId)));

  it("a paid deposit sets up a BidManager customer with the limit, US accounts only", async () => {
    const userId = await customerWithLimit();
    expect((await biddingAccess(db, userId)).status).toBe("setting_up");

    await push();
    const access = await biddingAccess(db, userId);
    expect(access).toMatchObject({ status: "ready" });
    expect(access.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(await remote(userId)).toMatchObject({
      name: "Tomas Mažeika",
      address: "Savanorių pr. 1, LT-44146 Kaunas, LT",
      active: true,
      bidLimits: {
        perLotAmountLimit: 10_000,
        activeLotsAmountLimit: 10_000,
        activeLotsCountLimit: 5,
      },
      accountIds: ["fake-copart-usa", "fake-iaai-usa"],
    });
    expect(await messages(userId, "customer.bidding_ready")).toHaveLength(1);

    // Nothing changed: the next run pushes nothing and sends no second email.
    expect((await pushBiddingAccounts(db, provider)).pushed).toBe(0);
    expect(await messages(userId, "customer.bidding_ready")).toHaveLength(1);
  });

  it("finds the customer by email after a crash between creating and saving the ID", async () => {
    const userId = await customerWithLimit();
    const update = vi.spyOn(provider, "updateCustomer").mockRejectedValueOnce(new Error("timeout"));
    const failed = await pushBiddingAccounts(db, provider);
    update.mockRestore();
    expect(failed.failed).toHaveLength(1);
    expect(await row(userId)).toMatchObject({
      externalId: null,
      attempts: 1,
      lastError: "timeout",
    });

    // The retry is due after the backoff; it must reuse the customer created before the crash.
    await db
      .update(bidmanagerCustomers)
      .set({ nextAttemptAt: sql`now()` })
      .where(eq(bidmanagerCustomers.userId, userId));
    await push();
    const created = await db
      .select()
      .from(fakeBmCustomers)
      .where(eq(fakeBmCustomers.email, `${userId}@demo.invalid`));
    expect(created).toHaveLength(1);
    expect((await row(userId)).externalId).toBe(created[0]!.id);
  });

  it("switches off a customer created before a crash who should now be inactive", async () => {
    const userId = await customerWithLimit();
    // Created in BidManager, then assigning the auction accounts failed.
    const assign = vi.spyOn(provider, "assignAccount").mockRejectedValueOnce(new Error("timeout"));
    expect((await pushBiddingAccounts(db, provider)).failed).toHaveLength(1);
    assign.mockRestore();
    expect((await row(userId)).externalId).toBeNull();

    // Suspended (or fully refunded) before the retry: the account made before the crash must go off.
    await setSuspended(db, { userId, suspended: true, reason: "chargeback", staffUserId: userId });
    await db
      .update(bidmanagerCustomers)
      .set({ nextAttemptAt: sql`now()` })
      .where(eq(bidmanagerCustomers.userId, userId));
    await push();
    expect((await row(userId)).externalId).not.toBeNull();
    expect((await remote(userId)).active).toBe(false);
    expect(await messages(userId, "customer.bidding_ready")).toHaveLength(0);
    // The accounts are assigned while switched off, so switching on later finds them in place.
    expect((await remote(userId)).accountIds).toEqual(["fake-copart-usa", "fake-iaai-usa"]);
    await setSuspended(db, { userId, suspended: false, staffUserId: userId });
    await push();
    expect(await remote(userId)).toMatchObject({
      active: true,
      accountIds: ["fake-copart-usa", "fake-iaai-usa"],
    });
  });

  it("a bid poll that fails on a later page saves nothing, so the retry reads every page", async () => {
    const userId = await customerWithLimit();
    await push();
    const customerId = (await row(userId)).externalId!;
    // 101 bids: one more than the fake's page of 100. One lot, so the cars-at-once limit allows it.
    for (let i = 0; i < 101; i++) {
      const placed = await fakePlaceBid(db, {
        customerId,
        provider: "IAAI",
        lotNumber: "7777",
        amountUsd: 100 + i,
      });
      expect(placed.ok).toBe(true);
    }
    const original = provider.listCustomerBids.bind(provider);
    const list = vi
      .spyOn(provider, "listCustomerBids")
      .mockImplementation(async (id, page) =>
        id === customerId && page === 2 ? Promise.reject(new Error("timeout")) : original(id, page),
      );
    await expect(pollBids(db, provider)).rejects.toThrow("timeout");
    list.mockRestore();
    const stored = async () =>
      (
        (await db.execute(
          sql`select count(*)::int as count from auction_bids where user_id = ${userId}`,
        )) as unknown as [{ count: number }]
      )[0].count;
    expect(await stored()).toBe(0);

    // A write that fails on the oldest bid (no amount) rolls back the 100 newer ones too.
    const broken = vi.spyOn(provider, "listCustomerBids").mockImplementation(async (id, page) => {
      const result = await original(id, page);
      if (id !== customerId || page !== 2) return result;
      return {
        ...result,
        items: result.items.map((bid) => ({ ...bid, amountUsd: null as unknown as number })),
      };
    });
    await expect(pollBids(db, provider)).rejects.toThrow();
    broken.mockRestore();
    expect(await stored()).toBe(0);

    await pollBids(db, provider);
    expect(await stored()).toBe(101);
  });

  it("fresh commitments read bids and invoices the polls have not stored yet", async () => {
    const userId = await customerWithLimit();
    await push();
    const customerId = (await row(userId)).externalId!;
    await fakePlaceBid(db, { customerId, provider: "IAAI", lotNumber: "8888", amountUsd: 3_000 });
    // An auction that already ended with an invoice: no longer an active bid, but a won car.
    await fakeWinLot(db, { customerId, provider: "COPART", lotNumber: "8889", bidUsd: 3_000 });
    expect(await openCommitments(db, userId)).toEqual({
      unsettledWonCars: 0,
      activeBidsUsdCents: 0,
    });
    expect((await freshCommitments(db, provider, [userId])).get(userId)).toEqual({
      unsettledWonCars: 1,
      activeBidsUsdCents: 300_000,
    });
  });

  it("fresh commitments keep each customer's result when one customer's bids can't be read", async () => {
    const broken = await customerWithLimit();
    const healthy = await customerWithLimit();
    await push();
    const brokenId = (await row(broken)).externalId!;
    const healthyId = (await row(healthy)).externalId!;
    await fakePlaceBid(db, {
      customerId: healthyId,
      provider: "IAAI",
      lotNumber: "7777",
      amountUsd: 2_000,
    });
    const real = provider.listCustomerBids.bind(provider);
    const list = vi
      .spyOn(provider, "listCustomerBids")
      .mockImplementation((customerId, page) =>
        customerId === brokenId
          ? Promise.reject(new Error("customer not found"))
          : real(customerId, page),
      );
    try {
      const result = await freshCommitments(db, provider, [broken, healthy]);
      expect(result.get(broken)).toEqual(new Error("customer not found"));
      expect(result.get(healthy)).toEqual({ unsettledWonCars: 0, activeBidsUsdCents: 200_000 });
    } finally {
      list.mockRestore();
    }
  });

  it("a suspension reaches BidManager even while assigning the accounts keeps failing", async () => {
    const userId = await customerWithLimit();
    const assign = vi.spyOn(provider, "assignAccount").mockRejectedValue(new Error("timeout"));
    try {
      expect((await pushBiddingAccounts(db, provider)).failed).toHaveLength(1);
      await setSuspended(db, {
        userId,
        suspended: true,
        reason: "chargeback",
        staffUserId: userId,
      });
      await db
        .update(bidmanagerCustomers)
        .set({ nextAttemptAt: sql`now()` })
        .where(eq(bidmanagerCustomers.userId, userId));
      expect((await pushBiddingAccounts(db, provider)).failed).toHaveLength(1);
    } finally {
      assign.mockRestore();
    }
    const [created] = await db
      .select()
      .from(fakeBmCustomers)
      .where(eq(fakeBmCustomers.email, `${userId}@demo.invalid`));
    expect(created).toMatchObject({ active: false });
  });

  it("a top-up raises the limits; a suspension switches the customer off", async () => {
    const userId = await customerWithLimit();
    await push();
    await recordManualPayment(db, {
      userId,
      limitUsdCents: 500_000,
      amountEurCents: 48_450,
      reference: "top-up",
      adminUserId: userId,
      idempotencyKey: randomUUID(),
    });
    await push();
    expect((await remote(userId)).bidLimits).toMatchObject({ perLotAmountLimit: 15_000 });

    await setSuspended(db, { userId, suspended: true, reason: "chargeback", staffUserId: userId });
    await push();
    expect((await remote(userId)).active).toBe(false);
    expect((await biddingAccess(db, userId)).status).toBe("off");

    await setSuspended(db, { userId, suspended: false, staffUserId: userId });
    await push();
    expect((await remote(userId)).active).toBe(true);
  });

  it("the fake BidManager refuses bids above the limits", async () => {
    const userId = await customerWithLimit(500_000);
    await push();
    const customerId = (await row(userId)).externalId!;
    const bid = (lotNumber: string, amountUsd: number) =>
      fakePlaceBid(db, { customerId, provider: "COPART", lotNumber, amountUsd });
    expect(await bid("1", 5_001)).toEqual({ ok: false, reason: "ABOVE_LOT_LIMIT" });
    expect(await bid("1", 3_000)).toEqual({ ok: true });
    expect(await bid("2", 2_500)).toEqual({ ok: false, reason: "ABOVE_TOTAL_LIMIT" });
    expect(await bid("2", 2_000)).toEqual({ ok: true });
    expect(await bid("3", 10)).toEqual({ ok: false, reason: "ABOVE_TOTAL_LIMIT" });
  });

  it("a win holds the limit until settled; the customer and broker hear once", async () => {
    const userId = await customerWithLimit();
    await push();
    const customerId = (await row(userId)).externalId!;
    await fakePlaceBid(db, {
      customerId,
      provider: "COPART",
      lotNumber: "68264476",
      amountUsd: 3_400,
    });
    await fakePlaceBid(db, { customerId, provider: "IAAI", lotNumber: "999", amountUsd: 1_000 });
    expect(await pollBids(db, provider)).toBeGreaterThanOrEqual(2);
    expect(await pollBids(db, provider)).toBe(0);

    await fakeWinLot(db, {
      customerId,
      provider: "COPART",
      lotNumber: "68264476",
      bidUsd: 3_400,
      title: "2019 GMC Terrain SLT",
    });
    expect((await pollInvoices(db, provider)).newWins).toBe(1);
    expect((await pollInvoices(db, provider)).newWins).toBe(0);
    expect(await messages(userId, "customer.car_won")).toHaveLength(1);
    expect((await limitBreakdown(db, userId)).availableUsdCents).toBe(1_000_000 - 340_000);
    // The broker hears the limit left after the win; the lot isn't in our catalogue, so no link.
    const brokerWins = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.template, "broker.car_won"),
          sql`${notifications.payload}->>'userId' = ${userId}`,
        ),
      );
    expect(brokerWins.map((r) => r.payload)).toEqual([
      expect.objectContaining({ availableUsdCents: 1_000_000 - 340_000, lotSource: null }),
    ]);
    await push();
    expect((await remote(userId)).bidLimits).toMatchObject({ perLotAmountLimit: 6_600 });

    const rows = await bidsAndCars(db, userId);
    expect(rows.map((r) => [r.kind, r.lotNumber, r.status])).toEqual([
      ["car", "68264476", "waiting"],
      ["bid", "999", "active"],
    ]);

    const [car] = await db.select().from(wonCars).where(eq(wonCars.userId, userId));
    expect(await settleWonCar(db, { wonCarId: car!.id, adminUserId: userId })).toBe(true);
    expect(await settleWonCar(db, { wonCarId: car!.id, adminUserId: userId })).toBe(false);
    await push();
    expect((await remote(userId)).bidLimits).toMatchObject({ perLotAmountLimit: 10_000 });
  });

  it("a cancelled invoice frees the limit; an overdue one alerts the broker once", async () => {
    const userId = await customerWithLimit();
    await push();
    const customerId = (await row(userId)).externalId!;
    for (const lotNumber of ["111", "222"]) {
      await fakeWinLot(db, { customerId, provider: "COPART", lotNumber, bidUsd: 2_000 });
    }
    await pollInvoices(db, provider);
    expect((await limitBreakdown(db, userId)).unsettledWinsUsdCents).toBe(400_000);

    await db.execute(sql`update fake_bm_invoices set canceled = true where lot_number = '111'`);
    expect((await pollInvoices(db, provider)).cancelled).toBe(1);
    expect((await limitBreakdown(db, userId)).unsettledWinsUsdCents).toBe(200_000);

    await fakeMarkInvoice(db, "finv_COPART_222", "overdue");
    await pollInvoices(db, provider);
    expect(await alertOverdueWonCars(db)).toBe(1);
    expect(await alertOverdueWonCars(db)).toBe(0);
    expect((await bidsAndCars(db, userId)).find((r) => r.lotNumber === "222")?.status).toBe(
      "overdue",
    );
  });

  it("a customer with no limit gets no BidManager account", async () => {
    const id = randomUUID();
    await db.execute(
      sql`insert into "user"(id, name, email) values (${id}, 'N', ${`${id}@demo.invalid`})`,
    );
    await db.insert(bidmanagerCustomers).values({ userId: id });
    await push();
    expect(await row(id)).toMatchObject({ externalId: null, pushedVersion: 1 });
    expect((await biddingAccess(db, id)).status).toBe("none");
  });

  it("never assigns a Canadian account, even when the setting lists it", async () => {
    await db
      .insert(siteSettings)
      .values({ key: "bidmanager.account_ids", value: ["fake-copart-can", "fake-iaai-usa"] });
    try {
      const userId = await customerWithLimit();
      await push();
      expect((await remote(userId)).accountIds).toEqual(["fake-iaai-usa"]);
    } finally {
      await db.delete(siteSettings).where(eq(siteSettings.key, "bidmanager.account_ids"));
    }
  });

  it("counts unsettled cars and active bids as open commitments for a refund", async () => {
    const userId = await customerWithLimit();
    await push();
    const customerId = (await row(userId)).externalId!;
    expect(await openCommitments(db, userId)).toEqual({
      unsettledWonCars: 0,
      activeBidsUsdCents: 0,
    });
    await fakePlaceBid(db, { customerId, provider: "IAAI", lotNumber: "5551", amountUsd: 1_500 });
    await fakePlaceBid(db, { customerId, provider: "IAAI", lotNumber: "5551", amountUsd: 2_000 });
    await fakeWinLot(db, { customerId, provider: "COPART", lotNumber: "5552", bidUsd: 1_000 });
    await pollBids(db, provider);
    await pollInvoices(db, provider);
    // The highest bid per lot counts once.
    expect(await openCommitments(db, userId)).toEqual({
      unsettledWonCars: 1,
      activeBidsUsdCents: 200_000,
    });
  });

  it("an access request tells the broker; granting assigns the account and emails the customer", async () => {
    const userId = await customerWithLimit();
    const requestId = await requestAuctionAccess(db, {
      userId,
      auction: "  Copart Canada ",
      note: "Dealer from Vilnius",
    });
    const [broker] = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.template, "broker.access_request"),
          sql`${notifications.payload}->>'requestId' = ${String(requestId)}`,
        ),
      );
    expect(broker?.payload).toMatchObject({ auction: "Copart Canada" });

    const grant = (accountId = "fake-copart-usa") =>
      answerAccessRequest(db, provider, {
        requestId,
        staffUserId: userId,
        status: "granted",
        accountId,
      });
    // Canadian accounts are never assigned (C12).
    await expect(grant("fake-copart-can")).rejects.toSatisfy(
      (error) => error instanceof AccessRequestError && error.code === "ACCOUNT_NOT_ALLOWED",
    );
    // Before the first push there is no BidManager customer to give the account to.
    await expect(grant()).rejects.toSatisfy(
      (error) => error instanceof AccessRequestError && error.code === "NO_BIDMANAGER_CUSTOMER",
    );
    await db
      .insert(siteSettings)
      .values({ key: "bidmanager.account_ids", value: ["fake-iaai-usa"] });
    try {
      await push();
    } finally {
      await db.delete(siteSettings).where(eq(siteSettings.key, "bidmanager.account_ids"));
    }
    expect((await remote(userId)).accountIds).toEqual(["fake-iaai-usa"]);
    await grant();
    expect((await remote(userId)).accountIds).toContain("fake-copart-usa");
    expect(await messages(userId, "customer.access_granted")).toHaveLength(1);
    await expect(grant()).rejects.toSatisfy(
      (error) => error instanceof AccessRequestError && error.code === "REQUEST_NOT_OPEN",
    );

    const declined = await requestAuctionAccess(db, { userId, auction: "Manheim" });
    await answerAccessRequest(db, provider, {
      requestId: declined,
      staffUserId: userId,
      status: "declined",
      staffNotes: "Not offered",
    });
    const [row] = await db.select().from(accessRequests).where(eq(accessRequests.id, declined));
    expect(row).toMatchObject({ status: "declined", staffNotes: "Not offered" });
  });

  it("a decline sent while a grant is talking to BidManager is refused", async () => {
    const userId = await customerWithLimit();
    await push();
    const requestId = await requestAuctionAccess(db, { userId, auction: "Copart" });
    let decline: Promise<void> | undefined;
    const original = provider.assignAccount.bind(provider);
    const assign = vi.spyOn(provider, "assignAccount").mockImplementation(async (...args) => {
      decline = answerAccessRequest(db, provider, {
        requestId,
        staffUserId: userId,
        status: "declined",
      });
      await decline.catch(() => {});
      return original(...args);
    });
    try {
      await answerAccessRequest(db, provider, {
        requestId,
        staffUserId: userId,
        status: "granted",
        accountId: "fake-copart-usa",
      });
    } finally {
      assign.mockRestore();
    }
    await expect(decline).rejects.toSatisfy(
      (error) => error instanceof AccessRequestError && error.code === "GRANT_UNRESOLVED",
    );
    const [request] = await db
      .select()
      .from(accessRequests)
      .where(eq(accessRequests.id, requestId));
    expect(request).toMatchObject({ status: "granted", grantedAccountId: "fake-copart-usa" });
  });

  it("a grant whose answer was lost can't be declined, only granted again", async () => {
    const userId = await customerWithLimit();
    await push();
    const requestId = await requestAuctionAccess(db, { userId, auction: "Copart" });
    const answer = (status: "granted" | "declined", accountId = "fake-copart-usa") =>
      answerAccessRequest(
        db,
        provider,
        status === "granted"
          ? { requestId, staffUserId: userId, status, accountId }
          : { requestId, staffUserId: userId, status },
      );
    const original = provider.assignAccount.bind(provider);
    // BidManager assigns the account, but the answer times out.
    const assign = vi.spyOn(provider, "assignAccount").mockImplementationOnce(async (...args) => {
      await original(...args);
      throw new Error("timeout");
    });
    await expect(answer("granted")).rejects.toThrow("timeout");
    assign.mockRestore();
    const unresolved = (error: unknown) =>
      error instanceof AccessRequestError && error.code === "GRANT_UNRESOLVED";
    await expect(answer("declined")).rejects.toSatisfy(unresolved);
    await expect(answer("granted", "fake-iaai-usa")).rejects.toSatisfy(unresolved);

    await answer("granted");
    const [request] = await db
      .select()
      .from(accessRequests)
      .where(eq(accessRequests.id, requestId));
    expect(request).toMatchObject({ status: "granted", grantedAccountId: "fake-copart-usa" });
    expect(await messages(userId, "customer.access_granted")).toHaveLength(1);
  });
});
