/**
 * Deposits ↔ bidding limit against a real, freshly migrated Postgres (plan §4.3, §4.6, §7.1 M2).
 * Events go through the same inbox and processing as Stripe webhooks, via the fake provider.
 *
 * Prices: the ECB rate is 0.95 and the margin 2 %, so the applied rate is 0.969. The Standard
 * preset ($10,000 limit, 10 %) is a $1,000 deposit → €969.00; a tenth of it is €96.90 ↔ $1,000.
 */
import { CustomerError, type CustomerErrorCode } from "@bas/customers";
import { createDb, type Db } from "@bas/db";
import {
  auditLog,
  depositRefundRequests,
  depositTransactions,
  deposits,
  limitAccounts,
  limitEntries,
  notifications,
  plans,
  siteSettings,
  stripeEvents,
  wonCars,
} from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { BROKER_RECIPIENT_SETTINGS } from "@bas/notifications";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  BillingError,
  FakePaymentProvider,
  deductDeposit,
  depositOffer,
  fakeStripeEvents as fake,
  limitSummary,
  processStripeEvents,
  recordManualPayment,
  cancelRefund,
  pendingRefundsUsdCents,
  recordManualRefund,
  remainingEurCents,
  reserveRefund,
  sendConfirmedRefunds,
  limitAndPendingRefunds,
  startCheckout,
  storeStripeEvent,
  type BillingErrorCode,
  type OpenCommitments,
} from "./index.ts";
import { createCustomer, seedEcbRate, type CustomerSetup } from "./test-support.ts";

const baseUrl = process.env.DATABASE_URL;

/** €969.00, the Standard preset's deposit at the test rate. */
const STANDARD_EUR = 96_900;
const STANDARD_USD = 1_000_000;

