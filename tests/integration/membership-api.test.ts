// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getMembership, POST as postMembership } from "@/app/api/membership/route";
import { clearSidCache } from "@/lib/auth";
import { openDatabase, resetDb, setDbForTest } from "@/lib/db";
import { isMembershipBlocked, pendingRejoin, prepareRejoin, claimMembership, releaseMembership } from "@/lib/membership";
import { getAuthProfile, registerBeforeUserDeleteHook, upsertAuthProfile } from "@/lib/users";

function makeMembershipPost(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("https://kiko.bini59.dev/api/membership", {
    method: "POST",
    headers: {
      origin: "https://kiko.bini59.dev",
      cookie: "sid=s1; csrf=csrf-tok",
      "x-csrf-token": "csrf-tok",
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

describe("membership API routes (/api/membership)", () => {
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

  it("GET /api/membership returns membership state, rejoinRecovery flag, and forwards set-cookie", async () => {
    const db = openDatabase(":memory:");
    setDbForTest(db);
    const owner = claimMembership("u1")!;
    prepareRejoin("u1", owner, 1);
    releaseMembership("u1", owner);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            userId: "u1",
            clientId: "kiko",
            state: "active",
            version: 2,
            cleanupId: null,
            cleanupPending: false,
            purpose: "membership-lifecycle",
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ userId: "u1" }), {
          status: 200,
          headers: { "set-cookie": "csrf=fresh-csrf; Path=/" },
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    const res = await getMembership(
      new NextRequest("https://kiko.bini59.dev/api/membership", {
        headers: { cookie: "sid=s1" },
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("set-cookie")).toContain("csrf=fresh-csrf");
    expect(await res.json()).toMatchObject({
      userId: "u1",
      state: "active",
      version: 2,
      rejoinRecovery: true,
      accountUrl: "https://auth.bini59.dev/client",
    });
    db.close();
  });

  it("POST /api/membership rejects invalid CSRF and invalid body payloads", async () => {
    const badCsrf = await postMembership(
      makeMembershipPost(
        { action: "withdraw", version: 1, consent: true },
        { "x-csrf-token": "wrong" }
      )
    );
    expect(badCsrf.status).toBe(403);

    for (const payload of [
      null,
      { action: "withdraw", version: 1, consent: false },
      { action: "unknown", version: 1, consent: true },
      { action: "withdraw", version: -1, consent: true },
      { action: "withdraw", version: 1, consent: true, extra: "bad" },
    ]) {
      const badBody = await postMembership(makeMembershipPost(payload));
      expect(badBody.status).toBe(400);
    }
  });

  it("POST /api/membership withdraw runs deletion hooks, cleans local user data, and acks auth", async () => {
    upsertAuthProfile({ authUserId: "u1", email: "u1@example.com", name: "U1" });
    const hookCalls: string[] = [];
    const unregister = registerBeforeUserDeleteHook((id) => {
      hookCalls.push(id);
    });

    const identityActive = {
      userId: "u1",
      clientId: "kiko",
      state: "active",
      version: 1,
      cleanupId: null,
      cleanupPending: false,
      purpose: "membership-lifecycle",
    };
    const withdrawnPending = {
      userId: "u1",
      clientId: "kiko",
      state: "withdrawn",
      version: 2,
      cleanupId: "c-1",
      cleanupPending: true,
    };
    const withdrawnIdentity = {
      ...withdrawnPending,
      purpose: "membership-lifecycle",
    };
    const withdrawnAcked = {
      ...withdrawnPending,
      cleanupPending: false,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(identityActive), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(identityActive), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnPending), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnIdentity), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnAcked), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await postMembership(
      makeMembershipPost({ action: "withdraw", version: 1, consent: true })
    );
    unregister();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(hookCalls).toEqual(["u1"]);
    expect(isMembershipBlocked("u1")).toBe(true);
    expect(getAuthProfile("u1")).toBeNull();
  });

  it("POST /api/membership preserves local data and skips cleanup/ack if deletion hook fails", async () => {
    upsertAuthProfile({ authUserId: "u1", email: "u1@example.com", name: "U1" });
    const unregister = registerBeforeUserDeleteHook(() => {
      throw new Error("polar error");
    });

    const identityActive = {
      userId: "u1",
      clientId: "kiko",
      state: "active",
      version: 1,
      cleanupId: null,
      cleanupPending: false,
      purpose: "membership-lifecycle",
    };
    const withdrawnPending = {
      userId: "u1",
      clientId: "kiko",
      state: "withdrawn",
      version: 2,
      cleanupId: "c-1",
      cleanupPending: true,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(identityActive), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(identityActive), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnPending), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ...withdrawnPending, purpose: "membership-lifecycle" }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    const res = await postMembership(
      makeMembershipPost({ action: "withdraw", version: 1, consent: true })
    );
    unregister();

    expect(res.status).toBe(503);
    expect(isMembershipBlocked("u1")).toBe(true);
    expect(getAuthProfile("u1")).not.toBeNull();
    // cleanup/ack was NOT called (only 4 fetch calls)
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("POST /api/membership handles rejoin and version conflict (409)", async () => {
    const withdrawnClean = {
      userId: "u1",
      clientId: "kiko",
      state: "withdrawn",
      version: 2,
      cleanupId: "c-1",
      cleanupPending: false,
      purpose: "membership-lifecycle",
    };
    const rejoined = {
      userId: "u1",
      clientId: "kiko",
      state: "active",
      version: 3,
      cleanupId: null,
      cleanupPending: false,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnClean), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnClean), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(rejoined), { status: 200 }))
      // Version conflict check
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnClean), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnClean), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const rejoinRes = await postMembership(
      makeMembershipPost({ action: "rejoin", version: 2, consent: true })
    );
    expect(rejoinRes.status).toBe(200);
    expect(isMembershipBlocked("u1")).toBe(false);
    expect(pendingRejoin("u1")).toBeNull();

    const conflictRes = await postMembership(
      makeMembershipPost({ action: "rejoin", version: 99, consent: true })
    );
    expect(conflictRes.status).toBe(409);
  });

  it("POST /api/membership rejects withdraw for absent/suspended state without blocking locally", async () => {
    const suspended = {
      userId: "u-susp",
      clientId: "kiko",
      state: "suspended",
      version: 1,
      cleanupId: null,
      cleanupPending: false,
      purpose: "membership-lifecycle",
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(suspended), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(suspended), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await postMembership(
      makeMembershipPost({ action: "withdraw", version: 1, consent: true })
    );
    expect(res.status).toBe(409);
    expect(isMembershipBlocked("u-susp")).toBe(false);
  });
});
