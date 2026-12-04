"use server";

import { BillingError, requestRefund, startCheckout } from "@bas/billing";
import { isLocale, type Locale } from "@bas/i18n";
import { KycAlreadyApprovedError, startKycCheck } from "@bas/kyc";
import type { Route } from "next";
import { redirect } from "next/navigation";
import { getDb } from "./db";
import { getEnv } from "./env";
import { getKycProvider, getPaymentProvider } from "./providers";
import { requireUser } from "./session";

function localeOf(formData: FormData): Locale {
  const locale = String(formData.get("locale"));
  return isLocale(locale) ? locale : "lt";
}

const absolute = (path: string) => new URL(path, getEnv().BETTER_AUTH_URL).toString();

/** "Choose plan" / "Upgrade" on the plans page (plan §4.2 steps 3–4). */
export async function startPlanCheckoutAction(formData: FormData) {
  const locale = localeOf(formData);
  const { user } = await requireUser(locale, `/${locale}/plans`);
  const planId = Number(formData.get("planId"));
  let url: string;
  try {
    ({ url } = await startCheckout(getDb().db, getPaymentProvider(), {
      userId: user.id,
      planId,
      successUrl: absolute(`/${locale}/account?payment=done`),
      cancelUrl: absolute(`/${locale}/plans`),
    }));
  } catch (error) {
    if (error instanceof BillingError) redirect(`/${locale}/plans?error=${error.code}`);
    throw error;
  }
  redirect(url as Route);
}

/** "Verify my identity" (plan §4.2 step 2). */
export async function startIdCheckAction(formData: FormData) {
  const locale = localeOf(formData);
  const { user } = await requireUser(locale, `/${locale}/account`);
  const back = formData.get("back") === "plans" ? `/${locale}/plans` : `/${locale}/account`;
  let url: string;
  try {
    url = await startKycCheck(getDb().db, getKycProvider(), {
      userId: user.id,
      returnUrl: absolute(back),
    });
  } catch (error) {
    if (error instanceof KycAlreadyApprovedError) redirect(back as Route);
    throw error;
  }
  redirect(url as Route);
}

/** "Request a refund" on the account page: flags the deposits; the broker acts in /admin. */
export async function requestRefundAction(formData: FormData) {
  const locale = localeOf(formData);
  const { user } = await requireUser(locale, `/${locale}/account`);
  await requestRefund(getDb().db, user.id);
  redirect(`/${locale}/account?refund=requested`);
}
