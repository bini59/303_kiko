// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getMe } from "@/app/api/me/route";
import { POST as postLogout } from "@/app/api/logout/route";
import { clearSidCache } from "@/lib/auth";
import { openDatabase, resetDb, setDbForTest } from "@/lib/db";
import { blockMembership, claimMembership, releaseMembership } from "@/lib/membership";
import { getAuthProfile } from "@/lib/users";

describe("auth API routes (/api/me, /api/logout)", () => {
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

  it("GET /api/me returns 503 when auth is unconfigured, 401 without sid, and 403 on forbidden", async () => {
    vi.stubEnv("CLIENT_ID", "");
    vi.stubEnv("APP_SECRET", "");
    const unconfigured = await getMe(
      new NextRequest("https://kiko.bini59.dev/api/me")
    );
    expect(unconfigured.status).toBe(503);

    vi.stubEnv("CLIENT_ID", "kiko");
    vi.stubEnv("APP_SECRET", "app-secret");
    const noSid = await getMe(new NextRequest("https://kiko.bini59.dev/api/me"));
    expect(noSid.status).toBe(401);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(new Response(null, { status: 403 }))
    );
    const forbidden = await getMe(
      new NextRequest("https://kiko.bini59.dev/api/me", {
        headers: { cookie: "sid=s-403" },
      })
    );
    expect(forbidden.status).toBe(403);
  });

  it("GET /api/me upserts auth_profile and returns user with isAdmin flag", async () => {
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
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify(adminUser), { status: 200 })
      )
    );

    const res = await getMe(
      new NextRequest("https://kiko.bini59.dev/api/me", {
        headers: { cookie: "sid=s-admin" },
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ...adminUser,
      isAdmin: true,
    });

    const profile = getAuthProfile("admin-1");
    expect(profile).toMatchObject({
      authUserId: "admin-1",
      email: "admin@bini59.dev",
      name: "Admin",
    });
  });

  it("GET /api/me returns 403 when user is locally blocked in membership_state", async () => {
    const owner = claimMembership("blocked-1")!;
    blockMembership("blocked-1", owner, 1, null);
    releaseMembership("blocked-1", owner);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            userId: "blocked-1",
            email: "blocked@bini59.dev",
            name: "Blocked",
            avatarUrl: null,
            membership: {
              role: "member",
              status: "active",
              joinedAt: "2026-12-01T00:00:00Z",
            },
          }),
          { status: 200 }
        )
      )
    );

    const res = await getMe(
      new NextRequest("https://kiko.bini59.dev/api/me", {
        headers: { cookie: "sid=s-blocked" },
      })
    );
    expect(res.status).toBe(403);
  });

  it("POST /api/logout rejects cross-origin requests with 403", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const wrongOrigin = await postLogout(
      new NextRequest("https://kiko.bini59.dev/api/logout", {
        method: "POST",
        headers: { origin: "https://evil.example.com", cookie: "sid=s1" },
      })
    );
    expect(wrongOrigin.status).toBe(403);

    const crossSite = await postLogout(
      new NextRequest("https://kiko.bini59.dev/api/logout", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site", cookie: "sid=s1" },
      })
    );
    expect(crossSite.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POST /api/logout invalidates sid cache, calls auth /logout, and forwards set-cookie", async () => {
    const verifyRes = new Response(
      JSON.stringify({
        userId: "u1",
        email: "u1@example.com",
        name: "U1",
        avatarUrl: null,
        membership: { role: "member", status: "active", joinedAt: "2026-12-01" },
      }),
      { status: 200 }
    );
    const logoutRes = new Response(null, {
      status: 302,
      headers: {
        "set-cookie": "sid=; Path=/; Max-Age=0",
      },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(verifyRes)
      .mockResolvedValueOnce(logoutRes)
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    // Populate sid cache first
    await getMe(
      new NextRequest("https://kiko.bini59.dev/api/me", {
        headers: { cookie: "sid=s-logout" },
      })
    );

    const res = await postLogout(
      new NextRequest("https://kiko.bini59.dev/api/logout", {
        method: "POST",
        headers: { cookie: "sid=s-logout" },
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("set-cookie")).toContain("sid=;");

    // Cache must be invalidated so next /api/me hits auth again (returns 401)
    const after = await getMe(
      new NextRequest("https://kiko.bini59.dev/api/me", {
        headers: { cookie: "sid=s-logout" },
      })
    );
    expect(after.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("POST /api/logout returns 502 on upstream failure and 503 on network error", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 500 }))
        .mockRejectedValueOnce(new Error("ECONNREFUSED"))
    );

    const badGateway = await postLogout(
      new NextRequest("https://kiko.bini59.dev/api/logout", {
        method: "POST",
        headers: { cookie: "sid=s1" },
      })
    );
    expect(badGateway.status).toBe(502);

    const unavailable = await postLogout(
      new NextRequest("https://kiko.bini59.dev/api/logout", {
        method: "POST",
        headers: { cookie: "sid=s1" },
      })
    );
    expect(unavailable.status).toBe(503);
  });
});
