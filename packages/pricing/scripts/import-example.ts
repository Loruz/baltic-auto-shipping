/**
 * Loads the example rate card (`example-rate-card/*.csv`) as a draft, through the same CSV import
 * as /admin, and publishes it when no card is active yet. Example values only: the broker's real
 * rates replace them (plan D4). Usage: `pnpm --filter @bas/pricing rates:example [folder]`.
 */
import { createDb } from "@bas/db";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RATE_TABLES } from "../src/index.ts";
import {
  createDraft,
  importPorts,
  loadActiveRateCard,
  publishRateCard,
  replaceRateTable,
  type ReplaceResult,
} from "../src/server.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
if (process.env.APP_ENV === "production")
  throw new Error("rates:example refuses to run when APP_ENV=production");

const folder = process.argv[2] ?? join(import.meta.dirname, "../example-rate-card");
const read = (table: string) => readFileSync(join(folder, `${table}.csv`), "utf8");
const { db, client } = createDb(url, { max: 1 });

function report(what: string, result: ReplaceResult) {
  if (result.ok) return console.log(`${what}: ${result.count} rows`);
  throw new Error(`${what}:\n  ${result.errors.join("\n  ")}`);
}

try {
  report("ports", await importPorts(db, read("ports")));
  const hadActive = (await loadActiveRateCard(db)) !== null;
  const cardId = await createDraft(db, {
    userId: null,
    source: "empty",
    name: "Example rates (not the broker's)",
  });
  for (const table of RATE_TABLES)
    report(table, await replaceRateTable(db, { cardId, table, csv: read(table) }));
  if (hadActive) console.log(`Draft ${cardId} created; publish it in /admin/rates to use it.`);
  else {
    await publishRateCard(db, { cardId, userId: null });
    console.log(`Rate card ${cardId} published.`);
  }
} finally {
  await client.end();
}
