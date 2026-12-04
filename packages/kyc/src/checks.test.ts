/** KYC checks against a real, freshly migrated Postgres (plan §4.2 step 2). */
import { createDb, type Db, type Tx } from "@bas/db";
import { customerProfiles, kycChecks } from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FAKE_KYC_SIGNATURE_HEADER,
  FakeKycProvider,
  KycAlreadyApprovedError,
  applyKycResult,
  kycSummary,
  signFakeKycWebhook,
  startKycCheck,
  type KycStatus,
} from "./index.ts";

const secret = "test-secret";
const provider = new FakeKycProvider({
  secret,
  sessionUrl: (id, back) => `http://localhost/dev/kyc/${id}?back=${encodeURIComponent(back)}`,
});

function webhook(sessionId: string, status: KycStatus, signWith = secret) {
  const body = JSON.stringify({ sessionId, status });
  const headers = new Headers({ [FAKE_KYC_SIGNATURE_HEADER]: signFakeKycWebhook(body, signWith) });
  return provider.parseWebhook(body, headers);
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("rejects a fake webhook with a wrong signature", async () => {
  await expect(webhook("fake_x", "approved", "other-secret")).rejects.toThrow("signature");
  await expect(webhook("fake_x", "approved")).resolves.toMatchObject({ status: "approved" });
});

const baseUrl = process.env.DATABASE_URL;

describe.skipIf(!baseUrl)("KYC checks against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "kyc_test");
    const created = createDb(scratch.url, { max: 4, onnotice: () => {} });
    db = created.db;
    close = async () => {
      await created.client.end();
      await scratch.drop();
    };
  });

  afterAll(async () => {
    await close?.();
  });

  async function customer() {
    const id = randomUUID();
    await db.execute(
      sql`insert into "user"(id, name, email) values (${id}, 'C', ${`${id}@demo.invalid`})`,
    );
    return id;
  }

  async function start(userId: string) {
    const url = await startKycCheck(db, provider, { userId, returnUrl: "http://localhost/back" });
    const sessionId = /\/dev\/kyc\/([^?]+)/.exec(url)![1]!;
    return sessionId;
  }

  async function approvedAt(userId: string) {
    const [row] = await db
      .select({ at: customerProfiles.kycApprovedAt })
      .from(customerProfiles)
      .where(eq(customerProfiles.userId, userId));
    return row?.at ?? null;
  }

  it("records the session, and approval verifies the customer", async () => {
    const userId = await customer();
    const sessionId = await start(userId);
    const [check] = await db
      .select()
      .from(kycChecks)
      .where(eq(kycChecks.providerSessionId, sessionId));
    expect(check).toMatchObject({ userId, provider: "fake", status: "created" });

    expect(await applyKycResult(db, "fake", await webhook(sessionId, "pending"))).toBe(true);
    expect(await approvedAt(userId)).toBeNull();
    await applyKycResult(db, "fake", await webhook(sessionId, "approved"));
    expect(await approvedAt(userId)).not.toBeNull();
    await expect(start(userId)).rejects.toBeInstanceOf(KycAlreadyApprovedError);
  });

  it("summarises the latest check for the account page", async () => {
    const userId = await customer();
    expect(await kycSummary(db, userId)).toEqual({ approvedAt: null, latest: null });
    const first = await start(userId);
    await applyKycResult(db, "fake", await webhook(first, "declined"));
    expect(await kycSummary(db, userId)).toMatchObject({
      approvedAt: null,
      latest: { status: "declined" },
    });
    const second = await start(userId);
    await applyKycResult(db, "fake", await webhook(second, "approved"));
    const summary = await kycSummary(db, userId);
    expect(summary.approvedAt).not.toBeNull();
    expect(summary.latest?.status).toBe("approved");
  });

  it("a late progress update never reopens a decided check", async () => {
    const userId = await customer();
    const sessionId = await start(userId);
    await applyKycResult(db, "fake", await webhook(sessionId, "approved"));
    await applyKycResult(db, "fake", await webhook(sessionId, "pending"));
    const [check] = await db
      .select()
      .from(kycChecks)
      .where(eq(kycChecks.providerSessionId, sessionId));
    expect(check?.status).toBe("approved");
    expect(await approvedAt(userId)).not.toBeNull();
  });

  it("only the latest check changes the customer's status", async () => {
    const userId = await customer();
    const older = await start(userId);
    const newer = await start(userId);
    await applyKycResult(db, "fake", await webhook(newer, "approved"));
    await applyKycResult(db, "fake", await webhook(older, "declined"));
    expect(await approvedAt(userId)).not.toBeNull();
  });

  it("rechecks approval after a slow provider starts a session", async () => {
    const userId = await customer();
    const older = await start(userId);
    const entered = deferred();
    const release = deferred();
    const slowProvider = {
      name: provider.name,
      parseWebhook: provider.parseWebhook.bind(provider),
      async startSession(id: string, back: string) {
        entered.resolve();
        await release.promise;
        return provider.startSession(id, back);
      },
    };
    const starting = startKycCheck(db, slowProvider, {
      userId,
      returnUrl: "http://localhost/back",
    }).catch((error: unknown) => error);
    await entered.promise;
    try {
      await applyKycResult(db, "fake", await webhook(older, "approved"));
    } finally {
      release.resolve();
    }
    expect(await starting).toBeInstanceOf(KycAlreadyApprovedError);
    const checks = await db.select().from(kycChecks).where(eq(kycChecks.userId, userId));
    expect(checks).toHaveLength(1);
    expect(await approvedAt(userId)).not.toBeNull();
  });

  it("serializes session insertion and result handling with customer approval", async () => {
    const userId = await customer();
    const older = await start(userId);
    const locked = deferred<Tx>();
    const release = deferred();
    const blocker = db.transaction(async (tx) => {
      await tx
        .select()
        .from(customerProfiles)
        .where(eq(customerProfiles.userId, userId))
        .for("update");
      locked.resolve(tx);
      await release.promise;
    });
    const tx = await locked.promise;
    const applying = applyKycResult(db, "fake", await webhook(older, "approved"));
    const starting = start(userId).catch((error: unknown) => error);
    try {
      // Observe both operations waiting in Postgres, without assuming JavaScript scheduling.
      await expect
        .poll(async () => {
          const [row] = await db.execute<{ waiting: number }>(sql`
            select count(*)::int as waiting from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'
              and query like '%"customer_profiles"%'
          `);
          return row!.waiting;
        })
        .toBe(2);
      await tx
        .update(customerProfiles)
        .set({ kycApprovedAt: new Date() })
        .where(eq(customerProfiles.userId, userId));
    } finally {
      release.resolve();
      await Promise.allSettled([blocker, applying, starting]);
    }
    expect(await applying).toBe(true);
    expect(await starting).toBeInstanceOf(KycAlreadyApprovedError);
    const checks = await db.select().from(kycChecks).where(eq(kycChecks.userId, userId));
    expect(checks).toHaveLength(1);
    expect(await approvedAt(userId)).not.toBeNull();
  });

  it("a declined latest check clears verification; unknown sessions are reported", async () => {
    const userId = await customer();
    const sessionId = await start(userId);
    await db
      .update(customerProfiles)
      .set({ kycApprovedAt: new Date() })
      .where(eq(customerProfiles.userId, userId));
    await applyKycResult(db, "fake", await webhook(sessionId, "declined"));
    expect(await approvedAt(userId)).toBeNull();
    expect(await applyKycResult(db, "fake", await webhook("fake_unknown", "approved"))).toBe(false);
  });
});
