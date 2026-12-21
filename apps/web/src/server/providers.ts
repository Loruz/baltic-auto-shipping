import "server-only";
import {
  FakePaymentProvider,
  StripePaymentProvider,
  processStripeEvents,
  sendConfirmedRefunds,
  storeStripeEvent,
  type PaymentProvider,
} from "@bas/billing";
import {
  createBiddingProvider,
  freshCommitments,
  pushBiddingAccounts,
  type BiddingProvider,
} from "@bas/bidmanager";
import { FakeVatChecker, ViesVatChecker, type VatChecker } from "@bas/customers";
import { readSettings } from "@bas/db/settings";
import { FakeKycProvider, type KycProvider } from "@bas/kyc";
import { createHmac } from "node:crypto";
import { getDb } from "./db";
import { getEnv } from "./env";

// One instance per process, kept on globalThis so dev hot reloads reuse it.
const store = globalThis as unknown as {
  basPayments?: PaymentProvider;
  basStripe?: StripePaymentProvider;
  basKyc?: KycProvider;
  basVat?: VatChecker;
  basBidding?: BiddingProvider;
};

/** Keeps only the path and query of a same-site URL, so fake pages never redirect off-site. */
export function sitePath(url: string): string {
  const parsed = new URL(url, getEnv().BETTER_AUTH_URL);
  return parsed.origin === new URL(getEnv().BETTER_AUTH_URL).origin
    ? `${parsed.pathname}${parsed.search}`
    : "/";
}

/** The Stripe connector, or null while payments are faked. */
export function getStripe(): StripePaymentProvider | null {
  const env = getEnv();
  if (env.PAYMENT_PROVIDER !== "stripe") return null;
  store.basStripe ??= new StripePaymentProvider({
    secretKey: env.STRIPE_SECRET_KEY!,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
  });
  return store.basStripe;
}

/** PAYMENT_PROVIDER (plan §6): Stripe, or the fake checkout kept on our own pages. */
export function getPaymentProvider(): PaymentProvider {
  const stripe = getStripe();
  if (stripe) return stripe;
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
  // A paid deposit changes the customer's BidManager limits: send them now, not in 30 s.
  await pushBiddingNow();
}

/** BIDDING_PROVIDER (plan §4.4): the BidManager API, or the fake kept in our own tables. */
export function getBiddingProvider(): BiddingProvider {
  const env = getEnv();
  store.basBidding ??= createBiddingProvider(env.BIDDING_PROVIDER, getDb().db, {
    apiKey: env.BIDMANAGER_API_KEY,
    baseUrl: env.BIDMANAGER_BASE_URL,
  });
  return store.basBidding;
}

/** Pushes changed customers to BidManager now; failures stay on the row for the worker to retry. */
export async function pushBiddingNow(): Promise<void> {
  try {
    await pushBiddingAccounts(getDb().db, getBiddingProvider(), { limit: 10 });
  } catch (error) {
    console.error("pushing to BidManager failed; the worker retries", error);
  }
}

/**
 * After staff reserve or the push confirms: sends refunds BidManager already confirmed, then
 * applies their events. Failures stay on the reservation for the worker's `refunds.send`.
 */
export async function sendRefundsNow(): Promise<void> {
  try {
    const { db } = getDb();
    await sendConfirmedRefunds(db, getPaymentProvider(), {
      commitmentsFor: (userIds) => freshCommitments(db, getBiddingProvider(), userIds),
    });
  } catch (error) {
    console.error("sending refunds failed; the worker retries", error);
  }
  await processPaymentEventsNow();
}

export const fakeBiddingEnabled = () => getEnv().BIDDING_PROVIDER === "fake";

/** The deep-link templates (plan §4.4): BidManager's, or the local fake app's pages. */
export async function biddingLinkTemplates(): Promise<{ signIn: string; lot: string }> {
  if (fakeBiddingEnabled()) {
    return {
      signIn: "/fake/bidmanager/login/{code}",
      lot: "/fake/bidmanager/lot/{provider}/USA/{lotNumber}",
    };
  }
  const settings = await readSettings(getDb().db, [
    "bidmanager.deeplink_signin_template",
    "bidmanager.deeplink_lot_template",
  ]);
  return {
    signIn: settings["bidmanager.deeplink_signin_template"],
    lot: settings["bidmanager.deeplink_lot_template"],
  };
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
