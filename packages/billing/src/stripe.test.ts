/**
 * The Stripe connector against a fetch stand-in: what it sends to Stripe, and webhook signatures.
 * No network; the live behaviour is checked by hand in test mode (infra/runbooks/stripe-test-mode.md).
 */
import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { StripePaymentProvider } from "./stripe.ts";
import { toPaymentEvent } from "./stripe-events.ts";

interface Sent {
  method: string;
  path: string;
  idempotencyKey: string | null;
  form: URLSearchParams;
}

/** Answers each request with the next body, and records what was sent. */
function fakeStripe(...bodies: unknown[]) {
  const sent: Sent[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const target = new URL(String(url));
    sent.push({
      method: init?.method ?? "GET",
      path: `${target.pathname}${target.search}`,
      idempotencyKey: headers.get("idempotency-key"),
      form: new URLSearchParams(typeof init?.body === "string" ? init.body : ""),
    });
    return new Response(JSON.stringify(bodies.shift() ?? {}), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const provider = new StripePaymentProvider({
    secretKey: "sk_test_123",
    webhookSecret: "whsec_test",
    fetchImpl,
  });
  return { provider, sent };
}

describe("StripePaymentProvider", () => {
  it("opens an EUR checkout for card or EU bank transfer, keyed on the deposit", async () => {
    const { provider, sent } = fakeStripe({
      id: "cs_test_1",
      object: "checkout.session",
      url: "https://checkout.stripe.com/c/pay/cs_test_1",
    });
    const session = await provider.createCheckout({
      depositId: 42,
      amountEurCents: 96_900,
      customerId: "cus_1",
      successUrl: "https://bas.example/lt/account?payment=done",
      cancelUrl: "https://bas.example/lt/get-access",
      locale: "lt",
    });
    expect(session).toEqual({
      sessionId: "cs_test_1",
      url: "https://checkout.stripe.com/c/pay/cs_test_1",
    });
    const [call] = sent;
    expect(call).toMatchObject({ method: "POST", path: "/v1/checkout/sessions" });
    expect(call!.idempotencyKey).toBe("checkout-42");
    const form = Object.fromEntries(call!.form);
    expect(form).toMatchObject({
      mode: "payment",
      customer: "cus_1",
      locale: "lt",
      "line_items[0][price_data][currency]": "eur",
      "line_items[0][price_data][unit_amount]": "96900",
      "allowed_payment_method_types[0]": "card",
      "allowed_payment_method_types[1]": "customer_balance",
      "payment_method_options[customer_balance][funding_type]": "bank_transfer",
      "payment_method_options[customer_balance][bank_transfer][type]": "eu_bank_transfer",
      "metadata[deposit_id]": "42",
      "payment_intent_data[metadata][deposit_id]": "42",
    });
    // The newest API rejects the old static list (API 2026-09-30 and later).
    expect(form).not.toHaveProperty("payment_method_types[0]");
  });

  it("refunds with the reservation's key and marks the refund as ours", async () => {
    const { provider, sent } = fakeStripe({ id: "re_1", object: "refund" });
    expect(await provider.refund("pi_1", 50_000, "refund-req-7")).toEqual({
      refundObjectId: "re_1",
    });
    expect(sent[0]!.idempotencyKey).toBe("refund-req-7");
    expect(Object.fromEntries(sent[0]!.form)).toMatchObject({
      payment_intent: "pi_1",
      amount: "50000",
      "metadata[initiated_by]": "platform",
      "metadata[refund_request_key]": "refund-req-7",
    });
  });

  it("finds Stripe's transfer instructions page for an awaited bank transfer", async () => {
    const { provider, sent } = fakeStripe({
      id: "cs_test_1",
      object: "checkout.session",
      payment_intent: {
        id: "pi_1",
        object: "payment_intent",
        next_action: {
          type: "display_bank_transfer_instructions",
          display_bank_transfer_instructions: {
            hosted_instructions_url: "https://payments.stripe.com/bank_transfers/instructions/x",
          },
        },
      },
    });
    expect(await provider.transferInstructionsUrl("cs_test_1")).toBe(
      "https://payments.stripe.com/bank_transfers/instructions/x",
    );
    expect(sent[0]!.path).toBe("/v1/checkout/sessions/cs_test_1?expand[0]=payment_intent");
  });

  it("accepts a correctly signed webhook and refuses a forged one", () => {
    const { provider } = fakeStripe();
    const payload = JSON.stringify({
      id: "evt_1",
      object: "event",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_test_1",
          object: "checkout.session",
          payment_status: "paid",
          payment_intent: "pi_1",
          metadata: { deposit_id: "42" },
        },
      },
    });
    const signer = new Stripe("sk_test_123");
    const good = signer.webhooks.generateTestHeaderString({ payload, secret: "whsec_test" });
    const event = provider.verifyWebhook(payload, good);
    expect(toPaymentEvent(event)).toEqual({
      type: "deposit.paid",
      depositId: 42,
      paymentObjectId: "pi_1",
      method: null,
    });

    const forged = signer.webhooks.generateTestHeaderString({ payload, secret: "whsec_other" });
    expect(() => provider.verifyWebhook(payload, forged)).toThrow();
    expect(() => provider.verifyWebhook(payload.replace("42", "43"), good)).toThrow();
  });
});
