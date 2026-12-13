/**
 * Thin HTTP client for the apibara vehicle-auction API (plan §4.1, trial `phase-0/`).
 * It counts every billable request, reads the quota headers, refuses to run the quota dry, and
 * validates its own parameters (the trial found an invalid `per_page` is silently cut to 20 and
 * still billed).
 */

import type { ProviderQuota } from "../types.ts";

export const APIBARA_BASE_URL = "https://apibara.tech/api/v1/vehicle-auction";

/** The quota headers of the last response. `used` is the count before that call (trial). */
export type ApibaraQuota = ProviderQuota;

export class ApibaraError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
    readonly body: unknown = null,
  ) {
    super(message);
    this.name = "ApibaraError";
  }
}

/** The saved `/changes` cursor is older than the retained window (about 14 days). */
export class CursorExpiredError extends ApibaraError {
  constructor(
    readonly latestSequence: number | null,
    body: unknown,
  ) {
    super(410, "cursor_expired", "apibara change cursor expired", body);
    this.name = "CursorExpiredError";
  }
}

/** Requests left untouched by default, so a runaway sync can't spend the whole plan. */
export const QUOTA_RESERVE = 200;

/** Raised before a call when the remaining quota is at or below the reserve. */
export class QuotaReserveError extends Error {
  constructor(readonly quota: ApibaraQuota) {
    super(
      `apibara quota reserve reached: ${quota.remaining} of ${quota.limit} requests left, sync paused`,
    );
    this.name = "QuotaReserveError";
  }
}

export interface ApibaraClientOptions {
  apiKey: string;
  baseUrl?: string;
  /** Stop calling while this many requests or fewer are left (alerts and lot checks need some). */
  reserve?: number;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Waits between retries of 429/5xx; tests pass zeros. */
  retryDelaysMs?: number[];
}

type Params = Record<string, string | number | boolean | null | undefined>;

/** Responses apibara does not bill (the trial saw a 422 not counted). */
const NOT_BILLED = new Set([401, 403, 422]);
const RETRY = new Set([429, 500, 502, 503, 504]);

export class ApibaraClient {
  requestsUsed = 0;
  quota: ApibaraQuota | null = null;
  /** `x-per-page-limit`: the most rows a vehicle search returns on this plan. */
  perPageLimit = 20;
  private readonly options: Required<Omit<ApibaraClientOptions, "baseUrl">> & { baseUrl: string };

  constructor(options: ApibaraClientOptions) {
    if (!options.apiKey) throw new Error("APIBARA_API_KEY is not set");
    this.options = {
      apiKey: options.apiKey,
      baseUrl: (options.baseUrl || APIBARA_BASE_URL).replace(/\/$/, ""),
      reserve: options.reserve ?? QUOTA_RESERVE,
      fetch: options.fetch ?? globalThis.fetch,
      timeoutMs: options.timeoutMs ?? 30_000,
      retryDelaysMs: options.retryDelaysMs ?? [1_000, 4_000],
    };
  }

  async get<T = unknown>(path: string, params: Params = {}): Promise<T> {
    if (this.quota && this.quota.remaining <= this.options.reserve) {
      throw new QuotaReserveError(this.quota);
    }
    const url = new URL(this.options.baseUrl + path);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }

    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await this.options.fetch(url, {
          headers: { Accept: "application/json", "X-API-Key": this.options.apiKey },
          signal: AbortSignal.timeout(this.options.timeoutMs),
        });
      } catch (error) {
        if (attempt < this.options.retryDelaysMs.length) {
          await sleep(this.options.retryDelaysMs[attempt]!);
          continue;
        }
        throw error;
      }
      this.readHeaders(response.headers);
      if (!NOT_BILLED.has(response.status) && response.status !== 429) this.requestsUsed++;

      const text = await response.text();
      let body: unknown;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text.slice(0, 500);
      }
      if (response.ok) return body as T;

      if (RETRY.has(response.status) && attempt < this.options.retryDelaysMs.length) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0;
        await sleep(Math.min(Math.max(wait, this.options.retryDelaysMs[attempt]!), 30_000));
        continue;
      }
      const b = (body ?? {}) as {
        error?: string;
        code?: string;
        message?: string;
        meta?: { latest_available_sequence?: number | null };
      };
      if (response.status === 410 && b.error === "cursor_expired") {
        throw new CursorExpiredError(b.meta?.latest_available_sequence ?? null, body);
      }
      throw new ApibaraError(
        response.status,
        b.error ?? b.code ?? null,
        `apibara ${url.pathname} answered ${response.status}${b.message ? `: ${b.message}` : ""}`,
        body,
      );
    }
  }

  private readHeaders(headers: Headers) {
    const num = (name: string) => {
      const value = headers.get(name);
      return value === null || value === "" ? null : Number(value);
    };
    const used = num("x-subscription-used");
    const remaining = num("x-subscription-remaining");
    const limit = num("x-subscription-limit");
    if (used !== null && remaining !== null && limit !== null) {
      this.quota = { used, remaining, limit, periodEnd: periodEndFrom(headers) };
    }
    const perPage = num("x-per-page-limit");
    if (perPage && perPage > 0) this.perPageLimit = perPage;
  }
}

/**
 * When the plan's requests reset, as an ISO time. apibara's `x-subscription-period-end` holds the
 * time of the response itself (seen in the trial and in live use), so the end is taken as one
 * month after `x-subscription-period-start` instead. Both come as "2026-11-16 12:20:09" in UTC.
 */
function periodEndFrom(headers: Headers): string | null {
  const start = headers.get("x-subscription-period-start");
  const date = start ? new Date(`${start.trim().replace(" ", "T")}Z`) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
