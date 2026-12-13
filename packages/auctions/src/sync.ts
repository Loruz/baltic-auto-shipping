/**
 * Provider lots → Postgres (plan §4.1). Sync writes provider data only: never
 * export_status_override, hidden_at, reviewed_at or any bid table. It never removes a lot unless
 * the provider says so explicitly, and every write is safe to repeat.
 */
import type { Db, Tx } from "@bas/db";
import { lotRaw, lotSales, lots, syncRuns, vehicles, yards } from "@bas/db/schema";
import {
  and,
  desc,
  eq,
  getTableName,
  gte,
  inArray,
  isNotNull,
  like,
  sql,
  type SQL,
} from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type {
  AuctionSource,
  LotDataProvider,
  LotSlice,
  ProviderLot,
  ProviderLotRef,
  ProviderSaleResult,
} from "./types.ts";

/** Statuses a removal or a sale result may still change; a finished lot keeps its result. */
const OPEN_STATUSES = ["upcoming", "live", "unknown"] as const;

/** `coalesce(excluded.col, table.col)`: a missing provider value never wipes a known one. */
const keep = (column: PgColumn): SQL =>
  sql.raw(`coalesce(excluded."${column.name}", "${getTableName(column.table)}"."${column.name}")`);

/* ───────────────────────────── Writes ───────────────────────────── */

async function upsertYard(tx: Tx, source: AuctionSource, lot: ProviderLot): Promise<number | null> {
  const y = lot.yard;
  if (!y) return null;
  const [row] = await tx
    .insert(yards)
    .values({
      source,
      externalCode: y.externalCode,
      name: y.name,
      city: y.city,
      state: y.state,
      zip: y.zip,
      lat: y.lat?.toString(),
      lon: y.lon?.toString(),
    })
    .onConflictDoUpdate({
      target: [yards.source, yards.externalCode],
      set: {
        name: sql`excluded.name`,
        city: keep(yards.city),
        state: keep(yards.state),
        zip: keep(yards.zip),
        lat: keep(yards.lat),
        lon: keep(yards.lon),
      },
    })
    .returning({ id: yards.id });
  return row!.id;
}

/**
 * §4.1 "Matching a lot to a vehicle": a valid VIN finds or creates the vehicle by VIN (a changed
 * VIN re-points the lot and keeps the old vehicle). Without one, a known lot keeps its vehicle and
 * a new lot gets a vehicle of its own.
 */
async function vehicleFor(
  tx: Tx,
  lot: ProviderLot,
  knownVehicleId: number | null,
): Promise<number> {
  const v = lot.vehicle;
  const values = {
    vin: v.vin,
    year: v.year,
    make: v.make,
    model: v.model,
    trim: v.trim,
    bodyStyle: v.bodyStyle,
    vehicleType: v.vehicleType,
    engine: v.engine,
    fuel: v.fuel,
    drive: v.drive,
    transmission: v.transmission,
    color: v.color,
  };
  if (v.vin) {
    const [row] = await tx
      .insert(vehicles)
      .values(values)
      .onConflictDoUpdate({
        target: vehicles.vin,
        targetWhere: sql`${vehicles.vin} is not null`,
        set: {
          year: keep(vehicles.year),
          make: keep(vehicles.make),
          model: keep(vehicles.model),
          trim: keep(vehicles.trim),
          bodyStyle: keep(vehicles.bodyStyle),
          vehicleType: sql`excluded.vehicle_type`,
          engine: keep(vehicles.engine),
          fuel: keep(vehicles.fuel),
          drive: keep(vehicles.drive),
          transmission: keep(vehicles.transmission),
          color: keep(vehicles.color),
          updatedAt: sql`now()`,
        },
      })
      .returning({ id: vehicles.id });
    return row!.id;
  }
  if (knownVehicleId !== null) return knownVehicleId;
  const [row] = await tx.insert(vehicles).values(values).returning({ id: vehicles.id });
  return row!.id;
}

