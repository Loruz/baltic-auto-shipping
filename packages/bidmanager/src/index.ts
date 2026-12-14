/**
 * BidManager integration (plan §4.4, C1, C4, C5): customers bid live themselves in BidManager.
 * The `BiddingProvider` interface, the BidManager and fake adapters, the job that pushes each
 * customer's wanted state (on/off, limits) and the polling of bids and invoices arrive with M6–M7.
 */
export const BIDDING_PROVIDERS = ["bidmanager", "fake"] as const;
export type BiddingProviderName = (typeof BIDDING_PROVIDERS)[number];
