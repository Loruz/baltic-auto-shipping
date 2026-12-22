import {
  QUOTA_REDIS_KEY,
  createLotProvider,
  fixturesFirstSaleAt,
  type LotDataProvider,
  type SavedQuota,
} from "@bas/auctions";
import { FakePaymentProvider, StripePaymentProvider, storeStripeEvent } from "@bas/billing";
import { createBiddingProvider } from "@bas/bidmanager";
import { parseServerEnv } from "@bas/config/env";
import { createDb } from "@bas/db";
import { createEmailSender } from "@bas/notifications";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import pino from "pino";
import { processorFor } from "./processors.ts";
import { QUEUES, SCHEDULES, type QueueName } from "./queues.ts";

const env = parseServerEnv();
const log = pino({ level: env.APP_ENV === "development" ? "debug" : "info" });

// BullMQ workers need maxRetriesPerRequest: null on their blocking connection.
const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const queueNames = Object.keys(QUEUES) as QueueName[];

const queues = Object.fromEntries(
  queueNames.map((name) => [
    name,
    new Queue(name, {
      connection,
      defaultJobOptions: {
        // Keep recent diagnostics while bounding Redis storage per queue.
        removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
        removeOnFail: { age: 7 * 24 * 60 * 60, count: 1_000 },
      },
    }),
  ]),
) as Record<QueueName, Queue>;

for (const schedule of SCHEDULES) {
  await queues[schedule.queue].upsertJobScheduler(
    schedule.job,
    schedule.cron ? { pattern: schedule.cron, tz: schedule.tz } : { every: schedule.everyMs },
    { name: schedule.job },
  );
}

// A fresh database has no exchange rate until the first scheduled run; fetch one now.
await queues.maintenance.add("fx.fetch", {});

const database = createDb(env.DATABASE_URL);
// One provider per fixtures day, so the replayed catalogue rolls forward without a restart.
let lotProvider: { key: string; provider: LotDataProvider } | null = null;
function currentLotProvider(): LotDataProvider {
  const key = env.LOT_PROVIDER === "fixtures" ? fixturesFirstSaleAt().toISOString() : "apibara";
  if (lotProvider?.key !== key)
    lotProvider = {
      key,
      provider: createLotProvider(env.LOT_PROVIDER, {
        apibara: { apiKey: env.APIBARA_API_KEY, baseUrl: env.APIBARA_BASE_URL },
      }),
    };
  return lotProvider.provider;
}
/** The provider's own quota count, for the /admin "Data sync" page (none for fixtures). */
async function saveProviderQuota() {
  const provider = currentLotProvider();
  if (!provider.quota) return;
  const saved: SavedQuota = {
    ...provider.quota,
    provider: provider.name,
    reportedAt: new Date().toISOString(),
  };
  await connection.set(QUOTA_REDIS_KEY, JSON.stringify(saved));
}

const ctx = {
  log,
  db: database.db,
  heartbeatUrl: env.BETTERSTACK_HEARTBEAT_URL,
  lotProvider: currentLotProvider,
  refreshRequestsPerRun: env.SYNC_REFRESH_REQUESTS_PER_RUN,
  saveProviderQuota,
  // The worker only sends refunds. The fake's refunds emit the same events Stripe would; the
  // worker processes them as usual.
  paymentProvider:
    env.PAYMENT_PROVIDER === "stripe"
      ? new StripePaymentProvider({ secretKey: env.STRIPE_SECRET_KEY! })
      : new FakePaymentProvider({
          checkoutUrl: () => {
            throw new Error("The worker never starts a checkout");
          },
          emit: (event) => storeStripeEvent(database.db, event),
        }),
  outbox: {
    email: createEmailSender(env),
    siteUrl: env.BETTER_AUTH_URL,
  },
  biddingProvider: createBiddingProvider(env.BIDDING_PROVIDER, database.db, {
    apiKey: env.BIDMANAGER_API_KEY,
    baseUrl: env.BIDMANAGER_BASE_URL,
  }),
};
const workers = queueNames.map((name) => {
  const worker = new Worker(name, processorFor(name, ctx), {
    connection,
    concurrency: QUEUES[name].concurrency,
  });
  worker.on("failed", (job, err) => log.error({ queue: name, job: job?.name, err }, "job failed"));
  return worker;
});

log.info(
  { appEnv: env.APP_ENV, queues: queueNames, schedules: SCHEDULES.length },
  "worker started",
);

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info({ signal }, "worker shutting down");
  await Promise.all(workers.map((w) => w.close()));
  await Promise.all(Object.values(queues).map((q) => q.close()));
  await connection.quit();
  await database.client.end();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
