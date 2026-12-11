import type { DatabaseSync } from "node:sqlite";
import { Polar } from "@polar-sh/sdk";
import {
  WebhookVerificationError,
  validateEvent,
} from "@polar-sh/sdk/webhooks";
import { getDb, runInTransaction } from "./db";
import { getBillingEnv } from "./env";
import { getAuthProfile, isMembershipBlocked } from "./users";

export { WebhookVerificationError };

export const GRACE_PERIOD_DAYS = 7;
const GRACE_PERIOD_MS = GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000;

export type BillingInterval = "month" | "year";
export type EffectivePlan = "pro" | "pro_grace" | "free";
export type SubscriptionSource = "polar" | "manual" | "none";

export interface SubscriptionRow {
  auth_user_id?: string;
  polar_customer_id?: string | null;
  polar_subscription_id?: string | null;
  plan: string;
  status: string;
  current_period_end: string | null;
  grace_until: string | null;
  last_event_at?: string | null;
  updated_at?: string;
}

export interface EffectiveSubscription {
  plan: EffectivePlan;
  status: string;
  currentPeriodEnd: string | null;
  graceUntil: string | null;
  expiresAt: string | null;
  isPro: boolean;
}

export interface PolarClientLike {
  checkouts: {
    create(input: {
      products: string[];
      externalCustomerId?: string | null;
      customerEmail?: string | null;
      customerName?: string | null;
      successUrl?: string | null;
      returnUrl?: string | null;
    }): Promise<{ url: string }>;
  };
  customerSessions: {
    create(
      input:
        | { customerId: string; returnUrl?: string | null }
        | { externalCustomerId: string; returnUrl?: string | null }
    ): Promise<{ customerPortalUrl: string }>;
  };
  subscriptions: {
    revoke(input: { id: string }): Promise<unknown>;
  };
}

const g = globalThis as typeof globalThis & {
  __kikoPolarTestClient?: PolarClientLike | null;
};

export function setPolarClientForTest(client: PolarClientLike | null): void {
  g.__kikoPolarTestClient = client;
}

export function getPolarClient(): PolarClientLike {
  if (g.__kikoPolarTestClient) {
    return g.__kikoPolarTestClient;
  }
  const env = getBillingEnv();
  return new Polar({
    accessToken: env.POLAR_ACCESS_TOKEN,
    server: env.POLAR_ENV,
  });
}

export function getSubscriptionRow(
  authUserId: string,
  database: DatabaseSync = getDb()
): SubscriptionRow | null {
  const row = database
    .prepare(
      `SELECT auth_user_id, polar_customer_id, polar_subscription_id, plan, status,
              current_period_end, grace_until, last_event_at, updated_at
       FROM subscription
       WHERE auth_user_id = ?`
    )
    .get(authUserId) as SubscriptionRow | undefined;
  return row ?? null;
}

export function getSubscriptionSource(
  row: Pick<SubscriptionRow, "polar_subscription_id" | "plan"> | null | undefined
): SubscriptionSource {
  if (!row) return "none";
  if (
    typeof row.polar_subscription_id === "string" &&
    row.polar_subscription_id.trim().length > 0
  ) {
    return "polar";
  }
  if (row.plan === "pro") {
    return "manual";
  }
  return "none";
}

function parseTimestampMs(value: string | null | undefined): number {
  if (!value) return Number.NaN;
  return Date.parse(value);
}

