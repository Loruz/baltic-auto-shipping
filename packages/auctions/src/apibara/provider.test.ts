/** The apibara adapter against a fake `fetch` serving recorded trial responses (no quota spent). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findFixturesDir } from "../fixtures.ts";
import { ApibaraClient, CursorExpiredError, QuotaReserveError } from "./client.ts";
import { ApibaraProvider, parseChangesCursor } from "./provider.ts";

const dir = findFixturesDir(import.meta.dirname);
const recorded = (file: string) =>
  (JSON.parse(readFileSync(join(dir, file), "utf8")) as { body: Record<string, unknown> }).body;

type Reply = { status?: number; body: unknown; headers?: Record<string, string> };

/** A fetch that answers from `route(url)` and remembers every URL asked for. */
function fakeFetch(route: (url: URL) => Reply, quota = { used: 10, limit: 1000 }) {
  const calls: URL[] = [];
  const fn = (async (input: string | URL) => {
    const url = new URL(String(input));
    calls.push(url);
    const reply = route(url);
    quota.used++;
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: {
        "content-type": "application/json",
        "x-subscription-used": String(quota.used - 1),
        "x-subscription-remaining": String(quota.limit - quota.used),
        "x-subscription-limit": String(quota.limit),
        "x-per-page-limit": "30",
        ...reply.headers,
      },
    });
  }) as typeof fetch;
  return { fn, calls };
}

const provider = (fetch: typeof globalThis.fetch, reserve = 0) =>
  new ApibaraProvider({ apiKey: "k", fetch, reserve, retryDelaysMs: [0, 0] });

const changes = (data: unknown[], meta: Record<string, unknown>) => ({
  body: { ok: true, data, meta },
});

describe("ApibaraClient", () => {
  it("sends the key, reads the quota headers and counts billed calls only", async () => {
    const { fn, calls } = fakeFetch((url) =>
      url.pathname.endsWith("/usage") ? { body: { ok: true } } : { status: 422, body: {} },
    );
    const client = new ApibaraClient({
      apiKey: "k",
      baseUrl: undefined, // an empty APIBARA_BASE_URL keeps the default
      fetch: fn,
      retryDelaysMs: [],
    });
    await client.get("/usage");
    await expect(client.get("/vehicles", { per_page: 999 })).rejects.toThrow(/422/);
    expect(client.requestsUsed).toBe(1);
    expect(client.quota).toMatchObject({ used: 11, limit: 1000, periodEnd: null });
    expect(client.perPageLimit).toBe(30);
    expect(calls[0]!.href).toBe("https://apibara.tech/api/v1/vehicle-auction/usage");
  });

  it("takes the period end as a month after the period start", async () => {
    // apibara's own period-end header is the response time, not the end of the period.
    const { fn } = fakeFetch(() => ({
      body: { ok: true },
      headers: {
        "x-subscription-period-start": "2026-11-16 12:20:09",
        "x-subscription-period-end": "2026-12-09 12:08:19",
      },
    }));
    const client = new ApibaraClient({ apiKey: "k", fetch: fn });
    await client.get("/usage");
    expect(client.quota?.periodEnd).toBe("2026-12-16T12:20:09.000Z");
  });

  it("stops before the quota reserve", async () => {
    const { fn, calls } = fakeFetch(() => ({ body: {} }), { used: 0, limit: 5 });
    const client = new ApibaraClient({ apiKey: "k", fetch: fn, reserve: 3 });
    await client.get("/usage");
    await client.get("/usage");
    await expect(client.get("/usage")).rejects.toBeInstanceOf(QuotaReserveError);
    expect(calls).toHaveLength(2);
  });

  it("retries a 503, then gives up with the status", async () => {
    let n = 0;
    const { fn } = fakeFetch(() => (n++ === 0 ? { status: 503, body: {} } : { body: { ok: 1 } }));
    const client = new ApibaraClient({ apiKey: "k", fetch: fn, retryDelaysMs: [0] });
    expect(await client.get("/usage")).toEqual({ ok: 1 });

    const down = fakeFetch(() => ({ status: 503, body: { message: "down" } }));
    const again = new ApibaraClient({ apiKey: "k", fetch: down.fn, retryDelaysMs: [0] });
    await expect(again.get("/usage")).rejects.toThrow(/503: down/);
    expect(down.calls).toHaveLength(2);
  });
});

