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

/** `numerator ÷ denominator` rounded half up, for non-negative values: floor((2n + d) / 2d). */
function divideHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (2n * numerator + denominator) / (2n * denominator);
}

/** Writes an integer count of 10^-digits units as a decimal string: (969000n, 6) → "0.969000". */
function formatUnits(units: bigint, digits: number): string {
  const text = units.toString().padStart(digits + 1, "0");
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

/**
 * `cents × factor ÷ divisor`, rounded half up to whole cents (plan §4.6 "Rounding").
 * `scaleCents(10_000, "21.000", 100)` is 21 % of 100.00 → 2 100.
 */
export function scaleCents(cents: number, factor: string, divisor = 1): number {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error(`Bad amount in cents: ${cents}`);
  const { units, scale } = parseDecimal(factor);
  return Number(divideHalfUp(BigInt(cents) * units, scale * BigInt(divisor)));
}

/** `1 ÷ rate`, rounded half up to `digits` decimals: "1.1561" → "0.864977". */
export function invertDecimal(rate: string, digits = 6): string {
  const { units, scale } = parseDecimal(rate);
  if (units === 0n) throw new Error("Cannot invert a zero rate");
  return formatUnits(divideHalfUp(scale * 10n ** BigInt(digits), units), digits);
}

/**
 * `rate × (100 + percent) ÷ 100`, rounded half up to `digits` decimals. Adds a margin to an
 * exchange rate: `addPercent("0.95", "2")` → "0.969000".
 */
export function addPercent(rate: string, percent: string, digits = 6): string {
  const value = parseDecimal(rate);
  const margin = parseDecimal(percent);
  const factorUnits = 100n * margin.scale + margin.units; // (100 + percent) × margin.scale
  return formatUnits(
    divideHalfUp(
      value.units * factorUnits * 10n ** BigInt(digits),
      value.scale * 100n * margin.scale,
    ),
    digits,
  );
}

/** True when the string is a plain non-negative decimal such as "21" or "0.865052". */
export function isDecimal(text: string): boolean {
  return /^\d+(?:\.\d+)?$/.test(text.trim());
}
