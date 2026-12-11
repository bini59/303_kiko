// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AdminUserError,
  getAdminUserById,
  grantManualPro,
  hasActivePolarSubscription,
  listAdminUsers,
  parseManualProExpiresAt,
  revokeManualPro,
} from "@/lib/admin-users";
import { openDatabase, resetDb, setDbForTest } from "@/lib/db";

const NOW = new Date("2026-12-10T12:00:00.000Z");

describe("admin-users domain module", () => {
  beforeEach(() => {
    const db = openDatabase(":memory:");
    setDbForTest(db);
  });

  afterEach(() => {
    setDbForTest(null);
    resetDb();
  });

  it("joins auth_profile + subscription + current month verify_usage and returns required fields", () => {
    const db = openDatabase(":memory:");
    setDbForTest(db);

    db.prepare(
      `INSERT INTO auth_profile (auth_user_id, email, name, created_at)
       VALUES ('u-free', 'free@example.com', '후리', '2026-12-01T00:00:00Z'),
              ('u-polar', 'polar@example.com', '폴라', '2026-12-02T00:00:00Z'),
              ('u-manual', 'manual@example.com', '매뉴얼', '2026-12-03T00:00:00Z'),
              ('u-grace', 'grace@example.com', '유예', '2026-12-04T00:00:00Z')`
    ).run();

    db.prepare(
      `INSERT INTO subscription (
         auth_user_id, polar_customer_id, polar_subscription_id,
         plan, status, current_period_end, grace_until
       ) VALUES
         ('u-polar', 'cus_1', 'sub_1', 'pro', 'active', '2027-01-02T00:00:00.000Z', NULL),
         ('u-manual', NULL, NULL, 'pro', 'active', '2027-02-01T00:00:00.000Z', NULL),
         ('u-grace', 'cus_2', 'sub_2', 'pro', 'revoked', '2026-12-08T00:00:00.000Z', '2026-12-15T00:00:00.000Z')`
    ).run();

    // Current month (2026-12) and past month (2026-11) usage
    db.prepare(
      `INSERT INTO verify_usage (auth_user_id, month_key, count)
       VALUES ('u-free', '2026-12', 12),
              ('u-free', '2026-11', 99),
              ('u-polar', '2026-12', 45)`
    ).run();

    const result = listAdminUsers({ now: NOW, database: db });
    expect(result.monthKey).toBe("2026-12");
    expect(result.total).toBe(4);
    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(50);
    expect(result.totalPages).toBe(1);
    expect(result.users.map((u) => u.authUserId)).toEqual([
      "u-grace",
      "u-manual",
      "u-polar",
      "u-free",
    ]);

    expect(result.users[0]).toEqual({
      authUserId: "u-grace",
      email: "grace@example.com",
      name: "유예",
      effectivePlan: "pro_grace",
      status: "revoked",
      source: "polar",
      currentPeriodEnd: "2026-12-08T00:00:00.000Z",
      graceUntil: "2026-12-15T00:00:00.000Z",
      monthlyVerifyCount: 0,
      createdAt: "2026-12-04T00:00:00Z",
    });

    expect(result.users[1]).toEqual({
      authUserId: "u-manual",
      email: "manual@example.com",
      name: "매뉴얼",
      effectivePlan: "pro",
      status: "active",
      source: "manual",
      currentPeriodEnd: "2027-02-01T00:00:00.000Z",
      graceUntil: null,
      monthlyVerifyCount: 0,
      createdAt: "2026-12-03T00:00:00Z",
    });

    expect(result.users[2]).toEqual({
      authUserId: "u-polar",
      email: "polar@example.com",
      name: "폴라",
      effectivePlan: "pro",
      status: "active",
      source: "polar",
      currentPeriodEnd: "2027-01-02T00:00:00.000Z",
      graceUntil: null,
      monthlyVerifyCount: 45,
      createdAt: "2026-12-02T00:00:00Z",
    });

    expect(result.users[3]).toEqual({
      authUserId: "u-free",
      email: "free@example.com",
      name: "후리",
      effectivePlan: "free",
      status: "free",
      source: "none",
      currentPeriodEnd: null,
      graceUntil: null,
      monthlyVerifyCount: 12,
      createdAt: "2026-12-01T00:00:00Z",
    });

    db.close();
  });

  it("supports search q (email/name/authUserId, escaping LIKE wildcards), plan filter, and pagination", () => {
    const db = openDatabase(":memory:");
    setDbForTest(db);

    db.prepare(
      `INSERT INTO auth_profile (auth_user_id, email, name, created_at)
       VALUES ('user_100%_a', 'alpha@bini59.dev', 'Kim Hana', '2026-12-01T00:00:00Z'),
              ('user-2', 'beta@example.com', '김철수', '2026-12-02T00:00:00Z'),
              ('user-3', 'gamma@example.com', 'Park', '2026-12-03T00:00:00Z'),
              ('user-4', 'delta@example.com', 'Lee', '2026-12-04T00:00:00Z')`
    ).run();

    // user-2: expired manual Pro -> effectivePlan = free
    // user-3: pro_grace -> effectivePlan = pro_grace
    // user-4: active manual Pro -> effectivePlan = pro
    db.prepare(
      `INSERT INTO subscription (auth_user_id, polar_subscription_id, plan, status, current_period_end, grace_until)
       VALUES ('user-2', NULL, 'pro', 'active', '2026-12-01T00:00:00.000Z', NULL),
              ('user-3', 'sub_3', 'pro', 'past_due', '2026-12-09T00:00:00.000Z', '2026-12-16T00:00:00.000Z'),
              ('user-4', NULL, 'pro', 'active', NULL, NULL)`
    ).run();

    // Case-insensitive search across email, name, authUserId
    expect(
      listAdminUsers({ q: "ALPHA", now: NOW, database: db }).users.map(
        (u) => u.authUserId
      )
    ).toEqual(["user_100%_a"]);
    expect(
      listAdminUsers({ q: "김철수", now: NOW, database: db }).users.map(
        (u) => u.authUserId
      )
    ).toEqual(["user-2"]);
    // Wildcard % should only match literal %, not all users
    expect(
      listAdminUsers({ q: "100%", now: NOW, database: db }).users.map(
        (u) => u.authUserId
      )
    ).toEqual(["user_100%_a"]);

    // Plan filters: pro includes pro & pro_grace; free includes no-sub & expired pro
    expect(
      listAdminUsers({ plan: "pro", now: NOW, database: db }).users.map(
        (u) => u.authUserId
      )
    ).toEqual(["user-4", "user-3"]);
    expect(
      listAdminUsers({ plan: "free", now: NOW, database: db }).users.map(
        (u) => u.authUserId
      )
    ).toEqual(["user-2", "user_100%_a"]);

    // Pagination & pageSize clamping
    const page1 = listAdminUsers({ page: 1, pageSize: 2, now: NOW, database: db });
    expect(page1.total).toBe(4);
    expect(page1.totalPages).toBe(2);
    expect(page1.users.map((u) => u.authUserId)).toEqual(["user-4", "user-3"]);

    const page2 = listAdminUsers({ page: 2, pageSize: 2, now: NOW, database: db });
    expect(page2.users.map((u) => u.authUserId)).toEqual(["user-2", "user_100%_a"]);

    const clamped = listAdminUsers({
      page: 1,
      pageSize: 500,
      now: NOW,
      database: db,
    });
    expect(clamped.pageSize).toBe(100);

    db.close();
  });

  it("validates ISO expiresAt strings strictly", () => {
    expect(parseManualProExpiresAt(null, NOW)).toBeNull();
    expect(parseManualProExpiresAt(undefined, NOW)).toBeNull();
    expect(parseManualProExpiresAt("   ", NOW)).toBeNull();

    expect(parseManualProExpiresAt("2027-01-15", NOW)).toBe(
      "2027-01-15T23:59:59.999Z"
    );
    expect(parseManualProExpiresAt("2026-12-10", NOW)).toBe(
      "2026-12-10T23:59:59.999Z"
    );
    expect(parseManualProExpiresAt("2027-01-15T09:30:00+09:00", NOW)).toBe(
      "2027-01-15T00:30:00.000Z"
    );

    const invalidInputs: unknown[] = [
      123,
      "not-a-date",
      "2027-02-30", // calendar rollover
      "2027-01-15T12:00:00", // missing timezone
      "2027-01-15T25:00:00Z", // invalid hour
      "2026-12-09", // past date
      "2026-12-10T12:00:00Z", // equal to now
      "2026-12-10T11:59:59Z", // past datetime
    ];

    for (const input of invalidInputs) {
      expect(() => parseManualProExpiresAt(input, NOW)).toThrow(AdminUserError);
    }
  });

  it("grants and revokes manual Pro, prevents 409 conflicts on active Polar, and allows expired Polar override", () => {
    const db = openDatabase(":memory:");
    setDbForTest(db);

    db.prepare(
      `INSERT INTO auth_profile (auth_user_id, email, name)
       VALUES ('u-free', 'free@example.com', 'Free'),
              ('u-polar-active', 'pa@example.com', 'PA'),
              ('u-polar-grace', 'pg@example.com', 'PG'),
              ('u-polar-expired', 'pe@example.com', 'PE'),
              ('u-blocked', 'blk@example.com', 'Blocked')`
    ).run();

    db.prepare(
      "INSERT INTO membership_state (auth_user_id, blocked) VALUES ('u-blocked', 1)"
    ).run();

    db.prepare(
      `INSERT INTO subscription (
         auth_user_id, polar_customer_id, polar_subscription_id,
         plan, status, current_period_end, grace_until
       ) VALUES
         ('u-polar-active', 'cus_a', 'sub_a', 'pro', 'active', '2027-01-01T00:00:00.000Z', NULL),
         ('u-polar-grace', 'cus_g', 'sub_g', 'pro', 'revoked', '2026-12-08T00:00:00.000Z', '2026-12-15T00:00:00.000Z'),
         ('u-polar-expired', 'cus_e', 'sub_e', 'pro', 'revoked', '2026-11-01T00:00:00.000Z', '2026-11-08T00:00:00.000Z')`
    ).run();

    // Grant indefinite manual Pro
    const grantedIndefinite = grantManualPro("u-free", null, {
      now: NOW,
      database: db,
    });
    expect(grantedIndefinite).toMatchObject({
      authUserId: "u-free",
      effectivePlan: "pro",
      status: "active",
      source: "manual",
      currentPeriodEnd: null,
      graceUntil: null,
    });

    // Update manual Pro with expiry date
    const grantedTimed = grantManualPro("u-free", "2027-03-01", {
      now: NOW,
      database: db,
    });
    expect(grantedTimed).toMatchObject({
      effectivePlan: "pro",
      status: "active",
      source: "manual",
      currentPeriodEnd: "2027-03-01T23:59:59.999Z",
    });

    // Revoke manual Pro back to free
    const revoked = revokeManualPro("u-free", { now: NOW, database: db });
    expect(revoked).toMatchObject({
      effectivePlan: "free",
      status: "free",
      source: "none",
      currentPeriodEnd: null,
    });

    // Idempotent revoke on already-free user
    const revokedAgain = revokeManualPro("u-free", { now: NOW, database: db });
    expect(revokedAgain.effectivePlan).toBe("free");

    // 409 Conflict on active Polar and grace Polar
    expect(() =>
      grantManualPro("u-polar-active", null, { now: NOW, database: db })
    ).toThrowError(
      expect.objectContaining({ status: 409, code: "POLAR_SUBSCRIPTION_ACTIVE" })
    );
    expect(() =>
      revokeManualPro("u-polar-active", { now: NOW, database: db })
    ).toThrowError(
      expect.objectContaining({ status: 409, code: "POLAR_SUBSCRIPTION_ACTIVE" })
    );
    expect(() =>
      grantManualPro("u-polar-grace", null, { now: NOW, database: db })
    ).toThrowError(
      expect.objectContaining({ status: 409, code: "POLAR_SUBSCRIPTION_ACTIVE" })
    );

    // Expired Polar subscription can be granted manual Pro (clears polar_subscription_id, keeps polar_customer_id)
    const overrideExpired = grantManualPro("u-polar-expired", null, {
      now: NOW,
      database: db,
    });
    expect(overrideExpired).toMatchObject({
      effectivePlan: "pro",
      status: "active",
      source: "manual",
    });
    const rawExpiredRow = db
      .prepare(
        "SELECT polar_customer_id, polar_subscription_id FROM subscription WHERE auth_user_id = 'u-polar-expired'"
      )
      .get() as {
      polar_customer_id: string | null;
      polar_subscription_id: string | null;
    };
    expect(rawExpiredRow).toEqual({
      polar_customer_id: "cus_e",
      polar_subscription_id: null,
    });

    // 404 for unknown user & 409 for blocked user
    expect(() =>
      grantManualPro("u-missing", null, { now: NOW, database: db })
    ).toThrowError(expect.objectContaining({ status: 404, code: "USER_NOT_FOUND" }));
    expect(() =>
      revokeManualPro("u-missing", { now: NOW, database: db })
    ).toThrowError(expect.objectContaining({ status: 404, code: "USER_NOT_FOUND" }));
    expect(() =>
      grantManualPro("u-blocked", null, { now: NOW, database: db })
    ).toThrowError(expect.objectContaining({ status: 409, code: "USER_BLOCKED" }));

    expect(
      hasActivePolarSubscription(
        {
          polar_subscription_id: "sub_1",
          plan: "pro",
          status: "canceled",
          current_period_end: "2027-01-01T00:00:00.000Z",
          grace_until: null,
        },
        NOW
      )
    ).toBe(true);
    expect(getAdminUserById("u-missing", { now: NOW, database: db })).toBeNull();

    db.close();
  });
});
