import { NextRequest, NextResponse } from "next/server";
import {
  getSubscriptionRow,
  getSubscriptionSource,
  resolveEffectiveSubscription,
} from "@/lib/billing";
import { isBillingConfigured } from "@/lib/env";
import { getUserUsage } from "@/lib/quota";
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

  const now = new Date();
  const row = getSubscriptionRow(authUserId);
  const effective = resolveEffectiveSubscription(row, now);
  const source = getSubscriptionSource(row);
  const usage = getUserUsage(authUserId, now);

  return noStoreJson(
    {
      effectivePlan: effective.plan,
      status: effective.status,
      source,
      currentPeriodEnd: effective.currentPeriodEnd,
      graceUntil: effective.graceUntil,
      expiresAt: effective.expiresAt,
      isPro: effective.isPro,
      billingConfigured: isBillingConfigured(),
      usage,
    },
    200
  );
}
