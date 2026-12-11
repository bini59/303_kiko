// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearSidCache } from "@/lib/auth";
import { USER_HEADER, readSession } from "@/lib/session";
import { config, middleware } from "@/middleware";

const activeUser = {
  userId: "user-123",
  email: "user@example.com",
  name: "Test User",
  avatarUrl: null,
  membership: {
    role: "member",
    status: "active",
    joinedAt: "2026-12-01T00:00:00Z",
  },
};

function makeRequest(
  path: string,
  options: { cookie?: string; spoofUserId?: string; method?: string } = {}
): NextRequest {
  const headers = new Headers();
  if (options.cookie) headers.set("cookie", options.cookie);
  if (options.spoofUserId) headers.set(USER_HEADER, options.spoofUserId);
  return new NextRequest(`https://kiko.bini59.dev${path}`, {
    method: options.method,
    headers,
  });
}

describe("middleware", () => {
  beforeEach(() => {
    clearSidCache();
    vi.unstubAllEnvs();
    vi.stubEnv("AUTH_ORIGIN", "https://auth.bini59.dev");
    vi.stubEnv("CLIENT_ID", "kiko");
    vi.stubEnv("APP_SECRET", "app-secret");
    vi.stubEnv("BASE_URL", "https://kiko.bini59.dev");
  });

  afterEach(() => {
    clearSidCache();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("exports expected matcher covering protected pages and all APIs", () => {
    expect(config.matcher).toEqual([
      "/account",
      "/account/:path*",
      "/admin",
      "/admin/:path*",
      "/api/:path*",
    ]);
  });

  it("allows public routes without auth and strips spoofed x-user-id header", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    for (const path of [
      "/",
      "/terms",
      "/privacy",
      "/refund",
      "/api/youtube?videoId=abc",
      "/api/billing/webhook",
    ]) {
      const res = await middleware(
        makeRequest(path, { spoofUserId: "forged-admin" })
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("x-middleware-request-x-user-id")).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles /api/verify as soft-auth: anonymous when unconfigured, missing sid, or 401; injects user on 200; blocks 403/503", async () => {
    // 1. Auth unconfigured -> anonymous passthrough
    vi.stubEnv("CLIENT_ID", "");
    vi.stubEnv("APP_SECRET", "");
    const unconfigured = await middleware(
      makeRequest("/api/verify", { cookie: "sid=s1", spoofUserId: "forged" })
    );
    expect(unconfigured.status).toBe(200);
    expect(unconfigured.headers.get("x-middleware-request-x-user-id")).toBeNull();

    // Re-enable auth
    vi.stubEnv("CLIENT_ID", "kiko");
    vi.stubEnv("APP_SECRET", "app-secret");

    // 2. Missing sid -> anonymous passthrough
    const noSid = await middleware(
      makeRequest("/api/verify", { spoofUserId: "forged" })
    );
    expect(noSid.status).toBe(200);
    expect(noSid.headers.get("x-middleware-request-x-user-id")).toBeNull();

    // 3. Valid sid -> injects verified userId
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(activeUser), { status: 200 })
      )
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    const verified = await middleware(
      makeRequest("/api/verify", { cookie: "sid=s-ok", spoofUserId: "forged" })
    );
    expect(verified.status).toBe(200);
    expect(verified.headers.get("x-middleware-request-x-user-id")).toBe(
      "user-123"
    );

    // 4. 401 sid -> strips header and falls back to anonymous
    const expired = await middleware(
      makeRequest("/api/verify", { cookie: "sid=s-401", spoofUserId: "forged" })
    );
    expect(expired.status).toBe(200);
    expect(expired.headers.get("x-middleware-request-x-user-id")).toBeNull();

    // 5. 403 -> returns 403 JSON
    const forbidden = await middleware(
      makeRequest("/api/verify", { cookie: "sid=s-403" })
    );
    expect(forbidden.status).toBe(403);

    // 6. Upstream auth error -> returns 503 JSON
    const unavailable = await middleware(
      makeRequest("/api/verify", { cookie: "sid=s-500" })
    );
    expect(unavailable.status).toBe(503);

    // 7. /api/verify/usage also uses soft-auth (anonymous passes, valid sid injects user)
    const usageAnon = await middleware(
      makeRequest("/api/verify/usage", { spoofUserId: "forged" })
    );
    expect(usageAnon.status).toBe(200);
    expect(usageAnon.headers.get("x-middleware-request-x-user-id")).toBeNull();

    const usageAuthed = await middleware(
      makeRequest("/api/verify/usage", { cookie: "sid=s-ok", spoofUserId: "forged" })
    );
    expect(usageAuthed.status).toBe(200);
    expect(usageAuthed.headers.get("x-middleware-request-x-user-id")).toBe("user-123");
  });

  it("returns 503 on protected routes when auth is not configured", async () => {
    vi.stubEnv("CLIENT_ID", "");
    vi.stubEnv("APP_SECRET", "");

    const browser = await middleware(makeRequest("/account"));
    expect(browser.status).toBe(503);

    const checkout = await middleware(makeRequest("/api/billing/checkout"));
    expect(checkout.status).toBe(503);

    const portal = await middleware(makeRequest("/api/billing/portal"));
    expect(portal.status).toBe(503);

    const api = await middleware(makeRequest("/api/me"));
    expect(api.status).toBe(503);
    expect(await api.json()).toEqual({ error: "auth not configured" });
  });

  it("enforces auth on protected browser and API routes", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(activeUser), { status: 200 })
      )
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    // Missing sid on browser page & browser redirect API -> redirect to login
    const accountAnon = await middleware(makeRequest("/account?tab=sub"));
    expect(accountAnon.status).toBe(307);
    expect(accountAnon.headers.get("location")).toBe(
      "https://auth.bini59.dev/login?client_id=kiko&return_to=https%3A%2F%2Fkiko.bini59.dev%2Faccount%3Ftab%3Dsub"
    );

    const checkoutAnon = await middleware(
      makeRequest("/api/billing/checkout?interval=year")
    );
    expect(checkoutAnon.status).toBe(307);
    expect(checkoutAnon.headers.get("location")).toContain(
      "https://auth.bini59.dev/login"
    );

    const portalAnon = await middleware(makeRequest("/api/billing/portal"));
    expect(portalAnon.status).toBe(307);
    expect(portalAnon.headers.get("location")).toContain(
      "https://auth.bini59.dev/login"
    );

    // Missing sid on JSON API -> 401
    const meAnon = await middleware(makeRequest("/api/me"));
    expect(meAnon.status).toBe(401);
    expect(await meAnon.json()).toEqual({ error: "unauthorized" });

    // Valid sid on protected route -> injects x-user-id
    const adminAuthed = await middleware(
      makeRequest("/api/admin/users", {
        cookie: "sid=s-valid",
        spoofUserId: "forged",
      })
    );
    expect(adminAuthed.status).toBe(200);
    expect(adminAuthed.headers.get("x-middleware-request-x-user-id")).toBe(
      "user-123"
    );

    // 403 on /account and /api/membership passes through without x-user-id (no redirect loop)
    const accountForbidden = await middleware(
      makeRequest("/account", { cookie: "sid=s-withdrawn", spoofUserId: "forged" })
    );
    expect(accountForbidden.status).toBe(200);
    expect(accountForbidden.headers.get("x-middleware-request-x-user-id")).toBeNull();

    const membershipForbidden = await middleware(
      makeRequest("/api/membership", { cookie: "sid=s-withdrawn" })
    );
    expect(membershipForbidden.status).toBe(200);

    // 403 on other protected routes -> redirect /account for browser, 403 JSON for API
    const adminForbidden = await middleware(
      makeRequest("/admin", { cookie: "sid=s-withdrawn" })
    );
    expect(adminForbidden.status).toBe(307);
    expect(adminForbidden.headers.get("location")).toBe(
      "https://kiko.bini59.dev/account"
    );

    const billingForbidden = await middleware(
      makeRequest("/api/billing/status", { cookie: "sid=s-withdrawn" })
    );
    expect(billingForbidden.status).toBe(403);

    // 500 from auth -> 503
    const authDown = await middleware(
      makeRequest("/api/billing/status", { cookie: "sid=s-down" })
    );
    expect(authDown.status).toBe(503);
  });

  it("allows 403 (withdrawn/suspended) users to reach POST /api/logout without injecting x-user-id while keeping 401 protected", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...activeUser,
            membership: {
              role: "member",
              status: "suspended",
              joinedAt: "2026-12-01T00:00:00Z",
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...activeUser,
            membership: {
              role: "member",
              status: "withdrawn",
              joinedAt: "2026-12-01T00:00:00Z",
            },
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    // Missing sid -> 401 unauthorized
    const anonLogout = await middleware(
      makeRequest("/api/logout", { method: "POST" })
    );
    expect(anonLogout.status).toBe(401);
    expect(await anonLogout.json()).toEqual({ error: "unauthorized" });

    // Upstream HTTP 403 -> passthrough without x-user-id
    const http403Logout = await middleware(
      makeRequest("/api/logout", {
        method: "POST",
        cookie: "sid=s-logout-403",
        spoofUserId: "forged",
      })
    );
    expect(http403Logout.status).toBe(200);
    expect(
      http403Logout.headers.get("x-middleware-request-x-user-id")
    ).toBeNull();

    // Suspended membership -> passthrough without x-user-id
    const suspendedLogout = await middleware(
      makeRequest("/api/logout", {
        method: "POST",
        cookie: "sid=s-logout-suspended",
        spoofUserId: "forged",
      })
    );
    expect(suspendedLogout.status).toBe(200);
    expect(
      suspendedLogout.headers.get("x-middleware-request-x-user-id")
    ).toBeNull();

    // Withdrawn membership -> passthrough without x-user-id
    const withdrawnLogout = await middleware(
      makeRequest("/api/logout", {
        method: "POST",
        cookie: "sid=s-logout-withdrawn",
        spoofUserId: "forged",
      })
    );
    expect(withdrawnLogout.status).toBe(200);
    expect(
      withdrawnLogout.headers.get("x-middleware-request-x-user-id")
    ).toBeNull();
  });

  it("readSession reads trimmed x-user-id header", () => {
    const req = new NextRequest("https://kiko.bini59.dev/api/me", {
      headers: { [USER_HEADER]: "  user-abc  " },
    });
    expect(readSession(req)).toBe("user-abc");

    const empty = new NextRequest("https://kiko.bini59.dev/api/me", {
      headers: { [USER_HEADER]: "   " },
    });
    expect(readSession(empty)).toBeNull();
  });
});
