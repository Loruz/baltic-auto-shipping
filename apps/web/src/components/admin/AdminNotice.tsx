import { Alert, AlertDescription } from "@/components/ui/alert";

/** Staff-facing texts for the ?error= codes the admin actions send back (plan §4.6, §5). */
const ERRORS: Record<string, string> = {
  DEPOSIT_NOT_FOUND: "This deposit does not exist.",
  NOTHING_TO_REFUND: "Nothing is left on this deposit.",
  AMOUNT_TOO_HIGH: "The amount is more than what is left on the deposit.",
  INVALID_AMOUNT: "Enter the amount as a number, for example 969 or 969,50.",
  INVALID_MANUAL_PAYMENT: "Enter the limit, the amount received and a reference.",
  LIMIT_ABOVE_MAXIMUM:
    "That would take the customer above their maximum limit. Raise their maximum first.",
  REASON_REQUIRED: "Enter a reason. It is saved with the deposit and in the audit log.",
  INVALID_PLAN_TERMS:
    "Check the preset: it needs a name and a limit above 0; cars at once must be empty or above 0.",
  CUSTOMER_NOT_FOUND: "No customer has this email address.",
  PLAN_NOT_AVAILABLE: "This preset does not exist.",
  RATE_CARD_NOT_FOUND: "This rate card does not exist.",
  NOT_A_DRAFT: "Only drafts can be changed. Make a new draft from this card instead.",
  NAME_REQUIRED: "Give the rate card a name.",
};

const DONE: Record<string, string> = {
  refund: "Refund sent. The customer's limit was reduced to match.",
  forfeit: "Forfeit recorded. The customer's limit was reduced to match.",
  apply_to_purchase: "Amount applied to the car price. The limit was reduced to match.",
  manual_payment: "Payment recorded. The customer's limit grew at once.",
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
