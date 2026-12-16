import "server-only";
import { parseServerEnv, type ServerEnv } from "@bas/config/env";
import { connection } from "next/server";

let cached: ServerEnv | undefined;

/**
 * Parsed on first use, not at import: `next build` imports route modules without the runtime
 * environment (images get it only when they start). Import only from server code.
 */
export function getEnv(): ServerEnv {
  cached ??= parseServerEnv();
  return cached;
}

/**
 * Whether "Continue with Google" is offered. Read per request: a page that calls this is never
 * pre-rendered at build time, when the environment isn't there.
 */
export async function googleSignInEnabled(): Promise<boolean> {
  await connection();
  const env = getEnv();
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}
