/** KYC checks (plan §4.2 step 2). The latest check decides whether the customer is verified. */
import type { Db } from "@bas/db";
import { customerProfiles, kycChecks } from "@bas/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import type { KycProvider, KycStatus, KycWebhookResult } from "./index.ts";

/** Statuses after which the provider sends nothing more for this session. */
export const FINAL_KYC_STATUSES: readonly KycStatus[] = [
  "approved",
  "declined",
  "expired",
  "abandoned",
];

export class KycAlreadyApprovedError extends Error {
  constructor() {
    super("KYC_ALREADY_APPROVED");
    this.name = "KycAlreadyApprovedError";
  }
}

/** Opens a session at the provider and records it. Returns where to send the customer. */
export async function startKycCheck(
  db: Db,
  provider: KycProvider,
  input: { userId: string; returnUrl: string },
): Promise<string> {
  const [profile] = await db
    .select({ approvedAt: customerProfiles.kycApprovedAt })
    .from(customerProfiles)
    .where(eq(customerProfiles.userId, input.userId));
  if (profile?.approvedAt) throw new KycAlreadyApprovedError();

  // Keep provider latency outside the transaction, then recheck under the same lock as results.
  const session = await provider.startSession(input.userId, input.returnUrl);
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ approvedAt: customerProfiles.kycApprovedAt })
      .from(customerProfiles)
      .where(eq(customerProfiles.userId, input.userId))
      .for("update");
    if (current?.approvedAt) throw new KycAlreadyApprovedError();
    await tx.insert(kycChecks).values({
      userId: input.userId,
      provider: provider.name,
      providerSessionId: session.providerSessionId,
    });
  });
  return session.redirectUrl;
}

/**
 * Applies a verified webhook result. `approved` verifies the customer; `declined` or `expired`
 * clears it, but only when it is their latest check. Returns false for an unknown session.
 */
export async function applyKycResult(
  db: Db,
  provider: KycProvider["name"],
  result: KycWebhookResult,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const session = and(
      eq(kycChecks.provider, provider),
      eq(kycChecks.providerSessionId, result.providerSessionId),
    );
    const [owner] = await tx.select({ userId: kycChecks.userId }).from(kycChecks).where(session);
    if (!owner) return false;

    // Always lock the customer before a check, including when starting a newer session.
    // This keeps latest-check selection and the profile update in one serialized operation.
    await tx
      .select({ userId: customerProfiles.userId })
      .from(customerProfiles)
      .where(eq(customerProfiles.userId, owner.userId))
      .for("update");
    const [check] = await tx.select().from(kycChecks).where(session).for("update");
    if (!check) return false;
    // A late progress update never reopens a decided check.
    if (FINAL_KYC_STATUSES.includes(check.status)) return true;

    const final = FINAL_KYC_STATUSES.includes(result.status);
    await tx
      .update(kycChecks)
      .set({
        status: result.status,
        decisionReason: result.reason ?? null,
        decidedAt: final ? sql`now()` : null,
        updatedAt: sql`now()`,
      })
      .where(eq(kycChecks.id, check.id));

    const [latest] = await tx
      .select({ id: kycChecks.id })
      .from(kycChecks)
      .where(eq(kycChecks.userId, check.userId))
      .orderBy(desc(kycChecks.id))
      .limit(1);
    if (latest?.id !== check.id) return true;

    if (
      result.status === "approved" ||
      result.status === "declined" ||
      result.status === "expired"
    ) {
      await tx
        .update(customerProfiles)
        .set({
          kycApprovedAt: result.status === "approved" ? sql`now()` : null,
          updatedAt: sql`now()`,
        })
        .where(eq(customerProfiles.userId, check.userId));
    }
    return true;
  });
}

export interface KycSummary {
  /** Set while the latest check is approved; this is what the deposit checkout requires. */
  approvedAt: Date | null;
  /** The newest check, if any, so the account page can show "in progress" or "declined". */
  latest: { status: KycStatus; reason: string | null; createdAt: Date } | null;
}

export async function kycSummary(db: Db, userId: string): Promise<KycSummary> {
  const [profile] = await db
    .select({ approvedAt: customerProfiles.kycApprovedAt })
    .from(customerProfiles)
    .where(eq(customerProfiles.userId, userId));
  const [latest] = await db
    .select({
      status: kycChecks.status,
      reason: kycChecks.decisionReason,
      createdAt: kycChecks.createdAt,
    })
    .from(kycChecks)
    .where(eq(kycChecks.userId, userId))
    .orderBy(desc(kycChecks.id))
    .limit(1);
  return { approvedAt: profile?.approvedAt ?? null, latest: latest ?? null };
}
