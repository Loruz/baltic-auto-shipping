import type { RateCardStatus } from "@bas/pricing/server";

/** Badge colour of a rate card's status; the words come from the admin messages. */
export const RATE_CARD_TONE = {
  draft: "info",
  active: "success",
  archived: "neutral",
} as const satisfies Record<RateCardStatus, string>;
