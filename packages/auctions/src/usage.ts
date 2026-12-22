/**
 * How many paid provider requests the sync spends (plan §4.1), for the /admin "Data sync" page:
 * requests per day from `sync_runs`, and the provider's own quota count, which the worker saves
 * to Redis after each sync run.
 */
import type { Db } from "@bas/db";
import { syncRuns } from "@bas/db/schema";
import { and, eq, gte, ne, sql } from "drizzle-orm";
import { REFRESH_RESET } from "./sync.ts";
import type { ProviderQuota } from "./types.ts";

/** Redis key of the latest quota report: written by the worker, read by the web app. */
export const QUOTA_REDIS_KEY = "sync:provider-quota";

export interface SavedQuota extends ProviderQuota {
  provider: string;
  /** When the worker saved it (ISO time). */
  reportedAt: string;
}

export const SYNC_FEEDS = ["changes", "refresh", "results"] as const;
export type SyncFeed = (typeof SYNC_FEEDS)[number];

export interface UsageDay {
  /** YYYY-MM-DD in Vilnius. */
  date: string;
  requests: Record<SyncFeed, number>;
  total: number;
  runs: number;
  failedRuns: number;
}

/** Requests the sync spent on each of the last `days` days (Vilnius time), newest first. */
export async function syncUsageByDay(
  db: Db,
  { days = 30, now = new Date() }: { days?: number; now?: Date } = {},
): Promise<UsageDay[]> {
  const day = sql<string>`to_char(${syncRuns.startedAt} at time zone 'Europe/Vilnius', 'YYYY-MM-DD')`;
  // "refresh:copart:2026-12-09" and "refresh:iaai:undated" are both refresh runs.
  const feed = sql<string>`split_part(${syncRuns.feed}, ':', 1)`;
  const rows = await db
    .select({
      date: day,
      feed,
      requests: sql<number>`sum(${syncRuns.requestsUsed})`.mapWith(Number),
      runs: sql<number>`count(*)`.mapWith(Number),
      failed: sql<number>`count(*) filter (where ${syncRuns.status} = 'failed')`.mapWith(Number),
    })
    .from(syncRuns)
    .where(
      and(
        gte(syncRuns.startedAt, new Date(now.getTime() - days * 86_400_000)),
        ne(syncRuns.feed, REFRESH_RESET),
      ),
    )
    .groupBy(day, feed);

  const byDate = new Map<string, UsageDay>();
  for (const row of rows) {
    const entry = byDate.get(row.date) ?? {
      date: row.date,
      requests: { changes: 0, refresh: 0, results: 0 },
      total: 0,
      runs: 0,
      failedRuns: 0,
    };
    if ((SYNC_FEEDS as readonly string[]).includes(row.feed))
      entry.requests[row.feed as SyncFeed] += row.requests;
    entry.total += row.requests;
    entry.runs += row.runs;
    entry.failedRuns += row.failed;
    byDate.set(row.date, entry);
  }
  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export interface QuotaOutlook {
  /** Average requests on recent full days the sync ran; null before the first full day. */
  perDay: number | null;
  /** `perDay` over 30 days. */
  perMonth: number | null;
  /** The quota count expected when the period ends, at the current pace. */
  atPeriodEnd: number | null;
  /** Whether that stays within the plan's limit. */
  fits: boolean | null;
}

/**
 * The pace of the last `sample` full days (today is still running, so it is left out), and where
 * it takes the quota by the end of the billing period.
 */
export function quotaOutlook(
  days: UsageDay[],
  quota: SavedQuota | null,
  { now = new Date(), sample = 7, today }: { now?: Date; sample?: number; today: string },
): QuotaOutlook {
  const full = days.filter((d) => d.date < today && d.runs > 0).slice(0, sample);
  const perDay = full.length
    ? Math.round(full.reduce((sum, d) => sum + d.total, 0) / full.length)
    : null;
  const end = quota?.periodEnd ? new Date(quota.periodEnd) : null;
  const atPeriodEnd =
    perDay !== null && quota && end && !Number.isNaN(end.getTime())
      ? Math.round(quota.used + (perDay * Math.max(0, end.getTime() - now.getTime())) / 86_400_000)
      : null;
  return {
    perDay,
    perMonth: perDay === null ? null : perDay * 30,
    atPeriodEnd,
    fits: atPeriodEnd === null || !quota ? null : atPeriodEnd <= quota.limit,
  };
}

/** When the lot sync last finished without an error, or null if it never has (admin overview). */
export async function lastSuccessfulSync(db: Db): Promise<Date | null> {
  const [row] = await db
    .select({ at: sql<Date | null>`max(${syncRuns.finishedAt})` })
    .from(syncRuns)
    .where(eq(syncRuns.status, "succeeded"));
  return row?.at ? new Date(row.at) : null;
}
