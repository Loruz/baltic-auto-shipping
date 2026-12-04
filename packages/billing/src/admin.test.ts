/** /admin read models and plan editing against a real, freshly migrated Postgres (plan §5). */
import { createDb, type Db } from "@bas/db";
import { auditLog, deposits, planVersions, plans } from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BillingError,
  FakePaymentProvider,
  adminDepositDetail,
  adminDepositList,
  adminPlanList,
  createPlan,
  deductDeposit,
  fakeStripeEvents as fake,
  plansFor,
  processStripeEvents,
  refundDeposit,
  requestRefund,
  savePlan,
  startCheckout,
  storeStripeEvent,
  type BillingErrorCode,
} from "./index.ts";

const baseUrl = process.env.DATABASE_URL;

describe.skipIf(!baseUrl)("admin billing against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;
  let provider: FakePaymentProvider;
  let adminId: string;
  const planIds: Record<string, number> = {};

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "billing_admin_test");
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
    adminId = await person();
  });

  afterAll(async () => {
    await close?.();
  });

  async function person(email = `${randomUUID()}@demo.invalid`) {
    const id = randomUUID();
    await db.execute(
      sql`insert into "user"(id, name, email, email_verified) values (${id}, 'C', ${email}, true)`,
    );
    await db.execute(
      sql`update customer_profiles set kyc_approved_at = now() where user_id = ${id}`,
    );
    return id;
  }

  async function paidDeposit(userId: string, plan = "basic") {
    const { depositId } = await startCheckout(db, provider, {
      userId,
      planId: planIds[plan]!,
      successUrl: "http://localhost/ok",
      cancelUrl: "http://localhost/cancel",
    });
    const [deposit] = await db.select().from(deposits).where(eq(deposits.id, depositId));
    await storeStripeEvent(
      db,
      fake.checkoutCompleted(deposit!.stripeCheckoutSessionId!, depositId, true),
    );
    expect((await processStripeEvents(db)).failed).toEqual([]);
    return depositId;
  }

  async function expectCode(promise: Promise<unknown>, code: BillingErrorCode) {
    await expect(promise).rejects.toSatisfy(
      (error) => error instanceof BillingError && error.code === code,
    );
  }

  const basicNow = async () => (await adminPlanList(db)).find((p) => p.code === "basic")!;

  it("new plan terms start a new version; paid deposits keep the old one", async () => {
    const before = await basicNow();
    const depositId = await paidDeposit(await person());
    const [{ planVersionId: paidUnder } = { planVersionId: 0 }] = await db
      .select({ planVersionId: deposits.planVersionId })
      .from(deposits)
      .where(eq(deposits.id, depositId));

    const version = await savePlan(db, {
      planId: before.planId,
      name: before.name,
      sortOrder: before.sortOrder,
      isActive: true,
      depositEurCents: 150_000,
      buyingPowerUsdCents: 1_200_000,
      maxActiveBids: 3,
      maxBidPerLotUsdCents: null,
      adminUserId: adminId,
    });

    expect(version).toBe(before.version + 1);
    expect(await basicNow()).toMatchObject({ version, depositEurCents: 150_000, maxActiveBids: 3 });
    const offer = (await plansFor(db, null)).find((p) => p.code === "basic");
    expect(offer).toMatchObject({ depositEurCents: 150_000, buyingPowerUsdCents: 1_200_000 });
    const [old] = await db.select().from(planVersions).where(eq(planVersions.id, paidUnder));
    expect(old?.effectiveTo).not.toBeNull();
    const [audit] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "plan.update"), eq(auditLog.entityId, String(before.planId))));
    expect(audit?.before).toMatchObject({ depositEurCents: before.depositEurCents });
    expect(audit?.after).toMatchObject({ depositEurCents: 150_000, version });
  });

  it("renaming or hiding a plan keeps its version; bad terms are refused", async () => {
    const pro = (await adminPlanList(db)).find((p) => p.code === "pro")!;
    const save = (changes: Partial<Parameters<typeof savePlan>[1]>) =>
      savePlan(db, { ...pro, isActive: true, adminUserId: adminId, ...changes });

    expect(await save({ name: "Pro dealer", isActive: false })).toBe(pro.version);
    expect((await plansFor(db, null)).some((p) => p.code === "pro")).toBe(false);
    expect((await adminPlanList(db)).find((p) => p.code === "pro")).toMatchObject({
      name: "Pro dealer",
      isActive: false,
    });
    await expectCode(save({ maxActiveBids: 0 }), "INVALID_PLAN_TERMS");
    await expectCode(save({ name: "  " }), "INVALID_PLAN_TERMS");
    await save({ name: pro.name, isActive: true });
  });

  it("a custom plan is offered only to its customer", async () => {
    const dealerEmail = `Dealer-${randomUUID()}@demo.invalid`;
    const dealer = await person(dealerEmail.toLowerCase());
    const terms = {
      name: "Dealer",
      sortOrder: 50,
      depositEurCents: 900_000,
      buyingPowerUsdCents: 10_000_000,
      maxActiveBids: 25,
      maxBidPerLotUsdCents: 3_000_000,
      adminUserId: adminId,
    };
    const planId = await createPlan(db, { ...terms, assignedUserEmail: dealerEmail });
    const second = await createPlan(db, { ...terms, assignedUserEmail: dealerEmail });

    const codes = (await adminPlanList(db))
      .filter((p) => [planId, second].includes(p.planId))
      .map((p) => p.code);
    expect(codes.sort()).toEqual(["custom-dealer", "custom-dealer-2"]);
    expect((await plansFor(db, dealer)).find((p) => p.planId === planId)).toMatchObject({
      isCustom: true,
      maxBidPerLotUsdCents: 3_000_000,
    });
    expect((await plansFor(db, await person())).some((p) => p.planId === planId)).toBe(false);
    await expectCode(
      createPlan(db, { ...terms, assignedUserEmail: "nobody@demo.invalid" }),
      "CUSTOMER_NOT_FOUND",
    );
  });

  it("lists deposits needing action and shows a deposit's history", async () => {
    const userId = await person();
    const depositId = await paidDeposit(userId, "standard");
    await requestRefund(db, userId);

    const row = (await adminDepositList(db)).find((d) => d.id === depositId);
    expect(row).toMatchObject({ needsAction: true, remainingEurCents: 270_000 });

    await deductDeposit(db, {
      depositId,
      amountEurCents: 13_500,
      kind: "forfeit",
      reason: "Copart late-payment fee",
      adminUserId: adminId,
      idempotencyKey: randomUUID(),
    });
    // A refund whose provider call fails keeps its reservation; that money is held back.
    const failing = new FakePaymentProvider({
      checkoutUrl: () => "",
      emit: async () => {
        throw new Error("network down");
      },
    });
    await expect(
      refundDeposit(db, failing, {
        depositId,
        amountEurCents: 21_500,
        adminUserId: adminId,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toThrow("network down");

    const detail = await adminDepositDetail(db, depositId);
    expect(detail).toMatchObject({
      status: "succeeded",
      remainingEurCents: 235_000,
      refundBlocked: false,
      pendingRefunds: [{ amountEurCents: 21_500 }],
    });
    expect(detail?.transactions.map((t) => [t.kind, t.amountEurCents, t.reason])).toEqual([
      ["payment", 270_000, null],
      ["forfeit", 13_500, "Copart late-payment fee"],
    ]);
    expect(await adminDepositDetail(db, 999_999)).toBeNull();
  });
});
