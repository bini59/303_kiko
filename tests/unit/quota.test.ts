// @vitest-environment node
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase, resetDb, setDbForTest } from "@/lib/db";
import {
  DEFAULT_FREE_MONTHLY_VERIFY_LIMIT,
  DEFAULT_TRIAL_VERIFY_LIMIT,
  TRIAL_COOKIE_NAME,
  getFreeMonthlyVerifyLimit,
  getMonthKey,
  getNextMonthResetAt,
  getTrialUsage,
  getTrialVerifyLimit,
  getUserUsage,
  parseLimitEnv,
  reserveTrialQuota,
  reserveUserQuota,
  resetTrialStoreForTest,
  resolveUserPlan,
  signTrialCookie,
  verifyTrialCookie,
} from "@/lib/quota";
import { isQuotaErrorCode, isUsageInfo } from "@/lib/quota-types";

describe("quota module", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    resetTrialStoreForTest();
    const db = openDatabase(":memory:");
    setDbForTest(db);
  });

  afterEach(() => {
    resetTrialStoreForTest();
    setDbForTest(null);
    resetDb();
    vi.unstubAllEnvs();
  });

  it("computes UTC month key and next month reset timestamp including year rollover", () => {
    const dec = new Date("2026-12-31T23:59:59.000Z");
    expect(getMonthKey(dec)).toBe("2026-12");
    expect(getNextMonthResetAt(dec)).toBe("2027-01-01T00:00:00.000Z");

    const jan = new Date("2027-01-01T00:00:00.000Z");
    expect(getMonthKey(jan)).toBe("2027-01");
    expect(getNextMonthResetAt(jan)).toBe("2027-02-01T00:00:00.000Z");
  });

  it("parses limit env vars with safe defaults and fallbacks", () => {
    expect(getTrialVerifyLimit({})).toBe(DEFAULT_TRIAL_VERIFY_LIMIT);
    expect(getFreeMonthlyVerifyLimit({})).toBe(DEFAULT_FREE_MONTHLY_VERIFY_LIMIT);

    expect(getTrialVerifyLimit({ TRIAL_VERIFY_LIMIT: "5" })).toBe(5);
    expect(getFreeMonthlyVerifyLimit({ FREE_MONTHLY_VERIFY_LIMIT: "0" })).toBe(0);
    expect(parseLimitEnv(" -1 ", 3)).toBe(3);
    expect(parseLimitEnv("abc", 30)).toBe(30);
    expect(parseLimitEnv("10.5", 30)).toBe(30);
  });

  it("validates UsageInfo and QuotaErrorCode type guards", () => {
    expect(
      isUsageInfo({
        plan: "trial",
        used: 1,
        limit: 3,
        remaining: 2,
        resetAt: null,
      })
    ).toBe(true);
    expect(
      isUsageInfo({
        plan: "pro",
        used: 12,
        limit: null,
        remaining: null,
        resetAt: "2027-01-01T00:00:00.000Z",
      })
    ).toBe(true);
    expect(isUsageInfo(null)).toBe(false);
    expect(isUsageInfo({ plan: "enterprise", used: 0, limit: 0, remaining: 0, resetAt: null })).toBe(false);
    expect(isUsageInfo({ plan: "free", used: -1, limit: 30, remaining: 30, resetAt: null })).toBe(false);

    expect(isQuotaErrorCode("TRIAL_LIMIT_EXCEEDED")).toBe(true);
    expect(isQuotaErrorCode("FREE_QUOTA_EXCEEDED")).toBe(true);
    expect(isQuotaErrorCode("OTHER")).toBe(false);
  });

  it("resolves user plan from subscription rows and grace periods", () => {
    const now = new Date("2026-12-10T12:00:00.000Z");

    expect(resolveUserPlan(null, now)).toBe("free");
    expect(
      resolveUserPlan(
        { plan: "free", status: "free", current_period_end: null, grace_until: null },
        now
      )
    ).toBe("free");

    expect(
      resolveUserPlan(
        {
          plan: "pro",
          status: "active",
          current_period_end: "2027-01-10T00:00:00.000Z",
          grace_until: null,
        },
        now
      )
    ).toBe("pro");

    expect(
      resolveUserPlan(
        {
          plan: "pro",
          status: "trialing",
          current_period_end: null,
          grace_until: null,
        },
        now
      )
    ).toBe("pro");

    // Canceled still keeps pro until current_period_end
    expect(
      resolveUserPlan(
        {
          plan: "pro",
          status: "canceled",
          current_period_end: "2026-12-20T00:00:00.000Z",
          grace_until: null,
        },
        now
      )
    ).toBe("pro");
    expect(
      resolveUserPlan(
        {
          plan: "pro",
          status: "canceled",
          current_period_end: "2026-12-01T00:00:00.000Z",
          grace_until: null,
        },
        now
      )
    ).toBe("free");

    // pro_grace and past_due with active/expired grace_until
    expect(
      resolveUserPlan(
        {
          plan: "pro",
          status: "pro_grace",
          current_period_end: "2026-12-01T00:00:00.000Z",
          grace_until: "2026-12-15T00:00:00.000Z",
        },
        now
      )
    ).toBe("pro_grace");
    expect(
      resolveUserPlan(
        {
          plan: "pro",
          status: "past_due",
          current_period_end: "2026-12-01T00:00:00.000Z",
          grace_until: "2026-12-15T00:00:00.000Z",
        },
        now
      )
    ).toBe("pro_grace");
    expect(
      resolveUserPlan(
        {
          plan: "pro",
          status: "pro_grace",
          current_period_end: "2026-12-01T00:00:00.000Z",
          grace_until: "2026-12-05T00:00:00.000Z",
        },
        now
      )
    ).toBe("free");

    // Revoked grants pro_grace until grace_until expires, then drops to free even with future period_end
    expect(
      resolveUserPlan(
        {
          plan: "pro",
          status: "revoked",
          current_period_end: "2027-01-01T00:00:00.000Z",
          grace_until: "2026-12-17T00:00:00.000Z",
        },
        now
      )
    ).toBe("pro_grace");
    expect(
      resolveUserPlan(
        {
          plan: "pro",
          status: "revoked",
          current_period_end: "2027-01-01T00:00:00.000Z",
          grace_until: "2026-12-05T00:00:00.000Z",
        },
        now
      )
    ).toBe("free");
    expect(
      resolveUserPlan(
        {
          plan: "pro",
          status: "revoked",
          current_period_end: "2027-01-01T00:00:00.000Z",
          grace_until: null,
        },
        now
      )
    ).toBe("free");

    // pro_grace requires plan === "pro" and a valid future grace_until timestamp
    expect(
      resolveUserPlan(
        {
          plan: "pro",
          status: "pro_grace",
          current_period_end: "2026-12-01T00:00:00.000Z",
          grace_until: null,
        },
        now
      )
    ).toBe("free");
    expect(
      resolveUserPlan(
        {
          plan: "free",
          status: "pro_grace",
          current_period_end: null,
          grace_until: "2026-12-20T00:00:00.000Z",
        },
        now
      )
    ).toBe("free");
  });

  it("signs and verifies trial cookies and rejects tampered values", () => {
    vi.stubEnv("TRIAL_COOKIE_SECRET", "unit-secret");
    const token = signTrialCookie("trial_abc_123", 2);
    expect(verifyTrialCookie(token)).toEqual({ tid: "trial_abc_123", count: 2 });

    const [tid, count, sig] = token.split(".");
    expect(verifyTrialCookie(`${tid}.0.${sig}`)).toBeNull();
    expect(verifyTrialCookie(`${tid}.${count}.tampered`)).toBeNull();
    expect(verifyTrialCookie("bad")).toBeNull();
    expect(verifyTrialCookie(undefined)).toBeNull();
  });

  it("tracks anonymous trial quota via signed cookie, server tid store, and auxiliary IP bucket with rollback", () => {
    vi.stubEnv("TRIAL_VERIFY_LIMIT", "2");
    vi.stubEnv("TRIAL_COOKIE_SECRET", "unit-secret");
    const now = new Date("2026-12-10T10:00:00.000Z");

    const makeAnonReq = (cookie?: string, ip = "203.0.113.10") =>
      new NextRequest("https://kiko.bini59.dev/api/verify", {
        headers: {
          "x-forwarded-for": ip,
          ...(cookie ? { cookie } : {}),
        },
      });

    expect(getTrialUsage(makeAnonReq(), now)).toEqual({
      plan: "trial",
      used: 0,
      limit: 2,
      remaining: 2,
      resetAt: null,
    });

    // 1st reservation fails and rolls back -> usage stays 0
    const rFail = reserveTrialQuota(makeAnonReq(), now);
    expect(rFail.allowed).toBe(true);
    if (!rFail.allowed) throw new Error("expected allowed");
    rFail.rollback();
    rFail.rollback(); // idempotent double rollback
    expect(getTrialUsage(makeAnonReq(), now).used).toBe(0);

    // 1st successful reservation
    const r1 = reserveTrialQuota(makeAnonReq(), now);
    expect(r1.allowed).toBe(true);
    if (!r1.allowed) throw new Error("expected allowed");
    r1.commit();
    const res1 = NextResponse.json({ ok: true });
    r1.applyCookie(res1);
    const cookie1 = res1.cookies.get(TRIAL_COOKIE_NAME)?.value;
    expect(cookie1).toBeTruthy();

    // Replaying an empty cookie from same IP sees IP count 1
    expect(getTrialUsage(makeAnonReq(), now).used).toBe(1);

    // 2nd successful reservation with cookie1
    const r2 = reserveTrialQuota(makeAnonReq(`${TRIAL_COOKIE_NAME}=${cookie1}`), now);
    expect(r2.allowed).toBe(true);
    if (!r2.allowed) throw new Error("expected allowed");
    expect(r2.usage).toEqual({
      plan: "trial",
      used: 2,
      limit: 2,
      remaining: 0,
      resetAt: null,
    });
    r2.commit();
    const res2 = NextResponse.json({ ok: true });
    r2.applyCookie(res2);
    const cookie2 = res2.cookies.get(TRIAL_COOKIE_NAME)?.value;

    // 3rd attempt blocked (with cookie2, replayed cookie1, or cleared cookie from same IP)
    const blockedWithCookie2 = reserveTrialQuota(
      makeAnonReq(`${TRIAL_COOKIE_NAME}=${cookie2}`),
      now
    );
    expect(blockedWithCookie2).toMatchObject({
      allowed: false,
      code: "TRIAL_LIMIT_EXCEEDED",
      usage: { plan: "trial", used: 2, limit: 2, remaining: 0, resetAt: null },
    });

    const blockedReplayCookie1 = reserveTrialQuota(
      makeAnonReq(`${TRIAL_COOKIE_NAME}=${cookie1}`, "203.0.113.99"),
      now
    );
    expect(blockedReplayCookie1).toMatchObject({
      allowed: false,
      code: "TRIAL_LIMIT_EXCEEDED",
    });

    const blockedClearedCookie = reserveTrialQuota(makeAnonReq(undefined), now);
    expect(blockedClearedCookie).toMatchObject({
      allowed: false,
      code: "TRIAL_LIMIT_EXCEEDED",
    });
  });

  it("enforces Free monthly quota in SQLite, rolls back on month boundary, and resets next month", () => {
    vi.stubEnv("FREE_MONTHLY_VERIFY_LIMIT", "2");
    const db = openDatabase(":memory:");
    setDbForTest(db);

    const decEnd = new Date("2026-12-31T23:59:59.000Z");
    const janStart = new Date("2027-01-01T00:00:00.000Z");

    expect(getUserUsage("u-free", decEnd, db)).toEqual({
      plan: "free",
      used: 0,
      limit: 2,
      remaining: 2,
      resetAt: "2027-01-01T00:00:00.000Z",
    });

    const r1 = reserveUserQuota("u-free", decEnd, db);
    expect(r1.allowed).toBe(true);
    if (!r1.allowed) throw new Error("expected allowed");
    r1.commit();

    const r2 = reserveUserQuota("u-free", decEnd, db);
    expect(r2.allowed).toBe(true);
    if (!r2.allowed) throw new Error("expected allowed");
    // Simulate clock crossing midnight UTC before rollback runs
    vi.useFakeTimers();
    try {
      vi.setSystemTime(janStart);
      r2.rollback();
      r2.rollback(); // idempotent
    } finally {
      vi.useRealTimers();
    }
    expect(getUserUsage("u-free", decEnd, db).used).toBe(1);

    const r2Retry = reserveUserQuota("u-free", decEnd, db);
    expect(r2Retry.allowed).toBe(true);
    if (!r2Retry.allowed) throw new Error("expected allowed");
    r2Retry.commit();

    const blocked = reserveUserQuota("u-free", decEnd, db);
    expect(blocked).toEqual({
      allowed: false,
      code: "FREE_QUOTA_EXCEEDED",
      error: expect.stringContaining("2회"),
      usage: {
        plan: "free",
        used: 2,
        limit: 2,
        remaining: 0,
        resetAt: "2027-01-01T00:00:00.000Z",
      },
    });

    // Month rollover resets quota automatically
    expect(getUserUsage("u-free", janStart, db)).toEqual({
      plan: "free",
      used: 0,
      limit: 2,
      remaining: 2,
      resetAt: "2027-02-01T00:00:00.000Z",
    });
    const janRes = reserveUserQuota("u-free", janStart, db);
    expect(janRes.allowed).toBe(true);
    if (janRes.allowed) janRes.commit();

    db.close();
  });

  it("allows unlimited usage for Pro and pro_grace while recording stats in verify_usage", () => {
    vi.stubEnv("FREE_MONTHLY_VERIFY_LIMIT", "1");
    const db = openDatabase(":memory:");
    setDbForTest(db);
    const now = new Date("2026-12-10T00:00:00.000Z");

    db.prepare(
      "INSERT INTO subscription (auth_user_id, plan, status, current_period_end) VALUES (?, 'pro', 'active', '2027-01-10T00:00:00.000Z')"
    ).run("u-pro");
    db.prepare(
      "INSERT INTO subscription (auth_user_id, plan, status, grace_until) VALUES (?, 'pro', 'pro_grace', '2026-12-20T00:00:00.000Z')"
    ).run("u-grace");

    for (const userId of ["u-pro", "u-grace"]) {
      for (let i = 1; i <= 3; i++) {
        const res = reserveUserQuota(userId, now, db);
        expect(res.allowed).toBe(true);
        if (!res.allowed) throw new Error("expected allowed");
        expect(res.usage.used).toBe(i);
        expect(res.usage.limit).toBeNull();
        expect(res.usage.remaining).toBeNull();
        res.commit();
      }
    }

    expect(getUserUsage("u-pro", now, db)).toMatchObject({
      plan: "pro",
      used: 3,
      limit: null,
      remaining: null,
    });
    expect(getUserUsage("u-grace", now, db)).toMatchObject({
      plan: "pro_grace",
      used: 3,
      limit: null,
      remaining: null,
    });

    // Revoked subscription in 7-day grace window stays unlimited, then drops to Free quota
    db.prepare(
      "INSERT INTO subscription (auth_user_id, polar_subscription_id, plan, status, current_period_end, grace_until) VALUES (?, 'sub_rev', 'pro', 'revoked', '2027-01-10T00:00:00.000Z', '2026-12-17T00:00:00.000Z')"
    ).run("u-rev-grace");

    const revGrace1 = reserveUserQuota("u-rev-grace", now, db);
    expect(revGrace1.allowed).toBe(true);
    if (!revGrace1.allowed) throw new Error("expected allowed");
    expect(revGrace1.usage.plan).toBe("pro_grace");
    expect(revGrace1.usage.limit).toBeNull();
    revGrace1.commit();

    const afterGrace = new Date("2026-12-18T00:00:00.000Z");
    const revExpired = reserveUserQuota("u-rev-grace", afterGrace, db);
    expect(revExpired).toMatchObject({
      allowed: false,
      code: "FREE_QUOTA_EXCEEDED",
      usage: { plan: "free", used: 1, limit: 1, remaining: 0 },
    });

    db.close();
  });

  it("recomputes live trial usage and cookie count when a concurrent reservation rolls back", () => {
    vi.stubEnv("TRIAL_VERIFY_LIMIT", "3");
    vi.stubEnv("TRIAL_COOKIE_SECRET", "unit-secret");
    const now = new Date("2026-12-10T10:00:00.000Z");

    const makeReq = (cookie?: string, ip = "203.0.113.42") =>
      new NextRequest("https://kiko.bini59.dev/api/verify", {
        headers: {
          "x-forwarded-for": ip,
          ...(cookie ? { cookie } : {}),
        },
      });

    // Case A: Same tid cookie (count=1), two concurrent requests, first rolls back
    const seedCookie = signTrialCookie("trial_concurrent_1", 1);
    const cookieHeader = `${TRIAL_COOKIE_NAME}=${seedCookie}`;
    const req1 = reserveTrialQuota(makeReq(cookieHeader), now);
    const req2 = reserveTrialQuota(makeReq(cookieHeader), now);
    expect(req1.allowed && req2.allowed).toBe(true);
    if (!req1.allowed || !req2.allowed) throw new Error("expected allowed");

    req1.rollback();
    const committedUsage = req2.commit();
    expect(committedUsage).toEqual({
      plan: "trial",
      used: 2,
      limit: 3,
      remaining: 1,
      resetAt: null,
    });

    const res = NextResponse.json({ ok: true });
    req2.applyCookie(res);
    const cookieVal = res.cookies.get(TRIAL_COOKIE_NAME)?.value;
    expect(verifyTrialCookie(cookieVal)).toEqual({
      tid: "trial_concurrent_1",
      count: 2,
    });

    // Case B: No initial cookie on same IP, two concurrent requests, first rolls back
    resetTrialStoreForTest();
    const anon1 = reserveTrialQuota(makeReq(undefined, "203.0.113.77"), now);
    const anon2 = reserveTrialQuota(makeReq(undefined, "203.0.113.77"), now);
    expect(anon1.allowed && anon2.allowed).toBe(true);
    if (!anon1.allowed || !anon2.allowed) throw new Error("expected allowed");

    anon1.rollback();
    const anonCommitted = anon2.commit();
    expect(anonCommitted).toEqual({
      plan: "trial",
      used: 1,
      limit: 3,
      remaining: 2,
      resetAt: null,
    });

    const anonRes = NextResponse.json({ ok: true });
    anon2.applyCookie(anonRes);
    const anonCookie = verifyTrialCookie(
      anonRes.cookies.get(TRIAL_COOKIE_NAME)?.value
    );
    expect(anonCookie?.count).toBe(1);
  });

  it("does not decrement a newly opened IP window when an older trial reservation rolls back", () => {
    vi.stubEnv("TRIAL_VERIFY_LIMIT", "3");
    vi.stubEnv("TRIAL_COOKIE_SECRET", "unit-secret");
    const t0 = new Date("2026-12-10T10:00:00.000Z");
    const tAfterWindow = new Date("2026-12-11T10:00:01.000Z");

    const makeReq = (ip = "203.0.113.88") =>
      new NextRequest("https://kiko.bini59.dev/api/verify", {
        headers: { "x-forwarded-for": ip },
      });

    const oldReq = reserveTrialQuota(makeReq(), t0);
    expect(oldReq.allowed).toBe(true);
    if (!oldReq.allowed) throw new Error("expected allowed");

    // 24h passes and a fresh window opens for the same IP
    const freshReq = reserveTrialQuota(makeReq(), tAfterWindow);
    expect(freshReq.allowed).toBe(true);
    if (!freshReq.allowed) throw new Error("expected allowed");

    // Rolling back oldReq must not touch freshReq's new 24h IP bucket
    oldReq.rollback();
    expect(freshReq.commit()).toEqual({
      plan: "trial",
      used: 1,
      limit: 3,
      remaining: 2,
      resetAt: null,
    });
    expect(getTrialUsage(makeReq(), tAfterWindow).used).toBe(1);
  });

  it("returns refreshed Free usage when a concurrent reservation rolls back", () => {
    vi.stubEnv("FREE_MONTHLY_VERIFY_LIMIT", "30");
    const db = openDatabase(":memory:");
    setDbForTest(db);
    const now = new Date("2026-12-10T10:00:00.000Z");

    db.prepare(
      "INSERT INTO verify_usage (auth_user_id, month_key, count) VALUES (?, ?, 28)"
    ).run("u-concurrent-free", "2026-12");

    const req1 = reserveUserQuota("u-concurrent-free", now, db);
    const req2 = reserveUserQuota("u-concurrent-free", now, db);
    expect(req1.allowed && req2.allowed).toBe(true);
    if (!req1.allowed || !req2.allowed) throw new Error("expected allowed");

    req1.rollback();
    const committed = req2.commit();
    expect(committed).toEqual({
      plan: "free",
      used: 29,
      limit: 30,
      remaining: 1,
      resetAt: "2027-01-01T00:00:00.000Z",
    });

    db.close();
  });
});
