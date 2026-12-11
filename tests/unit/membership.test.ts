// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase, resetDb, setDbForTest } from "@/lib/db";
import {
  MembershipError,
  blockMembership,
  claimMembership,
  fenceMembership,
  isMembershipBlocked,
  membershipEpoch,
  membershipRequest,
  pendingRejoin,
  prepareRejoin,
  releaseMembership,
  unblockMembership,
  validMembershipCsrf,
} from "@/lib/membership";
import {
  deleteUserDataByAuthId,
  getAuthProfile,
  purgeUserByAuthId,
  registerBeforeUserDeleteHook,
  upsertAuthProfile,
} from "@/lib/users";

describe("users and membership", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("AUTH_ORIGIN", "https://auth.bini59.dev");
    vi.stubEnv("CLIENT_ID", "kiko");
    vi.stubEnv("APP_SECRET", "app-secret");
    vi.stubEnv("BASE_URL", "https://kiko.bini59.dev");

    const db = openDatabase(":memory:");
    setDbForTest(db);
  });

  afterEach(() => {
    setDbForTest(null);
    resetDb();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("validates membership CSRF double-submit token and origin", () => {
    const valid = new NextRequest("https://kiko.bini59.dev/api/membership", {
      method: "POST",
      headers: {
        origin: "https://kiko.bini59.dev",
        cookie: "csrf=tok123",
        "x-csrf-token": "tok123",
      },
    });
    expect(validMembershipCsrf(valid)).toBe(true);

    const wrongOrigin = new NextRequest("https://kiko.bini59.dev/api/membership", {
      method: "POST",
      headers: {
        origin: "https://evil.example.com",
        cookie: "csrf=tok123",
        "x-csrf-token": "tok123",
      },
    });
    expect(validMembershipCsrf(wrongOrigin)).toBe(false);

    const mismatchToken = new NextRequest(
      "https://kiko.bini59.dev/api/membership",
      {
        method: "POST",
        headers: {
          origin: "https://kiko.bini59.dev",
          cookie: "csrf=tok123",
          "x-csrf-token": "other",
        },
      }
    );
    expect(validMembershipCsrf(mismatchToken)).toBe(false);
  });

  it("membershipRequest validates identity payload and maps error statuses", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            userId: "u1",
            clientId: "kiko",
            state: "active",
            version: 1,
            cleanupId: null,
            cleanupPending: false,
            purpose: "membership-lifecycle",
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            userId: "u1",
            clientId: "other-client",
            state: "active",
            version: 1,
            cleanupId: null,
            cleanupPending: false,
            purpose: "membership-lifecycle",
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    const req = new NextRequest("https://kiko.bini59.dev/api/membership", {
      headers: { cookie: "sid=s1" },
    });

    const m = await membershipRequest(req);
    expect(m.userId).toBe("u1");

    await expect(membershipRequest(req)).rejects.toMatchObject({
      status: 409,
    });
    await expect(membershipRequest(req)).rejects.toBeInstanceOf(MembershipError);
  });

  it("manages lease claim, contention, fencing, block/unblock, and rejoin state", () => {
    const owner = claimMembership("u1");
    expect(owner).toBeTruthy();

    // Contention while lease is active
    expect(claimMembership("u1")).toBeNull();
    expect(() => fenceMembership("u1", owner!)).not.toThrow();
    expect(() => fenceMembership("u1", "wrong-owner")).toThrow(
      "membership lease expired"
    );

    blockMembership("u1", owner!, 3, "cleanup-1");
    expect(isMembershipBlocked("u1")).toBe(true);
    expect(() => membershipEpoch("u1")).toThrow("membership blocked");

    prepareRejoin("u1", owner!, 3);
    expect(pendingRejoin("u1")).toBe(4);

    unblockMembership("u1", owner!, 4);
    expect(isMembershipBlocked("u1")).toBe(false);
    expect(pendingRejoin("u1")).toBeNull();
    expect(membershipEpoch("u1")).toBe(2);

    releaseMembership("u1", owner!);
    expect(claimMembership("u1")).toBeTruthy();
  });

  it("upserts auth_profile, skips blocked users, and runs deletion hooks in purgeUserByAuthId", async () => {
    const db = openDatabase(":memory:");
    setDbForTest(db);

    expect(
      upsertAuthProfile({
        authUserId: "u1",
        email: "a@example.com",
        name: "Alice",
      })
    ).toBe(true);
    expect(getAuthProfile("u1")?.email).toBe("a@example.com");

    db.prepare(
      "INSERT INTO subscription (auth_user_id, plan, status) VALUES (?, 'pro', 'active')"
    ).run("u1");
    db.prepare(
      "INSERT INTO verify_usage (auth_user_id, month_key, count) VALUES (?, '2026-12', 5)"
    ).run("u1");

    // Failing hook must prevent local data deletion so syncDeletions retries
    const unregisterFail = registerBeforeUserDeleteHook(async () => {
      throw new Error("polar timeout");
    });
    await expect(purgeUserByAuthId("u1")).rejects.toThrow("polar timeout");
    unregisterFail();

    expect(isMembershipBlocked("u1")).toBe(true);
    // Blocked users cannot have auth_profile re-created
    expect(
      upsertAuthProfile({
        authUserId: "u1",
        email: "a@example.com",
        name: "Alice",
      })
    ).toBe(false);
    expect(getAuthProfile("u1")).not.toBeNull();

    const hookCalls: string[] = [];
    const unregisterOk = registerBeforeUserDeleteHook((id) => {
      hookCalls.push(id);
    });
    await purgeUserByAuthId("u1");
    unregisterOk();

    expect(hookCalls).toEqual(["u1"]);
    expect(getAuthProfile("u1")).toBeNull();
    expect(
      db
        .prepare("SELECT 1 FROM subscription WHERE auth_user_id = ?")
        .get("u1")
    ).toBeUndefined();
    expect(
      db
        .prepare("SELECT 1 FROM verify_usage WHERE auth_user_id = ?")
        .get("u1")
    ).toBeUndefined();

    // Direct deleteUserDataByAuthId is idempotent on missing user
    expect(() => deleteUserDataByAuthId("nonexistent")).not.toThrow();
    db.close();
  });
});
