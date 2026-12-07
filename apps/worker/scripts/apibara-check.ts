/**
 * Live check of the apibara adapter: a handful of real requests (at most 10), nothing written to
 * the database. Prints what each call returned and the quota left. The key is never printed.
 *
 *   pnpm --filter @bas/worker apibara:check
 */
import { ApibaraProvider, type LotSlice } from "@bas/auctions";
import { parseServerEnv } from "@bas/config/env";

const env = parseServerEnv({ ...process.env, LOT_PROVIDER: "apibara" });
const provider = new ApibaraProvider({
  apiKey: env.APIBARA_API_KEY!,
  baseUrl: env.APIBARA_BASE_URL,
});
const CAP = 10;
const guard = () => {
  if (provider.requestsUsed >= CAP) throw new Error(`stopped at the ${CAP}-request cap`);
};
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const start = await provider.listChanges(null);
console.log("changes: started at", JSON.parse(start.cursor).after.terminal);

guard();
const first = await provider.listChanges(start.cursor);
console.log("changes: one page of each stream", {
  lots: first.lots.length,
  removed: first.removed.length,
  refetch: first.refetch.length,
  hasMore: first.hasMore,
});

for (const slice of [
  { source: "copart", saleDay: day(1) },
  { source: "iaai", saleDay: day(2) },
  { source: "iaai", undated: true },
] satisfies LotSlice[]) {
  guard();
  const page = await provider.listSlice(slice, null);
  const days = [...new Set(page.lots.map((l) => l.saleAt?.toISOString().slice(0, 10) ?? "none"))];
  console.log("slice", slice, {
    lots: page.lots.length,
    saleDays: days,
    statuses: [...new Set(page.lots.map((l) => l.status))],
    more: page.cursor !== null,
  });
  const sample = page.lots[0];
  if (sample && "saleDay" in slice) {
    console.log("  sample", {
      lot: `${sample.source}:${sample.externalLotId}`,
      vehicle: [sample.vehicle.year, sample.vehicle.make, sample.vehicle.model].join(" "),
      saleAt: sample.saleAt,
      bid: sample.currentBidUsdCents,
      export: sample.exportStatus,
      images: sample.imageUrls.length,
    });
  }
  if (sample && slice.source === "iaai" && "saleDay" in slice) {
    guard();
    const again = await provider.getLot(sample);
    console.log("  getLot", again ? `${again.source}:${again.externalLotId} ok` : "not found");
  }
}

console.log("\nrequests used:", provider.requestsUsed, "quota:", provider.client.quota);
console.log("rows per page on this plan:", provider.client.perPageLimit);
