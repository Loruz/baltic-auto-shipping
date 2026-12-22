/**
 * Stripe webhook (plan §4.3 "Stripe webhook"): checks the signature, stores the event once and
 * answers 200. Processing is the `stripe.process` job's work; it is also started here so a paid
 * deposit shows within seconds, but a failure there never fails the webhook.
 */
import { storeStripeEvent } from "@bas/billing";
import { getDb } from "@/server/db";
import { getStripe, processPaymentEventsNow } from "@/server/providers";

export async function POST(request: Request) {
  const stripe = getStripe();
  if (!stripe) return Response.json({ error: "Stripe is not enabled" }, { status: 404 });

  const signature = request.headers.get("stripe-signature");
  if (!signature) return Response.json({ error: "missing signature" }, { status: 400 });
  // The signature covers the exact bytes Stripe sent, so the body is read as text, not JSON.
  const rawBody = await request.text();
  let event;
  try {
    event = stripe.verifyWebhook(rawBody, signature);
  } catch {
    return Response.json({ error: "invalid signature" }, { status: 400 });
  }

  await storeStripeEvent(getDb().db, event);
  await processPaymentEventsNow();
  return Response.json({ received: true });
}
