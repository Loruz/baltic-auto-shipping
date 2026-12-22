import type { BiddingState, CustomerState } from "@bas/bidmanager";
import { Badge } from "@/components/ui/badge";
import type { AdminMessages } from "@/server/admin-i18n";

const STATE_TONE = {
  suspended: "danger",
  awaiting_transfer: "warning",
  ready: "success",
  kyc_pending: "info",
  onboarding: "neutral",
} as const satisfies Record<CustomerState, string>;

const BIDDING_TONE = {
  on: "success",
  off: "neutral",
  unconfirmed: "warning",
  setting_up: "info",
  none: "neutral",
} as const satisfies Record<BiddingState, string>;

/** A customer's overall state, in words (the colour only supports it). */
export function StateBadge({ state, t }: { state: CustomerState; t: AdminMessages }) {
  return <Badge variant={STATE_TONE[state]}>{t.states[state]}</Badge>;
}

/** Where the customer's BidManager account stands. */
export function BiddingBadge({ bidding, t }: { bidding: BiddingState; t: AdminMessages }) {
  return <Badge variant={BIDDING_TONE[bidding]}>{t.bidding[bidding]}</Badge>;
}
