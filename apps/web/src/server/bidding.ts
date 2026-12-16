import "server-only";
import { biddingAccess, wantedState } from "@bas/bidmanager";
import { cache } from "react";
import { getDb } from "./db";

/**
 * The customer's BidManager access and limits, read once per request (plan §4.4): the header, the
 * lot page and the account page share it.
 */
export const getBiddingView = cache(async (userId: string) => {
  const { db } = getDb();
  const [access, wanted] = await Promise.all([biddingAccess(db, userId), wantedState(db, userId)]);
  return { access, wanted };
});
