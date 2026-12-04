/**
 * Deposits ↔ buying power against a real, freshly migrated Postgres (plan §4.2, §4.5, §7.1 M2).
 * Events go through the same inbox and processing as Stripe webhooks, via the fake provider.
 */
import { createDb, type Db } from "@bas/db";
import {
  auditLog,
  buyingPowerAccounts,
  buyingPowerEntries,
  depositTransactions,
  depositRefundRequests,
  deposits,
  notifications,
  plans,
  siteSettings,
  stripeEvents,
} from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { BROKER_RECIPIENT_SETTINGS } from "@bas/notifications";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  BillingError,
  billingSummary,
  plansFor,
  FakePaymentProvider,
  deductDeposit,
  fakeStripeEvents as fake,
  processStripeEvents,
  refundDeposit,
  remainingEurCents,
  requestRefund,
  startCheckout,
  storeStripeEvent,
  type BillingErrorCode,
} from "./index.ts";

const baseUrl = process.env.DATABASE_URL;

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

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
  });

  afterAll(async () => {
    await close?.();
  });

  /** A customer; the user_bootstrap trigger adds the profile and the buying-power account. */
  async function customer({ verified = true, kyc = true } = {}) {
    const id = randomUUID();
    await db.execute(
      sql`insert into "user"(id, name, email, email_verified) values (${id}, 'C', ${`${id}@demo.invalid`}, ${verified})`,
    );
    if (kyc) {
      await db.execute(
        sql`update customer_profiles set kyc_approved_at = now() where user_id = ${id}`,
      );
    }
    return id;
  }

  async function checkout(userId: string, plan = "basic") {
    const { depositId } = await startCheckout(db, provider, {
      userId,
      planId: planIds[plan]!,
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

  async function payByCard(userId: string, plan = "basic") {
    const deposit = await checkout(userId, plan);
    await send(fake.checkoutCompleted(deposit.stripeCheckoutSessionId!, deposit.id, true));
    return deposit;
  }

  const account = async (userId: string) =>
    (await db.select().from(buyingPowerAccounts).where(eq(buyingPowerAccounts.userId, userId)))[0]!;
  const depositRow = async (id: number) =>
    (await db.select().from(deposits).where(eq(deposits.id, id)))[0]!;
  const txRows = (depositId: number) =>
    db.select().from(depositTransactions).where(eq(depositTransactions.depositId, depositId));
  const grants = (userId: string) =>
    db
      .select()
      .from(buyingPowerEntries)
      .where(and(eq(buyingPowerEntries.userId, userId), eq(buyingPowerEntries.kind, "grant")));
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

  async function expectCode(promise: Promise<unknown>, code: BillingErrorCode) {
    await expect(promise).rejects.toSatisfy(
      (error) => error instanceof BillingError && error.code === code,
    );
  }

  it("refuses a plan without a verified email or an approved ID check", async () => {
    await expectCode(checkout(await customer({ verified: false })), "EMAIL_NOT_VERIFIED");
    await expectCode(checkout(await customer({ kyc: false })), "KYC_REQUIRED");
  });

  it("a card payment grants the plan's buying power and sets the plan", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);

    expect(deposit).toMatchObject({
      amountEurCents: 135_000,
      grantsBuyingPowerUsdCents: 1_000_000,
    });
    expect(await depositRow(deposit.id)).toMatchObject({
      status: "succeeded",
      stripePaymentIntentId: fake.paymentIntentFor(deposit.id),
    });
    expect(await account(userId)).toMatchObject({
      grantedUsdCents: 1_000_000,
      planVersionId: deposit.planVersionId,
    });
    expect(await txRows(deposit.id)).toMatchObject([{ kind: "payment", amountEurCents: 135_000 }]);
    const [message] = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.template, "customer.deposit_succeeded"),
        ),
      );
    expect(message?.recipient).toBe(`${userId}@demo.invalid`);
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
    expect((await account(userId)).grantedUsdCents).toBe(1_000_000);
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
    expect((await account(userId)).grantedUsdCents).toBe(0);
    await expectCode(checkout(userId, "pro"), "TRANSFER_PENDING");

    await send(fake.asyncPaymentSucceeded(sessionId, deposit.id));
    expect(await depositRow(deposit.id)).toMatchObject({ status: "succeeded" });
    expect((await account(userId)).grantedUsdCents).toBe(1_000_000);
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

  it("a refund from /admin plus its webhook leaves one refund row and revokes once", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const action = { depositId: deposit.id, adminUserId: userId, idempotencyKey: randomUUID() };

    await refundDeposit(db, provider, action);
    await refundDeposit(db, provider, action).catch(() => {}); // double click: nothing left
    await send(); // the fake provider's refund.created webhook

    const refunds = (await txRows(deposit.id)).filter((t) => t.kind === "refund");
    expect(refunds).toMatchObject([
      { origin: "platform", amountEurCents: 135_000, createdBy: userId },
    ]);
    expect(await depositRow(deposit.id)).toMatchObject({ status: "closed" });
    expect(await account(userId)).toMatchObject({ grantedUsdCents: 0, planVersionId: null });
    const audits = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, String(deposit.id)));
    expect(audits).toHaveLength(1);
  });

  it("a refund made in the Stripe dashboard revokes the matching buying power", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    await send(
      fake.refundCreated({
        refundId: `re_${randomUUID()}`,
        paymentIntent: fake.paymentIntentFor(deposit.id),
        amountEurCents: 13_500, // a tenth of €1,350 → $1,000
      }),
    );
    expect((await txRows(deposit.id)).find((t) => t.kind === "refund")?.origin).toBe(
      "stripe_dashboard",
    );
    expect((await account(userId)).grantedUsdCents).toBe(900_000);
    expect((await depositRow(deposit.id)).status).toBe("succeeded");
  });

  it("reserves a refund before the provider responds, blocking competing deductions", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const started = gate();
    const release = gate();
    const refund = provider.refund.bind(provider);
    const spy = vi.spyOn(provider, "refund").mockImplementation(async (...args) => {
      started.resolve();
      await release.promise;
      return refund(...args);
    });
    const action = { depositId: deposit.id, adminUserId: userId, idempotencyKey: randomUUID() };
    const pending = refundDeposit(db, provider, action);
    try {
      await started.promise;
      await expectCode(
        deductDeposit(db, {
          ...action,
          idempotencyKey: randomUUID(),
          kind: "forfeit",
          reason: "fee",
        }),
        "NOTHING_TO_REFUND",
      );
      await expectCode(
        refundDeposit(db, provider, { ...action, idempotencyKey: randomUUID() }),
        "NOTHING_TO_REFUND",
      );
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      release.resolve();
      await pending;
      spy.mockRestore();
    }
    await send();
    expect(await remainingEurCents(db, deposit.id)).toBe(0);
    expect((await txRows(deposit.id)).map((row) => row.kind).sort()).toEqual(["payment", "refund"]);
  });

  it("leaves only the unreserved portion available while a partial refund is in flight", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const started = gate();
    const release = gate();
    const refund = provider.refund.bind(provider);
    const spy = vi.spyOn(provider, "refund").mockImplementation(async (...args) => {
      started.resolve();
      await release.promise;
      return refund(...args);
    });
    const action = { depositId: deposit.id, adminUserId: userId, idempotencyKey: randomUUID() };
    const pending = refundDeposit(db, provider, { ...action, amountEurCents: 67_500 });
    try {
      await started.promise;
      await deductDeposit(db, {
        ...action,
        idempotencyKey: randomUUID(),
        kind: "apply_to_purchase",
        reason: "car payment",
      });
      expect(
        (await txRows(deposit.id)).find((row) => row.kind === "apply_to_purchase")?.amountEurCents,
      ).toBe(67_500);
    } finally {
      release.resolve();
      await pending;
      spy.mockRestore();
    }
    await send();
    expect(await remainingEurCents(db, deposit.id)).toBe(0);
    expect((await account(userId)).grantedUsdCents).toBe(0);
  });

  it("keeps an uncertain refund reserved and retries the original amount with the same key", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const action = { depositId: deposit.id, adminUserId: userId, idempotencyKey: randomUUID() };
    const spy = vi.spyOn(provider, "refund").mockRejectedValueOnce(new Error("provider timeout"));
    try {
      await expect(refundDeposit(db, provider, action)).rejects.toThrow("provider timeout");
      await expectCode(
        deductDeposit(db, {
          ...action,
          idempotencyKey: randomUUID(),
          kind: "forfeit",
          reason: "fee",
        }),
        "NOTHING_TO_REFUND",
      );
      await refundDeposit(db, provider, action);
      await refundDeposit(db, provider, action);
      expect(spy.mock.calls.map((call) => call.slice(1))).toEqual([
        [135_000, action.idempotencyKey],
        [135_000, action.idempotencyKey],
      ]);
    } finally {
      spy.mockRestore();
    }
    await send();
    const [request] = await db
      .select()
      .from(depositRefundRequests)
      .where(eq(depositRefundRequests.idempotencyKey, action.idempotencyKey));
    expect(request?.completedAt).not.toBeNull();
    expect((await txRows(deposit.id)).filter((row) => row.kind === "refund")).toHaveLength(1);
  });

  it("a webhook reconciles the reservation when the refund response is lost", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const action = {
      depositId: deposit.id,
      adminUserId: userId,
      idempotencyKey: randomUUID(),
      amountEurCents: 13_500,
    };
    const refund = provider.refund.bind(provider);
    const spy = vi.spyOn(provider, "refund").mockImplementationOnce(async (...args) => {
      await refund(...args);
      await send();
      throw new Error("response lost");
    });
    try {
      await expect(refundDeposit(db, provider, action)).rejects.toThrow("response lost");
      await refundDeposit(db, provider, action);
      expect(spy).toHaveBeenCalledTimes(1);
      await expect(refundDeposit(db, provider, { ...action, amountEurCents: 1 })).rejects.toThrow(
        "different request",
      );
    } finally {
      spy.mockRestore();
    }
    await deductDeposit(db, {
      ...action,
      amountEurCents: undefined,
      idempotencyKey: randomUUID(),
      kind: "forfeit",
      reason: "fee",
    });
    expect((await txRows(deposit.id)).find((row) => row.kind === "forfeit")?.amountEurCents).toBe(
      121_500,
    );
    expect(await remainingEurCents(db, deposit.id)).toBe(0);
  });

  it("refunds from /admin are blocked while a bid is active", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    await db.execute(sql`
      with v as (insert into vehicles(vin, make, model, year) values (null, 'Honda', 'Accord', 2003) returning id),
           l as (insert into lots(source, external_lot_id, vehicle_id, status, sale_at)
                 select 'copart', ${randomUUID()}, v.id, 'upcoming', now() + interval '2 days' from v returning id)
      insert into bids(user_id, lot_id, max_bid_usd_cents, lot_snapshot, terms_version, idempotency_key)
      select ${userId}, l.id, 500000, '{}', 'test', ${randomUUID()} from l`);

    await expectCode(
      refundDeposit(db, provider, {
        depositId: deposit.id,
        adminUserId: userId,
        idempotencyKey: randomUUID(),
      }),
      "REFUND_BLOCKED",
    );
  });

  it("a dispute revokes at once and a won dispute grants it back", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const disputeId = `dp_${randomUUID()}`;

    await send(
      fake.disputeCreated({
        disputeId,
        paymentIntent: fake.paymentIntentFor(deposit.id),
        amountEurCents: 135_000,
      }),
    );
    expect((await account(userId)).grantedUsdCents).toBe(0);
    expect(await depositRow(deposit.id)).toMatchObject({ status: "closed" });
    expect(await brokerAlerts("dispute_opened")).not.toHaveLength(0);

    await send(fake.disputeClosed({ disputeId, won: true }));
    expect(await account(userId)).toMatchObject({
      grantedUsdCents: 1_000_000,
      planVersionId: deposit.planVersionId,
    });
    expect(await depositRow(deposit.id)).toMatchObject({ status: "succeeded", closedAt: null });
    expect((await txRows(deposit.id)).map((t) => t.kind).sort()).toEqual([
      "dispute_opened",
      "dispute_won",
      "payment",
    ]);
  });

  it("a forfeit revokes its share of buying power once per idempotency key", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    const forfeit = {
      depositId: deposit.id,
      kind: "forfeit" as const,
      amountEurCents: 13_500,
      reason: "Copart late payment fee",
      adminUserId: userId,
      idempotencyKey: randomUUID(),
    };
    await deductDeposit(db, forfeit);
    await deductDeposit(db, forfeit);

    expect((await account(userId)).grantedUsdCents).toBe(900_000);
    await expectCode(
      deductDeposit(db, { ...forfeit, amountEurCents: 121_501, idempotencyKey: randomUUID() }),
      "AMOUNT_TOO_HIGH",
    );
    // The default amount is everything left; the deposit then closes.
    await deductDeposit(db, {
      ...forfeit,
      amountEurCents: undefined,
      idempotencyKey: randomUUID(),
    });
    expect(await depositRow(deposit.id)).toMatchObject({ status: "closed" });
    expect((await account(userId)).grantedUsdCents).toBe(0);
  });

  it("an upgrade charges the difference and grants the difference", async () => {
    const userId = await customer();
    const basic = await payByCard(userId, "basic");
    await expectCode(checkout(userId, "basic"), "ALREADY_ON_PLAN");

    const upgrade = await payByCard(userId, "pro");
    expect(upgrade).toMatchObject({
      amountEurCents: 450_000 - 135_000,
      grantsBuyingPowerUsdCents: 5_000_000 - 1_000_000,
      upgradesDepositId: basic.id,
    });
    expect(await account(userId)).toMatchObject({
      grantedUsdCents: 5_000_000,
      planVersionId: upgrade.planVersionId,
    });
    await expectCode(checkout(userId, "standard"), "NOT_AN_UPGRADE");
  });

  it("a new checkout replaces an unpaid one; if the old one is paid anyway it still grants", async () => {
    const userId = await customer();
    const first = await checkout(userId);
    const second = await checkout(userId);
    await send(); // the expiry event for the first session

    expect(await depositRow(first.id)).toMatchObject({ status: "canceled" });
    await send(fake.checkoutCompleted(first.stripeCheckoutSessionId!, first.id, true));
    expect(await depositRow(first.id)).toMatchObject({ status: "succeeded" });
    expect((await account(userId)).grantedUsdCents).toBe(1_000_000);
    expect(
      (await brokerAlerts("payment_for_closed_checkout")).some(
        (n) => (n.payload as { depositId: number }).depositId === first.id,
      ),
    ).toBe(true);
    expect(await depositRow(second.id)).toMatchObject({ status: "pending" });
  });

  it("a refund request flags paid deposits and tells the broker", async () => {
    const userId = await customer();
    const deposit = await payByCard(userId);
    expect(await requestRefund(db, userId)).toBe(1);
    expect(await requestRefund(db, userId)).toBe(0);
    expect((await depositRow(deposit.id)).refundRequestedAt).not.toBeNull();
    const [message] = await db
      .select()
      .from(notifications)
      .where(eq(notifications.template, "broker.refund_requested"));
    expect(message).toMatchObject({ channel: "email", recipient: "broker@demo.invalid" });
  });

  it("lists the open plans and summarises buying power and deposits for the account page", async () => {
    const userId = await customer();
    const other = await customer();
    const [custom] = await db
      .insert(plans)
      .values({
        code: `custom-${userId}`,
        name: "Dealer",
        isPublic: false,
        assignedUserId: userId,
        sortOrder: 40,
      })
      .returning();
    await db.execute(
      sql`insert into plan_versions(plan_id, version, deposit_eur_cents, buying_power_usd_cents, max_active_bids)
          values (${custom!.id}, 1, 900000, 10000000, 20)`,
    );
    expect((await plansFor(db, null)).map((p) => p.code)).toEqual(["basic", "standard", "pro"]);
    expect((await plansFor(db, other)).map((p) => p.code)).toEqual(["basic", "standard", "pro"]);
    const mine = await plansFor(db, userId);
    expect(mine.map((p) => p.code)).toEqual(["basic", "standard", "pro", `custom-${userId}`]);
    expect(mine[0]).toMatchObject({
      depositEurCents: 135_000,
      buyingPowerUsdCents: 1_000_000,
      maxActiveBids: 2,
      isCustom: false,
    });
    expect(mine[3]!.isCustom).toBe(true);

    expect(await billingSummary(db, userId)).toMatchObject({
      grantedUsdCents: 0,
      availableUsdCents: 0,
      plan: null,
      deposits: [],
    });
    await checkout(userId); // abandoned, replaced by the next one: not listed
    const paid = await payByCard(userId, "standard");
    const summary = await billingSummary(db, userId);
    expect(summary).toMatchObject({
      grantedUsdCents: 3_000_000,
      availableUsdCents: 3_000_000,
      plan: { name: "Standard", maxActiveBids: 5 },
    });
    expect(summary.deposits).toHaveLength(1);
    expect(summary.deposits[0]).toMatchObject({
      id: paid.id,
      status: "succeeded",
      planName: "Standard",
      isUpgrade: false,
      amountEurCents: 270_000,
      remainingEurCents: 270_000,
    });
  });

  it("a bank transfer with no open transfer deposit alerts the broker", async () => {
    await send(fake.transferFunded({ customerId: "cus_nobody", amountEurCents: 50_000 }));
    expect(await brokerAlerts("unmatched_bank_transfer")).toHaveLength(1);
  });

  it("an event that fails keeps its error, is retried, and doesn't block later events", async () => {
    const orphan = fake.disputeClosed({ disputeId: `dp_${randomUUID()}`, won: false });
    await storeStripeEvent(db, orphan);
    const userId = await customer();
    const deposit = await checkout(userId);
    await storeStripeEvent(
      db,
      fake.checkoutCompleted(deposit.stripeCheckoutSessionId!, deposit.id, true),
    );

    const result = await processStripeEvents(db);
    expect(result.failed.map((f) => f.id)).toEqual([orphan.id]);
    expect((await account(userId)).grantedUsdCents).toBe(1_000_000);
    const [row] = await db.select().from(stripeEvents).where(eq(stripeEvents.id, orphan.id));
    expect(row).toMatchObject({
      processedAt: null,
      error: expect.stringContaining("never opened"),
    });
    // Leave the inbox clean for later tests.
    await db.delete(stripeEvents).where(eq(stripeEvents.id, orphan.id));
  });
});
