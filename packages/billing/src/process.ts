/**
 * The `stripe.process` job (plan §4.2): processes new events before the least recently tried ones.
 * Each event runs in its own transaction; failed events keep their error and rotate for retry.
 */
import type { Db } from "@bas/db";
import { stripeEvents } from "@bas/db/schema";
import { and, asc, eq, isNull, notInArray, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { applyPaymentEvent } from "./deposits.ts";
import { toPaymentEvent } from "./stripe-events.ts";

export interface ProcessResult {
  processed: number;
  failed: { id: string; error: string }[];
}

export async function processStripeEvents(db: Db, { limit = 100 } = {}): Promise<ProcessResult> {
  const result: ProcessResult = { processed: 0, failed: [] };
  const attempted: string[] = [];

  while (attempted.length < limit) {
    const outcome = await db.transaction(async (tx) => {
      // SKIP LOCKED: two workers never take the same event.
      const [row] = await tx
        .select()
        .from(stripeEvents)
        .where(
          and(
            isNull(stripeEvents.processedAt),
            attempted.length > 0 ? notInArray(stripeEvents.id, attempted) : undefined,
          ),
        )
        .orderBy(
          sql`${stripeEvents.lastAttemptAt} asc nulls first`,
          asc(stripeEvents.receivedAt),
          asc(stripeEvents.id),
        )
        .limit(1)
        .for("update", { skipLocked: true });
      if (!row) return null;
      attempted.push(row.id);
      // Persist outside the savepoint so a full failed batch cannot block later events forever.
      await tx
        .update(stripeEvents)
        .set({ lastAttemptAt: sql`clock_timestamp()` })
        .where(eq(stripeEvents.id, row.id));

      try {
        // A savepoint, so a failed event rolls back its own changes but keeps its error.
        await tx.transaction(async (inner) => {
          const event = toPaymentEvent(row.payload as Stripe.Event);
          if (event) await applyPaymentEvent(inner, event);
        });
        await tx
          .update(stripeEvents)
          .set({ processedAt: sql`now()`, error: null })
          .where(eq(stripeEvents.id, row.id));
        return { id: row.id };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await tx.update(stripeEvents).set({ error: message }).where(eq(stripeEvents.id, row.id));
        return { id: row.id, error: message };
      }
    });
    if (!outcome) break;
    if (outcome.error === undefined) result.processed += 1;
    else result.failed.push({ id: outcome.id, error: outcome.error });
  }
  return result;
}
