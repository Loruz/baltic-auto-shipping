/**
 * The BidManager public API (`Authorization: Bearer <BIDMANAGER_API_KEY>`, base
 * `https://api.bidmanager.io/api/public/v1`). Field names follow the published spec.
 */
import type {
  BiddingProvider,
  BmAccount,
  BmBid,
  BmBidLimits,
  BmCustomer,
  BmCustomerInput,
  BmInvoice,
  Page,
} from "./types.ts";

export const BIDMANAGER_BASE_URL = "https://api.bidmanager.io/api/public/v1";
const PAGE_SIZE = 100;

/** BidManager allows 60 requests a minute (answer 7); we keep a margin for the other process. */
export const REQUESTS_PER_MINUTE = 50;
/** Waits after an HTTP 429 before trying again, when BidManager sends no Retry-After. */
const RATE_LIMITED_WAIT_MS = 15_000;
const RATE_LIMITED_TRIES = 3;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Spaces requests evenly: each caller waits for the next free slot. One per process, shared by
 * every provider instance, since they all use the same API key.
 */
export class RequestPacer {
  private next = 0;

  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = Date.now,
    private readonly wait: (ms: number) => Promise<unknown> = sleep,
  ) {}

  async take(): Promise<void> {
    const now = this.now();
    const slot = Math.max(now, this.next);
    this.next = slot + 60_000 / this.perMinute;
    if (slot > now) await this.wait(slot - now);
  }
}

const processPacer = new RequestPacer(REQUESTS_PER_MINUTE);

interface ApiPagination {
  hasNextPage?: boolean;
}
interface ApiCustomer {
  _id: string;
  code: string;
  email?: string | null;
}
interface ApiLot {
  year?: number;
  make?: string;
  model?: string;
  trim?: string;
  imageUrl?: string;
}

export class BidManagerHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(`BidManager ${status}: ${message}`);
    this.name = "BidManagerHttpError";
  }
}

const date = (value: unknown) => (typeof value === "string" ? new Date(value) : null);
const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const dollars = (value: unknown) => (typeof value === "number" ? value : null);

/** "2019 GMC Terrain SLT" from an invoice's lot data. */
export function lotTitle(lot: ApiLot | null | undefined): string | null {
  const parts = [lot?.year, lot?.make, lot?.model, lot?.trim].filter((part) => part);
  return parts.length > 0 ? parts.join(" ") : null;
}

