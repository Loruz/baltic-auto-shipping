import { createDb, type Db } from "@bas/db";
import { syncRuns } from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REFRESH_RESET } from "./sync.ts";
import { quotaOutlook, syncUsageByDay, type SavedQuota, type UsageDay } from "./usage.ts";

const baseUrl = process.env.DATABASE_URL;

const day = (date: string, total: number, runs = 4): UsageDay => ({
  date,
  requests: { changes: total, refresh: 0, results: 0 },
  total,
  runs,
  failedRuns: 0,
});

describe("quotaOutlook", () => {
  const quota: SavedQuota = {
    provider: "apibara",
    used: 10_000,
    remaining: 20_000,
    limit: 30_000,
    periodEnd: "2026-12-20T00:00:00Z",
    reportedAt: "2026-12-10T00:00:00Z",
  };
  const now = new Date("2026-12-10T00:00:00Z");

  it("averages recent full days and leaves out today and idle days", () => {
    const days = [
      day("2026-12-10", 9_999),
      day("2026-12-09", 1_000),
      day("2026-12-08", 0, 0),
      day("2026-12-07", 3_000),
    ];
    // (1 000 + 3 000) / 2 = 2 000 a day; 10 days left → 10 000 + 20 000 = 30 000, just fits.
    expect(quotaOutlook(days, quota, { now, today: "2026-12-10" })).toEqual({
      perDay: 2_000,
      perMonth: 60_000,
      atPeriodEnd: 30_000,
      fits: true,
    });
    expect(quotaOutlook([day("2026-12-09", 2_100)], quota, { now, today: "2026-12-10" }).fits).toBe(
      false,
    );
  });

  it("has no pace before the first full day and no forecast without a quota report", () => {
    expect(
      quotaOutlook([day("2026-12-10", 500)], quota, { now, today: "2026-12-10" }).perDay,
    ).toBeNull();
    expect(quotaOutlook([day("2026-12-09", 500)], null, { now, today: "2026-12-10" })).toEqual({
      perDay: 500,
      perMonth: 15_000,
      atPeriodEnd: null,
      fits: null,
    });
  });
});

describe.skipIf(!baseUrl)("syncUsageByDay against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "usage_test");
    const created = createDb(scratch.url, { max: 2, onnotice: () => {} });
    db = created.db;
    close = async () => {
      await created.client.end();
      await scratch.drop();
    };
  });
  afterAll(() => close?.());

  it("adds requests per Vilnius day and feed, without the reset marker", async () => {
    const run = (
      feed: string,
      startedAt: string,
      requestsUsed: number,
      status: "succeeded" | "failed" = "succeeded",
    ) => ({
      provider: "apibara",
      feed,
      status,
      requestsUsed,
      startedAt: new Date(startedAt),
    });
    await db.insert(syncRuns).values([
      run("changes", "2026-12-09T08:00:00Z", 10),
      run("refresh:copart:2026-12-09", "2026-12-09T09:00:00Z", 6),
      run("refresh:iaai:undated", "2026-12-09T10:00:00Z", 6, "failed"),
      // 23:30 UTC on the 8th is already the 9th in Vilnius.
      run("results", "2026-12-08T23:30:00Z", 0),
      run(REFRESH_RESET, "2026-12-09T11:00:00Z", 0),
      run("changes", "2026-12-07T12:00:00Z", 3),
    ]);

    expect(await syncUsageByDay(db, { now: new Date("2026-12-09T12:00:00Z") })).toEqual([
      {
        date: "2026-12-09",
        requests: { changes: 10, refresh: 12, results: 0 },
        total: 22,
        runs: 4,
        failedRuns: 1,
      },
      {
        date: "2026-12-07",
        requests: { changes: 3, refresh: 0, results: 0 },
        total: 3,
        runs: 1,
        failedRuns: 0,
      },
    ]);
    expect(
      await syncUsageByDay(db, { days: 1, now: new Date("2026-12-09T12:00:00Z") }),
    ).toHaveLength(1);
  });
});
