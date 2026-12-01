import { createDb, type Db } from "@bas/db";
import {
  buyingPowerAccounts,
  depositTransactions,
  deposits,
  plans,
  stripeEvents,
} from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  FakePaymentProvider,
  fakeStripeEvents as fake,
  processStripeEvents,
  startCheckout,
  storeStripeEvent,
} from "./index.ts";

const baseUrl = process.env.DATABASE_URL;

describe.skipIf(!baseUrl)("Stripe inbox retry fairness against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;
  let provider: FakePaymentProvider;
  let planId: number;

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "billing_process_test");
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
    const [plan] = await db.select().from(plans).where(eq(plans.code, "basic"));
    planId = plan!.id;
  });

  afterAll(async () => close?.());
  beforeEach(async () => {
    await db.delete(stripeEvents);
  });

  async function pendingPayment() {
    const userId = randomUUID();
    await db.execute(
      sql`insert into "user"(id, name, email, email_verified) values (${userId}, 'C', ${`${userId}@demo.invalid`}, true)`,
    );
    await db.execute(
      sql`update customer_profiles set kyc_approved_at = now() where user_id = ${userId}`,
    );
    const { depositId } = await startCheckout(db, provider, {
      userId,
      planId,
      successUrl: "http://localhost/ok",
      cancelUrl: "http://localhost/cancel",
    });
    const [deposit] = await db.select().from(deposits).where(eq(deposits.id, depositId));
    return {
      userId,
      depositId,
      event: fake.checkoutCompleted(deposit!.stripeCheckoutSessionId!, depositId, true),
    };
  }

  it("processes a later payment after a full batch of permanently failing events", async () => {
    const payment = await pendingPayment();
    for (let i = 0; i < 100; i++) {
      await storeStripeEvent(db, fake.disputeClosed({ disputeId: `dp_missing_${i}`, won: false }));
    }
    await storeStripeEvent(db, payment.event);

    const first = await processStripeEvents(db);
    expect(first.processed).toBe(0);
    expect(first.failed).toHaveLength(100);

    const second = await processStripeEvents(db);
    expect(second.processed).toBe(1);
    expect(second.failed).toHaveLength(99);
    const [account] = await db
      .select()
      .from(buyingPowerAccounts)
      .where(eq(buyingPowerAccounts.userId, payment.userId));
    expect(account!.grantedUsdCents).toBe(1_000_000);
  });

  it("retries an earlier refund after a later payment unblocks it across bounded runs", async () => {
    const payment = await pendingPayment();
    const refund = fake.refundCreated({
      refundId: `re_${randomUUID()}`,
      paymentIntent: fake.paymentIntentFor(payment.depositId),
      amountEurCents: 13_500,
    });
    await storeStripeEvent(db, refund);
    await storeStripeEvent(db, payment.event);

    const first = await processStripeEvents(db, { limit: 1 });
    expect(first.processed).toBe(0);
    expect(first.failed.map((event) => event.id)).toEqual([refund.id]);
    expect(await processStripeEvents(db, { limit: 1 })).toEqual({ processed: 1, failed: [] });
    expect(await processStripeEvents(db, { limit: 1 })).toEqual({ processed: 1, failed: [] });

    const [row] = await db.select().from(stripeEvents).where(eq(stripeEvents.id, refund.id));
    expect(row!.processedAt).toBeInstanceOf(Date);
    expect(row!.error).toBeNull();
    const refunds = await db
      .select()
      .from(depositTransactions)
      .where(
        and(
          eq(depositTransactions.depositId, payment.depositId),
          eq(depositTransactions.kind, "refund"),
        ),
      );
    expect(refunds).toHaveLength(1);
    const [account] = await db
      .select()
      .from(buyingPowerAccounts)
      .where(eq(buyingPowerAccounts.userId, payment.userId));
    expect(account!.grantedUsdCents).toBe(900_000);
  });
});
