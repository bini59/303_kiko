import { NextRequest, NextResponse } from "next/server";
import {
  WebhookVerificationError,
  applySubscriptionWebhook,
  verifyPolarWebhook,
} from "@/lib/billing";
import { isBillingConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

function noStoreJson(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(req: NextRequest) {
  if (!isBillingConfigured()) {
    return noStoreJson({ error: "billing not configured" }, 503);
  }

  const rawBody = await req.text();

  let event: ReturnType<typeof verifyPolarWebhook>;
  try {
    event = verifyPolarWebhook(rawBody, req.headers);
  } catch (error) {
    if (error instanceof WebhookVerificationError) {
      return noStoreJson({ error: "invalid webhook signature" }, 403);
    }
    if (
      error instanceof SyntaxError ||
      (error instanceof Error && error.name === "SDKValidationError")
    ) {
      return noStoreJson({ error: "invalid webhook payload" }, 400);
    }
    console.error("Failed to process Polar webhook:", error);
    return noStoreJson({ error: "webhook processing failed" }, 500);
  }

  const result = applySubscriptionWebhook(event.type, event.data, {
    eventTimestamp: "timestamp" in event ? event.timestamp : undefined,
  });

  return noStoreJson({ received: true, applied: result.applied }, 200);
}
