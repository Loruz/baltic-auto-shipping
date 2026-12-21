/**
 * The BidManager public API, reduced to what the platform uses (plan §4.4,
 * docs/phase-0/bidmanager-api.md). Amounts are whole units of the lot's currency, USD for the US
 * accounts we assign; `null` means no limit (plan §10 E1).
 */

/**
 * The limits BidManager enforces on a customer's bids. We set only the total (answers 3 and 13);
 * the other two are always sent as `null`, so a limit someone set by hand doesn't linger.
 */
export interface BmBidLimits {
  /** The largest bid on one lot. */
  perLotAmountLimit: number | null;
  /** All open bids and won lots with an unpaid invoice, together. */
  activeLotsAmountLimit: number | null;
  /** How many lots at once. */
  activeLotsCountLimit: number | null;
}

export interface BmCustomerInput {
  name: string;
  email: string;
  phoneNumber?: string;
  address?: string;
  active: boolean;
  bidLimits: BmBidLimits;
}

export interface BmCustomer {
  id: string;
  /** The login code the deep link carries (C9). */
  code: string;
  email: string | null;
}

export interface BmAccount {
  id: string;
  username: string;
  provider: string;
  region: string;
}

export interface BmBid {
  id: string;
  provider: string;
  providerRegion: string | null;
  lotNumber: string;
  amountUsd: number;
  type: string | null;
  auctionPhase: string | null;
  app: string | null;
  auctionAccount: string | null;
  capturedAt: Date;
}

export interface BmInvoice {
  id: string;
  /** LOT for a won car; DEPOSIT and others are ignored. */
  type: string | null;
  /** The customer the car was won for; null when the broker hasn't assigned it yet. */
  wonByCustomerId: string | null;
  provider: string;
  providerRegion: string | null;
  lotNumber: string | null;
  vin: string | null;
  title: string | null;
  imageUrl: string | null;
  bidUsd: number;
  totalUsd: number | null;
  dueUsd: number | null;
  dueAt: Date | null;
  open: boolean;
  canceled: boolean;
  status: string | null;
  lot: unknown;
}

export interface Page<T> {
  items: T[];
  hasNextPage: boolean;
}

/** BIDDING_PROVIDER: the real API, or the local stand-in (never in production). */
export const BIDDING_PROVIDERS = ["bidmanager", "fake"] as const;
export type BiddingProviderName = (typeof BIDDING_PROVIDERS)[number];

export interface BiddingProvider {
  readonly name: BiddingProviderName;
  /**
   * The customer whose BidManager ID or login code is `idOrCode`, for staff linking an account by
   * hand. Pages through GET /customers: the API has no search.
   */
  findCustomer(idOrCode: string): Promise<BmCustomer | null>;
  createCustomer(input: BmCustomerInput): Promise<BmCustomer>;
  /** Sends the whole switch and limits every time: a partial update could leave old limits. */
  updateCustomer(id: string, update: { active: boolean; bidLimits: BmBidLimits }): Promise<void>;
  assignAccount(customerId: string, accountId: string): Promise<void>;
  listAccounts(): Promise<BmAccount[]>;
  listCustomerBids(customerId: string, page: number): Promise<Page<BmBid>>;
  /** Invoices dated on or after `startDate` (YYYY-MM-DD), newest first. */
  listInvoices(startDate: string, page: number): Promise<Page<BmInvoice>>;
}
