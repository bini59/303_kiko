import { NextResponse, type NextRequest } from "next/server";
import { isAdminUser, SID_COOKIE, verifySid } from "@/lib/auth";
import { isAuthConfigured } from "@/lib/env";
import { upsertAuthProfile } from "@/lib/users";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isAuthConfigured()) {
    return NextResponse.json({ error: "auth not configured" }, { status: 503 });
  }

  const sid = req.cookies.get(SID_COOKIE)?.value;
  if (!sid) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let verdict;
  try {
    verdict = await verifySid(sid);
  } catch (error) {
    console.error("auth verify failed:", error);
    return NextResponse.json({ error: "auth unavailable" }, { status: 503 });
  }

  if (verdict.status === 403) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (verdict.status === 401 || !verdict.user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const allowed = upsertAuthProfile({
    authUserId: verdict.user.userId,
    email: verdict.user.email,
    name: verdict.user.name,
  });
  if (!allowed) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  return NextResponse.json({
    ...verdict.user,
    isAdmin: isAdminUser(verdict.user),
  });
}
