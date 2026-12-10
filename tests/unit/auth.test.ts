// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildLoginUrl,
  clearSidCache,
  forgetSid,
  isAdminUser,
  syncDeletions,
  verifySid,
} from "@/lib/auth";

const activeUser = {
  userId: "user-1",
  email: "user@example.com",
  name: "Kiko User",
  avatarUrl: null,
  membership: { role: "member", status: "active", joinedAt: "2026-12-01T00:00:00Z" },
};

describe("auth", () => {
  beforeEach(() => {
    clearSidCache();
    vi.unstubAllEnvs();
    vi.stubEnv("AUTH_ORIGIN", "https://auth.bini59.dev");
    vi.stubEnv("CLIENT_ID", "kiko");
    vi.stubEnv("APP_SECRET", "app-secret");
    vi.stubEnv("BASE_URL", "https://kiko.bini59.dev");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    clearSidCache();
  });

  it("isAdminUser returns true only when membership is active and role is admin", () => {
    expect(
      isAdminUser({
        membership: { role: "admin", status: "active", joinedAt: "2026-12-01" },
      })
    ).toBe(true);
    expect(
      isAdminUser({
        membership: {
          role: "admin",
          status: "suspended",
          joinedAt: "2026-12-01",
        },
      })
    ).toBe(false);
    expect(
      isAdminUser({
        membership: { role: "member", status: "active", joinedAt: "2026-12-01" },
      })
    ).toBe(false);
    expect(isAdminUser({ membership: null })).toBe(false);
    expect(isAdminUser(null)).toBe(false);
  });

  it("verifySid caches verdicts for TTL and forgetSid invalidates cached entry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T00:00:00Z"));

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(activeUser), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = await verifySid("sid-1");
    expect(first).toEqual({ status: 200, user: activeUser });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://auth.bini59.dev/verify?client_id=kiko",
      expect.objectContaining({
        headers: { cookie: "sid=sid-1", "x-app-secret": "app-secret" },
        cache: "no-store",
      })
    );

    // Cache hit within 10s
    vi.advanceTimersByTime(5_000);
    const second = await verifySid("sid-1");
    expect(second).toEqual({ status: 200, user: activeUser });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // forgetSid forces refresh
    forgetSid("sid-1");
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(activeUser), { status: 200 })
    );
    await verifySid("sid-1");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Expires after 10s TTL
    vi.advanceTimersByTime(10_001);
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(activeUser), { status: 200 })
    );
    await verifySid("sid-1");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("verifySid maps 401, 403, inactive membership, and 5xx properly", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...activeUser,
            membership: { role: "member", status: "withdrawn", joinedAt: "2026-12-01" },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    expect(await verifySid("s-401")).toEqual({ status: 401, user: null });
    expect(await verifySid("s-403")).toEqual({ status: 403, user: null });

    const withdrawn = await verifySid("s-withdrawn");
    expect(withdrawn.status).toBe(403);
    expect(withdrawn.user?.userId).toBe("user-1");

    await expect(verifySid("s-500")).rejects.toThrow("auth verify failed: 500");
  });

  it("syncDeletions removes and acks all users, and aggregates partial failures without skipping", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ deletions: [{ userId: "u1" }, { userId: "u2" }] }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const removed: string[] = [];
    const acked = await syncDeletions((id) => {
      removed.push(id);
    });
    expect(acked).toBe(2);
    expect(removed).toEqual(["u1", "u2"]);

    // Partial failure test: u1 fails local remove, u2 still gets processed & acked, then AggregateError/error thrown
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            deletions: [{ userId: "u1" }, { userId: "u2" }, { userId: "u3" }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 })) // ack u2
      .mockResolvedValueOnce(new Response(null, { status: 500 })); // ack u3 fails

    const processed: string[] = [];
    await expect(
      syncDeletions((id) => {
        processed.push(id);
        if (id === "u1") throw new Error("polar cancel failed");
      })
    ).rejects.toBeInstanceOf(AggregateError);
    expect(processed).toEqual(["u1", "u2", "u3"]);
  });

  it("buildLoginUrl formats client_id and return_to using BASE_URL", () => {
    expect(buildLoginUrl("/account?tab=billing")).toBe(
      "https://auth.bini59.dev/login?client_id=kiko&return_to=https%3A%2F%2Fkiko.bini59.dev%2Faccount%3Ftab%3Dbilling"
    );
  });
});
