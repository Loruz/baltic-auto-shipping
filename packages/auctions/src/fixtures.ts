/**
 * LOT_PROVIDER=fixtures (plan §6): replays the recorded apibara responses in
 * docs/phase-0/trial-results/ through the same normaliser as the real adapter. Offline, no quota.
 * It is also the test double for the sync tests.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { normalizeVehicle } from "./apibara/normalize.ts";
import type {
  ChangesPage,
  LotDataProvider,
  LotSlice,
  ProviderLot,
  ProviderLotRef,
  ProviderSaleResult,
} from "./types.ts";

/** The change events the real adapter subscribes to (§4.1 "filtered streams"). */
const WATCHED = /^(lot\.removed|lot\.sold|lot\.created|auction\.rescheduled|auction\.ended)$/;
const PAGE = 20;
const CHANGES_PAGE = 500;

interface RecordedEvent {
  sequence: number;
  event: string;
  vehicle: { platform?: string; lot_number?: string | number };
  record?: unknown;
}

export interface FixturesProviderOptions {
  /** Folder with the recorded responses; see `findFixturesDir`. */
  dir: string;
  /**
   * Shift every date by one amount so the earliest scheduled sale falls at this moment (plan §6:
   * "sale_at re-based to the seed time"). Leave out to keep the recorded dates (tests).
   */
  firstSaleAt?: Date;
}

const keyOf = (ref: ProviderLotRef) => `${ref.source}:${ref.externalLotId}`;
const refOf = (v: RecordedEvent["vehicle"]): ProviderLotRef | null =>
  (v.platform === "copart" || v.platform === "iaai") && v.lot_number
    ? { source: v.platform, externalLotId: String(v.lot_number) }
    : null;

/** Walks up from `start` to the repo's docs/phase-0/trial-results. */
export function findFixturesDir(start = process.cwd()): string {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    const candidate = join(dir, "docs", "phase-0", "trial-results");
    if (existsSync(candidate)) return candidate;
    if (dirname(dir) === dir) throw new Error(`No docs/phase-0/trial-results above ${start}`);
  }
}

export class FixturesProvider implements LotDataProvider {
  readonly name = "fixtures";
  requestsUsed = 0;
  private readonly lots = new Map<string, ProviderLot>();
  private readonly events: RecordedEvent[] = [];
  private shiftMs = 0;

  constructor(options: FixturesProviderOptions) {
    const records: unknown[] = [];
    const seen = new Set<number>();
    const walk = (value: unknown) => {
      if (!value || typeof value !== "object") return;
      const v = value as Record<string, unknown>;
      if (typeof v.sequence === "number" && typeof v.event === "string" && v.vehicle) {
        if (!seen.has(v.sequence)) {
          seen.add(v.sequence);
          this.events.push(v as unknown as RecordedEvent);
        }
      } else if (v.lot_number && v.auction && v.platform) {
        records.push(v);
      }
      for (const child of Object.values(v)) walk(child);
    };
    for (const file of readdirSync(options.dir).sort()) {
      if (!file.endsWith(".json") || file === "log.json" || file === "state.json") continue;
      walk(JSON.parse(readFileSync(join(options.dir, file), "utf8")));
    }
    this.events.sort((a, b) => a.sequence - b.sequence);

    // The same lot appears in several responses: keep its most recently updated record.
    for (const record of records) {
      const lot = normalizeVehicle(record);
      if (!lot) continue;
      const existing = this.lots.get(keyOf(lot));
      if (!existing || (lot.sourceUpdatedAt ?? 0) >= (existing.sourceUpdatedAt ?? 0)) {
        this.lots.set(keyOf(lot), lot);
      }
    }

    if (options.firstSaleAt) {
      const scheduled = [...this.lots.values()]
        .filter((l) => l.status === "upcoming" && l.saleAt)
        .map((l) => l.saleAt!.getTime());
      if (scheduled.length > 0)
        this.shiftMs = options.firstSaleAt.getTime() - Math.min(...scheduled);
      for (const [key, lot] of this.lots) this.lots.set(key, this.shifted(lot));
    }
  }

  private shifted(lot: ProviderLot): ProviderLot {
    if (this.shiftMs === 0) return lot;
    const move = (d: Date | null) => (d ? new Date(d.getTime() + this.shiftMs) : null);
    return {
      ...lot,
      saleAt: move(lot.saleAt),
      sourceUpdatedAt: move(lot.sourceUpdatedAt),
      sale: lot.sale ? { ...lot.sale, soldAt: move(lot.sale.soldAt)! } : null,
    };
  }

  /** Every recorded lot, for loading the demo catalogue in one go (no quota to save). */
  allLots(): ProviderLot[] {
    return [...this.lots.values()];
  }

  async listChanges(cursor: string | null): Promise<ChangesPage> {
    this.requestsUsed++;
    const after = cursor ? Number(cursor) : 0;
    const pending = this.events.filter((e) => e.sequence > after && WATCHED.test(e.event));
    const page = pending.slice(0, CHANGES_PAGE);
    const result: ChangesPage = {
      lots: [],
      removed: [],
      refetch: [],
      cursor: String(page.at(-1)?.sequence ?? after),
      hasMore: pending.length > page.length,
    };
    for (const event of page) {
      const lot = event.record ? normalizeVehicle(event.record) : null;
      const ref = lot ?? refOf(event.vehicle);
      if (!ref) continue;
      if (lot) result.lots.push(this.lots.get(keyOf(lot)) ?? this.shifted(lot));
      else if (event.event === "lot.removed") result.removed.push(ref);
      else result.refetch.push(ref);
    }
    return result;
  }

  async listSlice(slice: LotSlice, cursor: string | null) {
    this.requestsUsed++;
    const matching = [...this.lots.values()]
      .filter((l) => l.source === slice.source)
      .filter((l) =>
        "undated" in slice
          ? l.saleAt === null && l.status === "upcoming"
          : l.saleAt?.toISOString().slice(0, 10) === slice.saleDay,
      )
      .sort((a, b) => a.externalLotId.localeCompare(b.externalLotId));
    const offset = cursor ? Number(cursor) : 0;
    const next = offset + PAGE;
    return {
      lots: matching.slice(offset, next),
      cursor: next < matching.length ? String(next) : null,
    };
  }

  async getLot(ref: ProviderLotRef) {
    this.requestsUsed++;
    return this.lots.get(keyOf(ref)) ?? null;
  }

  async getSaleResults(since: Date): Promise<ProviderSaleResult[]> {
    this.requestsUsed++;
    return [...this.lots.values()]
      .filter((l) => l.sale && l.sale.soldAt >= since)
      .map((l) => ({ source: l.source, externalLotId: l.externalLotId, ...l.sale! }));
  }
}
