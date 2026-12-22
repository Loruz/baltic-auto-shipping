/**
 * The real payment provider (`PAYMENT_PROVIDER=stripe`, plan §4.3): Stripe Checkout in EUR with a
 * card or an EU bank transfer to a virtual IBAN, refunds, and webhook signature checks. Everything
 * Stripe reports comes back as webhook events, which go through the same inbox and processing as
 * the fake's (stripe-events.ts).
 */
import Stripe from "stripe";
import type { CheckoutRequest, PaymentProvider } from "./types.ts";

/**
 * The country of the virtual IBAN shown for bank transfers. Stripe offers DE, FR, IE and NL (not
 * LT); any of them is a normal SEPA transfer for the customer.
 */
export const TRANSFER_IBAN_COUNTRY = "DE";

export interface StripePaymentProviderOptions {
  secretKey: string;
  /** Needed only where webhooks arrive (the web app); the worker only sends refunds. */
  webhookSecret?: string;
  /** For tests: a fetch stand-in instead of the network. */
  fetchImpl?: typeof fetch;
}

export class StripePaymentProvider implements PaymentProvider {
  private readonly stripe: Stripe;
  private readonly webhookSecret: string | undefined;

  constructor(options: StripePaymentProviderOptions) {
    this.stripe = new Stripe(options.secretKey, {
      maxNetworkRetries: 2,
      timeout: 20_000,
      ...(options.fetchImpl ? { httpClient: Stripe.createFetchHttpClient(options.fetchImpl) } : {}),
    });
    this.webhookSecret = options.webhookSecret;
  }

  /** One Stripe customer per user; the key makes a retried call return the same one. */
  async createCustomer(input: { userId: string; email: string; name: string }): Promise<string> {
    const customer = await this.stripe.customers.create(
      { email: input.email, name: input.name, metadata: { user_id: input.userId } },
      { idempotencyKey: `customer-${input.userId}` },
    );
    return customer.id;
  }

  async createCheckout(request: CheckoutRequest): Promise<{ sessionId: string; url: string }> {
    const metadata = { deposit_id: String(request.depositId) };
    const session = await this.stripe.checkout.sessions.create(
      {
        mode: "payment",
        customer: request.customerId,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "eur",
              unit_amount: request.amountEurCents,
              product_data: { name: `Bidding deposit #${request.depositId}` },
            },
          },
        ],
        // Card, or an EU bank transfer through the customer's balance (plan §4.3, C11).
        allowed_payment_method_types: ["card", "customer_balance"],
        payment_method_options: {
          customer_balance: {
            funding_type: "bank_transfer",
            bank_transfer: {
              type: "eu_bank_transfer",
              eu_bank_transfer: { country: TRANSFER_IBAN_COUNTRY },
            },
          },
        },
        metadata,
        payment_intent_data: { metadata },
        ...(request.locale ? { locale: request.locale } : {}),
        success_url: request.successUrl,
        cancel_url: request.cancelUrl,
      },
      { idempotencyKey: `checkout-${request.depositId}` },
    );
    if (!session.url)
      throw new Error(`Stripe returned checkout session ${session.id} without a URL`);
    return { sessionId: session.id, url: session.url };
  }

  async expireCheckout(sessionId: string): Promise<void> {
    await this.stripe.checkout.sessions.expire(sessionId);
  }

  async refund(
    paymentObjectId: string,
    amountEurCents: number,
    idempotencyKey: string,
  ): Promise<{ refundObjectId: string }> {
    const refund = await this.stripe.refunds.create(
      {
        payment_intent: paymentObjectId,
        amount: amountEurCents,
        metadata: { initiated_by: "platform", refund_request_key: idempotencyKey },
      },
      // The reservation's own key (plan §4.6): a lost answer retried later makes no second refund.
      { idempotencyKey },
    );
    return { refundObjectId: refund.id };
  }

  /** Stripe's page with the IBAN and reference, while a bank transfer is awaited. */
  async transferInstructionsUrl(sessionId: string): Promise<string | null> {
    const session = await this.stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["payment_intent"],
    });
    const intent = session.payment_intent;
    if (!intent || typeof intent === "string") return null;
    return intent.next_action?.display_bank_transfer_instructions?.hosted_instructions_url ?? null;
  }

  /**
   * Checks a webhook's signature against the raw body and returns the event. Throws when the
   * signature is wrong or too old.
   */
  verifyWebhook(rawBody: string, signature: string): Stripe.Event {
    if (!this.webhookSecret) throw new Error("STRIPE_WEBHOOK_SECRET is not set");
    return this.stripe.webhooks.constructEvent(rawBody, signature, this.webhookSecret);
  }
}
