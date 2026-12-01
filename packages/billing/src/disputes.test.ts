import { createDb, type Db } from "@bas/db";
import {
  buyingPowerAccounts,
  buyingPowerEntries,
  depositTransactions,
  deposits,
  planVersions,
  plans,
} from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyPaymentEvent, deductDeposit, remainingEurCents } from "./deposits.ts";
import { postEntry } from "./ledger.ts";

const baseUrl = process.env.DATABASE_URL;

function gate<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe.skipIf(!baseUrl)("dispute restoration against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;
  let planVersionId: number;

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "billing_disputes_test");
    const created = createDb(scratch.url, { onnotice: () => {} });
    db = created.db;
    close = async () => {
      await created.client.end();
      await scratch.drop();
    };
    const [version] = await db
      .select({ id: planVersions.id })
      .from(planVersions)
      .innerJoin(plans, eq(plans.id, planVersions.planId))
      .where(eq(plans.code, "basic"));
    planVersionId = version!.id;
  });

  afterAll(async () => {
    await close?.();
  });

  async function paidDeposit() {
    const userId = randomUUID();
    await db.execute(
      sql`insert into "user" (id, name, email) values (${userId}, 'Customer', ${`${userId}@demo.invalid`})`,
    );
    const [deposit] = await db
      .insert(deposits)
      .values({
        userId,
        planVersionId,
        amountEurCents: 135_000,
        grantsBuyingPowerUsdCents: 1_000_000,
      })
      .returning();
    const paymentObjectId = `pi_${randomUUID()}`;
    await db.transaction((tx) =>
      applyPaymentEvent(tx, {
        type: "deposit.paid",
        depositId: deposit!.id,
        paymentObjectId,
        method: "card",
      }),
    );
    return { ...deposit!, paymentObjectId };
  }

  it.each([
    { forfeitEurCents: 0, expectedUsdCents: 1_000_000 },
    { forfeitEurCents: 67_500, expectedUsdCents: 500_000 },
    { forfeitEurCents: 135_000, expectedUsdCents: 0 },
  ])(
    "restores only the dispute's actual revoke after a $forfeitEurCents-cent forfeit",
    async ({ forfeitEurCents, expectedUsdCents }) => {
      const deposit = await paidDeposit();
      if (forfeitEurCents > 0) {
        await deductDeposit(db, {
          depositId: deposit.id,
          amountEurCents: forfeitEurCents,
          kind: "forfeit",
          reason: "Auction penalty",
          adminUserId: deposit.userId,
          idempotencyKey: randomUUID(),
        });
      }
      const disputeObjectId = `dp_${randomUUID()}`;
      await db.transaction((tx) =>
        applyPaymentEvent(tx, {
          type: "dispute.opened",
          disputeObjectId,
          paymentObjectId: deposit.paymentObjectId,
          amountEurCents: deposit.amountEurCents,
        }),
      );
      const [before] = await db
        .select()
        .from(buyingPowerAccounts)
        .where(eq(buyingPowerAccounts.userId, deposit.userId));
      expect(before!.grantedUsdCents).toBe(0);

      // A replay of the closing event must not restore the buying power twice.
      for (let attempt = 0; attempt < 2; attempt++) {
        await db.transaction((tx) =>
          applyPaymentEvent(tx, { type: "dispute.closed", disputeObjectId, won: true }),
        );
      }
      const [after] = await db
        .select()
        .from(buyingPowerAccounts)
        .where(eq(buyingPowerAccounts.userId, deposit.userId));
      expect(after!.grantedUsdCents).toBe(expectedUsdCents);
      expect(after!.planVersionId).toBe(expectedUsdCents > 0 ? planVersionId : null);
      expect(await remainingEurCents(db, deposit.id)).toBe(135_000 - forfeitEurCents);
      const restorations = await db
        .select()
        .from(buyingPowerEntries)
        .where(
          and(
            eq(buyingPowerEntries.depositId, deposit.id),
            eq(buyingPowerEntries.reason, "dispute won"),
          ),
        );
      expect(restorations.map((entry) => entry.amountUsdCents)).toEqual(
        expectedUsdCents > 0 ? [expectedUsdCents] : [],
      );
      const closed = await db
        .select()
        .from(depositTransactions)
        .where(
          and(
            eq(depositTransactions.stripeObjectId, disputeObjectId),
            eq(depositTransactions.kind, "dispute_won"),
          ),
        );
      expect(closed).toHaveLength(1);
    },
  );

  it("reopens a won deposit even when the dispute revoked no buying power", async () => {
    const deposit = await paidDeposit();
    await db.transaction((tx) =>
      postEntry(tx, {
        userId: deposit.userId,
        kind: "adjust_down",
        amountUsdCents: 1_000_000,
        actorType: "admin",
        actorId: deposit.userId,
        reason: "Manual restriction",
      }),
    );
    const disputeObjectId = `dp_${randomUUID()}`;
    await db.transaction((tx) =>
      applyPaymentEvent(tx, {
        type: "dispute.opened",
        disputeObjectId,
        paymentObjectId: deposit.paymentObjectId,
        amountEurCents: deposit.amountEurCents,
      }),
    );
    await db.transaction((tx) =>
      applyPaymentEvent(tx, { type: "dispute.closed", disputeObjectId, won: true }),
    );
    const [row] = await db.select().from(deposits).where(eq(deposits.id, deposit.id));
    expect(row).toMatchObject({ status: "succeeded", closedAt: null });
    const [account] = await db
      .select()
      .from(buyingPowerAccounts)
      .where(eq(buyingPowerAccounts.userId, deposit.userId));
    expect(account).toMatchObject({ grantedUsdCents: 0, planVersionId });
  });

  it("keeps a concurrently paid plan when a won dispute has nothing to restore", async () => {
    const oldDeposit = await paidDeposit();
    await deductDeposit(db, {
      depositId: oldDeposit.id,
      kind: "forfeit",
      reason: "Auction penalty",
      adminUserId: oldDeposit.userId,
      idempotencyKey: randomUUID(),
    });
    const disputeObjectId = `dp_${randomUUID()}`;
    await db.transaction((tx) =>
      applyPaymentEvent(tx, {
        type: "dispute.opened",
        disputeObjectId,
        paymentObjectId: oldDeposit.paymentObjectId,
        amountEurCents: oldDeposit.amountEurCents,
      }),
    );
    const [newDeposit] = await db
      .insert(deposits)
      .values({
        userId: oldDeposit.userId,
        planVersionId,
        amountEurCents: 135_000,
        grantsBuyingPowerUsdCents: 1_000_000,
      })
      .returning();
    const paymentReady = gate();
    const commitPayment = gate();
    const disputeSession = gate<number>();
    const payment = db.transaction(async (tx) => {
      await applyPaymentEvent(tx, {
        type: "deposit.paid",
        depositId: newDeposit!.id,
        paymentObjectId: `pi_${randomUUID()}`,
        method: "card",
      });
      paymentReady.resolve();
      await commitPayment.promise;
    });
    await paymentReady.promise;
    const closing = db.transaction(async (tx) => {
      const [session] = await tx.execute(sql`select pg_backend_pid() as pid`);
      disputeSession.resolve(Number(session!.pid));
      await applyPaymentEvent(tx, { type: "dispute.closed", disputeObjectId, won: true });
    });
    try {
      const pid = await disputeSession.promise;
      // Wait until the closing transaction actually contends with the uncommitted payment.
      await expect
        .poll(async () => {
          const [state] = await db.execute(
            sql`select cardinality(pg_blocking_pids(${pid})) as blockers`,
          );
          return Number(state!.blockers);
        })
        .toBeGreaterThan(0);
    } finally {
      commitPayment.resolve();
      await Promise.all([payment, closing]);
    }
    const [account] = await db
      .select()
      .from(buyingPowerAccounts)
      .where(eq(buyingPowerAccounts.userId, oldDeposit.userId));
    expect(account).toMatchObject({ grantedUsdCents: 1_000_000, planVersionId });
  });
});