describe("ApibaraProvider.listChanges", () => {
  const removed = recorded("07-changes-removed.json");
  const events = removed.data as { sequence: number }[];

  it("starts a new feed at the newest event with one request", async () => {
    const { fn, calls } = fakeFetch(() => changes([], { latest_available_sequence: 900 }));
    const p = provider(fn);
    const page = await p.listChanges(null);
    expect(page).toMatchObject({ lots: [], hasMore: false });
    expect(parseChangesCursor(page.cursor)).toEqual({
      v: 1,
      after: { terminal: 900, rescheduled: 900, created: 900 },
      pending: [],
    });
    expect(calls).toHaveLength(1);
    expect(p.requestsUsed).toBe(1);
  });

  it("reads the three filtered streams from their own cursors", async () => {
    const { fn, calls } = fakeFetch((url) =>
      url.searchParams.get("terminal") === "true"
        ? changes(events, { next_cursor: 5000, has_more: true })
        : changes([], { next_cursor: null, has_more: false }),
    );
    const p = provider(fn);
    const start = JSON.stringify({
      v: 1,
      after: { terminal: 100, rescheduled: 200, created: 300 },
      pending: [],
    });
    const page = await p.listChanges(start);

    const asked = calls.map((u) => Object.fromEntries(u.searchParams));
    expect(asked).toEqual([
      { terminal: "true", include_record: "all", after: "100", limit: "500" },
      { event_type: "auction.rescheduled", include_record: "all", after: "200", limit: "500" },
      { event_type: "lot.created", include_record: "created", after: "300", limit: "500" },
    ]);
    // Recorded removals carry their record: they arrive as lots (a relisted lot stays open).
    expect(page.lots.length + page.removed.length + page.refetch.length).toBeGreaterThan(0);
    expect(new Set(page.lots.map((l) => l.externalLotId)).size).toBe(page.lots.length);
    expect(page.hasMore).toBe(true);
    expect(parseChangesCursor(page.cursor)).toEqual({
      v: 1,
      after: { terminal: 5000, rescheduled: 200, created: 300 },
      pending: ["terminal"],
    });

    // While a stream has a backlog, only that stream is read.
    calls.length = 0;
    await p.listChanges(page.cursor);
    expect(calls.map((u) => u.searchParams.get("terminal"))).toEqual(["true"]);
  });

  it("sorts events without a usable record into removals and lots to fetch", async () => {
    const bare = [
      { sequence: 1, event: "lot.removed", vehicle: { platform: "copart", lot_number: 11 } },
      { sequence: 2, event: "lot.sold", vehicle: { platform: "iaai", lot_number: "22" } },
      { sequence: 3, event: "lot.sold", vehicle: { platform: "manheim", lot_number: "33" } },
      // A Canadian yard is out of scope: removed, not fetched again.
      {
        sequence: 4,
        event: "lot.updated",
        vehicle: { platform: "copart", lot_number: 44 },
        record: { platform: "copart", lot_number: 44, facility: { id: 1, state: "ON" } },
      },
    ];
    const { fn } = fakeFetch((url) =>
      url.searchParams.get("terminal") ? changes(bare, { next_cursor: 4 }) : changes([], {}),
    );
    const page = await provider(fn).listChanges(
      JSON.stringify({ v: 1, after: { terminal: 0, rescheduled: 0, created: 0 }, pending: [] }),
    );
    expect(page.removed).toEqual([
      { source: "copart", externalLotId: "11" },
      { source: "copart", externalLotId: "44" },
    ]);
    expect(page.refetch).toEqual([{ source: "iaai", externalLotId: "22" }]);
  });

  it("restarts at the newest event when the cursor expired", async () => {
    const { fn } = fakeFetch(() => ({
      status: 410,
      body: {
        ok: false,
        error: "cursor_expired",
        message: "old",
        meta: { latest_available_sequence: 777 },
      },
    }));
    const page = await provider(fn).listChanges(
      JSON.stringify({ v: 1, after: { terminal: 1, rescheduled: 1, created: 1 }, pending: [] }),
    );
    expect(page.expired).toBe(true);
    expect(parseChangesCursor(page.cursor)?.after).toEqual({
      terminal: 777,
      rescheduled: 777,
      created: 777,
    });
  });

  it("raises a typed error for an expired cursor", async () => {
    const { fn } = fakeFetch(() => ({ status: 410, body: { error: "cursor_expired", meta: {} } }));
    const client = new ApibaraClient({ apiKey: "k", fetch: fn });
    await expect(client.get("/changes")).rejects.toBeInstanceOf(CursorExpiredError);
  });
});

describe("ApibaraProvider.listSlice and getLot", () => {
  const open = recorded("02-vehicles-copart-open.json");

  it("asks for one platform and sale day, at the plan's page size, and follows the cursor", async () => {
    const { fn, calls } = fakeFetch(() => ({
      body: { ...open, meta: { has_more: true, next_cursor: "abc" } },
    }));
    const p = provider(fn);
    await p.client.get("/usage"); // learns x-per-page-limit: 30
    const page = await p.listSlice({ source: "copart", saleDay: "2026-12-08" }, null);
    expect(Object.fromEntries(calls[1]!.searchParams)).toEqual({
      platform: "copart",
      per_page: "30",
      auction_date_from: "2026-12-08",
      auction_date_to: "2026-12-08",
    });
    expect(page.lots.length).toBe((open.data as unknown[]).length);
    expect(page.cursor).toBe("abc");

    await p.listSlice({ source: "iaai", undated: true }, "abc");
    expect(Object.fromEntries(calls[2]!.searchParams)).toMatchObject({
      platform: "iaai",
      lot_sub_status: "Open",
      auction_date_pending: "true",
      cursor: "abc",
    });
  });

  it("restarts a slice whose page cursor is rejected", async () => {
    const { fn, calls } = fakeFetch((url) =>
      url.searchParams.has("cursor")
        ? { status: 400, body: { message: "bad cursor" } }
        : { body: { ...open, meta: { has_more: false } } },
    );
    const page = await provider(fn).listSlice({ source: "copart", saleDay: "2026-12-08" }, "old");
    expect(calls).toHaveLength(2);
    expect(page.cursor).toBeNull();
  });

  it("gets a lot by number and searches when the number belongs to the other platform", async () => {
    const detail = recorded("14-detail-copart-58031866.json");
    const { fn, calls } = fakeFetch((url) =>
      url.pathname.endsWith("/vehicles") ? { body: { data: [] } } : { body: detail },
    );
    const p = provider(fn);
    expect(await p.getLot({ source: "copart", externalLotId: "58031866" })).toMatchObject({
      source: "copart",
      externalLotId: "58031866",
    });
    expect(await p.getLot({ source: "iaai", externalLotId: "58031866" })).toBeNull();
    expect(calls.map((u) => u.pathname.split("/").at(-1))).toEqual([
      "58031866",
      "58031866",
      "vehicles",
    ]);

    const missing = fakeFetch(() => ({ status: 404, body: {} }));
    expect(await provider(missing.fn).getLot({ source: "iaai", externalLotId: "1" })).toBeNull();
  });
});
