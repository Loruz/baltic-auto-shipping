/**
 * LOT_PROVIDER=apibara (plan §4.1). Reads the real API through `ApibaraClient` and hands over
 * lots normalised by ./normalize.ts, so sync is the same as with the fixtures provider.
 *
 * The change feed is read as three filtered streams, each with its own cursor. The unfiltered feed
 * is about 2.8 million events a day (trial), and `/changes` takes one `event_type` per call.
 * All three cursors travel in the one cursor string that `sync_runs` stores.
 */
import type {
  ChangesPage,
  LotDataProvider,
  LotSlice,
  ProviderLot,
  ProviderLotRef,
  ProviderSaleResult,
} from "../types.ts";
import {
  ApibaraClient,
  ApibaraError,
  CursorExpiredError,
  type ApibaraClientOptions,
} from "./client.ts";
import { normalizeVehicle } from "./normalize.ts";

/** §4.1 `sync.changes`: terminal events, reschedules and new lots. */
const STREAMS = {
  terminal: { terminal: true, include_record: "all" },
  rescheduled: { event_type: "auction.rescheduled", include_record: "all" },
  created: { event_type: "lot.created", include_record: "created" },
} as const;
type StreamName = keyof typeof STREAMS;
const STREAM_NAMES = Object.keys(STREAMS) as StreamName[];

/** The stored change cursor: the sequence per stream, and the streams with a backlog. */
export interface ChangesCursor {
  v: 1;
  after: Record<StreamName, number>;
  /** Streams that said `has_more`: only these are read until they catch up. */
  pending: StreamName[];
}

export function parseChangesCursor(cursor: string | null): ChangesCursor | null {
  if (!cursor) return null;
  try {
    const c = JSON.parse(cursor) as ChangesCursor;
    if (c.v === 1 && STREAM_NAMES.every((s) => Number.isInteger(c.after?.[s]))) {
      return { ...c, pending: (c.pending ?? []).filter((s) => STREAM_NAMES.includes(s)) };
    }
  } catch {
    // fall through: a cursor from another provider or format starts the feed afresh
  }
  return null;
}

interface ChangeEvent {
  sequence: number;
  event: string;
  vehicle?: { platform?: string; lot_number?: string | number } | null;
  record?: unknown;
}
interface ChangesResponse {
  data?: ChangeEvent[];
  meta?: { next_cursor?: number | null; has_more?: boolean; latest_available_sequence?: number };
}
interface VehiclesResponse {
  data?: unknown[];
  meta?: { next_cursor?: string | null; has_more?: boolean };
}

const keyOf = (ref: ProviderLotRef) => `${ref.source}:${ref.externalLotId}`;
const refOf = (v: ChangeEvent["vehicle"]): ProviderLotRef | null =>
  v && (v.platform === "copart" || v.platform === "iaai") && v.lot_number
    ? { source: v.platform, externalLotId: String(v.lot_number) }
    : null;

export interface ApibaraProviderOptions extends ApibaraClientOptions {
  /** `/changes` page size. The Test plan capped it at 500 (the docs say 2,000). */
  changesLimit?: number;
}

export class ApibaraProvider implements LotDataProvider {
  readonly name = "apibara";
  readonly client: ApibaraClient;
  private readonly changesLimit: number;

  constructor({ changesLimit = 500, ...client }: ApibaraProviderOptions) {
    if (!Number.isInteger(changesLimit) || changesLimit < 1 || changesLimit > 2000) {
      throw new Error(`changesLimit must be 1–2000, got ${changesLimit}`);
    }
    this.client = new ApibaraClient(client);
    this.changesLimit = changesLimit;
  }

  get quota() {
    return this.client.quota;
  }

  get requestsUsed() {
    return this.client.requestsUsed;
  }

