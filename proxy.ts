import { NextRequest, NextResponse } from "next/server";
import { decrypt, SESSION_COOKIE } from "@/lib/session";
import { safeNextPath } from "@/lib/org";

const publicRoutes = ["/login", "/signup"];

export default async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const isPublicRoute = publicRoutes.includes(path);

  // Optimistic check only — verifies the cookie is present, signed correctly,
  // and carries an org. No KV lookup here; real authorization happens in the DAL.
  // Keying on orgId (not just userId) keeps this in lockstep with verifySession,
  // so a pre-organizations cookie reads as logged-out instead of looping.
  const session = await decrypt(req.cookies.get(SESSION_COOKIE)?.value);

  // "/" is the landing page when signed out and the home page when signed in;
  // the page itself decides.
  if (path === "/") return NextResponse.next();

  if (!isPublicRoute && !session?.orgId) {
    // Remember where they were going (e.g. an invite link) for after sign-in.
    const login = new URL("/login", req.nextUrl);
    login.searchParams.set("next", `${path}${req.nextUrl.search}`);
    return NextResponse.redirect(login);
  }

  if (isPublicRoute && session?.orgId) {
    return NextResponse.redirect(new URL(safeNextPath(req.nextUrl.searchParams.get("next")), req.nextUrl));
  }

  return NextResponse.next();
}

export const config = {
  // `database-schema` is excluded so the local-only dev page isn't caught by the
  // auth redirects (no login required, and logged-in users aren't bounced off it).
  matcher: ["/((?!api|database-schema|_next/static|_next/image|.*\\.png$|.*\\.ico$|.*\\.svg$|.*\\.txt$).*)"],
};
