/** The outbox at a glance, for the admin overview (plan §7.2 "Outbox failing"). */
import type { Db } from "@bas/db";
import { notifications } from "@bas/db/schema";
import { sql } from "drizzle-orm";

export interface OutboxHealth {
  /** Waiting to be sent, retries included. */
  queued: number;
  /** Gave up after every retry. */
  failed: number;
}

export async function outboxHealth(db: Db): Promise<OutboxHealth> {
  const [row] = await db
    .select({
      queued: sql<number>`count(*) filter (where ${notifications.status} in ('queued', 'sending'))::int`,
      failed: sql<number>`count(*) filter (where ${notifications.status} = 'failed')::int`,
    })
    .from(notifications);
  return { queued: row?.queued ?? 0, failed: row?.failed ?? 0 };
}
