import { NextRequest, NextResponse } from "next/server";
import { createCheckoutUrl, type BillingInterval } from "@/lib/billing";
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

function parseInterval(raw: string | null): BillingInterval | null {
  if (raw === null || raw === "") return "month";
  if (raw === "month" || raw === "year") return raw;
  return null;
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

  const interval = parseInterval(req.nextUrl.searchParams.get("interval"));
  if (!interval) {
    return noStoreJson(
      { error: "invalid interval: expected 'month' or 'year'" },
      400
    );
  }

  try {
    const url = await createCheckoutUrl(authUserId, interval);
    const res = NextResponse.redirect(url, 307);
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (error) {
    console.error("Failed to create Polar checkout session:", error);
    return noStoreJson({ error: "failed to create checkout session" }, 502);
  }
}
