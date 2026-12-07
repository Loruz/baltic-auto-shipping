/**
 * Loads the whole replayed catalogue (LOT_PROVIDER=fixtures) at once, instead of waiting for
 * sync.refresh to reach every slice. Safe to repeat: lots are updated in place.
 *   pnpm lots:load-fixtures
 */
import { createLotProvider, upsertLots, type FixturesProvider } from "@bas/auctions";
import { parseServerEnv } from "@bas/config/env";
import { createDb } from "@bas/db";

const env = parseServerEnv();
if (env.APP_ENV === "production") throw new Error("Fixture lots are never loaded in production");

const provider = createLotProvider("fixtures") as FixturesProvider;
const all = provider.allLots();
const { db, client } = createDb(env.DATABASE_URL, { max: 1 });
try {
  for (let i = 0; i < all.length; i += 50) {
    await upsertLots(db, provider.name, all.slice(i, i + 50));
  }
  const by = (status: string) => all.filter((l) => l.status === status).length;
  const dated = all.filter((l) => l.status === "upcoming" && l.saleAt);
  const first = new Date(Math.min(...dated.map((l) => l.saleAt!.getTime())));
  console.log(
    `Loaded ${all.length} lots: ${dated.length} with a sale date (first ${first.toISOString()}), ` +
      `${by("upcoming") - dated.length} unscheduled, ${by("sold") + by("on_approval")} sold, ` +
      `${by("removed")} removed.`,
  );
} finally {
  await client.end();
}