/** Inserts or updates lots (with their vehicle, yard, raw record and finished sale). */
export async function upsertLots(
  db: Db,
  providerName: string,
  batch: ProviderLot[],
): Promise<number> {
  if (batch.length === 0) return 0;
  await db.transaction(async (tx) => {
    for (const lot of batch) {
      const [known] = await tx
        .select({ id: lots.id, vehicleId: lots.vehicleId })
        .from(lots)
        .where(and(eq(lots.source, lot.source), eq(lots.externalLotId, lot.externalLotId)))
        .for("update");
      const vehicleId = await vehicleFor(tx, lot, known?.vehicleId ?? null);
      const yardId = await upsertYard(tx, lot.source, lot);
      const provided = {
        vehicleId,
        yardId,
        status: lot.status,
        saleAt: lot.saleAt,
        odometer: lot.odometer,
        primaryDamage: lot.primaryDamage,
        secondaryDamage: lot.secondaryDamage,
        hasKeys: lot.hasKeys,
        runCondition: lot.runCondition,
        titleType: lot.titleType,
        titleState: lot.titleState,
        saleDocument: lot.saleDocument,
        exportStatus: lot.exportStatus,
        sellerType: lot.sellerType,
        sellerName: lot.sellerName,
        currentBidUsdCents: lot.currentBidUsdCents,
        buyNowUsdCents: lot.buyNowUsdCents,
        estRetailUsdCents: lot.estRetailUsdCents,
        onApproval: lot.onApproval,
        // B15: only the provider's links, replaced by the latest list on every refresh.
        images: lot.imageUrls,
        hasVideo360: lot.hasVideo360,
        sourceUpdatedAt: lot.sourceUpdatedAt,
      };
      const [row] = await tx
        .insert(lots)
        .values({ source: lot.source, externalLotId: lot.externalLotId, ...provided })
        .onConflictDoUpdate({
          target: [lots.source, lots.externalLotId],
          set: { ...provided, syncedAt: sql`now()` },
        })
        .returning({ id: lots.id });
      const lotId = row!.id;

      await tx
        .insert(lotRaw)
        .values({ lotId, provider: providerName, payload: lot.raw })
        .onConflictDoUpdate({
          target: lotRaw.lotId,
          set: { provider: providerName, payload: lot.raw, receivedAt: sql`now()` },
        });
      if (lot.sale) {
        await writeSale(tx, lotId, lot.sale, lot.odometer);
      }
    }
  });
  return batch.length;
}

async function writeSale(
  tx: Tx,
  lotId: number,
  sale: Pick<ProviderSaleResult, "outcome" | "finalPriceUsdCents" | "soldAt">,
  odometer: number | null,
) {
  await tx
    .insert(lotSales)
    .values({
      lotId,
      saleAt: sale.soldAt,
      outcome: sale.outcome,
      finalBidUsdCents: sale.finalPriceUsdCents,
      odometerAtSale: odometer,
    })
    .onConflictDoUpdate({
      target: [lotSales.lotId, lotSales.saleAt],
      set: {
        outcome: sale.outcome,
        finalBidUsdCents: keep(lotSales.finalBidUsdCents),
        recordedAt: sql`now()`,
      },
    });
}

const refMatch = (ref: ProviderLotRef) =>
  and(eq(lots.source, ref.source), eq(lots.externalLotId, ref.externalLotId));

/** Lots the provider explicitly removed. Unknown lots are ignored; finished lots keep their result. */
export async function markRemoved(db: Db, refs: ProviderLotRef[]): Promise<number> {
  let count = 0;
  for (const ref of refs) {
    const changed = await db
      .update(lots)
      .set({ status: "removed", syncedAt: sql`now()` })
      .where(and(refMatch(ref), inArray(lots.status, [...OPEN_STATUSES])))
      .returning({ id: lots.id });
    count += changed.length;
  }
  return count;
}

/** Sale results for lots we know (§4.1 `sync.results`). Returns how many were recorded. */
export async function recordSaleResults(db: Db, results: ProviderSaleResult[]): Promise<number> {
  let count = 0;
  for (const result of results) {
    await db.transaction(async (tx) => {
      const [lot] = await tx
        .select({ id: lots.id, status: lots.status, odometer: lots.odometer })
        .from(lots)
        .where(refMatch(result))
        .for("update");
      if (!lot) return;
      await writeSale(tx, lot.id, result, lot.odometer);
      if ((OPEN_STATUSES as readonly string[]).includes(lot.status)) {
        const status = result.outcome === "cancelled" ? "removed" : result.outcome;
        await tx
          .update(lots)
          .set({ status, syncedAt: sql`now()` })
          .where(eq(lots.id, lot.id));
      }
      count++;
    });
  }
  return count;
}

