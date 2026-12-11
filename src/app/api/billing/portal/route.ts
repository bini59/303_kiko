import { NextRequest, NextResponse } from "next/server";
import { createCustomerPortalUrl, isPolarNotFoundError } from "@/lib/billing";
import { isBillingConfigured } from "@/lib/env";
import { readSession } from "@/lib/session";
import { isMembershipBlocked } from "@/lib/users";

export const dynamic = "force-dynamic";

function noStoreJson(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(req: NextRequest) {
  const authUserId = readSession(req);
  if (!authUserId) {
    return noStoreJson({ error: "unauthorized" }, 401);
  }
  if (isMembershipBlocked(authUserId)) {
    return noStoreJson({ error: "forbidden" }, 403);
  }

  if (!isBillingConfigured()) {
    return noStoreJson({ error: "billing not configured" }, 503);
  }

  try {
    const url = await createCustomerPortalUrl(authUserId);
    const res = NextResponse.redirect(url, 307);
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (error) {
    if (isPolarNotFoundError(error)) {
      return noStoreJson({ error: "billing customer not found" }, 404);
    }
    console.error("Failed to create Polar customer portal session:", error);
    return noStoreJson({ error: "failed to create portal session" }, 502);
  }
}
