"use server";

/**
 * Staff buttons for deposits, presets, won cars, customers and access requests (plan §4.3–§4.6, §5). Every action re-checks the admin
 * role; expected refusals come back as `?error=CODE` on the page that sent them.
 * Step-up re-authentication for money actions (plan §5) is still to come.
 */
import {
  BillingError,
  cancelRefund,
  createPreset,
  deductDeposit,
  depositOwner,
  recordManualPayment,
  recordManualRefund,
  reserveRefund,
  savePreset,
  type PresetTerms,
} from "@bas/billing";
import {
  AccessRequestError,
  answerAccessRequest,
  BiddingLinkError,
  linkBiddingCustomer,
  openCommitments,
  retryBiddingCreate,
  settleWonCar,
} from "@bas/bidmanager";
import { customerIdByEmail, setSuspended, SuspendError } from "@bas/customers";
import { isLocale } from "@bas/i18n";
import type { Route } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { parseMoneyInput } from "@/lib/money";
import { getDb } from "./db";
import { ADMIN_LOCALE_COOKIE } from "./admin-i18n";
import { getBiddingProvider, pushBiddingNow, sendRefundsNow } from "./providers";
import { requireAdmin, requireStaff } from "./session";

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();

/** The console page a form came from (`back`), or `fallback`; never a path outside /admin. */
function consolePath(formData: FormData, fallback: string): string {
  const back = text(formData, "back");
  return /^\/admin(\/[\w%.-]+)*$/.test(back) ? back : fallback;
}

/** The LT/EN switch in the sidebar: remembered for a year on this browser. */
export async function setAdminLocaleAction(formData: FormData) {
  await requireStaff();
  const locale = text(formData, "locale");
  if (isLocale(locale)) {
    (await cookies()).set(ADMIN_LOCALE_COOKIE, locale, {
      path: "/admin",
      maxAge: 365 * 24 * 3600,
      sameSite: "lax",
    });
  }
  redirect(consolePath(formData, "/admin") as Route);
}

