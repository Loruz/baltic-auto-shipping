/**
 * The BidManager public API, reduced to what the platform uses (plan §4.4,
 * docs/phase-0/bidmanager-api.md). Amounts are whole US dollars (plan §10 E1).
 */

/** The three limits BidManager enforces on a customer's bids. */
export interface BmBidLimits {
  /** The largest bid on one lot. */
  perLotAmountLimit: number;
  /** All open bids together. */
  activeLotsAmountLimit: number;
  /** How many lots at once; left out for no cap. */
  activeLotsCountLimit?: number;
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
  /** Pages through GET /customers: the API has no search by email (plan §4.4 step 1). */
  findCustomerByEmail(email: string): Promise<BmCustomer | null>;
  createCustomer(input: BmCustomerInput): Promise<BmCustomer>;
  /** Sends the whole switch and limits every time: a partial update could leave old limits. */
  updateCustomer(id: string, update: { active: boolean; bidLimits: BmBidLimits }): Promise<void>;
  assignAccount(customerId: string, accountId: string): Promise<void>;
  listAccounts(): Promise<BmAccount[]>;
  listCustomerBids(customerId: string, page: number): Promise<Page<BmBid>>;
  /** Invoices dated on or after `startDate` (YYYY-MM-DD), newest first. */
  listInvoices(startDate: string, page: number): Promise<Page<BmInvoice>>;
}
