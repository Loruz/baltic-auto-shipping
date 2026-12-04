"use server";

/**
 * Buttons on the fake checkout and fake ID-check pages (plan §6 "Local and demo environment").
 * They produce the same events the real providers send, through the same code paths.
 */
import {
  depositForCheckout,
  depositIdOfFakeSession,
  fakeStripeEvents,
  storeStripeEvent,
} from "@bas/billing";
import { FAKE_KYC_SIGNATURE_HEADER, signFakeKycWebhook } from "@bas/kyc";
import type { Route } from "next";
import { notFound, redirect } from "next/navigation";
import { safeNextPath } from "./access";
import { getDb } from "./db";
import { receiveKycWebhook } from "./kyc-webhook";
import {
  fakeKycEnabled,
  fakeKycSecret,
  fakePaymentsEnabled,
  processPaymentEventsNow,
} from "./providers";
import { getSession } from "./session";

const OUTCOMES = ["card", "transfer", "transfer_received", "fail", "back"] as const;
type Outcome = (typeof OUTCOMES)[number];

export async function fakeCheckoutAction(formData: FormData) {
  if (!fakePaymentsEnabled()) notFound();
  const sessionId = String(formData.get("sessionId"));
  const outcome = String(formData.get("outcome")) as Outcome;
  const success = safeNextPath(String(formData.get("success")), "/");
  const cancel = safeNextPath(String(formData.get("cancel")), "/");
  if (!OUTCOMES.includes(outcome)) throw new Error(`Unknown outcome ${outcome}`);
  if (outcome === "back") redirect(cancel as Route);

  // Only the customer who started the checkout can act on it.
  const session = await getSession();
  const depositId = depositIdOfFakeSession(sessionId);
  if (!session || depositId === null) notFound();
  const { db } = getDb();
  if (!(await depositForCheckout(db, sessionId, session.user.id))) notFound();

  const event = {
    card: () => fakeStripeEvents.checkoutCompleted(sessionId, depositId, true),
    transfer: () => fakeStripeEvents.checkoutCompleted(sessionId, depositId, false),
    transfer_received: () => fakeStripeEvents.asyncPaymentSucceeded(sessionId, depositId),
    fail: () => fakeStripeEvents.asyncPaymentFailed(sessionId, depositId),
  }[outcome]();
  await storeStripeEvent(db, event);
  await processPaymentEventsNow();
  redirect((outcome === "fail" ? cancel : success) as Route);
}

export async function fakeKycAction(formData: FormData) {
  if (!fakeKycEnabled()) notFound();
  const sessionId = String(formData.get("sessionId"));
  const status = formData.get("status") === "approved" ? "approved" : "declined";
  const back = safeNextPath(String(formData.get("back")), "/");
  const body = JSON.stringify({
    sessionId,
    status,
    reason: status === "declined" ? "Declined on the test ID-check page" : undefined,
  });
  const headers = new Headers({
    [FAKE_KYC_SIGNATURE_HEADER]: signFakeKycWebhook(body, fakeKycSecret()),
  });
  await receiveKycWebhook(body, headers);
  redirect(back as Route);
}
