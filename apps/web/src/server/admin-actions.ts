"use server";

/**
 * Admin buttons for deposits and plans (plan §4.5, §5). Every action re-checks the admin role;
 * expected refusals come back as `?error=CODE` on the page that sent them.
 * Step-up re-authentication for money actions (plan §4.5) is still to come.
 */
import {
  BillingError,
  createPlan,
  deductDeposit,
  fakeStripeEvents,
  refundDeposit,
  savePlan,
  storeStripeEvent,
  type PlanTerms,
} from "@bas/billing";
import type { Route } from "next";
import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { parseMoneyInput } from "@/lib/money";
import { getDb } from "./db";
import { fakePaymentsEnabled, getPaymentProvider, processPaymentEventsNow } from "./providers";
import { requireAdmin } from "./session";

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();

/** Runs a billing call; a BillingError goes back to `page` as ?error=CODE. */
async function orError(page: string, run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    if (error instanceof BillingError) redirect(`${page}?error=${error.code}` as Route);
    throw error;
  }
}

/* ───────────────────────────── Deposits ───────────────────────────── */

/** An empty amount means everything left on the deposit. */
function amountFrom(formData: FormData, page: string): number | undefined {
  const typed = text(formData, "amount");
  if (!typed) return undefined;
  const cents = parseMoneyInput(typed);
  if (cents === null) redirect(`${page}?error=INVALID_AMOUNT` as Route);
  return cents;
}

export async function refundDepositAction(formData: FormData) {
  const { user } = await requireAdmin();
  const depositId = Number(formData.get("depositId"));
  const page = `/admin/deposits/${depositId}`;
  const amountEurCents = amountFrom(formData, page);
  await orError(page, () =>
    refundDeposit(getDb().db, getPaymentProvider(), {
      depositId,
      amountEurCents,
      adminUserId: user.id,
      idempotencyKey: text(formData, "idempotencyKey"),
    }),
  );
  // The provider's own refund event arrives too; it matches the row already written.
  await processPaymentEventsNow();
  redirect(`${page}?done=refund` as Route);
}

export async function deductDepositAction(formData: FormData) {
  const { user } = await requireAdmin();
  const depositId = Number(formData.get("depositId"));
  const page = `/admin/deposits/${depositId}`;
  const kind = formData.get("kind") === "apply_to_purchase" ? "apply_to_purchase" : "forfeit";
  const reason = text(formData, "reason");
  if (!reason) redirect(`${page}?error=REASON_REQUIRED` as Route);
  const amountEurCents = amountFrom(formData, page);
  await orError(page, () =>
    deductDeposit(getDb().db, {
      depositId,
      amountEurCents,
      kind,
      reason,
      adminUserId: user.id,
      idempotencyKey: text(formData, "idempotencyKey"),
    }),
  );
  redirect(`${page}?done=${kind}` as Route);
}

/**
 * Test-only (fake payments): what Stripe sends when a cardholder disputes the payment, or when
 * the dispute ends. It goes through the same inbox and processing as a real webhook.
 */
export async function fakeDisputeAction(formData: FormData) {
  await requireAdmin();
  if (!fakePaymentsEnabled()) throw new Error("Fake payments are off");
  const depositId = Number(formData.get("depositId"));
  const step = text(formData, "step");
  const event =
    step === "open"
      ? fakeStripeEvents.disputeCreated({
          disputeId: `dp_fake_${depositId}_${randomUUID().slice(0, 8)}`,
          paymentIntent: fakeStripeEvents.paymentIntentFor(depositId),
          amountEurCents: Number(formData.get("amountEurCents")),
        })
      : fakeStripeEvents.disputeClosed({
          disputeId: text(formData, "disputeId"),
          won: step === "won",
        });
  await storeStripeEvent(getDb().db, event);
  await processPaymentEventsNow();
  redirect(`/admin/deposits/${depositId}?done=dispute_${step}` as Route);
}

/* ───────────────────────────── Plans ───────────────────────────── */

/** Deposit in EUR, buying power and per-lot cap in USD, typed as whole amounts. */
function termsFrom(formData: FormData): PlanTerms | null {
  const deposit = parseMoneyInput(text(formData, "deposit"));
  const power = parseMoneyInput(text(formData, "buyingPower"));
  const bids = Number(text(formData, "maxActiveBids"));
  const capText = text(formData, "perLotCap");
  const cap = capText ? parseMoneyInput(capText) : null;
  if (deposit === null || power === null || (capText && cap === null)) return null;
  return {
    depositEurCents: deposit,
    buyingPowerUsdCents: power,
    maxActiveBids: bids,
    maxBidPerLotUsdCents: cap,
  };
}

export async function savePlanAction(formData: FormData) {
  const { user } = await requireAdmin();
  const planId = Number(formData.get("planId"));
  const terms = termsFrom(formData);
  if (!terms) redirect(`/admin/plans?error=INVALID_PLAN_TERMS&plan=${planId}` as Route);
  await orError("/admin/plans", () =>
    savePlan(getDb().db, {
      planId,
      name: text(formData, "name"),
      sortOrder: Number(text(formData, "sortOrder")) || 0,
      isActive: formData.get("isActive") === "on",
      ...terms,
      adminUserId: user.id,
    }),
  );
  redirect(`/admin/plans?saved=${planId}` as Route);
}

export async function createPlanAction(formData: FormData) {
  const { user } = await requireAdmin();
  const terms = termsFrom(formData);
  if (!terms) redirect("/admin/plans?error=INVALID_PLAN_TERMS");
  let planId = 0;
  await orError("/admin/plans", async () => {
    planId = await createPlan(getDb().db, {
      name: text(formData, "name"),
      sortOrder: Number(text(formData, "sortOrder")) || 0,
      assignedUserEmail: text(formData, "assignedUserEmail") || null,
      ...terms,
      adminUserId: user.id,
    });
  });
  redirect(`/admin/plans?saved=${planId}` as Route);
}
