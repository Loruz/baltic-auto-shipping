import type { AdminDepositRow } from "@bas/billing";

/** Badge colour of a deposit's status; the words come from the admin messages. */
export const DEPOSIT_TONE = {
  pending: "warning",
  succeeded: "success",
  failed: "danger",
  canceled: "neutral",
  closed: "neutral",
} as const satisfies Record<AdminDepositRow["status"], string>;

/**
 * Which payment method to name. Transfers and manual payments are always marked; a paid deposit
 * without a method was a card.
 */
export function paymentMethodKey(
  deposit: Pick<AdminDepositRow, "paymentMethod" | "succeededAt">,
): "bank_transfer" | "manual" | "card" | "none" {
  if (deposit.paymentMethod === "bank_transfer" || deposit.paymentMethod === "manual") {
    return deposit.paymentMethod;
  }
  return deposit.paymentMethod === "card" || deposit.succeededAt ? "card" : "none";
}
