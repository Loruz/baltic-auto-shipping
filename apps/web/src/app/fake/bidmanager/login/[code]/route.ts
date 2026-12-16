import { fakeCustomerByCode } from "@bas/bidmanager";
import { notFound } from "next/navigation";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { FAKE_BM_COOKIE } from "@/server/fake-bidmanager";
import { fakeBiddingEnabled } from "@/server/providers";

/** The fake of https://bidmanager.io/app/login/{code}: signs in with the code, opens the app. */
export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/fake/bidmanager/login/[code]">,
) {
  if (!fakeBiddingEnabled()) notFound();
  const { code } = await ctx.params;
  const customer = await fakeCustomerByCode(getDb().db, decodeURIComponent(code));
  const home = new URL(`/fake/bidmanager${customer ? "" : "?error=1"}`, request.url);
  const response = NextResponse.redirect(home, 303);
  if (customer) {
    response.cookies.set(FAKE_BM_COOKIE, customer.code, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    });
  }
  return response;
}
