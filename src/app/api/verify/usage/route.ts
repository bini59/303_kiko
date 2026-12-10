import { NextRequest, NextResponse } from "next/server";
import { buildLoginUrl } from "@/lib/auth";
import { isAuthConfigured } from "@/lib/env";
import { isMembershipBlocked } from "@/lib/membership";
import { getVerifyUsage } from "@/lib/quota";
import { readSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const authUserId = readSession(request);
  if (authUserId && isMembershipBlocked(authUserId)) {
    return NextResponse.json(
      { error: "forbidden" },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  const usage = getVerifyUsage(request, authUserId);
  const loginUrl = !authUserId && isAuthConfigured() ? buildLoginUrl("/") : null;

  return NextResponse.json(
    {
      usage,
      authenticated: Boolean(authUserId),
      loginUrl,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
