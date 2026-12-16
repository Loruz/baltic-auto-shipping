/** Expected refusals a page can show the user. Anything else is a bug and is thrown as Error. */
export const BILLING_ERRORS = [
  "PLAN_NOT_AVAILABLE",
  "LIMIT_BELOW_MINIMUM",
  "LIMIT_ABOVE_MAXIMUM",
  "LIMIT_NOT_A_STEP",
  "NO_EXCHANGE_RATE",
  "TRANSFER_PENDING",
  "DEPOSIT_NOT_FOUND",
  "NOTHING_TO_REFUND",
  "AMOUNT_TOO_HIGH",
  "INVALID_PLAN_TERMS",
  "INVALID_MANUAL_PAYMENT",
  "CUSTOMER_NOT_FOUND",
  "REFUND_BLOCKED_WON_CARS",
  "REFUND_BLOCKED_ACTIVE_BIDS",
  "REFUND_NOT_PENDING",
  "REFUND_ALREADY_SENT",
  "REFUND_NOT_CONFIRMED",
  "WON_CAR_NOT_OPEN",
  "REASON_REQUIRED",
] as const;
export type BillingErrorCode = (typeof BILLING_ERRORS)[number];

export class BillingError extends Error {
  constructor(readonly code: BillingErrorCode) {
    super(code);
    this.name = "BillingError";
  }
}
