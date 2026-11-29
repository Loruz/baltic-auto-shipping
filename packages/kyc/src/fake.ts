/**
 * Offline stand-in for Ondato (`KYC_PROVIDER=fake`, never in production). The fake verification
 * page posts a signed result to the same webhook route a real provider uses.
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { KycProvider, KycStatus, KycWebhookResult } from "./index.ts";

export const FAKE_KYC_SIGNATURE_HEADER = "x-fake-kyc-signature";

export function signFakeKycWebhook(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

export class FakeKycProvider implements KycProvider {
  readonly name = "fake" as const;

  constructor(
    private readonly options: {
      secret: string;
      /** The fake verification page for a session (a web route). */
      sessionUrl: (sessionId: string, returnUrl: string) => string;
    },
  ) {}

  async startSession(_userId: string, returnUrl: string) {
    const providerSessionId = `fake_${randomUUID()}`;
    return {
      providerSessionId,
      redirectUrl: this.options.sessionUrl(providerSessionId, returnUrl),
    };
  }

  async parseWebhook(rawBody: string, headers: Headers): Promise<KycWebhookResult> {
    const given = Buffer.from(headers.get(FAKE_KYC_SIGNATURE_HEADER) ?? "", "hex");
    const expected = Buffer.from(signFakeKycWebhook(rawBody, this.options.secret), "hex");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new Error("Bad fake KYC webhook signature");
    }
    const body = JSON.parse(rawBody) as { sessionId: string; status: KycStatus; reason?: string };
    return { providerSessionId: body.sessionId, status: body.status, reason: body.reason ?? null };
  }
}
