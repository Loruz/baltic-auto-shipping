/** BIDDING_PROVIDER (plan §6): the BidManager API, or the fake that lives in our own tables. */
import type { Db } from "@bas/db";
import { FakeBiddingProvider } from "./fake.ts";
import { BIDMANAGER_BASE_URL, BidManagerHttpProvider } from "./http.ts";
import type { BiddingProvider, BiddingProviderName } from "./types.ts";

export function createBiddingProvider(
  name: BiddingProviderName,
  db: Db,
  options: { apiKey?: string; baseUrl?: string } = {},
): BiddingProvider {
  if (name === "fake") return new FakeBiddingProvider(db);
  if (!options.apiKey)
    throw new Error("BIDMANAGER_API_KEY is required for BIDDING_PROVIDER=bidmanager");
  return new BidManagerHttpProvider(options.apiKey, options.baseUrl ?? BIDMANAGER_BASE_URL);
}
