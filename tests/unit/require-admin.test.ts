// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearSidCache } from "@/lib/auth";
import { openDatabase, resetDb, setDbForTest } from "@/lib/db";
import {
  blockMembership,
  claimMembership,
  releaseMembership,
} from "@/lib/membership";
import {
  isCrossSiteAdminMutation,
  requireAdmin,
  verifyAdminBySid,
} from "@/lib/require-admin";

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

describe("require-admin", () => {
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

  it("returns 503 when auth is not configured or upstream auth fails", async () => {
    vi.stubEnv("CLIENT_ID", "");
    vi.stubEnv("APP_SECRET", "");

    const unconfigured = await requireAdmin(
      new NextRequest("https://kiko.bini59.dev/api/admin/users", {
        headers: { cookie: "sid=s-admin" },
      })
    );
    expect(unconfigured.ok).toBe(false);
    if (!unconfigured.ok) {
      expect(unconfigured.response.status).toBe(503);
      expect(unconfigured.response.headers.get("cache-control")).toBe(
        "no-store"
      );
    }

    vi.stubEnv("CLIENT_ID", "kiko");
    vi.stubEnv("APP_SECRET", "app-secret");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 500 }))
        .mockRejectedValueOnce(new Error("ECONNREFUSED"))
    );

    const upstream500 = await verifyAdminBySid("s-500");
    expect(upstream500).toEqual({
      ok: false,
      status: 503,
      error: "auth unavailable",
    });

    const networkErr = await requireAdmin(
      new NextRequest("https://kiko.bini59.dev/api/admin/users", {
        headers: { cookie: "sid=s-down" },
      })
    );
    expect(networkErr.ok).toBe(false);
    if (!networkErr.ok) {
      expect(networkErr.response.status).toBe(503);
      expect(networkErr.response.headers.get("cache-control")).toBe(
        "no-store"
      );
    }
  });

  it("returns 401 when sid is missing or verifySid returns 401", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    const missing = await requireAdmin(
      new NextRequest("https://kiko.bini59.dev/api/admin/users")
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.response.status).toBe(401);
      expect(missing.response.headers.get("cache-control")).toBe("no-store");
      expect(await missing.response.json()).toEqual({ error: "unauthorized" });
    }
    expect(fetchMock).not.toHaveBeenCalled();

    const invalid = await requireAdmin(
      new NextRequest("https://kiko.bini59.dev/api/admin/users", {
        headers: { cookie: "sid=s-expired" },
      })
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.response.status).toBe(401);
      expect(invalid.response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("returns 403 for upstream 403, active non-admin, suspended admin, and locally blocked admin", async () => {
    const owner = claimMembership("admin-blocked")!;
    blockMembership("admin-blocked", owner, 1, null);
    releaseMembership("admin-blocked", owner);

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 403 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify(memberUser), { status: 200 })
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ...adminUser,
              userId: "admin-suspended",
              membership: {
                role: "admin",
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
              ...adminUser,
              userId: "admin-blocked",
            }),
            { status: 200 }
          )
        )
    );

    const auth403 = await requireAdmin(
      new NextRequest("https://kiko.bini59.dev/api/admin/users", {
        headers: { cookie: "sid=s-403" },
      })
    );
    expect(auth403.ok).toBe(false);
    if (!auth403.ok) {
      expect(auth403.response.status).toBe(403);
      expect(auth403.response.headers.get("cache-control")).toBe("no-store");
    }

    const memberRes = await requireAdmin(
      new NextRequest("https://kiko.bini59.dev/api/admin/users", {
        headers: { cookie: "sid=s-member" },
      })
    );
    expect(memberRes.ok).toBe(false);
    if (!memberRes.ok) {
      expect(memberRes.response.status).toBe(403);
      expect(await memberRes.response.json()).toEqual({ error: "forbidden" });
    }

    const suspendedAdmin = await verifyAdminBySid("s-suspended-admin");
    expect(suspendedAdmin).toEqual({
      ok: false,
      status: 403,
      error: "forbidden",
    });

    const locallyBlockedAdmin = await verifyAdminBySid("s-blocked-admin");
    expect(locallyBlockedAdmin).toEqual({
      ok: false,
      status: 403,
      error: "forbidden",
    });
  });

  it("returns ok: true with user when membership is active and role is admin", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify(adminUser), { status: 200 })
      )
    );

    const res = await requireAdmin(
      new NextRequest("https://kiko.bini59.dev/api/admin/users", {
        headers: { cookie: "sid=s-admin" },
      })
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.user).toEqual(adminUser);
    }
  });

  it("detects cross-site admin mutations while allowing same-origin or server calls", () => {
    expect(
      isCrossSiteAdminMutation(
        new NextRequest(
          "https://kiko.bini59.dev/api/admin/users/u1/subscription",
          { method: "PUT" }
        )
      )
    ).toBe(false);

    expect(
      isCrossSiteAdminMutation(
        new NextRequest(
          "https://kiko.bini59.dev/api/admin/users/u1/subscription",
          {
            method: "PUT",
            headers: {
              origin: "https://kiko.bini59.dev",
              "sec-fetch-site": "same-origin",
            },
          }
        )
      )
    ).toBe(false);

    expect(
      isCrossSiteAdminMutation(
        new NextRequest(
          "https://kiko.bini59.dev/api/admin/users/u1/subscription",
          {
            method: "PUT",
            headers: { origin: "https://evil.example.com" },
          }
        )
      )
    ).toBe(true);

    expect(
      isCrossSiteAdminMutation(
        new NextRequest(
          "https://kiko.bini59.dev/api/admin/users/u1/subscription",
          {
            method: "DELETE",
            headers: { "sec-fetch-site": "cross-site" },
          }
        )
      )
    ).toBe(true);
  });
});
