"use server";

/**
 * Admin buttons for deposits and presets (plan §4.3, §4.6, §5). Every action re-checks the admin
 * role; expected refusals come back as `?error=CODE` on the page that sent them.
 * Step-up re-authentication for money actions (plan §5) is still to come.
 */
import {
  BillingError,
  createPreset,
  deductDeposit,
  recordManualPayment,
  refundDeposit,
  savePreset,
  type PresetTerms,
} from "@bas/billing";
import { customerIdByEmail } from "@bas/customers";
import type { Route } from "next";
import { redirect } from "next/navigation";
import { parseMoneyInput } from "@/lib/money";
import { getDb } from "./db";
import { getPaymentProvider, processPaymentEventsNow } from "./providers";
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
 * Money received outside Stripe (plan §4.3 "Manual payment"): the customer's email, the limit it
 * buys in USD and the EUR amount received, with the bank reference.
 */
export async function recordManualPaymentAction(formData: FormData) {
  const { user } = await requireAdmin();
  const page = "/admin/deposits";
  const limit = parseMoneyInput(text(formData, "limit"));
  const amount = parseMoneyInput(text(formData, "amount"));
  if (limit === null || amount === null) redirect(`${page}?error=INVALID_AMOUNT` as Route);
  const customerId = await customerIdByEmail(getDb().db, text(formData, "email"));
  if (!customerId) redirect(`${page}?error=CUSTOMER_NOT_FOUND` as Route);
  let depositId = 0;
  await orError(page, async () => {
    depositId = await recordManualPayment(getDb().db, {
      userId: customerId,
      limitUsdCents: limit,
      amountEurCents: amount,
      reference: text(formData, "reference"),
      adminUserId: user.id,
      idempotencyKey: text(formData, "idempotencyKey"),
    });
  });
  redirect(`/admin/deposits/${depositId}?done=manual_payment` as Route);
}

/* ───────────────────────────── Presets ───────────────────────────── */

/** Limit in USD typed as a whole amount; an empty "cars at once" means no cap. */
function presetFrom(formData: FormData): PresetTerms | null {
  const limit = parseMoneyInput(text(formData, "limit"));
  const countText = text(formData, "activeLots");
  const count = countText ? Number(countText) : null;
  if (limit === null || (count !== null && !Number.isSafeInteger(count))) return null;
  return {
    name: text(formData, "name"),
    limitUsdCents: limit,
    activeLotsCountLimit: count,
    sortOrder: Number(text(formData, "sortOrder")) || 0,
    isActive: formData.get("isActive") === "on",
  };
}

export async function savePresetAction(formData: FormData) {
  const { user } = await requireAdmin();
  const planId = Number(formData.get("planId"));
  const terms = presetFrom(formData);
  if (!terms) redirect(`/admin/plans?error=INVALID_PLAN_TERMS&plan=${planId}` as Route);
  await orError("/admin/plans", () =>
    savePreset(getDb().db, { planId, ...terms, adminUserId: user.id }),
  );
  redirect(`/admin/plans?saved=${planId}` as Route);
}

export async function createPresetAction(formData: FormData) {
  const { user } = await requireAdmin();
  const terms = presetFrom(formData);
  if (!terms) redirect("/admin/plans?error=INVALID_PLAN_TERMS");
  let planId = 0;
  await orError("/admin/plans", async () => {
    planId = await createPreset(getDb().db, { ...terms, isActive: true, adminUserId: user.id });
  });
  redirect(`/admin/plans?saved=${planId}` as Route);
}
