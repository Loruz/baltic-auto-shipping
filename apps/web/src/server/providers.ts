import "server-only";
import {
  FakePaymentProvider,
  processStripeEvents,
  storeStripeEvent,
  type PaymentProvider,
} from "@bas/billing";
import { FakeVatChecker, ViesVatChecker, type VatChecker } from "@bas/customers";
import { FakeKycProvider, type KycProvider } from "@bas/kyc";
import { createHmac } from "node:crypto";
import { getDb } from "./db";
import { getEnv } from "./env";

// One instance per process, kept on globalThis so dev hot reloads reuse it.
const store = globalThis as unknown as {
  basPayments?: PaymentProvider;
  basKyc?: KycProvider;
  basVat?: VatChecker;
};

/** Keeps only the path and query of a same-site URL, so fake pages never redirect off-site. */
export function sitePath(url: string): string {
  const parsed = new URL(url, getEnv().BETTER_AUTH_URL);
  return parsed.origin === new URL(getEnv().BETTER_AUTH_URL).origin
    ? `${parsed.pathname}${parsed.search}`
    : "/";
}

/** PAYMENT_PROVIDER (plan §6). The Stripe adapter arrives with the webhook route. */
export function getPaymentProvider(): PaymentProvider {
  const env = getEnv();
  if (env.PAYMENT_PROVIDER !== "fake") {
    throw new Error(`PAYMENT_PROVIDER=${env.PAYMENT_PROVIDER} is not implemented yet`);
  }
  store.basPayments ??= new FakePaymentProvider({
    checkoutUrl: (sessionId, request) =>
      `/fake/checkout/${sessionId}?${new URLSearchParams({
        success: sitePath(request.successUrl),
        cancel: sitePath(request.cancelUrl),
      })}`,
    // Only stores, like the Stripe webhook. Callers run processPaymentEventsNow() afterwards,
    // outside any transaction that might hold the rows the processing needs.
    emit: (event) => storeStripeEvent(getDb().db, event),
  });
  return store.basPayments;
}

/**
 * Applies stored payment events now instead of waiting for the worker's next run (up to a minute).
 * Safe next to the worker: both take events with SKIP LOCKED. A failure stays on the event row and
 * the worker retries it.
 */
export async function processPaymentEventsNow(): Promise<void> {
  try {
    await processStripeEvents(getDb().db, { limit: 20 });
  } catch (error) {
    console.error("processing payment events failed; the worker retries", error);
  }
}

/** The fake ID check signs its result with a key derived from the auth secret. */
export function fakeKycSecret(): string {
  return createHmac("sha256", getEnv().BETTER_AUTH_SECRET).update("fake-kyc-webhook").digest("hex");
}

/** KYC_PROVIDER (plan §6). Ondato arrives when there is a contract; until then the fake one. */
export function getKycProvider(): KycProvider {
  const env = getEnv();
  if (env.KYC_PROVIDER !== "fake") {
    throw new Error(`KYC_PROVIDER=${env.KYC_PROVIDER} is not implemented yet`);
  }
  store.basKyc ??= new FakeKycProvider({
    secret: fakeKycSecret(),
    sessionUrl: (sessionId, returnUrl) =>
      `/fake/kyc/${sessionId}?${new URLSearchParams({ back: sitePath(returnUrl) })}`,
  });
  return store.basKyc;
}

/** VIES_PROVIDER (plan §4.2 step 4): the EU VAT check, or the offline stand-in. */
export function getVatChecker(): VatChecker {
  store.basVat ??= getEnv().VIES_PROVIDER === "vies" ? new ViesVatChecker() : new FakeVatChecker();
  return store.basVat;
}

/** The fake pages exist only while the matching fake provider is selected. */
export const fakePaymentsEnabled = () => getEnv().PAYMENT_PROVIDER === "fake";
export const fakeKycEnabled = () => getEnv().KYC_PROVIDER === "fake";
