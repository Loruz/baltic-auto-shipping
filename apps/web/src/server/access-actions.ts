"use server";

/** "Request access to other auctions" from the account page (plan §4.6, C10). */
import { AccessRequestError, requestAuctionAccess } from "@bas/bidmanager";
import { isLocale } from "@bas/i18n";
import type { Route } from "next";
import { redirect } from "next/navigation";
import { getDb } from "./db";
import { requireUser } from "./session";

export async function requestAccessAction(formData: FormData) {
  const raw = String(formData.get("locale"));
  const locale = isLocale(raw) ? raw : "lt";
  const page = `/${locale}/account`;
  const { user } = await requireUser(locale, page);
  try {
    await requestAuctionAccess(getDb().db, {
      userId: user.id,
      auction: String(formData.get("auction") ?? ""),
      note: String(formData.get("note") ?? ""),
    });
  } catch (error) {
    if (error instanceof AccessRequestError) redirect(`${page}?access=missing#access` as Route);
    throw error;
  }
  redirect(`${page}?access=sent#access` as Route);
}
