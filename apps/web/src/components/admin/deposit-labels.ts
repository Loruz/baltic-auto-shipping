import type { AdminDepositRow } from "@bas/billing";

/** Staff-facing names for deposit statuses and payment methods (/admin is English only). */
export const DEPOSIT_STATUS: Record<AdminDepositRow["status"], string> = {
  pending: "Waiting for payment",
  succeeded: "Paid",
  failed: "Failed",
  canceled: "Canceled",
  closed: "Closed",
};

/** Transfers and manual payments are always marked; a paid deposit without a method was a card. */
export function paymentMethodLabel(
  deposit: Pick<AdminDepositRow, "paymentMethod" | "succeededAt">,
) {
  if (deposit.paymentMethod === "bank_transfer") return "Bank transfer";
  if (deposit.paymentMethod === "manual") return "Recorded by staff";
  if (deposit.paymentMethod === "card" || deposit.succeededAt) return "Card";
  return "–";
}
