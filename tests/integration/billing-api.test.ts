// @vitest-environment node
import { createHmac } from "crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getCheckout } from "@/app/api/billing/checkout/route";
import { GET as getPortal } from "@/app/api/billing/portal/route";
import { GET as getBillingStatus } from "@/app/api/billing/status/route";
import { POST as postWebhook } from "@/app/api/billing/webhook/route";
import {
  getSubscriptionRow,
  setPolarClientForTest,
  type PolarClientLike,
} from "@/lib/billing";
import { openDatabase, resetDb, setDbForTest } from "@/lib/db";
import { USER_HEADER } from "@/lib/session";
import { upsertAuthProfile } from "@/lib/users";

const WEBHOOK_SECRET = "polar_whsec_test_secret";

function configureBillingEnv() {
  vi.stubEnv("BASE_URL", "https://kiko.bini59.dev");
  vi.stubEnv("POLAR_ACCESS_TOKEN", "polar_oat_test");
  vi.stubEnv("POLAR_WEBHOOK_SECRET", WEBHOOK_SECRET);
  vi.stubEnv("POLAR_PRO_MONTHLY_PRODUCT_ID", "prod_monthly");
  vi.stubEnv("POLAR_PRO_YEARLY_PRODUCT_ID", "prod_yearly");
  vi.stubEnv("POLAR_ENV", "sandbox");
}

function buildPolarSubscriptionPayload(overrides: Record<string, unknown> = {}) {
  const createdAt = "2026-12-10T00:00:00.000Z";
  const periodEnd = "2027-01-10T00:00:00.000Z";
  return {
    created_at: createdAt,
    modified_at: createdAt,
    id: "sub_webhook_1",
    amount: 500,
    currency: "usd",
    recurring_interval: "month",
    recurring_interval_count: 1,
    status: "active",
    current_period_start: createdAt,
    current_period_end: periodEnd,
    current_meter_period_start: null,
    current_meter_period_end: null,
    trial_start: null,
    trial_end: null,
    cancel_at_period_end: false,
    canceled_at: null,
    started_at: createdAt,
    ends_at: null,
    ended_at: null,
    pause_at_period_end: false,
    paused_at: null,
    resumes_at: null,
    customer_id: "cus_webhook_1",
    product_id: "prod_monthly",
    discount_id: null,
    checkout_id: "chk_1",
    customer_cancellation_reason: null,
    customer_cancellation_comment: null,
    metadata: {},
    customer: {
      id: "cus_webhook_1",
      created_at: createdAt,
      modified_at: null,
      metadata: {},
      external_id: "u1",
      email: "u1@example.com",
      email_verified: true,
      type: "individual",
      name: "U1",
      billing_name: null,
      billing_address: null,
      tax_id: null,
      organization_id: "org_1",
      deleted_at: null,
      avatar_url: null,
    },
    product: {
      id: "prod_monthly",
      created_at: createdAt,
      modified_at: null,
      trial_interval: null,
      trial_interval_count: null,
      name: "Kiko Pro Monthly",
      description: null,
      visibility: "public",
      recurring_interval: "month",
      recurring_interval_count: 1,
      meter_interval: null,
      meter_interval_count: null,
      is_recurring: true,
      is_archived: false,
      organization_id: "org_1",
      metadata: {},
      prices: [],
      benefits: [],
      medias: [],
      attached_custom_fields: [],
    },
    discount: null,
    prices: [],
    meters: [],
    pending_update: null,
    ...overrides,
  };
}

function signWebhookPayload(
  rawBody: string,
  secret: string,
  options: { msgId?: string; timestampSec?: number } = {}
): Record<string, string> {
  const msgId = options.msgId ?? "msg_123";
  const timestampSec = options.timestampSec ?? Math.floor(Date.now() / 1000);
  const key = Buffer.from(secret, "utf-8");
  const sig = createHmac("sha256", key)
    .update(`${msgId}.${timestampSec}.${rawBody}`)
    .digest("base64");
  return {
    "webhook-id": msgId,
    "webhook-timestamp": String(timestampSec),
    "webhook-signature": `v1,${sig}`,
    "content-type": "application/json",
  };
}

