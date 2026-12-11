// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DELETE as deleteSubscription,
  PUT as putSubscription,
} from "@/app/api/admin/users/[authUserId]/subscription/route";
import { GET as getAdminUsers } from "@/app/api/admin/users/route";
import { GET as getBillingStatus } from "@/app/api/billing/status/route";
import { clearSidCache } from "@/lib/auth";
import { openDatabase, resetDb, setDbForTest } from "@/lib/db";
import { USER_HEADER } from "@/lib/session";

const adminUser = {
  userId: "admin-1",
  email: "admin@bini59.dev",
  name: "Admin",
  avatarUrl: null,
  membership: {
    role: "admin",
    status: "active",
    joinedAt: "2026-12-01T00:00:00Z",
  },
};

const memberUser = {
  userId: "member-1",
  email: "member@bini59.dev",
  name: "Member",
  avatarUrl: null,
  membership: {
    role: "member",
    status: "active",
    joinedAt: "2026-12-01T00:00:00Z",
  },
};

function mockAuthFetch() {
  const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/verify")) {
      const headers = new Headers(init?.headers);
      const cookie = headers.get("cookie") ?? "";
      if (cookie.includes("sid=s-admin")) {
        return new Response(JSON.stringify(adminUser), { status: 200 });
      }
      if (cookie.includes("sid=s-member")) {
        return new Response(JSON.stringify(memberUser), { status: 200 });
      }
      return new Response(null, { status: 401 });
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("admin users API routes", () => {
  beforeEach(() => {
    clearSidCache();
    vi.unstubAllEnvs();
    vi.stubEnv("AUTH_ORIGIN", "https://auth.bini59.dev");
    vi.stubEnv("CLIENT_ID", "kiko");
    vi.stubEnv("APP_SECRET", "app-secret");
    vi.stubEnv("BASE_URL", "https://kiko.bini59.dev");

    const db = openDatabase(":memory:");
    setDbForTest(db);
  });

  afterEach(() => {
    clearSidCache();
    setDbForTest(null);
    resetDb();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("enforces 401 unauthenticated, 403 non-admin, and 200 admin permissions across all admin routes", async () => {
    mockAuthFetch();

    const db = openDatabase(":memory:");
    setDbForTest(db);
    db.prepare(
      "INSERT INTO auth_profile (auth_user_id, email, name) VALUES ('u-target', 'target@example.com', 'Target')"
    ).run();

    // Unauthenticated -> 401
    const list401 = await getAdminUsers(
      new NextRequest("https://kiko.bini59.dev/api/admin/users")
    );
    expect(list401.status).toBe(401);

    const put401 = await putSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-target/subscription",
        { method: "PUT" }
      ),
      { params: { authUserId: "u-target" } }
    );
    expect(put401.status).toBe(401);

    const del401 = await deleteSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-target/subscription",
        { method: "DELETE" }
      ),
      { params: { authUserId: "u-target" } }
    );
    expect(del401.status).toBe(401);

    // Non-admin member -> 403
    const list403 = await getAdminUsers(
      new NextRequest("https://kiko.bini59.dev/api/admin/users", {
        headers: { cookie: "sid=s-member" },
      })
    );
    expect(list403.status).toBe(403);

    const put403 = await putSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-target/subscription",
        { method: "PUT", headers: { cookie: "sid=s-member" } }
      ),
      { params: { authUserId: "u-target" } }
    );
    expect(put403.status).toBe(403);

    const del403 = await deleteSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-target/subscription",
        { method: "DELETE", headers: { cookie: "sid=s-member" } }
      ),
      { params: { authUserId: "u-target" } }
    );
    expect(del403.status).toBe(403);

    // Cross-site mutation from admin -> 403
    const csrf403 = await putSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-target/subscription",
        {
          method: "PUT",
          headers: {
            cookie: "sid=s-admin",
            origin: "https://evil.example.com",
          },
        }
      ),
      { params: { authUserId: "u-target" } }
    );
    expect(csrf403.status).toBe(403);

    // Admin -> 200
    const list200 = await getAdminUsers(
      new NextRequest("https://kiko.bini59.dev/api/admin/users", {
        headers: { cookie: "sid=s-admin" },
      })
    );
    expect(list200.status).toBe(200);
    expect(list200.headers.get("cache-control")).toBe("no-store");

    const put200 = await putSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-target/subscription",
        { method: "PUT", headers: { cookie: "sid=s-admin" } }
      ),
      { params: { authUserId: "u-target" } }
    );
    expect(put200.status).toBe(200);

    const del200 = await deleteSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-target/subscription",
        { method: "DELETE", headers: { cookie: "sid=s-admin" } }
      ),
      { params: { authUserId: "u-target" } }
    );
    expect(del200.status).toBe(200);

    db.close();
  });

  it("GET /api/admin/users handles search, plan filter, pagination, clamping, and invalid query params", async () => {
    mockAuthFetch();

    const db = openDatabase(":memory:");
    setDbForTest(db);
    db.prepare(
      `INSERT INTO auth_profile (auth_user_id, email, name, created_at)
       VALUES ('u1', 'a@example.com', 'Alpha', '2026-12-01T00:00:00Z'),
              ('u2', 'b@example.com', 'Beta', '2026-12-02T00:00:00Z'),
              ('u3', 'c@example.com', 'Gamma', '2026-12-03T00:00:00Z')`
    ).run();
    db.prepare(
      "INSERT INTO subscription (auth_user_id, plan, status) VALUES ('u2', 'pro', 'active')"
    ).run();

    const monthKey = new Date().toISOString().slice(0, 7);
    db.prepare(
      "INSERT INTO verify_usage (auth_user_id, month_key, count) VALUES ('u1', ?, 7)"
    ).run(monthKey);

    const filteredRes = await getAdminUsers(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users?q=alpha&plan=free&page=1&pageSize=200",
        { headers: { cookie: "sid=s-admin" } }
      )
    );
    expect(filteredRes.status).toBe(200);
    const filteredBody = await filteredRes.json();
    expect(filteredBody).toMatchObject({
      total: 1,
      page: 1,
      pageSize: 100,
      totalPages: 1,
      monthKey,
    });
    expect(filteredBody.users).toHaveLength(1);
    expect(filteredBody.users[0]).toMatchObject({
      authUserId: "u1",
      email: "a@example.com",
      name: "Alpha",
      effectivePlan: "free",
      status: "free",
      source: "none",
      monthlyVerifyCount: 7,
    });

    for (const invalidQuery of [
      "plan=enterprise",
      "page=0",
      "page=-1",
      "page=abc",
      "pageSize=0",
      "pageSize=xyz",
    ]) {
      const bad = await getAdminUsers(
        new NextRequest(
          `https://kiko.bini59.dev/api/admin/users?${invalidQuery}`,
          { headers: { cookie: "sid=s-admin" } }
        )
      );
      expect(bad.status).toBe(400);
    }

    db.close();
  });

  it("PUT/DELETE /api/admin/users/[authUserId]/subscription mutates manual Pro, validates input, protects active Polar (409), and updates /api/billing/status", async () => {
    mockAuthFetch();

    const db = openDatabase(":memory:");
    setDbForTest(db);
    db.prepare(
      `INSERT INTO auth_profile (auth_user_id, email, name)
       VALUES ('u-free', 'free@example.com', 'Free'),
              ('u-polar', 'polar@example.com', 'Polar')`
    ).run();
    db.prepare(
      "INSERT INTO subscription (auth_user_id, polar_customer_id, polar_subscription_id, plan, status, current_period_end) VALUES ('u-polar', 'cus_1', 'sub_1', 'pro', 'active', '2027-01-01T00:00:00.000Z')"
    ).run();

    // Grant manual Pro with future ISO datetime
    const grantRes = await putSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-free/subscription",
        {
          method: "PUT",
          headers: {
            cookie: "sid=s-admin",
            "content-type": "application/json",
          },
          body: JSON.stringify({ expiresAt: "2027-12-31T00:00:00Z" }),
        }
      ),
      { params: { authUserId: "u-free" } }
    );
    expect(grantRes.status).toBe(200);
    expect(await grantRes.json()).toMatchObject({
      user: {
        authUserId: "u-free",
        effectivePlan: "pro",
        status: "active",
        source: "manual",
        currentPeriodEnd: "2027-12-31T00:00:00.000Z",
      },
    });

    // Reflects in /api/billing/status
    const statusAfterGrant = await getBillingStatus(
      new NextRequest("https://kiko.bini59.dev/api/billing/status", {
        headers: { [USER_HEADER]: "u-free" },
      })
    );
    expect(statusAfterGrant.status).toBe(200);
    expect(await statusAfterGrant.json()).toMatchObject({
      effectivePlan: "pro",
      source: "manual",
      isPro: true,
    });

    // Invalid body / invalid ISO date / past date -> 400
    const badJson = await putSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-free/subscription",
        {
          method: "PUT",
          headers: { cookie: "sid=s-admin" },
          body: "{broken",
        }
      ),
      { params: { authUserId: "u-free" } }
    );
    expect(badJson.status).toBe(400);

    const badDate = await putSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-free/subscription",
        {
          method: "PUT",
          headers: {
            cookie: "sid=s-admin",
            "content-type": "application/json",
          },
          body: JSON.stringify({ expiresAt: "2020-01-01T00:00:00Z" }),
        }
      ),
      { params: { authUserId: "u-free" } }
    );
    expect(badDate.status).toBe(400);
    expect(await badDate.json()).toMatchObject({ code: "INVALID_EXPIRES_AT" });

    // Unknown user -> 404
    const missingUser = await putSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-missing/subscription",
        { method: "PUT", headers: { cookie: "sid=s-admin" } }
      ),
      { params: { authUserId: "u-missing" } }
    );
    expect(missingUser.status).toBe(404);

    // Active Polar subscription -> 409 Conflict on both PUT and DELETE
    const polarPut = await putSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-polar/subscription",
        { method: "PUT", headers: { cookie: "sid=s-admin" } }
      ),
      { params: { authUserId: "u-polar" } }
    );
    expect(polarPut.status).toBe(409);
    expect(await polarPut.json()).toMatchObject({
      code: "POLAR_SUBSCRIPTION_ACTIVE",
    });

    const polarDelete = await deleteSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-polar/subscription",
        { method: "DELETE", headers: { cookie: "sid=s-admin" } }
      ),
      { params: { authUserId: "u-polar" } }
    );
    expect(polarDelete.status).toBe(409);
    expect(await polarDelete.json()).toMatchObject({
      code: "POLAR_SUBSCRIPTION_ACTIVE",
    });

    // Revoke manual Pro -> returns user to Free
    const revokeRes = await deleteSubscription(
      new NextRequest(
        "https://kiko.bini59.dev/api/admin/users/u-free/subscription",
        { method: "DELETE", headers: { cookie: "sid=s-admin" } }
      ),
      { params: { authUserId: "u-free" } }
    );
    expect(revokeRes.status).toBe(200);
    expect(await revokeRes.json()).toMatchObject({
      user: {
        authUserId: "u-free",
        effectivePlan: "free",
        status: "free",
        source: "none",
        currentPeriodEnd: null,
      },
    });

    const statusAfterRevoke = await getBillingStatus(
      new NextRequest("https://kiko.bini59.dev/api/billing/status", {
        headers: { [USER_HEADER]: "u-free" },
      })
    );
    expect(await statusAfterRevoke.json()).toMatchObject({
      effectivePlan: "free",
      source: "none",
      isPro: false,
    });

    db.close();
  });
});
