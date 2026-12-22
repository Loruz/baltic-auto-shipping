"use server";

/**
 * Customer actions before bidding (plan §4.2, §4.3): the ID check, invoice details, the terms and
 * the deposit checkout. Expected refusals come back to the page as `?error=CODE`.
 */
import { BillingError, startCheckout } from "@bas/billing";
import {
  CustomerError,
  acceptTerms,
  saveInvoiceDetails,
  type VatCheckResult,
} from "@bas/customers";
import { isLocale, type Locale } from "@bas/i18n";
import { KycAlreadyApprovedError, startKycCheck } from "@bas/kyc";
import type { Route } from "next";
import { redirect } from "next/navigation";
import { limitChoiceQuery, parseLimitChoice, type LimitChoice } from "@/lib/limit-choice";
import { getDb } from "./db";
import { getEnv } from "./env";
import { getKycProvider, getPaymentProvider, getVatChecker } from "./providers";
import { requireUser } from "./session";

function localeOf(formData: FormData): Locale {
  const locale = String(formData.get("locale"));
  return isLocale(locale) ? locale : "lt";
}

const absolute = (path: string) => new URL(path, getEnv().BETTER_AUTH_URL).toString();

/** The refusal a page can show, or null for an unexpected error (which is rethrown). */
function expectedCode(error: unknown): string | null {
  return error instanceof BillingError || error instanceof CustomerError ? error.code : null;
}

/** The limit the customer picked, carried by the forms as hidden `plan` / `limit` fields. */
function choiceOf(formData: FormData): LimitChoice | null {
  return parseLimitChoice({
    plan: String(formData.get("plan") ?? ""),
    limit: String(formData.get("limit") ?? ""),
  });
}

/** The page that sent the form: the account page, or the access page with the choice kept. */
function backPath(formData: FormData, locale: Locale): string {
  if (formData.get("back") === "account") return `/${locale}/account`;
  const choice = choiceOf(formData);
  return `/${locale}/get-access${choice ? `?${limitChoiceQuery(choice)}` : ""}`;
}

/** Adds `?error=CODE` (or `&error=CODE`) to a page path. */
const withError = (path: string, code: string) =>
  `${path}${path.includes("?") ? "&" : "?"}error=${code}` as Route;

/** "Pay" on the access page (plan §4.3): a preset by ID, or a custom limit in whole US dollars. */
export async function startDepositAction(formData: FormData) {
  const locale = localeOf(formData);
  const back = backPath(formData, locale);
  const { user } = await requireUser(locale, back);
  const choice = choiceOf(formData);
  let url: string;
  try {
    ({ url } = await startCheckout(getDb().db, getPaymentProvider(), {
      userId: user.id,
      planId: choice && "planId" in choice ? choice.planId : null,
      limitUsdCents: choice && "limitUsd" in choice ? choice.limitUsd * 100 : 0,
      successUrl: absolute(`/${locale}/account?payment=done`),
      cancelUrl: absolute(back),
      locale,
    }));
  } catch (error) {
    const code = expectedCode(error);
    if (code) redirect(withError(back, code));
    throw error;
  }
  redirect(url as Route);
}

/** "Verify my identity" (plan §4.2 step 3). */
export async function startIdCheckAction(formData: FormData) {
  const locale = localeOf(formData);
  const back = backPath(formData, locale);
  const { user } = await requireUser(locale, back);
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

export type SaveInvoiceDetailsResult = { ok: true; vat: VatCheckResult | null } | { error: string };

/** The invoice details form (plan §4.2 step 4). Field rules run in the form too; this re-checks. */
export async function saveInvoiceDetailsAction(
  locale: Locale,
  details: Record<string, string>,
): Promise<SaveInvoiceDetailsResult> {
  const { user } = await requireUser(locale, `/${locale}/get-access`);
  try {
    const vat = await saveInvoiceDetails(getDb().db, getVatChecker(), { userId: user.id, details });
    return { ok: true, vat };
  } catch (error) {
    const code = expectedCode(error);
    if (code) return { error: code };
    throw error;
  }
}

/** "Accept and continue" (plan §4.2 step 5). The version is the one the customer read. */
export async function acceptTermsAction(formData: FormData) {
  const locale = localeOf(formData);
  const back = backPath(formData, locale);
  const { user } = await requireUser(locale, back);
  try {
    await acceptTerms(getDb().db, user.id, String(formData.get("version")));
  } catch (error) {
    const code = expectedCode(error);
    if (code) redirect(withError(back, code));
    throw error;
  }
  redirect(back as Route);
}
