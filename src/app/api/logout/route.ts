import { randomBytes } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { SID_COOKIE, forgetSid } from "@/lib/auth";
import { getAuthEnv, isAuthConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!isAuthConfigured()) {
    return NextResponse.json({ error: "auth not configured" }, { status: 503 });
  }

  const env = getAuthEnv();
  const origin = req.headers.get("origin");
  if (
    (origin && origin !== new URL(env.BASE_URL).origin) ||
    req.headers.get("sec-fetch-site") === "cross-site"
  ) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const sid = req.cookies.get(SID_COOKIE)?.value;
  if (sid) {
    const csrf = randomBytes(16).toString("base64url");

    let res: Response;
    try {
      res = await fetch(
        `${env.AUTH_ORIGIN}/logout?client_id=${encodeURIComponent(env.CLIENT_ID)}`,
        {
          method: "POST",
          headers: {
            cookie: `${SID_COOKIE}=${sid}; csrf=${csrf}`,
            "x-csrf-token": csrf,
          },
          redirect: "manual",
          signal: AbortSignal.timeout(5_000),
        }
      );
    } catch (error) {
      console.error("auth logout failed:", error);
      return NextResponse.json({ error: "auth unavailable" }, { status: 503 });
    }

    if (!res.ok && res.status !== 302) {
      return NextResponse.json(
        { error: `auth logout failed (${res.status})` },
        { status: 502 }
      );
    }

    forgetSid(sid);

    const response = NextResponse.json({ ok: true });
    for (const cookie of res.headers.getSetCookie?.() ?? []) {
      response.headers.append("set-cookie", cookie);
    }
    return response;
  }

  return NextResponse.json({ ok: true });
}