  /**
   * One page of every stream that has work. The first call ever (no cursor) or a cursor older
   * than the retained window starts all streams at the newest event: the rolling refresh fills
   * the catalogue, the streams only keep it current.
   */
  async listChanges(cursor: string | null): Promise<ChangesPage> {
    const saved = parseChangesCursor(cursor);
    if (!saved) return this.startAtLatest(false);

    const next: ChangesCursor = { v: 1, after: { ...saved.after }, pending: [] };
    const page: ChangesPage = { lots: [], removed: [], refetch: [], cursor: "", hasMore: false };
    const lots = new Map<string, ProviderLot>();
    const removed = new Map<string, ProviderLotRef>();
    const refetch = new Map<string, ProviderLotRef>();

    for (const stream of saved.pending.length > 0 ? saved.pending : STREAM_NAMES) {
      let response: ChangesResponse;
      try {
        response = await this.client.get<ChangesResponse>("/changes", {
          ...STREAMS[stream],
          after: saved.after[stream],
          limit: this.changesLimit,
        });
      } catch (error) {
        if (error instanceof CursorExpiredError)
          return this.startAtLatest(true, error.latestSequence);
        throw error;
      }
      for (const event of response.data ?? []) {
        const lot = event.record ? normalizeVehicle(event.record) : null;
        const ref = lot ?? refOf(event.vehicle);
        if (!ref) continue;
        const key = keyOf(ref);
        if (lot) {
          lots.set(key, lot);
          removed.delete(key);
          refetch.delete(key);
        } else if (!lots.has(key)) {
          // A record we refused (e.g. a Canadian yard) is out of scope: hide any saved copy, don't refetch it.
          if (event.event === "lot.removed" || event.record) removed.set(key, ref);
          else refetch.set(key, ref);
        }
      }
      const reached = Number(response.meta?.next_cursor);
      if (Number.isFinite(reached) && reached > next.after[stream]) next.after[stream] = reached;
      if (response.meta?.has_more) next.pending.push(stream);
    }

    page.lots = [...lots.values()];
    page.removed = [...removed.values()];
    page.refetch = [...refetch.values()];
    page.cursor = JSON.stringify(next);
    page.hasMore = next.pending.length > 0;
    return page;
  }

  private async startAtLatest(expired: boolean, known: number | null = null): Promise<ChangesPage> {
    let latest = known;
    if (latest === null) {
      const probe = await this.client.get<ChangesResponse>("/changes", {
        terminal: true,
        limit: 1,
      });
      latest = probe.meta?.latest_available_sequence ?? null;
    }
    if (latest === null)
      throw new Error("apibara /changes did not report latest_available_sequence");
    const after = Object.fromEntries(
      STREAM_NAMES.map((s) => [s, latest]),
    ) as ChangesCursor["after"];
    return {
      lots: [],
      removed: [],
      refetch: [],
      cursor: JSON.stringify({ v: 1, after, pending: [] } satisfies ChangesCursor),
      hasMore: false,
      expired,
    };
  }

  async listSlice(slice: LotSlice, cursor: string | null) {
    const params = {
      platform: slice.source,
      per_page: this.client.perPageLimit,
      ...("undated" in slice
        ? { lot_sub_status: "Open", auction_date_pending: true }
        : { auction_date_from: slice.saleDay, auction_date_to: slice.saleDay }),
    };
    let response: VehiclesResponse;
    try {
      response = await this.client.get<VehiclesResponse>("/vehicles", { ...params, cursor });
    } catch (error) {
      // §4.1: a rejected page cursor restarts the slice.
      if (!cursor || !(error instanceof ApibaraError) || ![400, 422].includes(error.status)) {
        throw error;
      }
      response = await this.client.get<VehiclesResponse>("/vehicles", params);
    }
    const lots = (response.data ?? [])
      .map(normalizeVehicle)
      .filter((l): l is ProviderLot => l !== null && l.source === slice.source);
    const next = response.meta?.has_more ? (response.meta.next_cursor ?? null) : null;
    return { lots, cursor: next };
  }

  /** By lot number. Copart and IAAI numbers can collide, so a lot from the other platform is searched for. */
  async getLot(ref: ProviderLotRef): Promise<ProviderLot | null> {
    const direct = await this.getRecord(`/vehicles/${encodeURIComponent(ref.externalLotId)}`);
    if (direct?.source === ref.source && direct.externalLotId === ref.externalLotId) return direct;
    if (direct === null) return null;
    const search = await this.client.get<VehiclesResponse>("/vehicles", {
      platform: ref.source,
      s: ref.externalLotId,
    });
    return (
      (search.data ?? [])
        .map(normalizeVehicle)
        .find((l) => l?.source === ref.source && l.externalLotId === ref.externalLotId) ?? null
    );
  }

  private async getRecord(path: string): Promise<ProviderLot | null> {
    try {
      const body = await this.client.get<{ data?: unknown }>(path);
      const data = Array.isArray(body?.data) ? body.data[0] : body?.data;
      return normalizeVehicle(data);
    } catch (error) {
      if (error instanceof ApibaraError && error.status === 404) return null;
      throw error;
    }
  }

  /**
   * Sale results already arrive on the terminal stream with their record (`lot.sold`,
   * `lot.not_sold`, `auction.ended`), so this costs no request. Per-lot checks for lots with
   * bids come with `sync.soon` in M6.
   */
  async getSaleResults(_since: Date): Promise<ProviderSaleResult[]> {
    return [];
  }
}
