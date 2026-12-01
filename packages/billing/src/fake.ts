/**
 * Offline stand-in for Stripe (`PAYMENT_PROVIDER=fake`, never in production). It produces events in
 * Stripe's shape, which go through the same inbox and processing as real webhooks. Event IDs are
 * derived from the object, so pressing a fake button twice stores one event.
 */
import { createHash, randomUUID } from "node:crypto";
import type Stripe from "stripe";
import type { CheckoutRequest, PaymentProvider } from "./types.ts";

function fakeEvent(type: string, object: Record<string, unknown>, key: string): Stripe.Event {
  return {
    id: `evt_fake_${createHash("sha256").update(`${type}:${key}`).digest("hex").slice(0, 24)}`,
    object: "event",
    type,
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    data: { object },
  } as unknown as Stripe.Event;
}

const paymentIntentFor = (depositId: number) => `pi_fake_${depositId}`;

function session(sessionId: string, depositId: number, paymentStatus: "paid" | "unpaid") {
  return {
    id: sessionId,
    object: "checkout.session",
    payment_status: paymentStatus,
    payment_intent: paymentIntentFor(depositId),
    metadata: { deposit_id: String(depositId) },
  };
}

/** Builders for the events the fake checkout page and the tests send. */
export const fakeStripeEvents = {
  paymentIntentFor,
  checkoutCompleted: (sessionId: string, depositId: number, paid: boolean) =>
    fakeEvent(
      "checkout.session.completed",
      session(sessionId, depositId, paid ? "paid" : "unpaid"),
      sessionId,
    ),
  asyncPaymentSucceeded: (sessionId: string, depositId: number) =>
    fakeEvent(
      "checkout.session.async_payment_succeeded",
      session(sessionId, depositId, "paid"),
      sessionId,
    ),
  asyncPaymentFailed: (sessionId: string, depositId: number) =>
    fakeEvent(
      "checkout.session.async_payment_failed",
      session(sessionId, depositId, "unpaid"),
      sessionId,
    ),
  expired: (sessionId: string, depositId: number) =>
    fakeEvent("checkout.session.expired", session(sessionId, depositId, "unpaid"), sessionId),
  refundCreated: (input: {
    refundId: string;
    paymentIntent: string;
    amountEurCents: number;
    initiatedBy?: "platform";
    refundRequestKey?: string;
  }) =>
    fakeEvent(
      "refund.created",
      {
        id: input.refundId,
        object: "refund",
        status: "succeeded",
        amount: input.amountEurCents,
        currency: "eur",
        payment_intent: input.paymentIntent,
        metadata: {
          ...(input.initiatedBy ? { initiated_by: input.initiatedBy } : {}),
          ...(input.refundRequestKey ? { refund_request_key: input.refundRequestKey } : {}),
        },
      },
      input.refundId,
    ),
  disputeCreated: (input: { disputeId: string; paymentIntent: string; amountEurCents: number }) =>
    fakeEvent(
      "charge.dispute.created",
      {
        id: input.disputeId,
        object: "dispute",
        status: "needs_response",
        amount: input.amountEurCents,
        currency: "eur",
        payment_intent: input.paymentIntent,
      },
      input.disputeId,
    ),
  disputeClosed: (input: { disputeId: string; won: boolean }) =>
    fakeEvent(
      "charge.dispute.closed",
      { id: input.disputeId, object: "dispute", status: input.won ? "won" : "lost" },
      input.disputeId,
    ),
  transferFunded: (input: { customerId: string; amountEurCents: number }) =>
    fakeEvent(
      "customer_cash_balance_transaction.created",
      {
        id: `ccsbtxn_fake_${randomUUID()}`,
        object: "customer_cash_balance_transaction",
        type: "funded",
        customer: input.customerId,
        currency: "eur",
        net_amount: input.amountEurCents,
      },
      randomUUID(),
    ),
};

export interface FakePaymentProviderOptions {
  /** Where the fake checkout page for a session lives (a web route). */
  checkoutUrl: (sessionId: string, request: CheckoutRequest) => string;
  /** Receives the events Stripe would send by webhook; normally `storeStripeEvent`. */
  emit: (event: Stripe.Event) => Promise<unknown>;
}

/** The deposit ID is part of the fake session ID, so the checkout page needs no lookup table. */
export function depositIdOfFakeSession(sessionId: string): number | null {
  const match = /^cs_fake_(\d+)_[0-9a-f]+$/.exec(sessionId);
  return match ? Number(match[1]) : null;
}

export class FakePaymentProvider implements PaymentProvider {
  constructor(private readonly options: FakePaymentProviderOptions) {}

  async createCustomer({ userId }: { userId: string }) {
    return `cus_fake_${userId}`;
  }

  async createCheckout(request: CheckoutRequest) {
    const sessionId = `cs_fake_${request.depositId}_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    return { sessionId, url: this.options.checkoutUrl(sessionId, request) };
  }

  async expireCheckout(sessionId: string) {
    const depositId = depositIdOfFakeSession(sessionId);
    if (depositId !== null) await this.options.emit(fakeStripeEvents.expired(sessionId, depositId));
  }

  async refund(paymentObjectId: string, amountEurCents: number, idempotencyKey: string) {
    const refundObjectId = `re_fake_${createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 16)}`;
    await this.options.emit(
      fakeStripeEvents.refundCreated({
        refundId: refundObjectId,
        paymentIntent: paymentObjectId,
        amountEurCents,
        initiatedBy: "platform",
        refundRequestKey: idempotencyKey,
      }),
    );
    return { refundObjectId };
  }
}
