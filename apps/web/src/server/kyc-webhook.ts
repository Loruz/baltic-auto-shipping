import "server-only";
import { applyKycResult } from "@bas/kyc";
import { getDb } from "./db";
import { getKycProvider } from "./providers";

export type KycWebhookOutcome = "applied" | "unknown_session" | "bad_signature";

/**
 * Plan §4.2 step 2: verify the signature, then update the check. Used by /api/webhooks/kyc and by
 * the fake ID-check page, so both go through exactly the same path.
 */
export async function receiveKycWebhook(
  rawBody: string,
  headers: Headers,
): Promise<KycWebhookOutcome> {
  const provider = getKycProvider();
  let result;
  try {
    result = await provider.parseWebhook(rawBody, headers);
  } catch {
    return "bad_signature";
  }
  const known = await applyKycResult(getDb().db, provider.name, result);
  return known ? "applied" : "unknown_session";
}
