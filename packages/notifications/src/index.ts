/**
 * Outbox (plan §4.8). Business code writes `notifications` rows; `sendOutbox` (the `outbox.send`
 * job) renders and sends them.
 */
import type { notificationChannel } from "@bas/db/schema";

export type NotificationChannel = (typeof notificationChannel.enumValues)[number];

export const TEMPLATES = [
  // Plan v3 §4.8. Broker messages go to every recipient in site_settings.
  "broker.deposit_succeeded",
  "broker.car_won",
  "broker.car_overdue",
  "broker.access_request",
  "broker.alert",
  // Customer emails link to the site; they never carry the BidManager login code (C9).
  "customer.deposit_succeeded",
  "customer.bidding_ready",
  "customer.car_won",
  "customer.refund_done",
  "customer.access_granted",
] as const;
export type TemplateKey = (typeof TEMPLATES)[number];

/** Delay before attempt n+1 after a failure: 1 min, 5 min, 30 min, 2 h, 6 h; then `failed`. */
export const RETRY_DELAYS_MS = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000] as const;
export * from "./email.ts";
export * from "./outbox.ts";
export * from "./send.ts";
export * from "./templates.ts";
export * from "./health.ts";