export function resolveEffectiveSubscription(
  row: SubscriptionRow | null | undefined,
  now: Date = new Date()
): EffectiveSubscription {
  if (!row) {
    return {
      plan: "free",
      status: "free",
      currentPeriodEnd: null,
      graceUntil: null,
      expiresAt: null,
      isPro: false,
    };
  }

  const status = row.status || "free";
  const currentPeriodEnd = row.current_period_end ?? null;
  const graceUntil = row.grace_until ?? null;

  if (row.plan !== "pro") {
    return {
      plan: "free",
      status,
      currentPeriodEnd,
      graceUntil,
      expiresAt: null,
      isPro: false,
    };
  }

  const nowMs = now.getTime();
  const periodEndMs = parseTimestampMs(currentPeriodEnd);
  const graceUntilMs = parseTimestampMs(graceUntil);
  const hasActivePeriod = Number.isFinite(periodEndMs) && periodEndMs > nowMs;
  const hasActiveGrace = Number.isFinite(graceUntilMs) && graceUntilMs > nowMs;

  if (status === "active" || status === "trialing" || status === "manual") {
    if (currentPeriodEnd == null || hasActivePeriod) {
      return {
        plan: "pro",
        status,
        currentPeriodEnd,
        graceUntil,
        expiresAt: currentPeriodEnd,
        isPro: true,
      };
    }
    if (hasActiveGrace) {
      return {
        plan: "pro_grace",
        status,
        currentPeriodEnd,
        graceUntil,
        expiresAt: graceUntil,
        isPro: true,
      };
    }
    return {
      plan: "free",
      status,
      currentPeriodEnd,
      graceUntil,
      expiresAt: null,
      isPro: false,
    };
  }

  if (status === "canceled") {
    if (hasActivePeriod) {
      return {
        plan: "pro",
        status,
        currentPeriodEnd,
        graceUntil,
        expiresAt: currentPeriodEnd,
        isPro: true,
      };
    }
    if (hasActiveGrace) {
      return {
        plan: "pro_grace",
        status,
        currentPeriodEnd,
        graceUntil,
        expiresAt: graceUntil,
        isPro: true,
      };
    }
    return {
      plan: "free",
      status,
      currentPeriodEnd,
      graceUntil,
      expiresAt: null,
      isPro: false,
    };
  }

  if (
    status === "revoked" ||
    status === "past_due" ||
    status === "unpaid" ||
    status === "pro_grace"
  ) {
    if (hasActiveGrace) {
      return {
        plan: "pro_grace",
        status,
        currentPeriodEnd,
        graceUntil,
        expiresAt: graceUntil,
        isPro: true,
      };
    }
    return {
      plan: "free",
      status,
      currentPeriodEnd,
      graceUntil,
      expiresAt: null,
      isPro: false,
    };
  }

  return {
    plan: "free",
    status,
    currentPeriodEnd,
    graceUntil,
    expiresAt: null,
    isPro: false,
  };
}

const HANDLED_SUBSCRIPTION_EVENTS = new Set([
  "subscription.created",
  "subscription.updated",
  "subscription.active",
  "subscription.canceled",
  "subscription.uncanceled",
  "subscription.past_due",
  "subscription.revoked",
]);

function toNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toIsoString(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  return null;
}

function addGraceDays(anchorIso: string): string {
  const ms = Date.parse(anchorIso);
  return new Date(ms + GRACE_PERIOD_MS).toISOString();
}

interface NormalizedSubscriptionWebhookData {
  polarSubscriptionId: string | null;
  polarCustomerId: string | null;
  externalCustomerId: string | null;
  rawStatus: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
  canceledAt: string | null;
  endedAt: string | null;
  createdAt: string | null;
  modifiedAt: string | null;
}

function normalizeWebhookData(
  data: unknown
): NormalizedSubscriptionWebhookData {
  const obj = (data && typeof data === "object" ? data : {}) as Record<
    string,
    unknown
  >;
  const customer = (
    obj.customer && typeof obj.customer === "object" ? obj.customer : {}
  ) as Record<string, unknown>;

  return {
    polarSubscriptionId: toNonEmptyString(obj.id),
    polarCustomerId:
      toNonEmptyString(obj.customerId) ??
      toNonEmptyString(obj.customer_id) ??
      toNonEmptyString(customer.id),
    externalCustomerId:
      toNonEmptyString(customer.externalId) ??
      toNonEmptyString(customer.external_id) ??
      toNonEmptyString(obj.externalCustomerId) ??
      toNonEmptyString(obj.external_customer_id),
    rawStatus: toNonEmptyString(obj.status),
    cancelAtPeriodEnd: Boolean(
      obj.cancelAtPeriodEnd ?? obj.cancel_at_period_end ?? false
    ),
    currentPeriodEnd:
      toIsoString(obj.currentPeriodEnd) ?? toIsoString(obj.current_period_end),
    canceledAt:
      toIsoString(obj.canceledAt) ?? toIsoString(obj.canceled_at),
    endedAt:
      toIsoString(obj.endedAt) ??
      toIsoString(obj.ended_at) ??
      toIsoString(obj.endsAt) ??
      toIsoString(obj.ends_at),
    createdAt: toIsoString(obj.createdAt) ?? toIsoString(obj.created_at),
    modifiedAt: toIsoString(obj.modifiedAt) ?? toIsoString(obj.modified_at),
  };
}

