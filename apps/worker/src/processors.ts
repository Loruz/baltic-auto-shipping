import { syncChanges, syncRefresh, syncResults, type LotDataProvider } from "@bas/auctions";
import {
  alertOverdueWonCars,
  freshCommitments,
  pollBids,
  pollInvoices,
  pushBiddingAccounts,
  type BiddingProvider,
} from "@bas/bidmanager";
import { processStripeEvents, sendConfirmedRefunds, type PaymentProvider } from "@bas/billing";
import type { Db } from "@bas/db";
import { sendOutbox, type OutboxSenders } from "@bas/notifications";
import { fetchEcbRate } from "@bas/pricing/server";
import type { Job } from "bullmq";
import type { Logger } from "pino";
import type { QueueName } from "./queues.ts";

export interface JobContext {
  log: Logger;
  db: Db;
  heartbeatUrl: string | undefined;
  /** LOT_PROVIDER (plan §4.1); may be rebuilt between runs (fixtures roll forward daily). */
  lotProvider: () => LotDataProvider;
  /** SYNC_REFRESH_REQUESTS_PER_RUN: the quota each `sync.refresh` run may spend. */
  refreshRequestsPerRun: number;
  /** Saves the provider's latest quota report where /admin can read it. */
  saveProviderQuota: () => Promise<void>;
  /** BIDDING_PROVIDER (plan §4.4). */
  biddingProvider: BiddingProvider;
  /** PAYMENT_PROVIDER, for refunds; null until the Stripe adapter exists. */
  paymentProvider: PaymentProvider | null;
  /** EMAIL_TRANSPORT, for the outbox (plan §4.8). */
  outbox: OutboxSenders;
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
  // Plan §4.1. Each run is recorded in sync_runs with its cursor and request count.
  async "sync.changes"(_job, { log, db, lotProvider }) {
    const run = await syncChanges(db, lotProvider());
    log.info(run, "sync.changes");
  },
  async "sync.refresh"(_job, { log, db, lotProvider, refreshRequestsPerRun }) {
    if (refreshRequestsPerRun === 0) return;
    const run = await syncRefresh(db, lotProvider(), { maxRequests: refreshRequestsPerRun });
    if (run.slices > 0) log.info(run, "sync.refresh");
  },
  // Plan §4.6: the landed-cost calculator converts USD with the latest ECB reference rate.
  async "fx.fetch"(_job, { log, db }) {
    const rate = await fetchEcbRate(db);
    log.info(rate, "fx.fetch");
  },
  // Plan §4.4: send changed customers' switch and limits; failures retry with backoff.
  async "bidmanager.push"(_job, { log, db, biddingProvider }) {
    const { pushed, failed } = await pushBiddingAccounts(db, biddingProvider);
    if (pushed > 0) log.info({ pushed }, "bidmanager.push");
    for (const failure of failed) log.error(failure, "bidmanager push failed");
  },
  async "refunds.send"(_job, { log, db, paymentProvider, biddingProvider }) {
    if (!paymentProvider) {
      log.warn("refunds.send skipped: no refund adapter for this PAYMENT_PROVIDER yet");
      return;
    }
    const { sent, held, failed } = await sendConfirmedRefunds(db, paymentProvider, {
      commitmentsFor: (userIds) => freshCommitments(db, biddingProvider, userIds),
    });
    if (sent > 0) log.info({ sent }, "refunds.send");
    // A held refund waits for its car to be settled or its auction to end; staff see why.
    for (const hold of held) log.warn(hold, "refund held");
    // Each failure keeps its reservation and is retried with the same key on the next run.
    for (const failure of failed) log.error(failure, "refund failed");
  },
  async "bidmanager.bids"(_job, { log, db, biddingProvider }) {
    const stored = await pollBids(db, biddingProvider);
    if (stored > 0) log.info({ stored }, "bidmanager.bids");
  },
  async "bidmanager.invoices"(_job, { log, db, biddingProvider }) {
    const result = await pollInvoices(db, biddingProvider);
    if (result.newWins + result.cancelled > 0) log.info(result, "bidmanager.invoices");
  },
  async "won_cars.overdue"(_job, { log, db }) {
    const alerted = await alertOverdueWonCars(db);
    if (alerted > 0) log.info({ alerted }, "won_cars.overdue");
  },
  async "outbox.send"(_job, { log, db, outbox }) {
    const run = await sendOutbox(db, outbox);
    if (run.sent + run.retried + run.unstuck > 0)
      log.info({ ...run, failed: run.failed.length }, "outbox.send");
    for (const failure of run.failed) log.error(failure, "notification failed for good");
  },
  async "sync.results"(_job, { log, db, lotProvider }) {
    const run = await syncResults(db, lotProvider());
    log.info(run, "sync.results");
  },
};

export function processorFor(queue: QueueName, ctx: JobContext) {
  return async (job: Job) => {
    const processor = processors[job.name];
    if (!processor) throw new Error(`No processor for job "${job.name}" on queue "${queue}"`);
    await processor(job, ctx);
    if (queue === "sync") await ctx.saveProviderQuota();
  };
}

export const PROCESSOR_NAMES = Object.keys(processors);
