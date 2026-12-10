import {
  QUOTA_REDIS_KEY,
  QUOTA_RESERVE,
  quotaOutlook,
  syncUsageByDay,
  type SavedQuota,
  type UsageDay,
} from "@bas/auctions";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { formatDate, formatDateTime, formatNumber } from "@/lib/money";
import { getDb } from "@/server/db";
import { getEnv } from "@/server/env";
import { getRedis } from "@/server/redis";
import { requireAdmin } from "@/server/session";

const n = (count: number) => formatNumber(count, "en");

/** The worker's latest quota report; null before the first apibara run or if Redis is down. */
async function savedQuota(): Promise<SavedQuota | null> {
  try {
    const saved = await getRedis().get(QUOTA_REDIS_KEY);
    return saved ? (JSON.parse(saved) as SavedQuota) : null;
  } catch {
    return null;
  }
}

/** Plan §4.1: how many paid apibara requests the lot sync spends, against the plan's quota. */
export default async function AdminSyncPage() {
  await requireAdmin();
  const now = new Date();
  const today = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Vilnius" });
  const [days, quota] = await Promise.all([
    syncUsageByDay(getDb().db, { days: 30, now }),
    savedQuota(),
  ]);
  const outlook = quotaOutlook(days, quota, { now, today });
  const env = getEnv();

  return (
    <section className="max-w-5xl space-y-6">
      <div className="space-y-2">
        <h1 className="text-heading-l">Data sync</h1>
        <p className="text-ink-muted">
          The worker copies lots from {env.LOT_PROVIDER === "apibara" ? "apibara" : "the fixtures"}{" "}
          every 15 minutes: the change feed, a refresh of upcoming sale days (up to{" "}
          {env.SYNC_REFRESH_REQUESTS_PER_RUN} requests a run, set by{" "}
          <code>SYNC_REFRESH_REQUESTS_PER_RUN</code>) and sale results. Every apibara request counts
          against the paid plan.
        </p>
      </div>

      <QuotaSummary quota={quota} />
      {outlook.perDay !== null && (
        <Alert variant={outlook.fits === false ? "destructive" : "success"} className="max-w-3xl">
          <AlertDescription>
            Recent pace: {n(outlook.perDay)} requests a day, about {n(outlook.perMonth!)} a month.
            {quota && outlook.atPeriodEnd !== null && quota.periodEnd && (
              <>
                {" "}
                At this pace the plan will have used {n(outlook.atPeriodEnd)} of {n(quota.limit)} by{" "}
                {formatDate(new Date(quota.periodEnd), "en")}
                {outlook.fits
                  ? ", which fits."
                  : `: ${n(outlook.atPeriodEnd - quota.limit)} over. Lower the refresh setting or move to a bigger plan.`}
              </>
            )}
          </AlertDescription>
        </Alert>
      )}

      <UsageTable days={days} today={today} />
    </section>
  );
}

function QuotaSummary({ quota }: { quota: SavedQuota | null }) {
  if (!quota)
    return (
      <p className="text-ink-muted">
        No quota report yet. The worker saves apibara&apos;s own count after each sync run; with the
        fixtures there is none.
      </p>
    );
  return (
    <dl className="grid max-w-3xl gap-4 sm:grid-cols-3">
      <Figure label="Used this period" value={`${n(quota.used)} of ${n(quota.limit)}`} />
      <Figure label="Left" value={n(quota.remaining)} />
      <Figure
        label="Period ends"
        value={quota.periodEnd ? formatDate(new Date(quota.periodEnd), "en") : "Not reported"}
      />
      <p className="text-body-s text-ink-muted sm:col-span-3">
        Reported by apibara on {formatDateTime(new Date(quota.reportedAt), "en")}. The sync stops on
        its own when {n(QUOTA_RESERVE)} requests are left.
      </p>
    </dl>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-line bg-surface-raised p-4">
      <dt className="text-body-s text-ink-muted">{label}</dt>
      <dd className="bas-num m-0 text-heading-s">{value}</dd>
    </div>
  );
}

function UsageTable({ days, today }: { days: UsageDay[]; today: string }) {
  if (days.length === 0) return <p className="text-ink-muted">No sync runs in the last 30 days.</p>;
  const cell = "py-2 text-right bas-num";
  return (
    <table className="w-full max-w-3xl text-left">
      <caption className="mb-2 text-left text-heading-s">Requests per day (Vilnius time)</caption>
      <thead className="text-body-s text-ink-muted">
        <tr>
          <th className="py-2">Day</th>
          <th className="text-right">Change feed</th>
          <th className="text-right">Refresh</th>
          <th className="text-right">Results</th>
          <th className="text-right">Total</th>
          <th className="text-right">Runs</th>
          <th className="text-right">Failed</th>
        </tr>
      </thead>
      <tbody>
        {days.map((day) => (
          <tr key={day.date} className="border-t border-line">
            <td className="py-2">
              {day.date}
              {day.date === today && <span className="text-ink-muted"> (today, so far)</span>}
            </td>
            <td className={cell}>{n(day.requests.changes)}</td>
            <td className={cell}>{n(day.requests.refresh)}</td>
            <td className={cell}>{n(day.requests.results)}</td>
            <td className={`${cell} font-semibold`}>{n(day.total)}</td>
            <td className={cell}>{n(day.runs)}</td>
            <td className={cell}>{day.failedRuns ? n(day.failedRuns) : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
