import { NextResponse, type NextRequest } from "next/server";
import {
  SID_COOKIE,
  buildLoginUrl,
  verifySid,
  type Verdict,
} from "@/lib/auth";
import { getAuthEnv, isAuthConfigured } from "@/lib/env";
import { USER_HEADER } from "@/lib/session";

const PUBLIC_PAGE_PREFIXES = ["/terms", "/privacy", "/refund"];

function matchesPathOrSubpath(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isPublicPassthrough(pathname: string): boolean {
  if (pathname === "/") return true;
  if (PUBLIC_PAGE_PREFIXES.some((p) => matchesPathOrSubpath(pathname, p))) {
    return true;
  }
  if (matchesPathOrSubpath(pathname, "/api/youtube")) return true;
  if (matchesPathOrSubpath(pathname, "/api/billing/webhook")) return true;
  return false;
}

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  // Strip client-supplied internal user header on every matched request to prevent spoofing.
  const headers = new Headers(req.headers);
  headers.delete(USER_HEADER);

  if (isPublicPassthrough(pathname)) {
    return NextResponse.next({ request: { headers } });
  }

  const sid = req.cookies.get(SID_COOKIE)?.value;

  // /api/verify supports both anonymous trials and authenticated sessions (soft-auth).
  if (matchesPathOrSubpath(pathname, "/api/verify")) {
    if (!isAuthConfigured() || !sid) {
      return NextResponse.next({ request: { headers } });
    }

    let verdict: Verdict;
    try {
      verdict = await verifySid(sid);
    } catch (error) {
      console.error("auth verify failed:", error);
      return NextResponse.json({ error: "auth unavailable" }, { status: 503 });
    }

    if (verdict.status === 200 && verdict.user) {
      headers.set(USER_HEADER, verdict.user.userId);
      return NextResponse.next({ request: { headers } });
    }
    if (verdict.status === 403) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    // 401 (expired/invalid sid) falls back to anonymous trial mode on /api/verify.
    return NextResponse.next({ request: { headers } });
  }

  const isApi = pathname.startsWith("/api/");
  const isBrowserRedirectApi =
    pathname === "/api/billing/checkout" || pathname === "/api/billing/portal";
  const isBrowserRoute = !isApi || isBrowserRedirectApi;

  if (!isAuthConfigured()) {
    return isBrowserRoute
      ? new NextResponse("Authentication is not configured", { status: 503 })
      : NextResponse.json({ error: "auth not configured" }, { status: 503 });
  }

  let verdict: Verdict = { status: 401, user: null };
  if (sid) {
    try {
      verdict = await verifySid(sid);
    } catch (error) {
      console.error("auth verify failed:", error);
      return isBrowserRoute
        ? new NextResponse("Authentication service unavailable", { status: 503 })
        : NextResponse.json({ error: "auth unavailable" }, { status: 503 });
    }
  }

  if (verdict.status === 200 && verdict.user) {
    headers.set(USER_HEADER, verdict.user.userId);
    return NextResponse.next({ request: { headers } });
  }

  if (verdict.status === 403) {
    // Allow /account, /api/membership, and /api/logout for withdrawn/suspended users without redirect loops.
    if (
      matchesPathOrSubpath(pathname, "/account") ||
      pathname === "/api/membership" ||
      pathname === "/api/logout"
    ) {
      return NextResponse.next({ request: { headers } });
    }
    return isBrowserRoute
      ? NextResponse.redirect(`${getAuthEnv().BASE_URL}/account`)
      : NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  if (isBrowserRoute) {
    return NextResponse.redirect(buildLoginUrl(`${pathname}${search}`));
  }
  return NextResponse.json({ error: "unauthorized" }, { status: 401 });
}

export const config = {
  matcher: [
    "/account",
    "/account/:path*",
    "/admin",
    "/admin/:path*",
    "/api/:path*",
  ],
};