function resolveAuthUserIdForWebhook(
  db: DatabaseSync,
  parsed: NormalizedSubscriptionWebhookData
): string | null {
  if (parsed.externalCustomerId) {
    return parsed.externalCustomerId;
  }

  if (parsed.polarSubscriptionId) {
    const bySub = db
      .prepare(
        "SELECT auth_user_id FROM subscription WHERE polar_subscription_id = ?"
      )
      .get(parsed.polarSubscriptionId) as { auth_user_id: string } | undefined;
    if (bySub?.auth_user_id) return bySub.auth_user_id;
  }

  if (parsed.polarCustomerId) {
    const byCustomer = db
      .prepare(
        "SELECT auth_user_id FROM subscription WHERE polar_customer_id = ?"
      )
      .get(parsed.polarCustomerId) as { auth_user_id: string } | undefined;
    if (byCustomer?.auth_user_id) return byCustomer.auth_user_id;
  }

  return null;
}

export interface ApplyWebhookResult {
  applied: boolean;
  reason?:
    | "ignored_event"
    | "user_not_found"
    | "user_blocked"
    | "stale_event"
    | "different_subscription";
  authUserId?: string;
  subscription?: EffectiveSubscription;
}

export function applySubscriptionWebhook(
  eventType: string,
  data: unknown,
  options: {
    database?: DatabaseSync;
    now?: Date;
    eventTimestamp?: string | Date;
  } = {}
): ApplyWebhookResult {
  if (!HANDLED_SUBSCRIPTION_EVENTS.has(eventType)) {
    return { applied: false, reason: "ignored_event" };
  }

  const database = options.database ?? getDb();
  const now = options.now ?? new Date();
  const parsed = normalizeWebhookData(data);

  const eventAt =
    parsed.modifiedAt ??
    parsed.endedAt ??
    parsed.canceledAt ??
    toIsoString(options.eventTimestamp) ??
    parsed.createdAt ??
    now.toISOString();
  const eventAtMs = Date.parse(eventAt);

  return runInTransaction((db): ApplyWebhookResult => {
    const authUserId = resolveAuthUserIdForWebhook(db, parsed);
    if (!authUserId) {
      return { applied: false, reason: "user_not_found" };
    }

    if (isMembershipBlocked(authUserId, db)) {
      return { applied: false, reason: "user_blocked", authUserId };
    }

    const existing = getSubscriptionRow(authUserId, db);
    const existingSource = getSubscriptionSource(existing);
    const sameSubscription =
      existingSource !== "manual" &&
      (!existing?.polar_subscription_id ||
        !parsed.polarSubscriptionId ||
        existing.polar_subscription_id === parsed.polarSubscriptionId);

    let targetStatus: string;
    if (eventType === "subscription.revoked") {
      targetStatus = "revoked";
    } else if (eventType === "subscription.canceled") {
      targetStatus = "canceled";
    } else if (eventType === "subscription.past_due") {
      targetStatus = "past_due";
    } else if (
      eventType === "subscription.active" ||
      eventType === "subscription.uncanceled"
    ) {
      targetStatus = parsed.rawStatus === "trialing" ? "trialing" : "active";
    } else if (
      eventType === "subscription.updated" &&
      parsed.cancelAtPeriodEnd &&
      (parsed.rawStatus === "active" ||
        parsed.rawStatus === "trialing" ||
        parsed.rawStatus === null)
    ) {
      targetStatus = "canceled";
    } else {
      targetStatus =
        parsed.rawStatus ??
        (eventType === "subscription.created" ? "active" : "active");
    }

    if (existing && !sameSubscription) {
      const isNewActive =
        targetStatus === "active" || targetStatus === "trialing";
      const existingIsPro = resolveEffectiveSubscription(existing, now).isPro;
      if (!isNewActive && (existingIsPro || targetStatus !== "incomplete")) {
        return {
          applied: false,
          reason: "different_subscription",
          authUserId,
        };
      }
    }

    if (
      existing &&
      existingSource === "manual" &&
      targetStatus !== "active" &&
      targetStatus !== "trialing"
    ) {
      return {
        applied: false,
        reason: "different_subscription",
        authUserId,
      };
    }

    const existingEventMs = parseTimestampMs(existing?.last_event_at);
    if (
      existing &&
      Number.isFinite(existingEventMs) &&
      eventAtMs < existingEventMs
    ) {
      return { applied: false, reason: "stale_event", authUserId };
    }

    // Out-of-order state guards for same subscription
    if (existing && sameSubscription) {
      if (existing.status === "revoked" && targetStatus !== "revoked") {
        return { applied: false, reason: "stale_event", authUserId };
      }

      const isStrictlyNewer =
        Number.isFinite(existingEventMs) && eventAtMs > existingEventMs;

      if (
        eventType === "subscription.created" &&
        ["active", "canceled", "past_due", "unpaid", "revoked"].includes(
          existing.status
        )
      ) {
        return { applied: false, reason: "stale_event", authUserId };
      }

      if (
        targetStatus === "incomplete" &&
        (existing.status === "active" || existing.status === "trialing") &&
        !isStrictlyNewer
      ) {
        return { applied: false, reason: "stale_event", authUserId };
      }

      if (
        existing.status === "canceled" &&
        (targetStatus === "active" || targetStatus === "trialing")
      ) {
        const isExplicitUncancel =
          !parsed.cancelAtPeriodEnd &&
          parsed.canceledAt === null &&
          (isStrictlyNewer ||
            eventType === "subscription.updated" ||
            eventType === "subscription.uncanceled");
        if (!isExplicitUncancel) {
          return { applied: false, reason: "stale_event", authUserId };
        }
      }
    }

    let nextPlan: "pro" | "free" = "free";
    let nextGraceUntil: string | null = null;
    const nextPeriodEnd = sameSubscription
      ? (parsed.currentPeriodEnd ?? existing?.current_period_end ?? null)
      : parsed.currentPeriodEnd;

    if (targetStatus === "active" || targetStatus === "trialing") {
      nextPlan = "pro";
      nextGraceUntil = null;
    } else if (targetStatus === "canceled") {
      nextPlan = "pro";
      if (
        existing &&
        sameSubscription &&
        existing.status === "canceled" &&
        existing.grace_until
      ) {
        nextGraceUntil = existing.grace_until;
      } else {
        const anchor =
          nextPeriodEnd ?? parsed.canceledAt ?? eventAt ?? now.toISOString();
        nextGraceUntil = addGraceDays(anchor);
      }
    } else if (targetStatus === "revoked") {
      nextPlan = "pro";
      if (
        existing &&
        sameSubscription &&
        existing.status === "revoked" &&
        existing.grace_until
      ) {
        nextGraceUntil = existing.grace_until;
      } else {
        const anchor =
          parsed.endedAt ?? parsed.canceledAt ?? eventAt ?? now.toISOString();
        nextGraceUntil = addGraceDays(anchor);
      }
    } else if (targetStatus === "past_due" || targetStatus === "unpaid") {
      nextPlan = "pro";
      if (
        existing &&
        sameSubscription &&
        existing.status === targetStatus &&
        existing.grace_until
      ) {
        nextGraceUntil = existing.grace_until;
      } else {
        const periodMs = parseTimestampMs(nextPeriodEnd);
        const baseMs = Math.max(
          Number.isFinite(periodMs) ? periodMs : 0,
          eventAtMs
        );
        nextGraceUntil = addGraceDays(new Date(baseMs).toISOString());
      }
    } else if (
      targetStatus === "incomplete" ||
      targetStatus === "incomplete_expired" ||
      targetStatus === "free"
    ) {
      nextPlan = "free";
      nextGraceUntil = null;
    } else {
      nextPlan = "free";
      nextGraceUntil = null;
    }

    const nextCustomerId =
      parsed.polarCustomerId ?? existing?.polar_customer_id ?? null;
    const nextSubscriptionId =
      parsed.polarSubscriptionId ?? existing?.polar_subscription_id ?? null;
    const nextLastEventAt =
      Number.isFinite(existingEventMs) &&
      sameSubscription &&
      existingEventMs > eventAtMs
        ? existing!.last_event_at!
        : eventAt;

    db.prepare(
      `INSERT INTO subscription (
         auth_user_id, polar_customer_id, polar_subscription_id, plan, status,
         current_period_end, grace_until, last_event_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(auth_user_id) DO UPDATE SET
         polar_customer_id = excluded.polar_customer_id,
         polar_subscription_id = excluded.polar_subscription_id,
         plan = excluded.plan,
         status = excluded.status,
         current_period_end = excluded.current_period_end,
         grace_until = excluded.grace_until,
         last_event_at = excluded.last_event_at,
         updated_at = datetime('now')`
    ).run(
      authUserId,
      nextCustomerId,
      nextSubscriptionId,
      nextPlan,
      targetStatus,
      nextPeriodEnd,
      nextGraceUntil,
      nextLastEventAt
    );

    const updated = getSubscriptionRow(authUserId, db);
    return {
      applied: true,
      authUserId,
      subscription: resolveEffectiveSubscription(updated, now),
    };
  }, database);
}

