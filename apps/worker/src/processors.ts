import { processStripeEvents } from "@bas/billing";
import type { Db } from "@bas/db";
import type { Job } from "bullmq";
import type { Logger } from "pino";
import type { QueueName } from "./queues.ts";

export interface JobContext {
  log: Logger;
  db: Db;
  heartbeatUrl: string | undefined;
}

type Processor = (job: Job, ctx: JobContext) => Promise<void>;

const processors: Record<string, Processor> = {
  async heartbeat(_job, { log, heartbeatUrl }) {
    // Better Stack heartbeat (§7.2 "Worker down"); off locally when the URL is empty.
    if (heartbeatUrl) await fetch(heartbeatUrl, { method: "POST" });
    log.debug("heartbeat");
  },
  async "stripe.process"(_job, { log, db }) {
    // Plan §4.2: the webhook only stores events; this applies them, oldest first.
    const { processed, failed } = await processStripeEvents(db);
    if (processed > 0) log.info({ processed }, "stripe events processed");
    // Failed events keep their error in stripe_events and are retried on the next run.
    for (const event of failed)
      log.error({ eventId: event.id, error: event.error }, "stripe event failed");
  },
};

export function processorFor(queue: QueueName, ctx: JobContext) {
  return async (job: Job) => {
    const processor = processors[job.name];
    if (!processor) throw new Error(`No processor for job "${job.name}" on queue "${queue}"`);
    await processor(job, ctx);
  };
}

export const PROCESSOR_NAMES = Object.keys(processors);
