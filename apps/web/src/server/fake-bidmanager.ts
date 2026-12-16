import "server-only";
import { fakeCustomerByCode } from "@bas/bidmanager";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getDb } from "./db";
import { fakeBiddingEnabled } from "./providers";

/** The fake BidManager app remembers who signed in with a code, like the real app does. */
export const FAKE_BM_COOKIE = "fake_bm_code";

/** The fake BidManager customer signed in on this browser, or null. 404 unless BIDDING_PROVIDER=fake. */
export async function fakeBidManagerCustomer() {
  if (!fakeBiddingEnabled()) notFound();
  const code = (await cookies()).get(FAKE_BM_COOKIE)?.value;
  return code ? fakeCustomerByCode(getDb().db, code) : null;
}
