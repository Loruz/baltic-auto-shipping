/**
 * Runs before every page and API route:
 * 1. The optional site password (SITE_BASIC_AUTH, a private demo), see lib/site-password.ts.
 * 2. Fast path only: no session cookie on a signed-in page → straight to sign-in, without
 *    rendering it. The real checks (session validity, role, 2FA) are requireUser / requireStaff
 *    in server code.
 */
import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { sitePasswordAccepted, sitePasswordChallenge } from "@/lib/site-password";

/** /admin pages except the sign-in and 2FA screens, which work before a full session exists. */
const ADMIN_SIGNED_IN = /^\/admin(\/(?!sign-in|two-factor).*)?$/;
const ACCOUNT = /^\/(lt|en)\/account(\/.*)?$/;

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const authorization = request.headers.get("authorization");
  if (!sitePasswordAccepted(process.env.SITE_BASIC_AUTH, pathname, authorization)) {
    return sitePasswordChallenge();
  }

  const admin = ADMIN_SIGNED_IN.test(pathname);
  if (!(admin || ACCOUNT.test(pathname)) || getSessionCookie(request)) return NextResponse.next();

  const target = admin
    ? new URL("/admin/sign-in", request.url)
    : new URL(
        `/${pathname.split("/")[1]}/sign-in?next=${encodeURIComponent(pathname)}`,
        request.url,
      );
  return NextResponse.redirect(target);
}

export const config = {
  // Everything except Next's static files: they hold no data, and skipping them saves a call.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
