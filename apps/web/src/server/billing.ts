import "server-only";
import { billingSummary } from "@bas/billing";
import { cache } from "react";
import { getDb } from "./db";

/** The customer's billing summary, read once per request (the header and the lot page share it). */
export const getBillingSummary = cache((userId: string) => billingSummary(getDb().db, userId));