describe.skipIf(!baseUrl)("deposits against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;
  let provider: FakePaymentProvider;
  const planIds: Record<string, number> = {};

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "billing_test");
    const created = createDb(scratch.url, { max: 4, onnotice: () => {} });
    db = created.db;
    close = async () => {
      await created.client.end();
      await scratch.drop();
    };
    provider = new FakePaymentProvider({
      checkoutUrl: (sessionId) => `http://localhost/dev/checkout/${sessionId}`,
      emit: (event) => storeStripeEvent(db, event),
    });
    for (const plan of await db.select().from(plans)) planIds[plan.code] = plan.id;
    await db.insert(siteSettings).values({
      key: BROKER_RECIPIENT_SETTINGS.email,
      value: ["broker@demo.invalid"],
    });
    await seedEcbRate(db);
  });

  afterAll(async () => {
    await close?.();
  });

  const customer = (setup?: CustomerSetup) => createCustomer(db, setup);

  /** A preset by code, or a custom limit in USD cents. */
  async function checkout(userId: string, pick: string | number = "standard") {
    const choice = typeof pick === "string" ? { planId: planIds[pick]! } : { limitUsdCents: pick };
    const { depositId } = await startCheckout(db, provider, {
      userId,
      ...choice,
      successUrl: "http://localhost/ok",
      cancelUrl: "http://localhost/cancel",
    });
    const [row] = await db.select().from(deposits).where(eq(deposits.id, depositId));
    return row!;
  }

  async function send(...events: Stripe.Event[]) {
    for (const event of events) await storeStripeEvent(db, event);
    const result = await processStripeEvents(db);
    expect(result.failed).toEqual([]);
    return result;
  }

  async function payByCard(userId: string, pick: string | number = "standard") {
    const deposit = await checkout(userId, pick);
    await send(fake.checkoutCompleted(deposit.stripeCheckoutSessionId!, deposit.id, true));
    return deposit;
  }

  const limitOf = async (userId: string) =>
    (await db.select().from(limitAccounts).where(eq(limitAccounts.userId, userId)))[0]!
      .grantedUsdCents;
  const depositRow = async (id: number) =>
    (await db.select().from(deposits).where(eq(deposits.id, id)))[0]!;
  const txRows = (depositId: number) =>
    db.select().from(depositTransactions).where(eq(depositTransactions.depositId, depositId));
  const grants = (userId: string) =>
    db
      .select()
      .from(limitEntries)
      .where(and(eq(limitEntries.userId, userId), eq(limitEntries.kind, "grant")));
  const brokerAlerts = (alert: string) =>
    db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.template, "broker.alert"),
          sql`${notifications.payload}->>'alert' = ${alert}`,
        ),
      );

  /** No won cars and no active bids: nothing blocks a refund. */
  const NONE: OpenCommitments = { unsettledWonCars: 0, activeBidsUsdCents: 0 };
  const refundAction = (depositId: number, userId: string) => ({
    depositId,
    adminUserId: userId,
    idempotencyKey: randomUUID(),
    commitments: NONE,
  });
  /**
   * Stands in for @bas/bidmanager's `freshCommitments`: unsettled won cars from the database, and
   * the active bids a test sets per customer in `activeBids`.
   */
  const activeBids = new Map<string, number>();
  /** Customers whose bids BidManager can't return. */
  const unreadable = new Set<string>();
  const commitmentsFor = async (userIds: string[]) => {
    const result = new Map<string, OpenCommitments | Error>();
    for (const userId of userIds) {
      if (unreadable.has(userId)) {
        result.set(userId, new Error("BidManager customer not found"));
        continue;
      }
      const cars = await db
        .select({ id: wonCars.id })
        .from(wonCars)
        .where(and(eq(wonCars.userId, userId), eq(wonCars.status, "unsettled")));
      result.set(userId, {
        unsettledWonCars: cars.length,
        activeBidsUsdCents: activeBids.get(userId) ?? 0,
      });
    }
    return result;
  };
  const sendRefunds = () => sendConfirmedRefunds(db, provider, { commitmentsFor });
  /** What the bidmanager.push job records once BidManager confirms the latest state. */
  const confirmBidManager = (userId: string) =>
    db.execute(
      sql`update bidmanager_customers set pushed_version = wanted_version where user_id = ${userId}`,
    );

  async function expectCode(promise: Promise<unknown>, code: BillingErrorCode) {
    await expect(promise).rejects.toSatisfy(
      (error) => error instanceof BillingError && error.code === code,
    );
  }
  async function expectStep(promise: Promise<unknown>, code: CustomerErrorCode) {
    await expect(promise).rejects.toSatisfy(
      (error) => error instanceof CustomerError && error.code === code,
    );
  }

  it("refuses a deposit until every onboarding step is done", async () => {
    await expectStep(checkout(await customer({ verified: false })), "EMAIL_NOT_VERIFIED");
    await expectStep(checkout(await customer({ kyc: false })), "KYC_REQUIRED");
    await expectStep(checkout(await customer({ invoice: false })), "INVOICE_DETAILS_REQUIRED");
    await expectStep(checkout(await customer({ terms: false })), "TERMS_REQUIRED");
    const suspended = await customer();
    await db.execute(
      sql`update customer_profiles set suspended_at = now() where user_id = ${suspended}`,
    );
    await expectStep(checkout(suspended), "SUSPENDED");
  });

  it("prices a preset in EUR at the ECB rate plus the margin and fixes it on the deposit", async () => {
    const deposit = await checkout(await customer());
    expect(deposit).toMatchObject({
      planId: planIds.standard,
      grantsLimitUsdCents: STANDARD_USD,
      depositUsdCents: 100_000,
      ecbRate: "0.950000",
      fxMarginPercent: "2.00",
      appliedRate: "0.969000",
      amountEurCents: STANDARD_EUR,
      status: "pending",
    });
  });

  it("checks a custom limit against the minimum, the step and the maximum", async () => {
    const userId = await customer();
    await expectCode(checkout(userId, 150_000), "LIMIT_BELOW_MINIMUM");
    await expectCode(checkout(userId, 1_020_000), "LIMIT_NOT_A_STEP");
    await expectCode(checkout(userId, 10_050_000), "LIMIT_ABOVE_MAXIMUM");
    const custom = await checkout(userId, 750_000);
    expect(custom).toMatchObject({ planId: null, amountEurCents: 72_675 }); // $750 × 0.969
  });

  it("a card payment grants the deposit's limit and tells the customer and the broker", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);

    expect(await depositRow(deposit.id)).toMatchObject({
      status: "succeeded",
      stripePaymentIntentId: fake.paymentIntentFor(deposit.id),
    });
    expect(await limitOf(userId)).toBe(STANDARD_USD);
    expect(await txRows(deposit.id)).toMatchObject([
      { kind: "payment", amountEurCents: STANDARD_EUR },
    ]);
    const messages = await db
      .select()
      .from(notifications)
      .where(sql`${notifications.payload}->>'depositId' = ${String(deposit.id)}`);
    expect(messages.map((m) => [m.template, m.recipient]).sort()).toEqual([
      ["broker.deposit_succeeded", "broker@demo.invalid"],
      ["customer.deposit_succeeded", `${userId}@demo.invalid`],
    ]);
  });

  it("a top-up adds to the limit, and the total stays within the maximum", async () => {
    const userId = await customer();
    await payByCard(userId, "standard");
    const topUp = await payByCard(userId, 750_000);
    expect(topUp.amountEurCents).toBe(72_675);
    expect(await limitOf(userId)).toBe(1_750_000);
    await expectCode(checkout(userId, 8_300_000), "LIMIT_ABOVE_MAXIMUM");
  });

  it("a dealer's deposit percentage and maximum override the site settings", async () => {
    const userId = await customer();
    await db.execute(sql`update customer_profiles
      set deposit_percent_override = 5, max_limit_usd_cents_override = 20000000
      where user_id = ${userId}`);
    expect((await checkout(userId)).amountEurCents).toBe(48_450); // $500 × 0.969
    expect((await checkout(userId, 15_000_000)).grantsLimitUsdCents).toBe(15_000_000);
  });

  it("a replayed event changes nothing (one inbox row, one payment, one grant)", async () => {
    const userId = await customer();
    const deposit = await checkout(userId);
    const event = fake.checkoutCompleted(deposit.stripeCheckoutSessionId!, deposit.id, true);

    expect(await storeStripeEvent(db, event)).toBe(true);
    expect(await storeStripeEvent(db, event)).toBe(false);
    await send();
    // Processing the same event again, as after a crash before processed_at was saved.
    await db.update(stripeEvents).set({ processedAt: null }).where(eq(stripeEvents.id, event.id));
    await send();

    expect(await db.select().from(stripeEvents).where(eq(stripeEvents.id, event.id))).toHaveLength(
      1,
    );
    expect(await txRows(deposit.id)).toHaveLength(1);
    expect(await grants(userId)).toHaveLength(1);
    expect(await limitOf(userId)).toBe(STANDARD_USD);
  });

  it("an unpaid (bank transfer) checkout grants nothing until the money arrives", async () => {
    const userId = await customer();
    const deposit = await checkout(userId);
    const sessionId = deposit.stripeCheckoutSessionId!;

    await send(fake.checkoutCompleted(sessionId, deposit.id, false));
    expect(await depositRow(deposit.id)).toMatchObject({
      status: "pending",
      paymentMethod: "bank_transfer",
    });
    expect(await limitOf(userId)).toBe(0);
    await expectCode(checkout(userId, "pro"), "TRANSFER_PENDING");

    await send(fake.asyncPaymentSucceeded(sessionId, deposit.id));
    expect(await depositRow(deposit.id)).toMatchObject({ status: "succeeded" });
    expect(await limitOf(userId)).toBe(STANDARD_USD);
  });

  it("events out of order (completed after async_payment_succeeded) grant once", async () => {
    const userId = await customer();
    const deposit = await checkout(userId);
    const sessionId = deposit.stripeCheckoutSessionId!;

    await send(
      fake.asyncPaymentSucceeded(sessionId, deposit.id),
      fake.checkoutCompleted(sessionId, deposit.id, false),
    );
    expect(await depositRow(deposit.id)).toMatchObject({
      status: "succeeded",
      paymentMethod: "bank_transfer",
    });
    expect(await grants(userId)).toHaveLength(1);
  });

  it("a refund waits for BidManager, then the worker refunds once; its webhook changes nothing", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const action = refundAction(deposit.id, userId);
    const spy = vi.spyOn(provider, "refund");
    try {
      await reserveRefund(db, action);
      await reserveRefund(db, action); // double click: one reservation
      // The reservation takes the limit off at once, before any money moves.
      expect(await pendingRefundsUsdCents(db, userId)).toBe(STANDARD_USD);
      expect(await sendRefunds()).toEqual({ sent: 0, held: [], failed: [] });
      expect(spy).not.toHaveBeenCalled();

      await confirmBidManager(userId);
      expect((await sendRefunds()).sent).toBe(1);
      expect((await sendRefunds()).sent).toBe(0);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    await send(); // the fake provider's refund.created webhook

    const refunds = (await txRows(deposit.id)).filter((t) => t.kind === "refund");
    expect(refunds).toMatchObject([
      { origin: "platform", amountEurCents: STANDARD_EUR, createdBy: userId },
    ]);
    expect(await depositRow(deposit.id)).toMatchObject({ status: "closed" });
    expect(await limitOf(userId)).toBe(0);
    expect(await pendingRefundsUsdCents(db, userId)).toBe(0);
    const audits = await db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.entityId, String(deposit.id)));
    expect(audits.map((a) => a.action).sort()).toEqual([
      "deposit.refund",
      "deposit.refund_reserved",
    ]);
  });

  it("refuses a refund while a won car is unsettled or active bids need the limit", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const reserve = (commitments: OpenCommitments, amountEurCents?: number) =>
      reserveRefund(db, { ...refundAction(deposit.id, userId), amountEurCents, commitments });
    await expectCode(
      reserve({ unsettledWonCars: 1, activeBidsUsdCents: 0 }),
      "REFUND_BLOCKED_WON_CARS",
    );
    // A full refund leaves no limit, so any active bid blocks it.
    await expectCode(
      reserve({ unsettledWonCars: 0, activeBidsUsdCents: 100 }),
      "REFUND_BLOCKED_ACTIVE_BIDS",
    );
    // Half the deposit back leaves $5,000: enough for $5,000 of bids, not for $5,000.01.
    await expectCode(
      reserve({ unsettledWonCars: 0, activeBidsUsdCents: 500_001 }, 48_450),
      "REFUND_BLOCKED_ACTIVE_BIDS",
    );
    await reserve({ unsettledWonCars: 0, activeBidsUsdCents: 500_000 }, 48_450);
    expect(await pendingRefundsUsdCents(db, userId)).toBe(500_000);
  });

  it("a refund made in the Stripe dashboard revokes its share and alerts the broker", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    await send(
      fake.refundCreated({
        refundId: `re_${randomUUID()}`,
        paymentIntent: fake.paymentIntentFor(deposit.id),
        amountEurCents: 9_690, // a tenth of €969 → $1,000
      }),
    );
    expect((await txRows(deposit.id)).find((t) => t.kind === "refund")?.origin).toBe(
      "stripe_dashboard",
    );
    expect(await limitOf(userId)).toBe(900_000);
    expect((await depositRow(deposit.id)).status).toBe("succeeded");
    expect(
      (await brokerAlerts("refund_from_stripe_dashboard")).some(
        (n) => (n.payload as { depositId: number }).depositId === deposit.id,
      ),
    ).toBe(true);
  });

  it("a reservation holds the money; cancelling gives it back; a sent one can't be cancelled", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const first = refundAction(deposit.id, userId);
    await reserveRefund(db, first);
    await expectCode(
      deductDeposit(db, { ...first, idempotencyKey: randomUUID(), kind: "forfeit", reason: "fee" }),
      "NOTHING_TO_REFUND",
    );
    await expectCode(reserveRefund(db, refundAction(deposit.id, userId)), "NOTHING_TO_REFUND");

    await cancelRefund(db, { idempotencyKey: first.idempotencyKey, adminUserId: userId });
    await expectCode(
      cancelRefund(db, { idempotencyKey: first.idempotencyKey, adminUserId: userId }),
      "REFUND_NOT_PENDING",
    );
    expect(await pendingRefundsUsdCents(db, userId)).toBe(0);

    // Once the provider was called, the money may be moving: cancelling is refused.
    const second = refundAction(deposit.id, userId);
    await reserveRefund(db, second);
    await confirmBidManager(userId);
    const spy = vi.spyOn(provider, "refund").mockRejectedValueOnce(new Error("provider timeout"));
    try {
      expect((await sendRefunds()).failed).toEqual([
        { idempotencyKey: second.idempotencyKey, error: "provider timeout" },
      ]);
      await expectCode(
        cancelRefund(db, { idempotencyKey: second.idempotencyKey, adminUserId: userId }),
        "REFUND_ALREADY_SENT",
      );
      // The retry sends the same key and amount, so the provider refunds once.
      expect((await sendRefunds()).sent).toBe(1);
      expect(spy.mock.calls.map((call) => call.slice(1))).toEqual([
        [STANDARD_EUR, second.idempotencyKey],
        [STANDARD_EUR, second.idempotencyKey],
      ]);
    } finally {
      spy.mockRestore();
    }
    await send();
    expect((await txRows(deposit.id)).filter((row) => row.kind === "refund")).toHaveLength(1);
    expect(await remainingEurCents(db, deposit.id)).toBe(0);
  });

  it("a webhook reconciles the reservation when the refund response is lost", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const action = { ...refundAction(deposit.id, userId), amountEurCents: 9_690 };
    await reserveRefund(db, action);
    await confirmBidManager(userId);
    const refund = provider.refund.bind(provider);
    const spy = vi.spyOn(provider, "refund").mockImplementationOnce(async (...args) => {
      await refund(...args);
      await send();
      throw new Error("response lost");
    });
    try {
      expect((await sendRefunds()).failed).toHaveLength(1);
      expect((await sendRefunds()).sent).toBe(0);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    const [request] = await db
      .select()
      .from(depositRefundRequests)
      .where(eq(depositRefundRequests.idempotencyKey, action.idempotencyKey));
    expect(request?.completedAt).not.toBeNull();
    await deductDeposit(db, {
      ...action,
      amountEurCents: undefined,
      idempotencyKey: randomUUID(),
      kind: "forfeit",
      reason: "fee",
    });
    expect((await txRows(deposit.id)).find((row) => row.kind === "forfeit")?.amountEurCents).toBe(
      STANDARD_EUR - 9_690,
    );
    expect(await remainingEurCents(db, deposit.id)).toBe(0);
  });

  it("a win found after the reservation holds the money until the car is settled", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    await reserveRefund(db, refundAction(deposit.id, userId));
    // The invoice poll finds a win after the check, before the money is sent.
    const [car] = await db
      .insert(wonCars)
      .values({
        invoiceExternalId: `inv_${randomUUID()}`,
        userId,
        provider: "COPART",
        lotNumber: "87654321",
        bidUsdCents: 300_000,
      })
      .returning();
    await confirmBidManager(userId);
    expect(await sendRefunds()).toMatchObject({
      sent: 0,
      held: [{ reason: "REFUND_BLOCKED_WON_CARS" }],
    });

    await db.update(wonCars).set({ status: "settled" }).where(eq(wonCars.id, car!.id));
    expect((await sendRefunds()).sent).toBe(1);
  });

  it("a bid placed before BidManager lowered the limit holds the money until it is covered", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    await reserveRefund(db, refundAction(deposit.id, userId));
    await confirmBidManager(userId);
    // Read fresh after the confirmation: a $3,000 bid the full refund would leave uncovered.
    activeBids.set(userId, 300_000);
    const spy = vi.spyOn(provider, "refund");
    try {
      expect(await sendRefunds()).toMatchObject({
        sent: 0,
        held: [{ reason: "REFUND_BLOCKED_ACTIVE_BIDS" }],
      });
      expect(spy).not.toHaveBeenCalled();
      activeBids.delete(userId); // the auction ended without a win
      expect((await sendRefunds()).sent).toBe(1);
    } finally {
      activeBids.delete(userId);
      spy.mockRestore();
    }
  });

  it("held refunds never crowd out a later one that may be sent", async () => {
    const heldUsers: string[] = [];
    for (let i = 0; i < 11; i++) {
      const userId = await customer();
      const deposit = await payByCard(userId);
      await reserveRefund(db, refundAction(deposit.id, userId));
      await confirmBidManager(userId);
      activeBids.set(userId, 100_000);
      heldUsers.push(userId);
    }
    const userId = await customer();
    const deposit = await payByCard(userId);
    await reserveRefund(db, refundAction(deposit.id, userId));
    await confirmBidManager(userId);
    try {
      const run = await sendRefunds();
      expect(run.held).toHaveLength(11);
      expect(run.sent).toBe(1);
      expect(await depositRow(deposit.id)).toMatchObject({ status: "closed" });
    } finally {
      for (const id of heldUsers) activeBids.delete(id);
    }
    // Once their bids are gone the held ones go out, at most 10 a run.
    expect((await sendRefunds()).sent).toBe(10);
    expect((await sendRefunds()).sent).toBe(1);
  });

  it("a customer whose bids can't be read holds back only their own refund", async () => {
    const broken = await customer();
    const brokenDeposit = await payByCard(broken);
    await reserveRefund(db, refundAction(brokenDeposit.id, broken));
    await confirmBidManager(broken);
    const healthy = await customer();
    const healthyDeposit = await payByCard(healthy);
    await reserveRefund(db, refundAction(healthyDeposit.id, healthy));
    await confirmBidManager(healthy);
    unreadable.add(broken);
    try {
      const run = await sendRefunds();
      expect(run.sent).toBe(1);
      expect(run.failed).toEqual([
        { idempotencyKey: expect.any(String), error: "BidManager customer not found" },
      ]);
      expect(await depositRow(healthyDeposit.id)).toMatchObject({ status: "closed" });
      expect(await depositRow(brokenDeposit.id)).not.toMatchObject({ status: "closed" });
    } finally {
      unreadable.delete(broken);
    }
    expect((await sendRefunds()).sent).toBe(1);
  });

  it("reads the limit and the pending refunds together", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    await reserveRefund(db, { ...refundAction(deposit.id, userId), amountEurCents: 48_450 });
    expect(await limitAndPendingRefunds(db, userId)).toEqual({
      grantedUsdCents: STANDARD_USD,
      pendingRefundsUsdCents: 500_000,
    });
  });

  it("two refunds at once on one customer can't both pass the active-bids check", async () => {
    const userId = await customer();
    const first = await payByCard(userId);
    const second = await payByCard(userId);
    // Bids need one deposit's limit: either refund alone is fine, both together are not.
    const commitments = { unsettledWonCars: 0, activeBidsUsdCents: STANDARD_USD };
    const results = await Promise.allSettled([
      reserveRefund(db, { ...refundAction(first.id, userId), commitments }),
      reserveRefund(db, { ...refundAction(second.id, userId), commitments }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [refused] = results.filter((r) => r.status === "rejected");
    expect((refused as PromiseRejectedResult).reason).toMatchObject({
      code: "REFUND_BLOCKED_ACTIVE_BIDS",
    });
  });

  it("a manual payment is refunded by staff, only after BidManager confirms", async () => {
    const userId = await customer();
    const depositId = await recordManualPayment(db, {
      userId,
      limitUsdCents: STANDARD_USD,
      amountEurCents: STANDARD_EUR,
      reference: "cash",
      adminUserId: userId,
      idempotencyKey: randomUUID(),
    });
    const action = refundAction(depositId, userId);
    await reserveRefund(db, action);
    const record = () =>
      recordManualRefund(db, {
        idempotencyKey: action.idempotencyKey,
        reference: "SEPA LT12",
        adminUserId: userId,
      });
    await expectCode(record(), "REFUND_NOT_CONFIRMED");
    // The worker never sends a manual payment's money.
    await confirmBidManager(userId);
    expect((await sendRefunds()).sent).toBe(0);

    // Money already sent is always recorded, even if a win turned up since (the page warned).
    await db.insert(wonCars).values({
      invoiceExternalId: `inv_${randomUUID()}`,
      userId,
      provider: "IAAI",
      lotNumber: "11223344",
      bidUsdCents: 100_000,
    });

    await record();
    await expectCode(record(), "REFUND_NOT_PENDING");
    expect((await txRows(depositId)).filter((row) => row.kind === "refund")).toMatchObject([
      { origin: "manual", amountEurCents: STANDARD_EUR, reason: "SEPA LT12" },
    ]);
    expect(await depositRow(depositId)).toMatchObject({ status: "closed" });
    expect(await limitOf(userId)).toBe(0);
  });

  it("a forfeit can close the won car the customer walked away from", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const [car] = await db
      .insert(wonCars)
      .values({
        invoiceExternalId: `inv_${randomUUID()}`,
        userId,
        provider: "COPART",
        lotNumber: "12345678",
        bidUsdCents: 300_000,
      })
      .returning();
    const forfeit = {
      ...refundAction(deposit.id, userId),
      amountEurCents: 9_690,
      kind: "forfeit" as const,
      reason: "Walked away from lot 12345678",
      wonCarId: car!.id,
    };
    await deductDeposit(db, forfeit);
    expect((await db.select().from(wonCars).where(eq(wonCars.id, car!.id)))[0]).toMatchObject({
      status: "closed_forfeit",
      closeReason: "Walked away from lot 12345678",
    });
    await expectCode(
      deductDeposit(db, { ...forfeit, idempotencyKey: randomUUID() }),
      "WON_CAR_NOT_OPEN",
    );
  });

  it("a forfeit revokes its share of the limit once per idempotency key", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const forfeit = {
      depositId: deposit.id,
      kind: "forfeit" as const,
      amountEurCents: 9_690,
      reason: "Copart late payment fee",
      adminUserId: userId,
      idempotencyKey: randomUUID(),
    };
    await deductDeposit(db, forfeit);
    await deductDeposit(db, forfeit);

    expect(await limitOf(userId)).toBe(900_000);
    await expectCode(
      deductDeposit(db, {
        ...forfeit,
        amountEurCents: STANDARD_EUR - 9_690 + 1,
        idempotencyKey: randomUUID(),
      }),
      "AMOUNT_TOO_HIGH",
    );
    // The default amount is everything left; the deposit then closes.
    await deductDeposit(db, {
      ...forfeit,
      amountEurCents: undefined,
      idempotencyKey: randomUUID(),
    });
    expect(await depositRow(deposit.id)).toMatchObject({ status: "closed" });
    expect(await limitOf(userId)).toBe(0);
  });

  it("a new checkout replaces an unpaid one; if the old one is paid anyway it still grants", async () => {
    const userId = await customer();
    const first = await checkout(userId);
    const second = await checkout(userId);
    await send(); // the expiry event for the first session

    expect(await depositRow(first.id)).toMatchObject({ status: "canceled" });
    await send(fake.checkoutCompleted(first.stripeCheckoutSessionId!, first.id, true));
    expect(await depositRow(first.id)).toMatchObject({ status: "succeeded" });
    expect(await limitOf(userId)).toBe(STANDARD_USD);
    expect(
      (await brokerAlerts("payment_for_closed_checkout")).some(
        (n) => (n.payload as { depositId: number }).depositId === first.id,
      ),
    ).toBe(true);
    expect(await depositRow(second.id)).toMatchObject({ status: "pending" });
  });

  it("a manual payment grants its limit once, however often it is submitted", async () => {
    const userId = await customer();
    const payment = {
      userId,
      limitUsdCents: 2_000_000,
      amountEurCents: 193_800,
      reference: "SEPA 2026-12-14 RK",
      adminUserId: userId,
      idempotencyKey: randomUUID(),
    };
    const id = await recordManualPayment(db, payment);
    expect(await recordManualPayment(db, payment)).toBe(id);

    expect(await depositRow(id)).toMatchObject({
      status: "succeeded",
      paymentMethod: "manual",
      manualReference: "SEPA 2026-12-14 RK",
      ecbRate: null,
    });
    expect(await txRows(id)).toMatchObject([{ kind: "payment", origin: "manual" }]);
    expect(await limitOf(userId)).toBe(2_000_000);
    await expectCode(
      recordManualPayment(db, { ...payment, reference: " ", idempotencyKey: randomUUID() }),
      "INVALID_MANUAL_PAYMENT",
    );
  });

  it("a disputed card payment changes nothing here; support handles it by hand", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const dispute = {
      id: `evt_${randomUUID()}`,
      object: "event",
      type: "charge.dispute.created",
      data: {
        object: { id: `dp_${randomUUID()}`, payment_intent: fake.paymentIntentFor(deposit.id) },
      },
    } as unknown as Stripe.Event;
    await send(dispute);
    expect(await limitOf(userId)).toBe(STANDARD_USD);
    expect((await txRows(deposit.id)).map((t) => t.kind)).toEqual(["payment"]);
  });

  it("summarises the presets, prices and the customer's limit for the pages", async () => {
    const signedOut = await depositOffer(db, null);
    expect(signedOut.presets.map((p) => [p.code, p.quote?.amountEurCents])).toEqual([
      ["starter", 48_450],
      ["standard", STANDARD_EUR],
      ["pro", 242_250],
    ]);
    expect(signedOut).toMatchObject({
      ecb: { date: "2026-01-02", usdToEur: "0.950000" },
      terms: { percent: "10", fxMarginPercent: "2", minUsdCents: 200_000, maxUsdCents: 10_000_000 },
      currentLimitUsdCents: 0,
    });

    const userId = await customer();
    expect(await limitSummary(db, userId)).toMatchObject({
      limitUsdCents: 0,
      activeLotsCount: null,
      deposits: [],
      awaitingTransfer: null,
    });
    await checkout(userId); // abandoned, replaced by the next one: not listed
    const paid = await payByCard(userId, "standard");
    const summary = await limitSummary(db, userId);
    expect(summary).toMatchObject({ limitUsdCents: STANDARD_USD, activeLotsCount: 5 });
    expect(summary.deposits).toMatchObject([
      {
        id: paid.id,
        status: "succeeded",
        planName: "Standard",
        amountEurCents: STANDARD_EUR,
        remainingEurCents: STANDARD_EUR,
        appliedRate: "0.969000",
      },
    ]);
    expect((await depositOffer(db, userId)).currentLimitUsdCents).toBe(STANDARD_USD);
  });

  it("a bank transfer with no open transfer deposit alerts the broker", async () => {
    await send(fake.transferFunded({ customerId: "cus_nobody", amountEurCents: 50_000 }));
    expect(await brokerAlerts("unmatched_bank_transfer")).toHaveLength(1);
  });

  it("an event that fails keeps its error, is retried, and doesn't block later events", async () => {
    const orphan = fake.refundCreated({
      refundId: `re_${randomUUID()}`,
      paymentIntent: "pi_unknown",
      amountEurCents: 100,
    });
    await storeStripeEvent(db, orphan);
    const userId = await customer();
    const deposit = await checkout(userId);
    await storeStripeEvent(
      db,
      fake.checkoutCompleted(deposit.stripeCheckoutSessionId!, deposit.id, true),
    );

    const result = await processStripeEvents(db);
    expect(result.failed.map((f) => f.id)).toEqual([orphan.id]);
    expect(await limitOf(userId)).toBe(STANDARD_USD);
    const [row] = await db.select().from(stripeEvents).where(eq(stripeEvents.id, orphan.id));
    expect(row).toMatchObject({
      processedAt: null,
      error: expect.stringContaining("No deposit for payment"),
    });
    // Leave the inbox clean for later tests.
    await db.delete(stripeEvents).where(eq(stripeEvents.id, orphan.id));
  });
});