function assertHttpRedirectUrl(url: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid Polar ${label} URL`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Invalid Polar ${label} URL protocol`);
  }
  return url;
}

export async function createCheckoutUrl(
  authUserId: string,
  interval: BillingInterval,
  database: DatabaseSync = getDb()
): Promise<string> {
  const env = getBillingEnv();
  const productId =
    interval === "year"
      ? env.POLAR_PRO_YEARLY_PRODUCT_ID
      : env.POLAR_PRO_MONTHLY_PRODUCT_ID;
  const profile = getAuthProfile(authUserId, database);

  const polar = getPolarClient();
  const checkout = await polar.checkouts.create({
    products: [productId],
    externalCustomerId: authUserId,
    ...(profile?.email ? { customerEmail: profile.email } : {}),
    ...(profile?.name ? { customerName: profile.name } : {}),
    successUrl: `${env.BASE_URL}/account?checkout=success`,
    returnUrl: `${env.BASE_URL}/account`,
  });

  return assertHttpRedirectUrl(checkout.url, "checkout");
}

export async function createCustomerPortalUrl(
  authUserId: string,
  database: DatabaseSync = getDb()
): Promise<string> {
  const env = getBillingEnv();
  const row = getSubscriptionRow(authUserId, database);
  const polar = getPolarClient();
  const returnUrl = `${env.BASE_URL}/account`;

  const session = row?.polar_customer_id
    ? await polar.customerSessions.create({
        customerId: row.polar_customer_id,
        returnUrl,
      })
    : await polar.customerSessions.create({
        externalCustomerId: authUserId,
        returnUrl,
      });

  return assertHttpRedirectUrl(session.customerPortalUrl, "portal");
}

