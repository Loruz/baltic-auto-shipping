"use server";

/**
 * Buttons on the fake BidManager pages (plan §6 "Local and demo environment"). They change the
 * fake tables the way the real app would, then read the results back at once, so the demo doesn't
 * wait for the worker's 5-minute poll.
 */
import {
  BIDMANAGER_PROVIDER,
  fakeCustomerByCode,
  fakeMarkInvoice,
  fakePlaceBid,
  fakeWinLot,
  pollBids,
  pollInvoices,
} from "@bas/bidmanager";
import type { Route } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getDb } from "./db";
import { FAKE_BM_COOKIE, fakeBidManagerCustomer } from "./fake-bidmanager";
import { getBiddingProvider, pushBiddingNow } from "./providers";

const PROVIDERS = Object.values(BIDMANAGER_PROVIDER) as string[];

/** Reads bids and invoices back, then pushes the limits a win changed. */
async function syncBack() {
  const { db } = getDb();
  await pollBids(db, getBiddingProvider());
  await pollInvoices(db, getBiddingProvider());
  await pushBiddingNow();
}

/** Where to go back to: only this app's own lot pages. */
function lotPage(formData: FormData): string {
  const provider = String(formData.get("provider"));
  const lotNumber = String(formData.get("lotNumber"));
  if (!PROVIDERS.includes(provider) || !/^[\w-]{1,40}$/.test(lotNumber)) notFound();
  return `/fake/bidmanager/lot/${provider}/USA/${lotNumber}`;
}

export async function fakeBidManagerSignInAction(formData: FormData) {
  const code = String(formData.get("code") ?? "");
  const next = String(formData.get("next") ?? "");
  const customer = await fakeCustomerByCode(getDb().db, code);
  if (!customer) redirect("/fake/bidmanager?error=1" as Route);
  (await cookies()).set(FAKE_BM_COOKIE, customer.code, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });
  redirect((next.startsWith("/fake/bidmanager/") ? next : "/fake/bidmanager") as Route);
}

export async function fakeBidManagerSignOutAction() {
  (await cookies()).delete(FAKE_BM_COOKIE);
  redirect("/fake/bidmanager" as Route);
}

export async function fakeBidManagerBidAction(formData: FormData) {
  const page = lotPage(formData);
  const customer = await fakeBidManagerCustomer();
  if (!customer) notFound();
  const amountUsd = Math.floor(Number(formData.get("amountUsd")));
  if (!Number.isFinite(amountUsd) || amountUsd < 1) redirect(`${page}?result=INVALID` as Route);
  const result = await fakePlaceBid(getDb().db, {
    customerId: customer.id,
    provider: String(formData.get("provider")),
    lotNumber: String(formData.get("lotNumber")),
    amountUsd,
  });
  if (result.ok) await syncBack();
  redirect(`${page}?result=${result.ok ? "OK" : result.reason}` as Route);
}

export async function fakeBidManagerWinAction(formData: FormData) {
  const page = lotPage(formData);
  const customer = await fakeBidManagerCustomer();
  if (!customer) notFound();
  await fakeWinLot(getDb().db, {
    customerId: customer.id,
    provider: String(formData.get("provider")),
    lotNumber: String(formData.get("lotNumber")),
    bidUsd: Math.floor(Number(formData.get("bidUsd"))),
    vin: String(formData.get("vin") ?? "") || null,
    title: String(formData.get("title") ?? "") || null,
    imageUrl: String(formData.get("imageUrl") ?? "") || null,
  });
  await syncBack();
  redirect(`${page}?result=WON` as Route);
}

export async function fakeBidManagerInvoiceAction(formData: FormData) {
  const page = lotPage(formData);
  const customer = await fakeBidManagerCustomer();
  if (!customer) notFound();
  const change = formData.get("change") === "paid" ? "paid" : "overdue";
  const invoiceId = `finv_${String(formData.get("provider"))}_${String(formData.get("lotNumber"))}`;
  await fakeMarkInvoice(getDb().db, invoiceId, change);
  await syncBack();
  redirect(page as Route);
}
