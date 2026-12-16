/**
 * The `outbox.send` job (plan §4.8 "Outbox"): claims due rows, renders and sends them, and
 * schedules retries.
 */
import type { Db } from "@bas/db";
import { notifications, user } from "@bas/db/schema";
import { and, asc, eq, inArray, lt, lte, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import type { SendEmail } from "./email.ts";
import { RETRY_DELAYS_MS } from "./index.ts";
import { renderMessage } from "./templates.ts";

/** Rows claimed per run. */
export const OUTBOX_BATCH = 50;
/**
 * A row whose claim is this old belongs to a run that died, or to a single send that hung; it goes
 * back to the queue. Each row's claim is renewed just before it is sent, so a long batch is fine.
 */
export const STUCK_AFTER_MS = 10 * 60_000;

/**
 * The claim time, which is also the claim's owner token: a run changes a row only while
 * next_attempt_at still equals the time it claimed it at. Truncated to milliseconds so the value
 * read back into a JS Date compares equal.
 */
const CLAIM_TIME = sql`date_trunc('milliseconds', clock_timestamp())`;

export interface OutboxSenders {
  email: SendEmail;
  /** The site's public URL, for links in the messages. */
  siteUrl: string;
}

export interface OutboxRun {
  sent: number;
  /** Failed this time and queued again for later. */
  retried: number;
  /** Failed for the last time: status `failed` (the `alerts.check` job reports these). */
  failed: { id: number; template: string; error: string }[];
  /** Rows found stuck in `sending` and queued again. */
  unstuck: number;
}

export async function sendOutbox(
  db: Db,
  senders: OutboxSenders,
  { stuckAfterMs = STUCK_AFTER_MS } = {},
): Promise<OutboxRun> {
  const siteUrl = senders.siteUrl.replace(/\/+$/, "");
  // While a row is `sending`, next_attempt_at holds the time it was claimed (renewed per row below).
  const unstuck = await db
    .update(notifications)
    .set({ status: "queued" })
    .where(
      and(
        eq(notifications.status, "sending"),
        lt(
          notifications.nextAttemptAt,
          sql`clock_timestamp() - make_interval(secs => ${stuckAfterMs / 1000})`,
        ),
      ),
    )
    .returning({ id: notifications.id });

  // One statement, so two runs never claim the same row (SKIP LOCKED).
  const due = db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.status, "queued"), lte(notifications.nextAttemptAt, sql`now()`)))
    .orderBy(asc(notifications.nextAttemptAt), asc(notifications.id))
    .limit(OUTBOX_BATCH)
    .for("update", { skipLocked: true });
  const claimed = await db
    .update(notifications)
    .set({
      status: "sending",
      attempts: sql`${notifications.attempts} + 1`,
      nextAttemptAt: CLAIM_TIME,
    })
    .where(inArray(notifications.id, due))
    .returning();
  claimed.sort((a, b) => a.id - b.id);

  const userIds = [
    ...new Set(
      claimed
        .map((row) => (row.payload as { userId?: unknown } | null)?.userId)
        .filter((id): id is string => typeof id === "string"),
    ),
  ];
  const customers = new Map(
    userIds.length === 0
      ? []
      : (
          await db
            .select({ id: user.id, name: user.name, email: user.email })
            .from(user)
            .where(inArray(user.id, userIds))
        ).map((row) => [row.id, { name: row.name, email: row.email }]),
  );

  const run: OutboxRun = { sent: 0, retried: 0, failed: [], unstuck: unstuck.length };
  for (const row of claimed) {
    // Renew the claim just before sending, so a slow batch never looks stuck to another run. No row
    // back means another run took it over; leave it to that run.
    const [renewed] = await db
      .update(notifications)
      .set({ nextAttemptAt: CLAIM_TIME })
      .where(owned(row.id, row.nextAttemptAt))
      .returning({ claimedAt: notifications.nextAttemptAt });
    if (!renewed) continue;
    // Finishes the row only if this run still owns it; false when another run took it over.
    const finish = async (values: PgUpdateSetSource<typeof notifications>) =>
      (
        await db
          .update(notifications)
          .set(values)
          .where(owned(row.id, renewed.claimedAt))
          .returning({ id: notifications.id })
      ).length > 0;
    try {
      const userId = (row.payload as { userId?: unknown } | null)?.userId;
      const message = renderMessage(row.template, row.payload, {
        siteUrl,
        customer: typeof userId === "string" ? (customers.get(userId) ?? null) : null,
      });
      await senders.email({ to: row.recipient, subject: message.subject, text: message.text });
      if (await finish({ status: "sent", sentAt: sql`now()`, lastError: null })) run.sent++;
    } catch (error) {
      const lastError = error instanceof Error ? error.message : String(error);
      // Attempt n failed: wait RETRY_DELAYS_MS[n - 1]; after the last delay is used up, give up.
      const delay = RETRY_DELAYS_MS[row.attempts - 1];
      if (delay === undefined) {
        if (await finish({ status: "failed", lastError }))
          run.failed.push({ id: row.id, template: row.template, error: lastError });
      } else {
        const requeued = await finish({
          status: "queued",
          lastError,
          nextAttemptAt: sql`now() + make_interval(secs => ${delay / 1000})`,
        });
        if (requeued) run.retried++;
      }
    }
  }
  return run;
}

/** The row, still `sending` under the claim made at `claimedAt`. */
function owned(id: number, claimedAt: Date) {
  return and(
    eq(notifications.id, id),
    eq(notifications.status, "sending"),
    eq(notifications.nextAttemptAt, claimedAt),
  );
}
