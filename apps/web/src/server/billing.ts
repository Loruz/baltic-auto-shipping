import "server-only";
import { limitSummary } from "@bas/billing";
import { cache } from "react";
import { getDb } from "./db";

/** The customer's limit and deposits, read once per request (the header and the pages share it). */
export const getLimitSummary = cache((userId: string) => limitSummary(getDb().db, userId));
