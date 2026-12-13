import { Alert, AlertDescription } from "@/components/ui/alert";

/** Staff-facing texts for the ?error= codes the admin actions send back (plan §4.5, §5). */
const ERRORS: Record<string, string> = {
  DEPOSIT_NOT_FOUND: "This deposit does not exist.",
  NOTHING_TO_REFUND: "Nothing is left on this deposit.",
  AMOUNT_TOO_HIGH: "The amount is more than what is left on the deposit.",
  REFUND_BLOCKED:
    "Refund blocked: the customer has active bids or an unpaid won car. Settle those first.",
  INVALID_AMOUNT: "Enter the amount as a number, for example 135 or 135,50.",
  REASON_REQUIRED: "Enter a reason. It is saved with the deposit and in the audit log.",
  INVALID_PLAN_TERMS:
    "Check the plan: it needs a name, and the deposit, buying power and bids must be above 0.",
  CUSTOMER_NOT_FOUND: "No customer has this email address.",
  PLAN_NOT_AVAILABLE: "This plan does not exist.",
  RATE_CARD_NOT_FOUND: "This rate card does not exist.",
  NOT_A_DRAFT: "Only drafts can be changed. Make a new draft from this card instead.",
  NAME_REQUIRED: "Give the rate card a name.",
};

const DONE: Record<string, string> = {
  refund: "Refund sent. Buying power was reduced to match.",
  forfeit: "Forfeit recorded. Buying power was reduced to match.",
  apply_to_purchase: "Amount applied to the car price. Buying power was reduced to match.",
  dispute_open: "Test dispute opened. Buying power was revoked.",
  dispute_won: "Test dispute closed as won. Buying power was restored.",
  dispute_lost: "Test dispute closed as lost.",
  published: "Rate card published. Customers see these prices now.",
  renamed: "Name and notes saved.",
};

export function AdminNotice({ error, done }: { error?: unknown; done?: unknown }) {
  if (typeof error === "string") {
    return (
      <Alert variant="destructive" className="max-w-3xl">
        <AlertDescription>{ERRORS[error] ?? `Something went wrong (${error}).`}</AlertDescription>
      </Alert>
    );
  }
  if (typeof done === "string" && DONE[done]) {
    return (
      <Alert variant="success" className="max-w-3xl">
        <AlertDescription>{DONE[done]}</AlertDescription>
      </Alert>
    );
  }
  return null;
}
