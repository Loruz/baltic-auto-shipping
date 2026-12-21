/** Types shared by the payment providers and the deposit logic. */
import type { paymentMethod, txOrigin } from "@bas/db/schema";

export type PaymentMethod = (typeof paymentMethod.enumValues)[number];
export type TxOrigin = (typeof txOrigin.enumValues)[number];

/**
 * A Stripe event reduced to what the deposit logic needs. Disputes are not handled here: Stripe
 * emails the broker and support acts by hand (C7).
 */
export type PaymentEvent =
  | {
      type: "deposit.paid";
      depositId: number;
      paymentObjectId: string;
      /** Unknown when Checkout completes as paid; kept from earlier events if already set. */
      method: PaymentMethod | null;
    }
  | { type: "deposit.awaiting_transfer"; depositId: number }
  | { type: "deposit.failed"; depositId: number }
  | { type: "deposit.canceled"; depositId: number }
  | {
      type: "refund.created";
      refundObjectId: string;
      paymentObjectId: string;
      amountEurCents: number;
      origin: TxOrigin;
      refundRequestKey?: string;
    }
  | { type: "refund.failed"; refundObjectId: string; paymentObjectId: string }
  | { type: "transfer.funded"; customerId: string; amountEurCents: number };

export interface CheckoutRequest {
  depositId: number;
  amountEurCents: number;
  customerId: string;
  successUrl: string;
  cancelUrl: string;
  /** The language of the checkout page. */
  locale?: "lt" | "en";
}

export interface PaymentProvider {
  /** Creates the payment-side customer (Stripe needs one for the bank-transfer IBAN). */
  createCustomer(input: { userId: string; email: string; name: string }): Promise<string>;
  createCheckout(request: CheckoutRequest): Promise<{ sessionId: string; url: string }>;
  /** Closes an unpaid checkout so it can't be paid later. Throws if it was already completed. */
  expireCheckout(sessionId: string): Promise<void>;
  /** Include initiated_by=platform and refund_request_key=idempotencyKey in refund metadata. */
  refund(
    paymentObjectId: string,
    amountEurCents: number,
    idempotencyKey: string,
  ): Promise<{ refundObjectId: string }>;
  /** The provider's page with the IBAN and reference while a bank transfer is awaited, if any. */
  transferInstructionsUrl(sessionId: string): Promise<string | null>;
}
