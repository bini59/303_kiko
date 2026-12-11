import type { DatabaseSync } from "node:sqlite";
import { NextResponse, type NextRequest } from "next/server";
import { SID_COOKIE, isAdminUser, verifySid, type AuthUser } from "./auth";
import { getDb } from "./db";
import { getEnv, isAuthConfigured } from "./env";
import { isMembershipBlocked } from "./users";

export type AdminCheckResult =
  | { ok: true; user: AuthUser }
  | { ok: false; status: 401 | 403 | 503; error: string };

export type RequireAdminResult =
  | { ok: true; user: AuthUser }
  | { ok: false; response: NextResponse };

export async function verifyAdminBySid(
  sid: string | undefined,
  database: DatabaseSync = getDb()
): Promise<AdminCheckResult> {
  if (!isAuthConfigured()) {
    return { ok: false, status: 503, error: "auth not configured" };
  }

  if (!sid) {
    return { ok: false, status: 401, error: "unauthorized" };
  }

  let verdict;
  try {
    verdict = await verifySid(sid);
  } catch (error) {
    console.error("auth verify failed:", error);
    return { ok: false, status: 503, error: "auth unavailable" };
  }

  if (verdict.status === 403) {
    return { ok: false, status: 403, error: "forbidden" };
  }

  if (verdict.status === 401 || !verdict.user) {
    return { ok: false, status: 401, error: "unauthorized" };
  }

  if (isMembershipBlocked(verdict.user.userId, database)) {
    return { ok: false, status: 403, error: "forbidden" };
  }

  if (!isAdminUser(verdict.user)) {
    return { ok: false, status: 403, error: "forbidden" };
  }

  return { ok: true, user: verdict.user };
}

export async function requireAdmin(
  req: NextRequest,
  database: DatabaseSync = getDb()
): Promise<RequireAdminResult> {
  const result = await verifyAdminBySid(req.cookies.get(SID_COOKIE)?.value, database);
  if (!result.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: result.error },
        {
          status: result.status,
          headers: { "Cache-Control": "no-store" },
        }
      ),
    };
  }
  return { ok: true, user: result.user };
}

export function isCrossSiteAdminMutation(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  return (
    req.headers.get("sec-fetch-site") === "cross-site" ||
    (origin != null && origin !== new URL(getEnv().BASE_URL).origin)
  );
}
