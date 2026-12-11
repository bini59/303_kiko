// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getMembership, POST as postMembership } from "@/app/api/membership/route";
import { clearSidCache } from "@/lib/auth";
import { getSubscriptionRow, setPolarClientForTest } from "@/lib/billing";
import { getDb, openDatabase, resetDb, setDbForTest } from "@/lib/db";
import {
  claimMembership,
  isMembershipBlocked,
  pendingRejoin,
  prepareRejoin,
  releaseMembership,
  syncKikoDeletions,
} from "@/lib/membership";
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
    setPolarClientForTest(null);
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

  it("POST /api/membership withdraw revokes active Polar subscription before local deletion and preserves data if Polar fails", async () => {
    upsertAuthProfile({ authUserId: "u1", email: "u1@example.com", name: "U1" });
    getDb()
      .prepare(
        "INSERT INTO subscription (auth_user_id, polar_customer_id, polar_subscription_id, plan, status, current_period_end) VALUES ('u1', 'cus_1', 'sub_1', 'pro', 'active', '2027-01-01T00:00:00.000Z')"
      )
      .run();

    const revokeMock = vi.fn(async () => ({ id: "sub_1", status: "canceled" }));
    setPolarClientForTest({
      checkouts: { create: vi.fn(async () => ({ url: "https://polar.sh/c" })) },
      customerSessions: {
        create: vi.fn(async () => ({ customerPortalUrl: "https://polar.sh/p" })),
      },
      subscriptions: { revoke: revokeMock },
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

    // 1. Polar failure prevents local cleanup and ack
    revokeMock.mockRejectedValueOnce(new Error("Polar 500"));
    const failFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(identityActive), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(identityActive), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnPending), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnIdentity), { status: 200 }));
    vi.stubGlobal("fetch", failFetch);

    const failRes = await postMembership(
      makeMembershipPost({ action: "withdraw", version: 1, consent: true })
    );
    expect(failRes.status).toBe(503);
    expect(getSubscriptionRow("u1")).not.toBeNull();
    expect(getAuthProfile("u1")).not.toBeNull();
    expect(failFetch).toHaveBeenCalledTimes(4);

    // 2. Retry succeeds -> revokes Polar subscription, cleans local subscription & profile, acks auth
    const okFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnIdentity), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnIdentity), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnIdentity), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(withdrawnAcked), { status: 200 }));
    vi.stubGlobal("fetch", okFetch);

    const okRes = await postMembership(
      makeMembershipPost({ action: "cleanup", version: 2, consent: true })
    );
    expect(okRes.status).toBe(200);
    expect(revokeMock).toHaveBeenCalledWith({ id: "sub_1" });
    expect(getSubscriptionRow("u1")).toBeNull();
    expect(getAuthProfile("u1")).toBeNull();
  });

  it("syncKikoDeletions revokes active Polar subscriptions before acking and retries on Polar error", async () => {
    const db = openDatabase(":memory:");
    setDbForTest(db);
    upsertAuthProfile({ authUserId: "u-sync", email: "s@example.com", name: "S" }, db);
    db.prepare(
      "INSERT INTO subscription (auth_user_id, polar_customer_id, polar_subscription_id, plan, status) VALUES ('u-sync', 'cus_s', 'sub_s', 'pro', 'active')"
    ).run();

    const revokeMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("Polar unavailable"))
      .mockResolvedValueOnce({ id: "sub_s" });
    setPolarClientForTest({
      checkouts: { create: vi.fn(async () => ({ url: "https://polar.sh/c" })) },
      customerSessions: {
        create: vi.fn(async () => ({ customerPortalUrl: "https://polar.sh/p" })),
      },
      subscriptions: { revoke: revokeMock },
    });

    // First sync fails on Polar revoke -> must NOT ack deletion and must preserve local subscription
    const fetchFail = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ deletions: [{ userId: "u-sync" }] }), { status: 200 })
      );
    vi.stubGlobal("fetch", fetchFail);
    await expect(syncKikoDeletions(db)).rejects.toThrow("Polar unavailable");
    expect(fetchFail).toHaveBeenCalledTimes(1);
    expect(isMembershipBlocked("u-sync", db)).toBe(true);
    expect(getSubscriptionRow("u-sync", db)).not.toBeNull();

    // Second sync succeeds -> revokes Polar, deletes local rows, and acks auth
    const fetchOk = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ deletions: [{ userId: "u-sync" }] }), { status: 200 })
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchOk);

    expect(await syncKikoDeletions(db)).toBe(1);
    expect(revokeMock).toHaveBeenCalledTimes(2);
    expect(revokeMock).toHaveBeenLastCalledWith({ id: "sub_s" });
    expect(getSubscriptionRow("u-sync", db)).toBeNull();
    expect(getAuthProfile("u-sync", db)).toBeNull();
    expect(fetchOk).toHaveBeenCalledTimes(2);

    db.close();
  });
});
