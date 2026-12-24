/**
 * The optional browser password on the whole site (SITE_BASIC_AUTH="user:password"), for a
 * private demo. Applied in src/proxy.ts. Payment and ID-check webhooks and the health check must
 * stay reachable by their senders, so they never ask for it.
 */
import { timingSafeEqual } from "node:crypto";

const OPEN_PATHS = /^\/api\/(webhooks\/|health$)/;

/** true when the request may go on: no password set, an open path, or the right credentials. */
export function sitePasswordAccepted(
  expected: string | undefined,
  pathname: string,
  authorization: string | null,
): boolean {
  if (!expected || OPEN_PATHS.test(pathname)) return true;
  const [scheme, encoded] = (authorization ?? "").split(" ");
  if (scheme?.toLowerCase() !== "basic" || !encoded) return false;
  const given = Buffer.from(Buffer.from(encoded, "base64").toString("utf8"));
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

export function sitePasswordChallenge(): Response {
  return new Response("Password required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Baltic Auto Shipping", charset="UTF-8"' },
  });
}
