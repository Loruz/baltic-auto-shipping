import "server-only";
import { latestFxRate, loadActiveRateCard } from "@bas/pricing/server";
import { cache } from "react";
import { getDb } from "./db";

/**
 * The published rate card and today's exchange rate, read once per request. Null until both
 * exist: before the first card is published, or before the worker has fetched a rate.
 */
export const getPricing = cache(async () => {
  const { db } = getDb();
  const [card, fx] = await Promise.all([loadActiveRateCard(db), latestFxRate(db)]);
  return card && fx ? { card, fx } : null;
});