export function isPolarNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { statusCode?: unknown; name?: unknown; error?: unknown };
  if (err.statusCode === 404 || err.statusCode === 410) return true;
  if (err.name === "ResourceNotFound" || err.error === "ResourceNotFound") {
    return true;
  }
  return false;
}

function isPolarAlreadyRevokedError(error: unknown): boolean {
  if (isPolarNotFoundError(error)) return true;
  if (!error || typeof error !== "object") return false;
  const err = error as { statusCode?: unknown; name?: unknown; error?: unknown };
  return (
    err.name === "AlreadyCanceledSubscription" ||
    err.error === "AlreadyCanceledSubscription"
  );
}

export interface CancelSubscriptionResult {
  canceled: boolean;
  reason?:
    | "no_polar_subscription"
    | "already_inactive"
    | "already_revoked_upstream";
}

export async function cancelActivePolarSubscription(
  authUserId: string,
  database: DatabaseSync = getDb()
): Promise<CancelSubscriptionResult> {
  const row = getSubscriptionRow(authUserId, database);
  if (
    !row ||
    typeof row.polar_subscription_id !== "string" ||
    row.polar_subscription_id.trim().length === 0
  ) {
    return { canceled: false, reason: "no_polar_subscription" };
  }

  if (
    row.status === "revoked" ||
    row.status === "incomplete_expired" ||
    row.status === "free"
  ) {
    return { canceled: false, reason: "already_inactive" };
  }

  let alreadyRevokedUpstream = false;
  try {
    await getPolarClient().subscriptions.revoke({
      id: row.polar_subscription_id,
    });
  } catch (error) {
    if (!isPolarAlreadyRevokedError(error)) {
      throw error;
    }
    alreadyRevokedUpstream = true;
  }

  database
    .prepare(
      `UPDATE subscription
       SET plan = 'free',
           status = 'revoked',
           grace_until = NULL,
           updated_at = datetime('now')
       WHERE auth_user_id = ?`
    )
    .run(authUserId);

  return alreadyRevokedUpstream
    ? { canceled: true, reason: "already_revoked_upstream" }
    : { canceled: true };
}

export function verifyPolarWebhook(rawBody: string, headers: Headers) {
  const env = getBillingEnv();
  const webhookHeaders: Record<string, string> = {};
  headers.forEach((value, key) => {
    webhookHeaders[key.toLowerCase()] = value;
  });
  return validateEvent(rawBody, webhookHeaders, env.POLAR_WEBHOOK_SECRET);
}
