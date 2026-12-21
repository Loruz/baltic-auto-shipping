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
  INVALID_PLAN_TERMS: "Check the preset: it needs a name and a limit above 0.",
  CUSTOMER_NOT_FOUND: "No customer has this email address.",
  PLAN_NOT_AVAILABLE: "This preset does not exist.",
  RATE_CARD_NOT_FOUND: "This rate card does not exist.",
  NOT_A_DRAFT: "Only drafts can be changed. Make a new draft from this card instead.",
  NAME_REQUIRED: "Give the rate card a name.",
  NOT_UNSETTLED: "This car is not waiting to be settled any more.",
  REFUND_BLOCKED_WON_CARS:
    "The customer has won cars that are not settled. Settle them, or close one with a forfeit, first.",
  REFUND_BLOCKED_ACTIVE_BIDS:
    "The customer's active bids need more limit than this refund leaves. Wait until those auctions end, or refund less.",
  REFUND_NOT_PENDING: "This refund is no longer waiting: it was completed or cancelled.",
  REFUND_ALREADY_SENT:
    "The refund was already sent to the payment provider, so it can't be cancelled.",
  REFUND_NOT_CONFIRMED: "BidManager has not confirmed the lower limit yet. Try again in a minute.",
  WON_CAR_NOT_OPEN: "That won car is no longer waiting to be settled.",
  REQUEST_NOT_OPEN: "This request was already answered.",
  NO_BIDMANAGER_CUSTOMER:
    "The customer has no BidManager account yet (no paid deposit). Grant access after their first deposit.",
  ACCOUNT_REQUIRED: "Pick the BidManager auction account to assign.",
  GRANT_UNRESOLVED:
    "An earlier grant of this request may have gone through in BidManager. Grant the same account again first.",
  ACCOUNT_NOT_ALLOWED:
    "Only US auction accounts can be assigned. Canadian accounts are not offered yet.",
  BM_CUSTOMER_NOT_FOUND: "BidManager has no customer with that ID or code.",
  BM_CUSTOMER_LINKED_ELSEWHERE: "That BidManager customer is already linked to another customer.",
  BM_ALREADY_LINKED: "This customer is already linked to a BidManager customer.",
  BM_NO_CREATE_PENDING: "There is no unconfirmed BidManager customer to retry for this customer.",
  IDENTIFIER_REQUIRED: "Enter the BidManager customer ID or login code.",
};

const DONE: Record<string, string> = {
  refund: "Refund sent. The customer's limit was reduced to match.",
  forfeit: "Forfeit recorded. The customer's limit was reduced to match.",
  apply_to_purchase: "Amount applied to the car price. The limit was reduced to match.",
  manual_payment: "Payment recorded. The customer's limit grew at once.",
  published: "Rate card published. Customers see these prices now.",
  renamed: "Name and notes saved.",
  settled: "Car settled. It no longer blocks a refund of the customer's deposit.",
  refund_reserved:
    "Refund started. The customer's limit went down; the money is sent once BidManager confirms.",
  refund_cancelled: "Refund cancelled. The customer's limit is back.",
  suspended: "Customer suspended. BidManager switches them off within a minute.",
  unsuspended: "Suspension lifted. BidManager switches them on again within a minute.",
  push_retried: "Sent to BidManager again. Reload in a moment to see the result.",
  bm_linked: "Linked. BidManager gets this customer's switch and limit now.",
  bm_create_retried:
    "Cleared. A new BidManager customer is created now; reload in a moment to see it.",
  access_in_progress: "Notes saved. The request is in progress.",
  access_granted: "Access granted. The auction account is assigned and the customer was emailed.",
  access_declined: "Request declined.",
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
