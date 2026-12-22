/**
 * Payments boundary (plan §4.3, §4.6). Stripe and the fake provider both feed Stripe-shaped events
 * into the `stripe_events` inbox, so deposit ↔ limit logic is written once (§6 "Payments").
 */
export const PAYMENT_PROVIDERS = ["stripe", "fake"] as const;

export * from "./admin.ts";
export * from "./deposit-price.ts";
export * from "./deposits.ts";
export * from "./errors.ts";
export * from "./fake.ts";
export * from "./ledger.ts";
export * from "./overview.ts";
export * from "./process.ts";
export * from "./refunds.ts";
export * from "./stripe-events.ts";
export * from "./stripe.ts";
export * from "./summary.ts";
export * from "./types.ts";
