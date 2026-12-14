/**
 * The USD → EUR rate (plan §4.6 "Exchange rate"): the ECB reference rate on or before the day,
 * fetched daily by the worker's `fx.fetch` job. On weekends and holidays the last rate is used.
 */
import type { Db, Tx } from "@bas/db";
import { fxRates } from "@bas/db/schema";
import { and, desc, eq, lte } from "drizzle-orm";
import { invertDecimal } from "./decimal.ts";
import type { FxRate } from "./types.ts";

export const ECB_DAILY_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";

const usdToEur = and(eq(fxRates.base, "USD"), eq(fxRates.quote, "EUR"));

/** YYYY-MM-DD of a moment in Vilnius, the day the broker's customers live in. */
export const vilniusDate = (at: Date) =>
  at.toLocaleDateString("sv-SE", { timeZone: "Europe/Vilnius" });

/** The newest rate dated on or before `onOrBefore` (default: today in Vilnius). */
export async function latestFxRate(
  db: Db | Tx,
  onOrBefore = vilniusDate(new Date()),
): Promise<FxRate | null> {
  const [row] = await db
    .select({ date: fxRates.rateDate, usdToEur: fxRates.rate })
    .from(fxRates)
    .where(and(usdToEur, lte(fxRates.rateDate, onOrBefore)))
    .orderBy(desc(fxRates.rateDate))
    .limit(1);
  return row ?? null;
}

export async function saveFxRate(db: Db, rate: FxRate & { source: string }) {
  await db
    .insert(fxRates)
    .values({
      rateDate: rate.date,
      base: "USD",
      quote: "EUR",
      rate: rate.usdToEur,
      source: rate.source,
    })
    .onConflictDoUpdate({
      target: [fxRates.rateDate, fxRates.base, fxRates.quote],
      set: { rate: rate.usdToEur, source: rate.source, fetchedAt: new Date() },
    });
}

/**
 * Reads the ECB daily file. It quotes dollars per euro (`currency='USD' rate='1.1561'`), so the
 * rate is inverted to euros per dollar, to six decimals.
 */
export function parseEcbDaily(xml: string): FxRate {
  const date = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
  const usd = /currency=['"]USD['"]\s+rate=['"]([\d.]+)['"]/.exec(xml)?.[1];
  if (!date || !usd) throw new Error("The ECB file has no USD rate");
  return { date, usdToEur: invertDecimal(usd) };
}

/** Fetches today's ECB rate and stores it; returns what was stored. */
export async function fetchEcbRate(db: Db, fetchImpl: typeof fetch = fetch): Promise<FxRate> {
  const response = await fetchImpl(ECB_DAILY_URL, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`ECB rate request failed: HTTP ${response.status}`);
  const rate = parseEcbDaily(await response.text());
  await saveFxRate(db, { ...rate, source: "ECB" });
  return rate;
}
