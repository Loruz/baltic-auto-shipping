/** KYC checks against a real, freshly migrated Postgres (plan §4.2 step 2). */
import { createDb, type Db } from "@bas/db";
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
    const created = createDb(scratch.url, { max: 2, onnotice: () => {} });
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