export class BidManagerHttpProvider implements BiddingProvider {
  readonly name = "bidmanager" as const;

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = BIDMANAGER_BASE_URL,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly pacer: Pick<RequestPacer, "take"> = processPacer,
    private readonly wait: (ms: number) => Promise<unknown> = sleep,
  ) {}

  /** Paced to the rate limit; an HTTP 429 waits and tries again, up to three times in all. */
  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      await this.pacer.take();
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 429 && attempt < RATE_LIMITED_TRIES) {
        const seconds = Number(response.headers.get("retry-after"));
        await this.wait(seconds > 0 ? seconds * 1000 : RATE_LIMITED_WAIT_MS);
        continue;
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new BidManagerHttpError(response.status, detail.slice(0, 300));
      }
      return (await response.json()) as T;
    }
  }

  async findCustomer(idOrCode: string): Promise<BmCustomer | null> {
    const wanted = idOrCode.trim().toUpperCase();
    for (let page = 1; ; page++) {
      const result = await this.request<{ customers: ApiCustomer[]; pagination?: ApiPagination }>(
        "GET",
        `/customers?page=${page}&limit=${PAGE_SIZE}`,
      );
      const match = result.customers.find(
        (c) => c._id.toUpperCase() === wanted || c.code?.toUpperCase() === wanted,
      );
      if (match) return toCustomer(match);
      if (!result.pagination?.hasNextPage) return null;
    }
  }

  async createCustomer(input: BmCustomerInput): Promise<BmCustomer> {
    const { customer } = await this.request<{ customer: ApiCustomer }>("POST", "/customers", {
      name: input.name,
      email: input.email,
      phoneNumber: input.phoneNumber,
      address: input.address,
      permissions: { active: input.active, financialDetails: true },
      bidLimits: input.bidLimits,
    });
    return toCustomer(customer);
  }

  async updateCustomer(id: string, update: { active: boolean; bidLimits: BmBidLimits }) {
    await this.request("PUT", `/customers/${encodeURIComponent(id)}`, {
      permissions: { active: update.active, financialDetails: true },
      bidLimits: update.bidLimits,
    });
  }

  async assignAccount(customerId: string, accountId: string) {
    await this.request(
      "PUT",
      `/customers/${encodeURIComponent(customerId)}/accounts/${encodeURIComponent(accountId)}/assign`,
    );
  }

  async listAccounts(): Promise<BmAccount[]> {
    const accounts: BmAccount[] = [];
    for (let page = 1; ; page++) {
      const result = await this.request<{
        accounts: { _id: string; username: string; provider: string; region: string }[];
        pagination?: ApiPagination;
      }>("GET", `/accounts?page=${page}&limit=${PAGE_SIZE}`);
      accounts.push(
        ...result.accounts.map((a) => ({
          id: a._id,
          username: a.username,
          provider: a.provider,
          region: a.region,
        })),
      );
      if (!result.pagination?.hasNextPage) return accounts;
    }
  }

  async listCustomerBids(customerId: string, page: number): Promise<Page<BmBid>> {
    const result = await this.request<{ bids: Record<string, unknown>[] }>(
      "GET",
      `/bids/customer/${encodeURIComponent(customerId)}?page=${page}&limit=${PAGE_SIZE}`,
    );
    return {
      items: result.bids.map((bid) => ({
        id: String(bid._id),
        provider: String(bid.provider ?? ""),
        providerRegion: text(bid.providerRegion),
        lotNumber: String(bid.lotNumber ?? ""),
        amountUsd: dollars(bid.bid) ?? 0,
        type: text(bid.type),
        auctionPhase: text(bid.auctionPhase),
        app: text(bid.app),
        auctionAccount: text(bid.auctionAccount),
        capturedAt: date(bid.capturedAt) ?? new Date(0),
      })),
      // The bids endpoint has no pagination block: a full page means there may be more.
      hasNextPage: result.bids.length === PAGE_SIZE,
    };
  }

  async listInvoices(startDate: string, page: number): Promise<Page<BmInvoice>> {
    const result = await this.request<{
      invoices: Record<string, unknown>[];
      pagination?: ApiPagination;
    }>("GET", `/invoices?startDate=${startDate}&page=${page}&limit=${PAGE_SIZE}`);
    return {
      items: result.invoices.map((invoice) => {
        const lot = (invoice.lot ?? null) as ApiLot | null;
        return {
          id: String(invoice._id),
          type: text(invoice.type),
          wonByCustomerId: text(invoice.wonByCustomerId),
          provider: String(invoice.provider ?? ""),
          providerRegion: text(invoice.providerRegion),
          lotNumber: text(invoice.lotNumber),
          vin: text(invoice.vin),
          title: lotTitle(lot),
          imageUrl: text(invoice.imageUrl) ?? text(lot?.imageUrl),
          bidUsd: dollars(invoice.bid) ?? 0,
          totalUsd: dollars(invoice.total),
          dueUsd: dollars(invoice.due),
          dueAt: date(invoice.dueDate),
          open: invoice.open !== false,
          canceled: invoice.canceled === true,
          status: text(invoice.status),
          lot,
        };
      }),
      hasNextPage: result.pagination?.hasNextPage === true,
    };
  }
}

function toCustomer(customer: ApiCustomer): BmCustomer {
  return { id: customer._id, code: customer.code, email: customer.email ?? null };
}
