import "server-only";
import { biddingOverview } from "@bas/bidmanager";
import { cache } from "react";
import { getDb } from "./db";

/** One read per request: the sidebar's counts and the overview page share it. */
export const getBiddingOverview = cache(() => biddingOverview(getDb().db));
