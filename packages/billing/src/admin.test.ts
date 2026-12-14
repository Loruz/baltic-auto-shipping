/** /admin read models and preset editing against a real, freshly migrated Postgres (plan §5). */
import { createDb, type Db } from "@bas/db";
import { auditLog, deposits, plans } from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BillingError,
  FakePaymentProvider,
  activePresets,
  adminDepositDetail,
  adminDepositList,
  adminPresetList,
  createPreset,
  deductDeposit,
  fakeStripeEvents as fake,
  processStripeEvents,
  recordManualPayment,
  refundDeposit,
  savePreset,
  startCheckout,
  storeStripeEvent,
  type BillingErrorCode,
} from "./index.ts";
import { createCustomer, seedEcbRate } from "./test-support.ts";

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
    await seedEcbRate(db);
    adminId = await createCustomer(db);
  });

  afterAll(async () => {
    await close?.();
  });

  /** A paid card deposit for the Standard preset: $10,000 limit, €969.00. */
  async function paidDeposit(userId: string) {
    const { depositId } = await startCheckout(db, provider, {
      userId,
      planId: planIds.standard!,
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

  const presetTerms = {
    name: "Dealer",
    limitUsdCents: 5_000_000,
    activeLotsCountLimit: 20,
    sortOrder: 40,
    isActive: true,
  };

  it("edits a preset; past deposits keep the limit they were paid for", async () => {
    const userId = await createCustomer(db);
    const depositId = await paidDeposit(userId);
    const standard = (await adminPresetList(db)).find((p) => p.code === "standard")!;

    await savePreset(db, {
      ...standard,
      limitUsdCents: 1_200_000,
      activeLotsCountLimit: null,
      adminUserId: adminId,
    });
    expect((await activePresets(db)).find((p) => p.code === "standard")).toMatchObject({
      limitUsdCents: 1_200_000,
      activeLotsCountLimit: null,
    });
    expect((await adminDepositDetail(db, depositId))?.grantsLimitUsdCents).toBe(1_000_000);
    const audits = await db
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.action, "plan.update"), eq(auditLog.entityId, String(standard.planId))),
      );
    expect(audits).toHaveLength(1);

    // Saving the same values again writes no audit row.
    await savePreset(db, {
      ...standard,
      limitUsdCents: 1_200_000,
      activeLotsCountLimit: null,
      adminUserId: adminId,
    });
    expect(
      await db
        .select()
        .from(auditLog)
        .where(eq(auditLog.entityId, String(standard.planId))),
    ).toHaveLength(1);

    // Later tests buy the Standard preset at its default terms.
    await savePreset(db, { ...standard, adminUserId: adminId });
  });

  it("adds and hides presets; bad terms are refused", async () => {
    const id = await createPreset(db, { ...presetTerms, adminUserId: adminId });
    const second = await createPreset(db, { ...presetTerms, adminUserId: adminId });
    const codes = (await adminPresetList(db)).filter((p) => [id, second].includes(p.planId));
    expect(codes.map((p) => p.code).sort()).toEqual(["dealer", "dealer-2"]);
    expect((await activePresets(db)).some((p) => p.planId === id)).toBe(true);

    await savePreset(db, { ...presetTerms, planId: id, isActive: false, adminUserId: adminId });
    expect((await activePresets(db)).some((p) => p.planId === id)).toBe(false);

    await expectCode(
      createPreset(db, { ...presetTerms, limitUsdCents: 0, adminUserId: adminId }),
      "INVALID_PLAN_TERMS",
    );
    await expectCode(
      createPreset(db, { ...presetTerms, name: " ", adminUserId: adminId }),
      "INVALID_PLAN_TERMS",
    );
    await expectCode(
      savePreset(db, { ...presetTerms, planId: 999_999, adminUserId: adminId }),
      "PLAN_NOT_AVAILABLE",
    );
  });

  it("lists deposits and shows a deposit's price, history and held refunds", async () => {
    const userId = await createCustomer(db);
    const depositId = await paidDeposit(userId);

    const row = (await adminDepositList(db)).find((d) => d.id === depositId);
    expect(row).toMatchObject({
      planName: "Standard",
      grantsLimitUsdCents: 1_000_000,
      amountEurCents: 96_900,
      remainingEurCents: 96_900,
      needsAction: false,
    });

    await deductDeposit(db, {
      depositId,
      amountEurCents: 9_690,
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
        amountEurCents: 20_000,
        adminUserId: adminId,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toThrow("network down");

    const detail = await adminDepositDetail(db, depositId);
    expect(detail).toMatchObject({
      status: "succeeded",
      remainingEurCents: 96_900 - 9_690 - 20_000,
      depositUsdCents: 100_000,
      ecbRate: "0.950000",
      fxMarginPercent: "2.00",
      appliedRate: "0.969000",
      pendingRefunds: [{ amountEurCents: 20_000 }],
    });
    expect(detail?.transactions.map((t) => [t.kind, t.amountEurCents, t.reason])).toEqual([
      ["payment", 96_900, null],
      ["forfeit", 9_690, "Copart late-payment fee"],
    ]);
    expect(await adminDepositDetail(db, 999_999)).toBeNull();
  });

  it("shows a manual payment with its reference and no exchange rate", async () => {
    const userId = await createCustomer(db);
    const depositId = await recordManualPayment(db, {
      userId,
      limitUsdCents: 500_000,
      amountEurCents: 48_000,
      reference: "Cash receipt 0042",
      adminUserId: adminId,
      idempotencyKey: randomUUID(),
    });
    expect(await adminDepositDetail(db, depositId)).toMatchObject({
      planName: null,
      paymentMethod: "manual",
      manualReference: "Cash receipt 0042",
      ecbRate: null,
      remainingEurCents: 48_000,
    });
  });
});
