import type { RateCardStatus } from "@bas/pricing/server";

export const RATE_CARD_STATUS: Record<RateCardStatus, string> = {
  draft: "Draft",
  active: "Active: customers see it",
  archived: "Archived",
};