/* ───────────────────────────── Runs ───────────────────────────── */

interface RunTotals {
  upserted: number;
  removed: number;
  cursorTo: string | null;
}

/**
 * Records one sync run in `sync_runs`. The run row is updated after every committed page, so a
 * crash keeps the cursor of the work already saved (§4.1 "save a cursor only after our commit").
 */
async function withRun(
  db: Db,
  provider: LotDataProvider,
  feed: string,
  cursorFrom: string | null,
  work: (save: (totals: RunTotals) => Promise<void>) => Promise<RunTotals>,
): Promise<RunTotals> {
  const startRequests = provider.requestsUsed;
  const [run] = await db
    .insert(syncRuns)
    .values({ provider: provider.name, feed, cursorFrom, cursorTo: cursorFrom })
    .returning({ id: syncRuns.id });
  const save = async (
    totals: RunTotals,
    finished?: { status: "succeeded" | "failed"; error?: string },
  ) => {
    await db
      .update(syncRuns)
      .set({
        cursorTo: totals.cursorTo,
        lotsUpserted: totals.upserted,
        lotsRemoved: totals.removed,
        requestsUsed: provider.requestsUsed - startRequests,
        ...(finished && {
          status: finished.status,
          error: finished.error ?? null,
          finishedAt: sql`now()`,
        }),
      })
      .where(eq(syncRuns.id, run!.id));
  };
  let last: RunTotals = { upserted: 0, removed: 0, cursorTo: cursorFrom };
  try {
    last = await work(async (totals) => {
      last = totals;
      await save(totals);
    });
    await save(last, { status: "succeeded" });
    return last;
  } catch (error) {
    await save(last, { status: "failed", error: String(error) });
    throw error;
  }
}

/** The cursor of the newest run of a feed that saved one (finished or not). */
async function lastCursor(db: Db, provider: string, feed: string): Promise<string | null> {
  const [row] = await db
    .select({ cursorTo: syncRuns.cursorTo })
    .from(syncRuns)
    .where(
      and(eq(syncRuns.provider, provider), eq(syncRuns.feed, feed), isNotNull(syncRuns.cursorTo)),
    )
    .orderBy(desc(syncRuns.startedAt), desc(syncRuns.id))
    .limit(1);
  return row?.cursorTo ?? null;
}

/* ───────────────────────────── Jobs ───────────────────────────── */

/** `sync.changes`: the filtered change streams, from the saved cursor (§4.1). */
export async function syncChanges(
  db: Db,
  provider: LotDataProvider,
  { maxPages = 10 } = {},
): Promise<RunTotals> {
  const cursor = await lastCursor(db, provider.name, "changes");
  return withRun(db, provider, "changes", cursor, async (save) => {
    const totals: RunTotals = { upserted: 0, removed: 0, cursorTo: cursor };
    for (let page = 0; page < maxPages; page++) {
      const changes = await provider.listChanges(totals.cursorTo);
      if (changes.expired) {
        await db.insert(syncRuns).values({
          provider: provider.name,
          feed: REFRESH_RESET,
          status: "succeeded",
          error: "change cursor expired: every refresh slice is overdue",
          finishedAt: sql`now()`,
        });
      }
      const fetched: ProviderLot[] = [];
      for (const ref of changes.refetch) {
        const lot = await provider.getLot(ref);
        if (lot) fetched.push(lot);
      }
      totals.upserted += await upsertLots(db, provider.name, [...changes.lots, ...fetched]);
      totals.removed += await markRemoved(db, changes.removed);
      totals.cursorTo = changes.cursor;
      await save({ ...totals });
      if (!changes.hasMore) break;
    }
    return totals;
  });
}

const DAY = 86_400_000;

export interface RefreshOptions {
  now?: Date;
  /** `sync.refresh_requests_per_run` (§4.1); about 25 keeps a month near 70k requests. */
  maxRequests?: number;
  /** Sale days ahead to cover, today included. IAAI lists sales about 2–3 weeks out (trial). */
  daysAhead?: number;
}

