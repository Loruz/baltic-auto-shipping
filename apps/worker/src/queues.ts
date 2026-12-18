/**
 * Queues and job schedules (plan §4.8). Job names are the contract between producers (web, worker)
 * and processors; add a processor in ./processors when a milestone implements a job.
 */
export const QUEUES = {
  critical: { concurrency: 5 },
  bidmanager: { concurrency: 1 },
  sync: { concurrency: 1 },
  maintenance: { concurrency: 2 },
} as const;
export type QueueName = keyof typeof QUEUES;

export interface Schedule {
  queue: QueueName;
  job: string;
  everyMs?: number;
  /** Cron pattern, evaluated in `tz`. */
  cron?: string;
  tz?: string;
}

const MIN = 60_000;

/** Repeatable jobs; the rest are registered as milestones land. */
export const SCHEDULES: Schedule[] = [
  { queue: "maintenance", job: "heartbeat", everyMs: 1 * MIN },
  // The Stripe webhook also queues it at once; this run catches anything missed or failed.
  { queue: "critical", job: "stripe.process", everyMs: 1 * MIN },
  // Plan §4.1 (defaults; site_settings overrides come with the settings page).
  { queue: "sync", job: "sync.changes", everyMs: 15 * MIN },
  { queue: "sync", job: "sync.refresh", everyMs: 15 * MIN },
  { queue: "sync", job: "sync.results", everyMs: 15 * MIN },
  // The ECB publishes its reference rates around 16:00 CET on working days.
  { queue: "maintenance", job: "fx.fetch", cron: "30 16 * * 1-5", tz: "Europe/Berlin" },
  // Plan §4.4: changed customers go to BidManager within 30 s; results come back every 5 min.
  { queue: "critical", job: "bidmanager.push", everyMs: 30_000 },
  // Plan §4.6: a refund is sent once BidManager confirmed the lower limit.
  { queue: "critical", job: "refunds.send", everyMs: 30_000 },
  { queue: "bidmanager", job: "bidmanager.bids", everyMs: 5 * MIN },
  { queue: "bidmanager", job: "bidmanager.invoices", everyMs: 5 * MIN },
  // Plan §4.5: a won car's invoice past its due date alerts the broker once.
  { queue: "maintenance", job: "won_cars.overdue", everyMs: 15 * MIN },
  // Plan §4.8: queued emails go out within 10 s.
  { queue: "critical", job: "outbox.send", everyMs: 10_000 },
  // Next: sync.soon (1 min) for lots customers bid on that sell within 24 h.
  // M9: { queue: "maintenance", job: "alerts.check", everyMs: 5 * MIN }
];
