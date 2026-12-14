/**
 * Company VAT numbers are checked in the EU VIES service when they are saved (plan §4.2 step 4).
 * If VIES is down, the number is saved unverified and staff see it in the alerts.
 */
import type { Country } from "./invoice-details.ts";

export type VatCheckResult = "valid" | "invalid" | "unavailable";

export interface VatChecker {
  /** `vatNumber` includes its country prefix: "LT100012345619". */
  check(vatNumber: string): Promise<VatCheckResult>;
}

export const VIES_PROVIDERS = ["vies", "fake"] as const;

/** VAT prefixes match the ISO country code, except Greece (EL). */
export function vatPrefixFor(country: Country): string {
  return country === "GR" ? "EL" : country;
}

/** The public VIES REST API of the European Commission. */
export const VIES_CHECK_URL =
  "https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number";

export class ViesVatChecker implements VatChecker {
  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly url = VIES_CHECK_URL,
  ) {}

  async check(vatNumber: string): Promise<VatCheckResult> {
    try {
      const response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ countryCode: vatNumber.slice(0, 2), vatNumber: vatNumber.slice(2) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return "unavailable";
      const body = (await response.json()) as { valid?: unknown; userError?: unknown };
      // VIES answers 200 with userError (e.g. MS_UNAVAILABLE) when a member state is down.
      if (typeof body.valid !== "boolean") return "unavailable";
      if (!body.valid && typeof body.userError === "string" && body.userError !== "INVALID") {
        return "unavailable";
      }
      return body.valid ? "valid" : "invalid";
    } catch {
      return "unavailable";
    }
  }
}

/** Local stand-in: numbers ending in an even digit are valid, odd invalid, anything else down. */
export class FakeVatChecker implements VatChecker {
  check(vatNumber: string): Promise<VatCheckResult> {
    const last = Number(vatNumber.at(-1));
    if (Number.isNaN(last)) return Promise.resolve("unavailable");
    return Promise.resolve(last % 2 === 0 ? "valid" : "invalid");
  }
}