/** Written when the change feed missed events; slices refreshed before it count as stale. */
/** A `sync_runs` marker row (no requests): every refresh slice is overdue from this run on. */
export const REFRESH_RESET = "refresh:reset";
const sliceFeed = (s: LotSlice) => `refresh:${s.source}:${"undated" in s ? "undated" : s.saleDay}`;

/**
 * `sync.refresh`: re-reads the most overdue slices within a request budget (§4.1). Slices selling
 * within 2 days should be at most 24 h old, the rest 7 days. A slice cut off mid-way keeps its page
 * cursor and resumes on the next run.
 */
export async function syncRefresh(
  db: Db,
  provider: LotDataProvider,
  { now = new Date(), maxRequests = 25, daysAhead = 21 }: RefreshOptions = {},
): Promise<{ slices: number; upserted: number }> {
  const slices: LotSlice[] = [];
  for (const source of ["copart", "iaai"] as const) {
    slices.push({ source, undated: true });
    for (let d = 0; d < daysAhead; d++) {
      slices.push({
        source,
        saleDay: new Date(now.getTime() + d * DAY).toISOString().slice(0, 10),
      });
    }
  }

  const history = await db
    .select({
      feed: syncRuns.feed,
      status: syncRuns.status,
      cursorTo: syncRuns.cursorTo,
      startedAt: syncRuns.startedAt,
    })
    .from(syncRuns)
    .where(
      and(
        eq(syncRuns.provider, provider.name),
        like(syncRuns.feed, "refresh:%"),
        gte(syncRuns.startedAt, new Date(now.getTime() - 30 * DAY)),
      ),
    )
    .orderBy(desc(syncRuns.startedAt), desc(syncRuns.id));

  const resetAt = history.find((r) => r.feed === REFRESH_RESET)?.startedAt ?? new Date(0);
  const plan = slices
    .map((slice) => {
      const feed = sliceFeed(slice);
      const runs = history.filter((r) => r.feed === feed);
      const complete = runs.find(
        (r) => r.status === "succeeded" && r.cursorTo === null && r.startedAt > resetAt,
      );
      // Resume a slice whose newest run stopped part-way.
      const resume = runs[0]?.cursorTo ?? null;
      const soon =
        "saleDay" in slice &&
        new Date(`${slice.saleDay}T00:00:00Z`).getTime() - now.getTime() < 2 * DAY;
      const target = soon ? DAY : 7 * DAY;
      const age = complete ? now.getTime() - complete.startedAt.getTime() : Infinity;
      return { slice, feed, resume, overdueBy: age - target };
    })
    .filter((s) => s.overdueBy >= 0 || s.resume !== null)
    .sort((a, b) => b.overdueBy - a.overdueBy);

  const budgetStart = provider.requestsUsed;
  const spent = () => provider.requestsUsed - budgetStart;
  let done = 0;
  let upserted = 0;
  for (const item of plan) {
    if (spent() >= maxRequests) break;
    const totals = await withRun(db, provider, item.feed, item.resume, async (save) => {
      const t: RunTotals = { upserted: 0, removed: 0, cursorTo: item.resume };
      do {
        const page = await provider.listSlice(item.slice, t.cursorTo);
        t.upserted += await upsertLots(db, provider.name, page.lots);
        t.cursorTo = page.cursor;
        await save({ ...t });
      } while (t.cursorTo !== null && spent() < maxRequests);
      return t;
    });
    done++;
    upserted += totals.upserted;
  }
  return { slices: done, upserted };
}

/** `sync.results`: sale results since the last successful run, with a day of overlap. */
export async function syncResults(
  db: Db,
  provider: LotDataProvider,
  { now = new Date() } = {},
): Promise<RunTotals> {
  const [last] = await db
    .select({ startedAt: syncRuns.startedAt })
    .from(syncRuns)
    .where(
      and(
        eq(syncRuns.provider, provider.name),
        eq(syncRuns.feed, "results"),
        eq(syncRuns.status, "succeeded"),
      ),
    )
    .orderBy(desc(syncRuns.startedAt))
    .limit(1);
  const since = new Date((last?.startedAt ?? new Date(now.getTime() - 7 * DAY)).getTime() - DAY);
  return withRun(db, provider, "results", since.toISOString(), async () => {
    const results = await provider.getSaleResults(since);
    return { upserted: await recordSaleResults(db, results), removed: 0, cursorTo: null };
  });
}
