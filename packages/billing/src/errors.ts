/** Expected refusals a page can show the user. Anything else is a bug and is thrown as Error. */
export const BILLING_ERRORS = [
  "EMAIL_NOT_VERIFIED",
  "KYC_REQUIRED",
  "PLAN_NOT_AVAILABLE",
  "ALREADY_ON_PLAN",
  "NOT_AN_UPGRADE",
  "TRANSFER_PENDING",
  "DEPOSIT_NOT_FOUND",
  "NOTHING_TO_REFUND",
  "AMOUNT_TOO_HIGH",
  "REFUND_BLOCKED",
  "INVALID_PLAN_TERMS",
  "CUSTOMER_NOT_FOUND",
] as const;
export type BillingErrorCode = (typeof BILLING_ERRORS)[number];

export class BillingError extends Error {
  constructor(readonly code: BillingErrorCode) {
    super(code);
    this.name = "BillingError";
  }
}