/** Runs a call; an expected refusal goes back to `page` as ?error=CODE. */
async function orError(page: string, run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    if (
      error instanceof BillingError ||
      error instanceof SuspendError ||
      error instanceof AccessRequestError ||
      error instanceof BiddingLinkError
    ) {
      redirect(`${page}${page.includes("?") ? "&" : "?"}error=${error.code}` as Route);
    }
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

/**
 * Plan §4.6 step 1: reserve the refund. BidManager gets the lower limit first; the money follows
 * once it confirms (here at once when the push succeeds, else the worker's `refunds.send`).
 */
export async function refundDepositAction(formData: FormData) {
  const { user } = await requireAdmin();
  const depositId = Number(formData.get("depositId"));
  const page = `/admin/deposits/${depositId}`;
  const amountEurCents = amountFrom(formData, page);
  const { db } = getDb();
  const userId = await depositOwner(db, depositId);
  if (!userId) redirect(`${page}?error=DEPOSIT_NOT_FOUND` as Route);
  const commitments = await openCommitments(db, userId);
  await orError(page, () =>
    reserveRefund(db, {
      depositId,
      amountEurCents,
      adminUserId: user.id,
      idempotencyKey: text(formData, "idempotencyKey"),
      commitments,
    }),
  );
  await pushBiddingNow();
  await sendRefundsNow();
  redirect(`${page}?done=refund_reserved` as Route);
}

/** Step 3: give the limit back before the money is sent. */
export async function cancelRefundAction(formData: FormData) {
  const { user } = await requireAdmin();
  const page = `/admin/deposits/${Number(formData.get("depositId"))}`;
  await orError(page, () =>
    cancelRefund(getDb().db, {
      idempotencyKey: text(formData, "requestKey"),
      adminUserId: user.id,
    }),
  );
  await pushBiddingNow();
  redirect(`${page}?done=refund_cancelled` as Route);
}

/** Step 2 for a manual payment: staff returned the money outside Stripe. */
export async function recordManualRefundAction(formData: FormData) {
  const { user } = await requireAdmin();
  const page = `/admin/deposits/${Number(formData.get("depositId"))}`;
  await orError(page, () =>
    recordManualRefund(getDb().db, {
      idempotencyKey: text(formData, "requestKey"),
      reference: text(formData, "reference"),
      adminUserId: user.id,
    }),
  );
  await pushBiddingNow();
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
  const wonCar = text(formData, "wonCarId");
  await orError(page, () =>
    deductDeposit(getDb().db, {
      depositId,
      amountEurCents,
      kind,
      reason,
      wonCarId: kind === "forfeit" && wonCar ? Number(wonCar) : undefined,
      adminUserId: user.id,
      idempotencyKey: text(formData, "idempotencyKey"),
    }),
  );
  await pushBiddingNow();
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
  await pushBiddingNow();
  redirect(`/admin/deposits/${depositId}?done=manual_payment` as Route);
}

/* ───────────────────────────── Presets ───────────────────────────── */

/** Limit in USD typed as a whole amount. */
function presetFrom(formData: FormData): PresetTerms | null {
  const limit = parseMoneyInput(text(formData, "limit"));
  if (limit === null) return null;
  return {
    name: text(formData, "name"),
    limitUsdCents: limit,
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

/* ───────────────────────────── Won cars ───────────────────────────── */

/** Support marks a won car settled (C6): it no longer blocks a refund of the deposit. */
export async function settleWonCarAction(formData: FormData) {
  const { user } = await requireStaff();
  const wonCarId = Number(formData.get("wonCarId"));
  const page = consolePath(formData, "/admin/won-cars");
  const settled = await settleWonCar(getDb().db, { wonCarId, adminUserId: user.id });
  if (!settled) redirect(`${page}?error=NOT_UNSETTLED` as Route);
  await pushBiddingNow();
  redirect(`${page}?done=settled` as Route);
}

/* ───────────────────────────── Customers ───────────────────────────── */

/** Support switches a customer off in BidManager (overdue car, chargeback), or back on. */
export async function setSuspendedAction(formData: FormData) {
  const { user } = await requireStaff();
  const userId = text(formData, "userId");
  const suspended = formData.get("suspended") === "true";
  const page = `/admin/customers/${encodeURIComponent(userId)}`;
  await orError(page, () =>
    setSuspended(getDb().db, {
      userId,
      suspended,
      reason: text(formData, "reason"),
      staffUserId: user.id,
    }),
  );
  await pushBiddingNow();
  redirect(`${page}?done=${suspended ? "suspended" : "unsuspended"}` as Route);
}

/** "Retry now" on a customer whose BidManager push is behind. */
export async function retryBiddingPushAction(formData: FormData) {
  await requireStaff();
  const userId = text(formData, "userId");
  await pushBiddingNow();
  redirect(`/admin/customers/${encodeURIComponent(userId)}?done=push_retried` as Route);
}

/**
 * Links the customer to a BidManager customer made outside the push: one the broker created by hand
 * before the platform, or one an unconfirmed create left behind (docs/phase-0/bidmanager-api.md).
 */
export async function linkBiddingCustomerAction(formData: FormData) {
  const { user } = await requireAdmin();
  const userId = text(formData, "userId");
  const idOrCode = text(formData, "idOrCode");
  const page = `/admin/customers/${encodeURIComponent(userId)}`;
  if (!idOrCode) redirect(`${page}?error=IDENTIFIER_REQUIRED` as Route);
  await orError(page, () =>
    linkBiddingCustomer(getDb().db, getBiddingProvider(), {
      userId,
      idOrCode,
      staffUserId: user.id,
    }),
  );
  await pushBiddingNow();
  redirect(`${page}?done=bm_linked` as Route);
}

/** Staff checked BidManager: the unconfirmed create made no customer there, so make one now. */
export async function retryBiddingCreateAction(formData: FormData) {
  const { user } = await requireAdmin();
  const userId = text(formData, "userId");
  const page = `/admin/customers/${encodeURIComponent(userId)}`;
  await orError(page, () => retryBiddingCreate(getDb().db, { userId, staffUserId: user.id }));
  await pushBiddingNow();
  redirect(`${page}?done=bm_create_retried` as Route);
}

/* ───────────────────────────── Access requests ───────────────────────────── */

export async function answerAccessRequestAction(formData: FormData) {
  const { user } = await requireStaff();
  const requestId = Number(formData.get("requestId"));
  const status = text(formData, "status");
  const staffNotes = text(formData, "staffNotes");
  const page = "/admin/access-requests";
  const common = { requestId, staffUserId: user.id, staffNotes };
  const accountId = text(formData, "accountId");
  if (status === "granted" && !accountId) redirect(`${page}?error=ACCOUNT_REQUIRED` as Route);
  await orError(page, () =>
    answerAccessRequest(
      getDb().db,
      getBiddingProvider(),
      status === "granted"
        ? { ...common, status: "granted", accountId }
        : { ...common, status: status === "declined" ? "declined" : "in_progress" },
    ),
  );
  redirect(`${page}?done=access_${status}` as Route);
}
