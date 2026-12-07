/** Picks the lot data provider for LOT_PROVIDER (plan §6). */
import { ApibaraProvider } from "./apibara/provider.ts";
import { findFixturesDir, FixturesProvider } from "./fixtures.ts";
import type { LotDataProvider, LotProviderName } from "./types.ts";

/**
 * Where the replayed catalogue starts: the next 17:00 UTC (mid-morning at the US auctions). It
 * moves once a day, so restarts don't shift the lots and the demo always has sales ahead.
 */
export function fixturesFirstSaleAt(now = new Date()): Date {
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 17));
  if (at <= now) at.setUTCDate(at.getUTCDate() + 1);
  return at;
}

export function createLotProvider(
  name: LotProviderName,
  {
    now = new Date(),
    fixturesDir,
    apibara,
  }: { now?: Date; fixturesDir?: string; apibara?: { apiKey?: string; baseUrl?: string } } = {},
): LotDataProvider {
  if (name === "fixtures") {
    return new FixturesProvider({
      dir: fixturesDir ?? findFixturesDir(),
      firstSaleAt: fixturesFirstSaleAt(now),
    });
  }
  if (!apibara?.apiKey) throw new Error("LOT_PROVIDER=apibara needs APIBARA_API_KEY");
  return new ApibaraProvider({ apiKey: apibara.apiKey, baseUrl: apibara.baseUrl });
}
