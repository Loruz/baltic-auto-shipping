/**
 * Exact money arithmetic. Rates arrive as decimal strings from Postgres `numeric` columns
 * ("21.000", "0.865052"), so they are multiplied as integers and never pass through a float.
 */

function parseDecimal(text: string): { units: bigint; scale: bigint } {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) throw new Error(`Not a decimal number: "${text}"`);
  const fraction = match[2] ?? "";
  return { units: BigInt(match[1] + fraction), scale: 10n ** BigInt(fraction.length) };
}

/**
 * `cents × factor ÷ divisor`, rounded half up to whole cents (plan §4.6 "Rounding").
 * `scaleCents(10_000, "21.000", 100)` is 21 % of 100.00 → 2 100.
 */
export function scaleCents(cents: number, factor: string, divisor = 1): number {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error(`Bad amount in cents: ${cents}`);
  const { units, scale } = parseDecimal(factor);
  const numerator = BigInt(cents) * units;
  const denominator = scale * BigInt(divisor);
  // round(n / d) half up = floor((2n + d) / 2d) for non-negative n.
  return Number((2n * numerator + denominator) / (2n * denominator));
}

/** `1 ÷ rate`, rounded half up to `digits` decimals: "1.1561" → "0.864977". */
export function invertDecimal(rate: string, digits = 6): string {
  const { units, scale } = parseDecimal(rate);
  if (units === 0n) throw new Error("Cannot invert a zero rate");
  const numerator = scale * 10n ** BigInt(digits);
  const result = ((2n * numerator + units) / (2n * units)).toString().padStart(digits + 1, "0");
  return `${result.slice(0, -digits)}.${result.slice(-digits)}`;
}

/** True when the string is a plain non-negative decimal such as "21" or "0.865052". */
export function isDecimal(text: string): boolean {
  return /^\d+(?:\.\d+)?$/.test(text.trim());
}
