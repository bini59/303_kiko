// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GRACE_PERIOD_DAYS,
  applySubscriptionWebhook,
  cancelActivePolarSubscription,
  getSubscriptionRow,
  getSubscriptionSource,
  resolveEffectiveSubscription,
  setPolarClientForTest,
  type PolarClientLike,
} from "@/lib/billing";
import { getDb, openDatabase, resetDb, setDbForTest } from "@/lib/db";
import { upsertAuthProfile } from "@/lib/users";

function makePolarMock(
  overrides: Partial<{
    revoke: PolarClientLike["subscriptions"]["revoke"];
  }> = {}
): PolarClientLike {
  return {
    checkouts: {
      create: vi.fn(async () => ({ url: "https://polar.sh/checkout/chk_1" })),
    },
    customerSessions: {
      create: vi.fn(async () => ({
        customerPortalUrl: "https://polar.sh/portal/ses_1",
      })),
    },
    subscriptions: {
      revoke: overrides.revoke ?? vi.fn(async () => ({ id: "sub_1", status: "canceled" })),
    },
  };
}

describe("billing domain logic", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    setPolarClientForTest(null);
    const db = openDatabase(":memory:");
    setDbForTest(db);
  });

  afterEach(() => {
    setPolarClientForTest(null);
    setDbForTest(null);
    resetDb();
    vi.unstubAllEnvs();
  });

  it("exports 7-day grace period and resolves subscription source", () => {
    expect(GRACE_PERIOD_DAYS).toBe(7);

    expect(getSubscriptionSource(null)).toBe("none");
    expect(
      getSubscriptionSource({ plan: "free", polar_subscription_id: null })
    ).toBe("none");
    expect(
      getSubscriptionSource({ plan: "pro", polar_subscription_id: null })
    ).toBe("manual");
    expect(
      getSubscriptionSource({ plan: "pro", polar_subscription_id: "sub_123" })
    ).toBe("polar");
    expect(
      getSubscriptionSource({ plan: "free", polar_subscription_id: "sub_123" })
    ).toBe("polar");
  });

  it("resolves effective subscription for free, active, canceled, revoked+7d grace, expired, and manual Pro", () => {
    const now = new Date("2026-12-10T12:00:00.000Z");

    expect(resolveEffectiveSubscription(null, now)).toEqual({
      plan: "free",
      status: "free",
      currentPeriodEnd: null,
      graceUntil: null,
      expiresAt: null,
      isPro: false,
    });

    // Manual Pro (no polar_subscription_id, no period end)
    expect(
      resolveEffectiveSubscription(
        {
          plan: "pro",
          status: "active",
          current_period_end: null,
          grace_until: null,
        },
        now
      )
    ).toEqual({
      plan: "pro",
      status: "active",
      currentPeriodEnd: null,
      graceUntil: null,
      expiresAt: null,
      isPro: true,
    });

    // Manual Pro with status='manual' and expiry
    expect(
      resolveEffectiveSubscription(
        {
          plan: "pro",
          status: "manual",
          current_period_end: "2027-01-01T00:00:00.000Z",
          grace_until: null,
        },
        now
      )
    ).toMatchObject({
      plan: "pro",
      status: "manual",
      expiresAt: "2027-01-01T00:00:00.000Z",
      isPro: true,
    });

    // Active Polar subscription
    expect(
      resolveEffectiveSubscription(
        {
          plan: "pro",
          status: "active",
          current_period_end: "2027-01-10T12:00:00.000Z",
          grace_until: null,
        },
        now
      )
    ).toEqual({
      plan: "pro",
      status: "active",
      currentPeriodEnd: "2027-01-10T12:00:00.000Z",
      graceUntil: null,
      expiresAt: "2027-01-10T12:00:00.000Z",
      isPro: true,
    });

    // Canceled stays pro until current_period_end, then pro_grace until grace_until, then free
    const canceledRow = {
      plan: "pro",
      status: "canceled",
      current_period_end: "2026-12-15T00:00:00.000Z",
      grace_until: "2026-12-22T00:00:00.000Z",
    };
    expect(resolveEffectiveSubscription(canceledRow, now)).toMatchObject({
      plan: "pro",
      expiresAt: "2026-12-15T00:00:00.000Z",
      isPro: true,
    });
    expect(
      resolveEffectiveSubscription(
        canceledRow,
        new Date("2026-12-18T00:00:00.000Z")
      )
    ).toMatchObject({
      plan: "pro_grace",
      expiresAt: "2026-12-22T00:00:00.000Z",
      isPro: true,
    });
    expect(
      resolveEffectiveSubscription(
        canceledRow,
        new Date("2026-12-22T00:00:00.000Z")
      )
    ).toMatchObject({
      plan: "free",
      expiresAt: null,
      isPro: false,
    });

    // Revoked grants pro_grace while grace_until > now, then drops to free
    const revokedRow = {
      plan: "pro",
      status: "revoked",
      current_period_end: "2027-01-10T00:00:00.000Z",
      grace_until: "2026-12-17T12:00:00.000Z",
    };
    expect(resolveEffectiveSubscription(revokedRow, now)).toEqual({
      plan: "pro_grace",
      status: "revoked",
      currentPeriodEnd: "2027-01-10T00:00:00.000Z",
      graceUntil: "2026-12-17T12:00:00.000Z",
      expiresAt: "2026-12-17T12:00:00.000Z",
      isPro: true,
    });
    expect(
      resolveEffectiveSubscription(
        revokedRow,
        new Date("2026-12-17T12:00:01.000Z")
      )
    ).toMatchObject({
      plan: "free",
      expiresAt: null,
      isPro: false,
    });
  });

  it("applies Polar subscription webhooks idempotently across external_id, subscription_id, and customer_id", () => {
    const t0 = "2026-12-10T00:00:00.000Z";
    const t1 = "2026-12-10T01:00:00.000Z";
    const t2 = "2026-12-10T02:00:00.000Z";
    const periodEnd = "2027-01-10T00:00:00.000Z";

    // 1. subscription.created mapped via customer.externalId
    const created = applySubscriptionWebhook("subscription.created", {
      id: "sub_1",
      customerId: "cus_1",
      status: "active",
      currentPeriodEnd: periodEnd,
      createdAt: t0,
      modifiedAt: t0,
      customer: { id: "cus_1", externalId: "user-1" },
    });
    expect(created.applied).toBe(true);
    expect(created.authUserId).toBe("user-1");
    expect(created.subscription).toMatchObject({
      plan: "pro",
      status: "active",
      isPro: true,
    });

    // 2. subscription.canceled mapped only by polar_subscription_id sets 7-day grace after periodEnd
    const canceled = applySubscriptionWebhook("subscription.canceled", {
      id: "sub_1",
      customerId: "cus_1",
      status: "canceled",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: periodEnd,
      canceledAt: t1,
      createdAt: t0,
      modifiedAt: t1,
    });
    expect(canceled.applied).toBe(true);
    expect(canceled.authUserId).toBe("user-1");
    expect(getSubscriptionRow("user-1")).toMatchObject({
      plan: "pro",
      status: "canceled",
      current_period_end: periodEnd,
      grace_until: "2027-01-17T00:00:00.000Z",
    });

    // Replay of same canceled webhook is idempotent
    const canceledReplay = applySubscriptionWebhook("subscription.canceled", {
      id: "sub_1",
      customerId: "cus_1",
      status: "canceled",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: periodEnd,
      canceledAt: t1,
      createdAt: t0,
      modifiedAt: t1,
    });
    expect(canceledReplay.applied).toBe(true);
    expect(getSubscriptionRow("user-1")?.grace_until).toBe(
      "2027-01-17T00:00:00.000Z"
    );

    // 3. subscription.revoked mapped only by polar_customer_id sets 7-day grace from endedAt
    const revoked = applySubscriptionWebhook(
      "subscription.revoked",
      {
        id: "sub_1",
        customer_id: "cus_1",
        status: "canceled",
        current_period_end: periodEnd,
        ended_at: t2,
        created_at: t0,
        modified_at: t2,
      },
      { now: new Date(t2) }
    );
    expect(revoked.applied).toBe(true);
    expect(revoked.subscription).toMatchObject({
      plan: "pro_grace",
      status: "revoked",
      graceUntil: "2026-12-17T02:00:00.000Z",
      isPro: true,
    });

    // Replay of revoked preserves original grace_until
    const revokedReplay = applySubscriptionWebhook(
      "subscription.revoked",
      {
        id: "sub_1",
        customer_id: "cus_1",
        status: "canceled",
        current_period_end: periodEnd,
        ended_at: "2026-12-12T00:00:00.000Z",
        modified_at: t2,
      },
      { now: new Date("2026-12-12T00:00:00.000Z") }
    );
    expect(revokedReplay.applied).toBe(true);
    expect(getSubscriptionRow("user-1")?.grace_until).toBe(
      "2026-12-17T02:00:00.000Z"
    );
  });

  it("defends against out-of-order webhooks, stale events, unmapped users, and blocked users", () => {
    const t0 = "2026-12-10T00:00:00.000Z";
    const t1 = "2026-12-10T01:00:00.000Z";
    const t2 = "2026-12-10T02:00:00.000Z";
    const t3 = "2026-12-10T03:00:00.000Z";

    // Unknown user ignored
    expect(
      applySubscriptionWebhook("subscription.created", {
        id: "sub_unknown",
        customerId: "cus_unknown",
        status: "active",
      })
    ).toEqual({ applied: false, reason: "user_not_found" });

    // Non-subscription event ignored
    expect(
      applySubscriptionWebhook("order.paid", { id: "ord_1" })
    ).toEqual({ applied: false, reason: "ignored_event" });

    // Apply newer active first
    applySubscriptionWebhook("subscription.active", {
      id: "sub_ooo",
      customerId: "cus_ooo",
      status: "active",
      currentPeriodEnd: "2027-01-10T00:00:00.000Z",
      createdAt: t0,
      modifiedAt: t1,
      customer: { id: "cus_ooo", externalId: "u-ooo" },
    });

    // Delayed created event (older timestamp) must not overwrite
    expect(
      applySubscriptionWebhook("subscription.created", {
        id: "sub_ooo",
        customerId: "cus_ooo",
        status: "incomplete",
        createdAt: t0,
        modifiedAt: t0,
        customer: { id: "cus_ooo", externalId: "u-ooo" },
      })
    ).toEqual({ applied: false, reason: "stale_event", authUserId: "u-ooo" });
    expect(getSubscriptionRow("u-ooo")).toMatchObject({
      plan: "pro",
      status: "active",
    });

    // Cancel at t2, then uncancel via subscription.updated at t3
    applySubscriptionWebhook("subscription.canceled", {
      id: "sub_ooo",
      customerId: "cus_ooo",
      status: "canceled",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: "2027-01-10T00:00:00.000Z",
      canceledAt: t2,
      modifiedAt: t2,
    });
    expect(getSubscriptionRow("u-ooo")?.status).toBe("canceled");

    const uncanceled = applySubscriptionWebhook("subscription.updated", {
      id: "sub_ooo",
      customerId: "cus_ooo",
      status: "active",
      cancelAtPeriodEnd: false,
      canceledAt: null,
      currentPeriodEnd: "2027-01-10T00:00:00.000Z",
      modifiedAt: t3,
    });
    expect(uncanceled.applied).toBe(true);
    expect(getSubscriptionRow("u-ooo")).toMatchObject({
      plan: "pro",
      status: "active",
      grace_until: null,
    });

    // New subscription sub_new active at t4, then delayed active/revoke from old sub_ooo must not overwrite sub_new
    applySubscriptionWebhook("subscription.active", {
      id: "sub_new",
      customerId: "cus_ooo",
      status: "active",
      currentPeriodEnd: "2027-02-01T00:00:00.000Z",
      modifiedAt: "2026-12-10T04:00:00.000Z",
      customer: { id: "cus_ooo", externalId: "u-ooo" },
    });
    expect(
      applySubscriptionWebhook("subscription.active", {
        id: "sub_ooo",
        customerId: "cus_ooo",
        status: "active",
        currentPeriodEnd: "2027-01-10T00:00:00.000Z",
        modifiedAt: "2026-12-10T01:00:00.000Z",
        customer: { id: "cus_ooo", externalId: "u-ooo" },
      })
    ).toEqual({
      applied: false,
      reason: "stale_event",
      authUserId: "u-ooo",
    });
    expect(getSubscriptionRow("u-ooo")?.polar_subscription_id).toBe("sub_new");

    expect(
      applySubscriptionWebhook("subscription.revoked", {
        id: "sub_ooo",
        customerId: "cus_ooo",
        status: "canceled",
        endedAt: "2026-12-10T05:00:00.000Z",
        modifiedAt: "2026-12-10T05:00:00.000Z",
        customer: { id: "cus_ooo", externalId: "u-ooo" },
      })
    ).toEqual({
      applied: false,
      reason: "different_subscription",
      authUserId: "u-ooo",
    });
    expect(getSubscriptionRow("u-ooo")?.polar_subscription_id).toBe("sub_new");

    // subscription.updated with status='active' and cancelAtPeriodEnd=true sets canceled + 7d grace
    const updatedCancel = applySubscriptionWebhook("subscription.updated", {
      id: "sub_new",
      customerId: "cus_ooo",
      status: "active",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: "2027-02-01T00:00:00.000Z",
      modifiedAt: "2026-12-10T05:30:00.000Z",
      customer: { id: "cus_ooo", externalId: "u-ooo" },
    });
    expect(updatedCancel.applied).toBe(true);
    expect(getSubscriptionRow("u-ooo")).toMatchObject({
      plan: "pro",
      status: "canceled",
      grace_until: "2027-02-08T00:00:00.000Z",
    });

    // subscription.uncanceled reactivates canceled subscription; subscription.past_due grants 7d grace
    const uncanceledViaEvent = applySubscriptionWebhook(
      "subscription.uncanceled",
      {
        id: "sub_new",
        customerId: "cus_ooo",
        status: "active",
        cancelAtPeriodEnd: false,
        canceledAt: null,
        currentPeriodEnd: "2027-02-01T00:00:00.000Z",
        createdAt: "2026-12-10T04:00:00.000Z",
        modifiedAt: null,
      },
      { eventTimestamp: "2026-12-10T05:40:00.000Z" }
    );
    expect(uncanceledViaEvent.applied).toBe(true);
    expect(getSubscriptionRow("u-ooo")).toMatchObject({
      plan: "pro",
      status: "active",
      grace_until: null,
    });

    const pastDueViaEvent = applySubscriptionWebhook(
      "subscription.past_due",
      {
        id: "sub_new",
        customerId: "cus_ooo",
        status: "past_due",
        currentPeriodEnd: "2026-12-10T05:50:00.000Z",
        createdAt: "2026-12-10T04:00:00.000Z",
        modifiedAt: null,
      },
      { eventTimestamp: "2026-12-10T05:50:00.000Z" }
    );
    expect(pastDueViaEvent.applied).toBe(true);
    expect(pastDueViaEvent.subscription).toMatchObject({
      plan: "pro_grace",
      status: "past_due",
      graceUntil: "2026-12-17T05:50:00.000Z",
    });

    // Manual Pro is NOT wiped out by non-active Polar events like incomplete_expired
    getDb()
      .prepare(
        "INSERT INTO subscription (auth_user_id, plan, status) VALUES ('u-manual', 'pro', 'active')"
      )
      .run();
    expect(
      applySubscriptionWebhook("subscription.updated", {
        id: "sub_abandoned",
        customerId: "cus_abandoned",
        status: "incomplete_expired",
        customer: { id: "cus_abandoned", externalId: "u-manual" },
      })
    ).toEqual({
      applied: false,
      reason: "different_subscription",
      authUserId: "u-manual",
    });
    expect(getSubscriptionRow("u-manual")).toMatchObject({
      plan: "pro",
      status: "active",
      polar_subscription_id: null,
    });

    // Once revoked, later stale active event for same subscription is rejected
    applySubscriptionWebhook("subscription.revoked", {
      id: "sub_new",
      customerId: "cus_ooo",
      status: "canceled",
      endedAt: "2026-12-10T06:00:00.000Z",
      modifiedAt: "2026-12-10T06:00:00.000Z",
    });
    expect(
      applySubscriptionWebhook("subscription.active", {
        id: "sub_new",
        customerId: "cus_ooo",
        status: "active",
        modifiedAt: "2026-12-10T07:00:00.000Z",
      })
    ).toEqual({ applied: false, reason: "stale_event", authUserId: "u-ooo" });

    // Blocked user webhook is ignored
    const db = openDatabase(":memory:");
    setDbForTest(db);
    db.prepare(
      "INSERT INTO membership_state (auth_user_id, blocked) VALUES ('u-blocked', 1)"
    ).run();
    expect(
      applySubscriptionWebhook("subscription.active", {
        id: "sub_b",
        customerId: "cus_b",
        status: "active",
        customer: { id: "cus_b", externalId: "u-blocked" },
      })
    ).toEqual({
      applied: false,
      reason: "user_blocked",
      authUserId: "u-blocked",
    });
    db.close();
  });

  it("cancels active Polar subscriptions on withdrawal and skips manual/inactive rows", async () => {
    const db = openDatabase(":memory:");
    setDbForTest(db);
    upsertAuthProfile({ authUserId: "u-polar", email: "p@example.com", name: "P" });

    // Free / missing row -> no Polar call
    const revokeMock = vi.fn(async () => ({}));
    setPolarClientForTest(makePolarMock({ revoke: revokeMock }));
    expect(await cancelActivePolarSubscription("u-none", db)).toEqual({
      canceled: false,
      reason: "no_polar_subscription",
    });
    expect(revokeMock).not.toHaveBeenCalled();

    // Manual Pro -> no Polar call
    db.prepare(
      "INSERT INTO subscription (auth_user_id, plan, status) VALUES ('u-manual', 'pro', 'active')"
    ).run();
    expect(await cancelActivePolarSubscription("u-manual", db)).toEqual({
      canceled: false,
      reason: "no_polar_subscription",
    });
    expect(revokeMock).not.toHaveBeenCalled();

    // Active Polar -> revokes via Polar and clears local state
    db.prepare(
      "INSERT INTO subscription (auth_user_id, polar_customer_id, polar_subscription_id, plan, status, current_period_end) VALUES ('u-polar', 'cus_p', 'sub_p', 'pro', 'active', '2027-01-10T00:00:00.000Z')"
    ).run();
    expect(await cancelActivePolarSubscription("u-polar", db)).toEqual({
      canceled: true,
    });
    expect(revokeMock).toHaveBeenCalledWith({ id: "sub_p" });
    expect(getSubscriptionRow("u-polar", db)).toMatchObject({
      plan: "free",
      status: "revoked",
      grace_until: null,
    });

    // Second call skips Polar because already revoked
    revokeMock.mockClear();
    expect(await cancelActivePolarSubscription("u-polar", db)).toEqual({
      canceled: false,
      reason: "already_inactive",
    });
    expect(revokeMock).not.toHaveBeenCalled();

    // Polar 404/AlreadyCanceled is treated idempotently
    db.prepare(
      "INSERT INTO subscription (auth_user_id, polar_subscription_id, plan, status) VALUES ('u-gone', 'sub_gone', 'pro', 'active')"
    ).run();
    setPolarClientForTest(
      makePolarMock({
        revoke: vi.fn(async () => {
          throw Object.assign(new Error("Not found"), { statusCode: 404 });
        }),
      })
    );
    expect(await cancelActivePolarSubscription("u-gone", db)).toEqual({
      canceled: true,
      reason: "already_revoked_upstream",
    });
    expect(getSubscriptionRow("u-gone", db)).toMatchObject({
      plan: "free",
      status: "revoked",
    });

    // Polar 409 SubscriptionLocked propagates without mutating local state so withdrawal retries
    db.prepare(
      "INSERT INTO subscription (auth_user_id, polar_subscription_id, plan, status) VALUES ('u-lock', 'sub_lock', 'pro', 'active')"
    ).run();
    setPolarClientForTest(
      makePolarMock({
        revoke: vi.fn(async () => {
          throw Object.assign(new Error("Subscription locked"), {
            statusCode: 409,
            name: "SubscriptionLocked",
          });
        }),
      })
    );
    await expect(cancelActivePolarSubscription("u-lock", db)).rejects.toThrow(
      "Subscription locked"
    );
    expect(getSubscriptionRow("u-lock", db)).toMatchObject({
      plan: "pro",
      status: "active",
    });

    // Polar 500 error propagates without mutating local state so withdrawal retries
    db.prepare(
      "INSERT INTO subscription (auth_user_id, polar_subscription_id, plan, status) VALUES ('u-err', 'sub_err', 'pro', 'active')"
    ).run();
    setPolarClientForTest(
      makePolarMock({
        revoke: vi.fn(async () => {
          throw Object.assign(new Error("Upstream 500"), { statusCode: 500 });
        }),
      })
    );
    await expect(cancelActivePolarSubscription("u-err", db)).rejects.toThrow(
      "Upstream 500"
    );
    expect(getSubscriptionRow("u-err", db)).toMatchObject({
      plan: "pro",
      status: "active",
    });

    db.close();
  });

  it("transitions Manual Pro to Polar Pro on subscription.created without leaking manual period end or treating it as stale", () => {
    const db = openDatabase(":memory:");
    setDbForTest(db);
    const t0 = "2026-12-10T00:00:00.000Z";
    const t1 = "2026-12-10T01:00:00.000Z";
    const manualEnd = "2028-01-01T00:00:00.000Z";

    // Manual Pro user with an existing manual current_period_end
    db.prepare(
      "INSERT INTO subscription (auth_user_id, polar_subscription_id, plan, status, current_period_end) VALUES ('u-man-active', NULL, 'pro', 'active', ?)"
    ).run(manualEnd);
    db.prepare(
      "INSERT INTO subscription (auth_user_id, polar_subscription_id, plan, status, current_period_end) VALUES ('u-man-trial', NULL, 'pro', 'active', ?)"
    ).run(manualEnd);
    db.prepare(
      "INSERT INTO subscription (auth_user_id, polar_subscription_id, plan, status, current_period_end) VALUES ('u-man-inc', NULL, 'pro', 'active', ?)"
    ).run(manualEnd);
    db.prepare(
      "INSERT INTO subscription (auth_user_id, polar_subscription_id, plan, status) VALUES ('u-free-row', NULL, 'free', 'free')"
    ).run();

    // 1. subscription.created with status='active' replaces Manual Pro cleanly and clears manual current_period_end if Polar omits it
    const resActive = applySubscriptionWebhook(
      "subscription.created",
      {
        id: "sub_polar_1",
        customerId: "cus_polar_1",
        status: "active",
        currentPeriodEnd: null,
        createdAt: t0,
        modifiedAt: t0,
        customer: { id: "cus_polar_1", externalId: "u-man-active" },
      },
      { database: db }
    );
    expect(resActive).toMatchObject({
      applied: true,
      authUserId: "u-man-active",
      subscription: {
        plan: "pro",
        status: "active",
        currentPeriodEnd: null,
        isPro: true,
      },
    });
    const migratedRow = getSubscriptionRow("u-man-active", db);
    expect(migratedRow).toMatchObject({
      polar_customer_id: "cus_polar_1",
      polar_subscription_id: "sub_polar_1",
      plan: "pro",
      status: "active",
      current_period_end: null,
    });
    expect(getSubscriptionSource(migratedRow)).toBe("polar");

    // Duplicate subscription.created for the now-Polar subscription is still rejected as stale_event
    expect(
      applySubscriptionWebhook(
        "subscription.created",
        {
          id: "sub_polar_1",
          customerId: "cus_polar_1",
          status: "active",
          createdAt: t0,
          modifiedAt: t1,
          customer: { id: "cus_polar_1", externalId: "u-man-active" },
        },
        { database: db }
      )
    ).toEqual({
      applied: false,
      reason: "stale_event",
      authUserId: "u-man-active",
    });

    // 2. subscription.created with status='trialing' also replaces Manual Pro and adopts Polar's currentPeriodEnd
    const polarEnd = "2026-12-24T00:00:00.000Z";
    const resTrial = applySubscriptionWebhook(
      "subscription.created",
      {
        id: "sub_polar_2",
        customerId: "cus_polar_2",
        status: "trialing",
        currentPeriodEnd: polarEnd,
        createdAt: t0,
        modifiedAt: t0,
        customer: { id: "cus_polar_2", externalId: "u-man-trial" },
      },
      { database: db }
    );
    expect(resTrial).toMatchObject({
      applied: true,
      authUserId: "u-man-trial",
      subscription: {
        plan: "pro",
        status: "trialing",
        currentPeriodEnd: polarEnd,
        isPro: true,
      },
    });
    expect(getSubscriptionSource(getSubscriptionRow("u-man-trial", db))).toBe(
      "polar"
    );

    // 3. subscription.created with status='incomplete' does NOT overwrite Manual Pro
    expect(
      applySubscriptionWebhook(
        "subscription.created",
        {
          id: "sub_polar_inc",
          customerId: "cus_polar_inc",
          status: "incomplete",
          createdAt: t0,
          modifiedAt: t0,
          customer: { id: "cus_polar_inc", externalId: "u-man-inc" },
        },
        { database: db }
      )
    ).toEqual({
      applied: false,
      reason: "different_subscription",
      authUserId: "u-man-inc",
    });
    expect(getSubscriptionRow("u-man-inc", db)).toMatchObject({
      plan: "pro",
      status: "active",
      polar_subscription_id: null,
      current_period_end: manualEnd,
    });

    // 4. Existing free row (plan='free', polar_subscription_id=null) still transitions to Polar Pro on subscription.created
    const resFree = applySubscriptionWebhook(
      "subscription.created",
      {
        id: "sub_polar_free",
        customerId: "cus_polar_free",
        status: "active",
        currentPeriodEnd: "2027-01-10T00:00:00.000Z",
        createdAt: t0,
        modifiedAt: t0,
        customer: { id: "cus_polar_free", externalId: "u-free-row" },
      },
      { database: db }
    );
    expect(resFree).toMatchObject({
      applied: true,
      authUserId: "u-free-row",
      subscription: {
        plan: "pro",
        status: "active",
        isPro: true,
      },
    });

    db.close();
  });
});