describe("billing API routes", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    setPolarClientForTest(null);
    const db = openDatabase(":memory:");
    setDbForTest(db);
  });

  afterEach(() => {
    setPolarClientForTest(null);
    setDbForTest(null);
    resetDb();
    vi.unstubAllEnvs();
  });

  describe("GET /api/billing/checkout", () => {
    it("returns 401 when unauthenticated, 403 when blocked, and 503 when billing is unconfigured", async () => {
      const unauth = await getCheckout(
        new NextRequest("https://kiko.bini59.dev/api/billing/checkout")
      );
      expect(unauth.status).toBe(401);

      const db = openDatabase(":memory:");
      setDbForTest(db);
      db.prepare(
        "INSERT INTO membership_state (auth_user_id, blocked) VALUES ('u-blk', 1)"
      ).run();
      const blocked = await getCheckout(
        new NextRequest("https://kiko.bini59.dev/api/billing/checkout", {
          headers: { [USER_HEADER]: "u-blk" },
        })
      );
      expect(blocked.status).toBe(403);

      const unconfigured = await getCheckout(
        new NextRequest("https://kiko.bini59.dev/api/billing/checkout", {
          headers: { [USER_HEADER]: "u1" },
        })
      );
      expect(unconfigured.status).toBe(503);
      db.close();
    });

    it("rejects invalid intervals, prevents query parameter forgery, and redirects to Polar checkout URL", async () => {
      configureBillingEnv();
      upsertAuthProfile({
        authUserId: "u1",
        email: "u1@example.com",
        name: "Taro",
      });

      const checkoutCreate = vi.fn(async () => ({
        url: "https://sandbox-api.polar.sh/checkout/chk_abc",
      }));
      const mockClient: PolarClientLike = {
        checkouts: { create: checkoutCreate },
        customerSessions: {
          create: vi.fn(async () => ({
            customerPortalUrl: "https://polar.sh/portal",
          })),
        },
        subscriptions: { revoke: vi.fn(async () => ({})) },
      };
      setPolarClientForTest(mockClient);

      const badInterval = await getCheckout(
        new NextRequest(
          "https://kiko.bini59.dev/api/billing/checkout?interval=weekly",
          { headers: { [USER_HEADER]: "u1" } }
        )
      );
      expect(badInterval.status).toBe(400);
      expect(checkoutCreate).not.toHaveBeenCalled();

      // Client tries to spoof products, external_customer_id, successUrl, returnUrl
      const forgedRes = await getCheckout(
        new NextRequest(
          "https://kiko.bini59.dev/api/billing/checkout?interval=year&products=prod_free&external_customer_id=victim&successUrl=https://evil.example&returnUrl=https://evil.example",
          { headers: { [USER_HEADER]: "u1" } }
        )
      );
      expect(forgedRes.status).toBe(307);
      expect(forgedRes.headers.get("location")).toBe(
        "https://sandbox-api.polar.sh/checkout/chk_abc"
      );
      expect(forgedRes.headers.get("cache-control")).toBe("no-store");
      expect(checkoutCreate).toHaveBeenCalledWith({
        products: ["prod_yearly"],
        externalCustomerId: "u1",
        customerEmail: "u1@example.com",
        customerName: "Taro",
        successUrl: "https://kiko.bini59.dev/account?checkout=success",
        returnUrl: "https://kiko.bini59.dev/account",
      });

      // Default interval without query param uses monthly product
      const defaultRes = await getCheckout(
        new NextRequest("https://kiko.bini59.dev/api/billing/checkout", {
          headers: { [USER_HEADER]: "u1" },
        })
      );
      expect(defaultRes.status).toBe(307);
      expect(checkoutCreate).toHaveBeenLastCalledWith(
        expect.objectContaining({
          products: ["prod_monthly"],
          externalCustomerId: "u1",
        })
      );

      // Upstream error returns 502
      checkoutCreate.mockRejectedValueOnce(new Error("Polar down"));
      const upstreamErr = await getCheckout(
        new NextRequest("https://kiko.bini59.dev/api/billing/checkout", {
          headers: { [USER_HEADER]: "u1" },
        })
      );
      expect(upstreamErr.status).toBe(502);
    });
  });

  describe("GET /api/billing/portal", () => {
    it("enforces auth/config, prefers polar_customer_id, falls back to externalCustomerId, and maps errors", async () => {
      const unauth = await getPortal(
        new NextRequest("https://kiko.bini59.dev/api/billing/portal")
      );
      expect(unauth.status).toBe(401);

      const unconfigured = await getPortal(
        new NextRequest("https://kiko.bini59.dev/api/billing/portal", {
          headers: { [USER_HEADER]: "u1" },
        })
      );
      expect(unconfigured.status).toBe(503);

      configureBillingEnv();
      const db = openDatabase(":memory:");
      setDbForTest(db);

      const portalCreate = vi.fn(async () => ({
        customerPortalUrl: "https://polar.sh/portal/session_1",
      }));
      setPolarClientForTest({
        checkouts: {
          create: vi.fn(async () => ({ url: "https://polar.sh/checkout" })),
        },
        customerSessions: { create: portalCreate },
        subscriptions: { revoke: vi.fn(async () => ({})) },
      });

      // No local subscription row -> falls back to externalCustomerId
      const fallbackRes = await getPortal(
        new NextRequest("https://kiko.bini59.dev/api/billing/portal", {
          headers: { [USER_HEADER]: "u-no-cus" },
        })
      );
      expect(fallbackRes.status).toBe(307);
      expect(fallbackRes.headers.get("location")).toBe(
        "https://polar.sh/portal/session_1"
      );
      expect(portalCreate).toHaveBeenLastCalledWith({
        externalCustomerId: "u-no-cus",
        returnUrl: "https://kiko.bini59.dev/account",
      });

      // Existing polar_customer_id -> passes customerId
      db.prepare(
        "INSERT INTO subscription (auth_user_id, polar_customer_id, polar_subscription_id, plan, status) VALUES ('u-cus', 'cus_99', 'sub_99', 'pro', 'active')"
      ).run();
      const cusRes = await getPortal(
        new NextRequest("https://kiko.bini59.dev/api/billing/portal", {
          headers: { [USER_HEADER]: "u-cus" },
        })
      );
      expect(cusRes.status).toBe(307);
      expect(portalCreate).toHaveBeenLastCalledWith({
        customerId: "cus_99",
        returnUrl: "https://kiko.bini59.dev/account",
      });

      // Polar 404 -> 404; Polar 500 -> 502
      portalCreate.mockRejectedValueOnce(
        Object.assign(new Error("Not found"), { statusCode: 404 })
      );
      const notFoundRes = await getPortal(
        new NextRequest("https://kiko.bini59.dev/api/billing/portal", {
          headers: { [USER_HEADER]: "u-no-cus" },
        })
      );
      expect(notFoundRes.status).toBe(404);

      portalCreate.mockRejectedValueOnce(new Error("Internal"));
      const errRes = await getPortal(
        new NextRequest("https://kiko.bini59.dev/api/billing/portal", {
          headers: { [USER_HEADER]: "u-cus" },
        })
      );
      expect(errRes.status).toBe(502);

      db.close();
    });
  });

  describe("GET /api/billing/status", () => {
    it("returns status, source, grace period, billingConfigured, and monthly usage without 503 when billing is unconfigured", async () => {
      const unauth = await getBillingStatus(
        new NextRequest("https://kiko.bini59.dev/api/billing/status")
      );
      expect(unauth.status).toBe(401);

      const db = openDatabase(":memory:");
      setDbForTest(db);
      vi.stubEnv("FREE_MONTHLY_VERIFY_LIMIT", "30");

      // Billing unconfigured + Free user
      const freeRes = await getBillingStatus(
        new NextRequest("https://kiko.bini59.dev/api/billing/status", {
          headers: { [USER_HEADER]: "u-free" },
        })
      );
      expect(freeRes.status).toBe(200);
      expect(freeRes.headers.get("cache-control")).toBe("no-store");
      expect(await freeRes.json()).toMatchObject({
        effectivePlan: "free",
        status: "free",
        source: "none",
        currentPeriodEnd: null,
        graceUntil: null,
        expiresAt: null,
        isPro: false,
        billingConfigured: false,
        usage: {
          plan: "free",
          used: 0,
          limit: 30,
          remaining: 30,
        },
      });

      // Manual Pro user + billing configured
      configureBillingEnv();
      db.prepare(
        "INSERT INTO subscription (auth_user_id, plan, status) VALUES ('u-manual', 'pro', 'active')"
      ).run();
      const manualRes = await getBillingStatus(
        new NextRequest("https://kiko.bini59.dev/api/billing/status", {
          headers: { [USER_HEADER]: "u-manual" },
        })
      );
      expect(manualRes.status).toBe(200);
      expect(await manualRes.json()).toMatchObject({
        effectivePlan: "pro",
        status: "active",
        source: "manual",
        isPro: true,
        billingConfigured: true,
        usage: {
          plan: "pro",
          used: 0,
          limit: null,
          remaining: null,
        },
      });

      // Polar pro_grace user
      const futureGrace = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
      db.prepare(
        "INSERT INTO subscription (auth_user_id, polar_customer_id, polar_subscription_id, plan, status, grace_until) VALUES ('u-grace', 'cus_g', 'sub_g', 'pro', 'revoked', ?)"
      ).run(futureGrace);
      const graceRes = await getBillingStatus(
        new NextRequest("https://kiko.bini59.dev/api/billing/status", {
          headers: { [USER_HEADER]: "u-grace" },
        })
      );
      expect(graceRes.status).toBe(200);
      expect(await graceRes.json()).toMatchObject({
        effectivePlan: "pro_grace",
        status: "revoked",
        source: "polar",
        graceUntil: futureGrace,
        expiresAt: futureGrace,
        isPro: true,
        billingConfigured: true,
        usage: {
          plan: "pro_grace",
          limit: null,
          remaining: null,
        },
      });

      db.close();
    });
  });

  describe("POST /api/billing/webhook", () => {
    it("returns 503 when unconfigured, rejects invalid signatures/payloads, and applies signed Polar events idempotently", async () => {
      const body = JSON.stringify({
        type: "subscription.active",
        timestamp: "2026-12-10T01:00:00.000Z",
        data: buildPolarSubscriptionPayload({
          modified_at: "2026-12-10T01:00:00.000Z",
        }),
      });

      // Unconfigured -> 503
      const unconfigured = await postWebhook(
        new NextRequest("https://kiko.bini59.dev/api/billing/webhook", {
          method: "POST",
          headers: signWebhookPayload(body, WEBHOOK_SECRET),
          body,
        })
      );
      expect(unconfigured.status).toBe(503);

      configureBillingEnv();

      // Missing signature headers -> 403
      const missingHeaders = await postWebhook(
        new NextRequest("https://kiko.bini59.dev/api/billing/webhook", {
          method: "POST",
          body,
        })
      );
      expect(missingHeaders.status).toBe(403);

      // Wrong secret -> 403
      const wrongSig = await postWebhook(
        new NextRequest("https://kiko.bini59.dev/api/billing/webhook", {
          method: "POST",
          headers: signWebhookPayload(body, "wrong_secret"),
          body,
        })
      );
      expect(wrongSig.status).toBe(403);
      expect(getSubscriptionRow("u1")).toBeNull();

      // Tampered body -> 403
      const validHeaders = signWebhookPayload(body, WEBHOOK_SECRET);
      const tampered = await postWebhook(
        new NextRequest("https://kiko.bini59.dev/api/billing/webhook", {
          method: "POST",
          headers: validHeaders,
          body: body.replace("u1", "attacker"),
        })
      );
      expect(tampered.status).toBe(403);
      expect(getSubscriptionRow("attacker")).toBeNull();

      // Signed invalid JSON -> 400
      const invalidJsonBody = "{not-json";
      const badJson = await postWebhook(
        new NextRequest("https://kiko.bini59.dev/api/billing/webhook", {
          method: "POST",
          headers: signWebhookPayload(invalidJsonBody, WEBHOOK_SECRET),
          body: invalidJsonBody,
        })
      );
      expect(badJson.status).toBe(400);

      // Valid signed subscription.active -> 200 & activates Pro
      const okActive = await postWebhook(
        new NextRequest("https://kiko.bini59.dev/api/billing/webhook", {
          method: "POST",
          headers: signWebhookPayload(body, WEBHOOK_SECRET),
          body,
        })
      );
      expect(okActive.status).toBe(200);
      expect(await okActive.json()).toEqual({ received: true, applied: true });
      expect(getSubscriptionRow("u1")).toMatchObject({
        polar_customer_id: "cus_webhook_1",
        polar_subscription_id: "sub_webhook_1",
        plan: "pro",
        status: "active",
      });

      // Stale older subscription.created signed webhook -> 200 (applied: false) and preserves active state
      const staleCreatedBody = JSON.stringify({
        type: "subscription.created",
        timestamp: "2026-12-10T00:00:00.000Z",
        data: buildPolarSubscriptionPayload({
          status: "incomplete",
          modified_at: "2026-12-10T00:00:00.000Z",
        }),
      });
      const staleRes = await postWebhook(
        new NextRequest("https://kiko.bini59.dev/api/billing/webhook", {
          method: "POST",
          headers: signWebhookPayload(staleCreatedBody, WEBHOOK_SECRET, {
            msgId: "msg_stale",
          }),
          body: staleCreatedBody,
        })
      );
      expect(staleRes.status).toBe(200);
      expect(await staleRes.json()).toEqual({ received: true, applied: false });
      expect(getSubscriptionRow("u1")).toMatchObject({
        plan: "pro",
        status: "active",
      });

      // Valid signed subscription.revoked -> 200 & sets 7-day grace_until
      const revokedBody = JSON.stringify({
        type: "subscription.revoked",
        timestamp: "2026-12-10T02:00:00.000Z",
        data: buildPolarSubscriptionPayload({
          status: "canceled",
          ended_at: "2026-12-10T02:00:00.000Z",
          modified_at: "2026-12-10T02:00:00.000Z",
        }),
      });
      const revokeRes = await postWebhook(
        new NextRequest("https://kiko.bini59.dev/api/billing/webhook", {
          method: "POST",
          headers: signWebhookPayload(revokedBody, WEBHOOK_SECRET, {
            msgId: "msg_revoke",
          }),
          body: revokedBody,
        })
      );
      expect(revokeRes.status).toBe(200);
      expect(await revokeRes.json()).toEqual({ received: true, applied: true });
      expect(getSubscriptionRow("u1")).toMatchObject({
        plan: "pro",
        status: "revoked",
        grace_until: "2026-12-17T02:00:00.000Z",
      });
    });
  });
});
