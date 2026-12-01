/**
 * Stripe events → payment events (plan §4.2 "Stripe webhook"). The fake provider writes events of
 * the same shape, so this mapping runs locally too.
 */
import type { Db, Tx } from "@bas/db";
import { stripeEvents } from "@bas/db/schema";
import type Stripe from "stripe";
import type { PaymentEvent } from "./types.ts";

/** Stores a verified event once (`ON CONFLICT DO NOTHING`). Returns true if it was new. */
export async function storeStripeEvent(db: Db | Tx, event: Stripe.Event): Promise<boolean> {
  const rows = await db
    .insert(stripeEvents)
    .values({ id: event.id, type: event.type, payload: event })
    .onConflictDoNothing()
    .returning({ id: stripeEvents.id });
  return rows.length > 0;
}

const idOf = (value: string | { id: string } | null | undefined) =>
  typeof value === "string" ? value : (value?.id ?? null);

function depositIdOf(session: Stripe.Checkout.Session): number {
  const depositId = Number(session.metadata?.deposit_id);
  if (!Number.isSafeInteger(depositId) || depositId <= 0) {
    throw new Error(`Checkout session ${session.id} has no deposit_id metadata`);
  }
  return depositId;
}

function paymentOf(session: Stripe.Checkout.Session): string {
  const id = idOf(session.payment_intent);
  if (!id) throw new Error(`Checkout session ${session.id} has no payment intent`);
  return id;
}

/** The payment event for a Stripe event, or null when the event changes nothing here. */
export function toPaymentEvent(event: Stripe.Event): PaymentEvent | null {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      if (session.payment_status === "paid") {
        return {
          type: "deposit.paid",
          depositId: depositIdOf(session),
          paymentObjectId: paymentOf(session),
          method: null,
        };
      }
      // Bank transfer: the customer has the IBAN; nothing is granted until the money arrives.
      if (session.payment_status === "unpaid") {
        return { type: "deposit.awaiting_transfer", depositId: depositIdOf(session) };
      }
      return null;
    }
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object;
      return {
        type: "deposit.paid",
        depositId: depositIdOf(session),
        paymentObjectId: paymentOf(session),
        method: "bank_transfer",
      };
    }
    case "checkout.session.async_payment_failed":
      return { type: "deposit.failed", depositId: depositIdOf(event.data.object) };
    case "checkout.session.expired":
      return { type: "deposit.canceled", depositId: depositIdOf(event.data.object) };

    // Stripe: "Listen to refund.created for information about the refund" (not charge.refunded).
    case "refund.created": {
      const refund = event.data.object;
      if (refund.status === "failed" || refund.status === "canceled") return null;
      const paymentObjectId = idOf(refund.payment_intent);
      if (!paymentObjectId) throw new Error(`Refund ${refund.id} has no payment intent`);
      return {
        type: "refund.created",
        refundObjectId: refund.id,
        paymentObjectId,
        amountEurCents: refund.amount,
        origin: refund.metadata?.initiated_by === "platform" ? "platform" : "stripe_dashboard",
        refundRequestKey: refund.metadata?.refund_request_key,
      };
    }
    case "refund.failed": {
      const refund = event.data.object;
      return {
        type: "refund.failed",
        refundObjectId: refund.id,
        paymentObjectId: idOf(refund.payment_intent) ?? "",
      };
    }

    case "charge.dispute.created": {
      const dispute = event.data.object;
      const paymentObjectId = idOf(dispute.payment_intent);
      if (!paymentObjectId) throw new Error(`Dispute ${dispute.id} has no payment intent`);
      return {
        type: "dispute.opened",
        disputeObjectId: dispute.id,
        paymentObjectId,
        amountEurCents: dispute.amount,
      };
    }
    case "charge.dispute.closed": {
      const dispute = event.data.object;
      return { type: "dispute.closed", disputeObjectId: dispute.id, won: dispute.status === "won" };
    }

    case "customer_cash_balance_transaction.created": {
      const transaction = event.data.object;
      if (transaction.type !== "funded") return null;
      return {
        type: "transfer.funded",
        customerId: idOf(transaction.customer) ?? "",
        amountEurCents: transaction.net_amount,
      };
    }
    default:
      return null;
  }
}

/** Event types to enable on the Stripe webhook endpoint. */
export const STRIPE_EVENT_TYPES = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "refund.created",
  "refund.failed",
  "charge.dispute.created",
  "charge.dispute.closed",
  "customer_cash_balance_transaction.created",
] as const satisfies readonly Stripe.Event.Type[];
