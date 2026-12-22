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
import type { Locale } from "@bas/i18n";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fill } from "@/lib/fill";
import { adminI18n, type AdminMessages } from "@/server/admin-i18n";
import { getDb } from "@/server/db";
import { getEnv } from "@/server/env";
import { getRedis } from "@/server/redis";
import { requireAdmin } from "@/server/session";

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
  const [{ locale, t }, days, quota] = await Promise.all([
    adminI18n(),
    syncUsageByDay(getDb().db, { days: 30, now }),
    savedQuota(),
  ]);
  const outlook = quotaOutlook(days, quota, { now, today });
  const env = getEnv();
  const s = t.sync;
  const n = (count: number) => formatNumber(count, locale);

  return (
    <section className="flex flex-col gap-6">
      <div className="flex max-w-3xl flex-col gap-1.5">
        <h1 className="text-heading-l">{s.title}</h1>
        <p className="text-body text-ink-muted">
          {fill(env.LOT_PROVIDER === "apibara" ? s.introApibara : s.introFixtures, {
            count: env.SYNC_REFRESH_REQUESTS_PER_RUN,
          })}
        </p>
      </div>

      <QuotaSummary quota={quota} t={t} locale={locale} />
      {outlook.perDay !== null && (
        <Alert variant={outlook.fits === false ? "destructive" : "success"} className="max-w-3xl">
          <AlertDescription>
            {fill(s.pace, { perDay: n(outlook.perDay), perMonth: n(outlook.perMonth!) })}
            {quota && outlook.atPeriodEnd !== null && quota.periodEnd && (
              <>
                {" "}
                {fill(outlook.fits ? s.paceFits : s.paceOver, {
                  used: n(outlook.atPeriodEnd),
                  limit: n(quota.limit),
                  date: formatDate(new Date(quota.periodEnd), locale),
                  over: n(outlook.atPeriodEnd - quota.limit),
                })}
              </>
            )}
          </AlertDescription>
        </Alert>
      )}

      <UsageTable days={days} today={today} t={t} n={n} />
    </section>
  );
}

function QuotaSummary({
  quota,
  t,
  locale,
}: {
  quota: SavedQuota | null;
  t: AdminMessages;
  locale: Locale;
}) {
  const s = t.sync;
  const n = (count: number) => formatNumber(count, locale);
  if (!quota) return <p className="text-body text-ink-muted">{s.noQuota}</p>;
  return (
    <dl className="grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-3">
      <Figure
        label={s.used}
        value={fill(s.usedValue, { used: n(quota.used), limit: n(quota.limit) })}
      />
      <Figure label={s.left} value={n(quota.remaining)} />
      <Figure
        label={s.periodEnds}
        value={quota.periodEnd ? formatDate(new Date(quota.periodEnd), locale) : s.notReported}
      />
      <p className="text-body-s text-ink-muted sm:col-span-3">
        {fill(s.reported, {
          date: formatDateTime(new Date(quota.reportedAt), locale),
          reserve: n(QUOTA_RESERVE),
        })}
      </p>
    </dl>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface-raised p-4">
      <dt className="text-body-s text-ink-muted">{label}</dt>
      <dd className="bas-num m-0 text-heading-s">{value}</dd>
    </div>
  );
}

function UsageTable({
  days,
  today,
  t,
  n,
}: {
  days: UsageDay[];
  today: string;
  t: AdminMessages;
  n: (count: number) => string;
}) {
  const s = t.sync;
  if (days.length === 0) return <p className="text-body text-ink-muted">{s.noRuns}</p>;
  const cell = "px-4 text-right tabular-nums";
  return (
    <section className="overflow-hidden rounded-lg border border-line bg-surface-raised">
      <h2 className="border-b border-line px-5 py-4 text-heading-s">{s.tableTitle}</h2>
      <Table className="min-w-[640px]">
        <TableHeader>
          <TableRow className="bg-surface-sunken text-label text-ink-muted uppercase hover:bg-surface-sunken">
            <TableHead className="px-4">{s.colDay}</TableHead>
            <TableHead className="px-4 text-right">{s.colChanges}</TableHead>
            <TableHead className="px-4 text-right">{s.colRefresh}</TableHead>
            <TableHead className="px-4 text-right">{s.colResults}</TableHead>
            <TableHead className="px-4 text-right">{s.colTotal}</TableHead>
            <TableHead className="px-4 text-right">{s.colRuns}</TableHead>
            <TableHead className="px-4 text-right">{s.colFailed}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="text-body">
          {days.map((day) => (
            <TableRow key={day.date}>
              <TableCell className="px-4 py-2.5">
                {day.date}
                {day.date === today && <span className="text-ink-muted"> {s.today}</span>}
              </TableCell>
              <TableCell className={cell}>{n(day.requests.changes)}</TableCell>
              <TableCell className={cell}>{n(day.requests.refresh)}</TableCell>
              <TableCell className={cell}>{n(day.requests.results)}</TableCell>
              <TableCell className={`${cell} font-semibold`}>{n(day.total)}</TableCell>
              <TableCell className={cell}>{n(day.runs)}</TableCell>
              <TableCell className={cell}>{day.failedRuns ? n(day.failedRuns) : "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
