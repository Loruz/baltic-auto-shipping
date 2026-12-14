/**
 * Landed-cost calculator (plan §4.6, B9). This entry point is pure and safe in the browser;
 * database reads and admin actions live in "@bas/pricing/server".
 */
export * from "./calculate.ts";
export { addPercent, isDecimal, scaleCents } from "./decimal.ts";
export * from "./rate-tables.ts";
export * from "./types.ts";
