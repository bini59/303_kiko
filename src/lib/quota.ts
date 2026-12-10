import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import type { DatabaseSync } from "node:sqlite";
import type { NextRequest, NextResponse } from "next/server";
import { getDb, runInTransaction } from "./db";
import type { QuotaErrorCode, UsageInfo, UsagePlan } from "./quota-types";

export type { QuotaErrorCode, UsageInfo, UsagePlan, VerifyUsageResponse } from "./quota-types";

export const DEFAULT_TRIAL_VERIFY_LIMIT = 3;
export const DEFAULT_FREE_MONTHLY_VERIFY_LIMIT = 30;
export const TRIAL_COOKIE_NAME = "kiko_trial";

const TRIAL_COOKIE_MAX_AGE_SEC = 60 * 60 * 24 * 30;
const TRIAL_IP_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_TRIAL_STORE_ENTRIES = 10_000;

interface TrialIdEntry {
  count: number;
  updatedAt: number;
}

interface TrialIpEntry {
  count: number;
  resetAt: number;
}

const g = globalThis as typeof globalThis & {
  __kikoTrialById?: Map<string, TrialIdEntry>;
  __kikoTrialByIp?: Map<string, TrialIpEntry>;
  __kikoTrialFallbackSecret?: string;
};

function getTrialByIdStore(): Map<string, TrialIdEntry> {
  if (!g.__kikoTrialById) {
    g.__kikoTrialById = new Map<string, TrialIdEntry>();
  }
  return g.__kikoTrialById;
}

function getTrialByIpStore(): Map<string, TrialIpEntry> {
  if (!g.__kikoTrialByIp) {
    g.__kikoTrialByIp = new Map<string, TrialIpEntry>();
  }
  return g.__kikoTrialByIp;
}

function getTrialSigningSecret(): string {
  const configured =
    process.env.TRIAL_COOKIE_SECRET?.trim() || process.env.APP_SECRET?.trim();
  if (configured) return configured;
  if (!g.__kikoTrialFallbackSecret) {
    g.__kikoTrialFallbackSecret = randomBytes(32).toString("hex");
  }
  return g.__kikoTrialFallbackSecret;
}

export function resetTrialStoreForTest(): void {
  g.__kikoTrialById?.clear();
  g.__kikoTrialByIp?.clear();
}

export function parseLimitEnv(
  raw: string | undefined,
  fallback: number
): number {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

export function getTrialVerifyLimit(
  source: Record<string, string | undefined> = process.env
): number {
  return parseLimitEnv(source.TRIAL_VERIFY_LIMIT, DEFAULT_TRIAL_VERIFY_LIMIT);
}

export function getFreeMonthlyVerifyLimit(
  source: Record<string, string | undefined> = process.env
): number {
  return parseLimitEnv(
    source.FREE_MONTHLY_VERIFY_LIMIT,
    DEFAULT_FREE_MONTHLY_VERIFY_LIMIT
  );
}

export function getMonthKey(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export function getNextMonthResetAt(now: Date = new Date()): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0)
  ).toISOString();
}

export interface SubscriptionRow {
  plan: string;
  status: string;
  current_period_end: string | null;
  grace_until: string | null;
}

export function resolveUserPlan(
  row: SubscriptionRow | null | undefined,
  now: Date = new Date()
): Exclude<UsagePlan, "trial"> {
  if (!row) return "free";

  const nowMs = now.getTime();
  const periodEndMs = row.current_period_end
    ? Date.parse(row.current_period_end)
    : Number.NaN;
  const graceUntilMs = row.grace_until
    ? Date.parse(row.grace_until)
    : Number.NaN;

  const hasActivePeriod =
    Number.isFinite(periodEndMs) && periodEndMs > nowMs;
  const hasActiveGrace = Number.isFinite(graceUntilMs) && graceUntilMs > nowMs;

  if (row.status === "revoked") {
    return "free";
  }

  if (row.status === "pro_grace") {
    return row.plan === "pro" && hasActiveGrace ? "pro_grace" : "free";
  }

  if (row.plan === "pro") {
    if (row.status === "active" || row.status === "trialing") {
      if (row.current_period_end == null || hasActivePeriod) {
        return "pro";
      }
      if (hasActiveGrace) {
        return "pro_grace";
      }
      return "free";
    }

    if (row.status === "canceled") {
      if (hasActivePeriod) return "pro";
      if (hasActiveGrace) return "pro_grace";
      return "free";
    }

    if (hasActiveGrace) {
      return "pro_grace";
    }
  }

  return "free";
}

function formatQuotaError(code: QuotaErrorCode, limit: number): string {
  if (code === "TRIAL_LIMIT_EXCEEDED") {
    return `무료 체험 횟수(${limit}회)를 모두 사용했습니다. 로그인하면 매월 무료로 번역 검증을 계속 이용할 수 있습니다.`;
  }
  return `이번 달 무료 번역 검증 횟수(${limit}회)를 모두 사용했습니다. Pro 플랜으로 업그레이드하면 무제한으로 이용할 수 있습니다.`;
}

function readSubscriptionRow(
  db: DatabaseSync,
  authUserId: string
): SubscriptionRow | undefined {
  return db
    .prepare(
      "SELECT plan, status, current_period_end, grace_until FROM subscription WHERE auth_user_id = ?"
    )
    .get(authUserId) as SubscriptionRow | undefined;
}

function readUsageCount(
  db: DatabaseSync,
  authUserId: string,
  monthKey: string
): number {
  const row = db
    .prepare(
      "SELECT count FROM verify_usage WHERE auth_user_id = ? AND month_key = ?"
    )
    .get(authUserId, monthKey) as { count: number } | undefined;
  return row?.count ?? 0;
}

export interface QuotaReservationAllowed {
  allowed: true;
  usage: UsageInfo;
  commit: () => UsageInfo;
  rollback: () => void;
  applyCookie: (res: NextResponse) => void;
}

export interface QuotaReservationDenied {
  allowed: false;
  code: QuotaErrorCode;
  error: string;
  usage: UsageInfo;
}

export type QuotaReservation = QuotaReservationAllowed | QuotaReservationDenied;

export function getUserUsage(
  authUserId: string,
  now: Date = new Date(),
  database: DatabaseSync = getDb()
): UsageInfo {
  const monthKey = getMonthKey(now);
  const resetAt = getNextMonthResetAt(now);
  const subRow = readSubscriptionRow(database, authUserId);
  const plan = resolveUserPlan(subRow, now);
  const limit = plan === "free" ? getFreeMonthlyVerifyLimit() : null;
  const used = readUsageCount(database, authUserId, monthKey);
  const remaining = limit === null ? null : Math.max(0, limit - used);
  return { plan, used, limit, remaining, resetAt };
}

export function reserveUserQuota(
  authUserId: string,
  now: Date = new Date(),
  database: DatabaseSync = getDb()
): QuotaReservation {
  const monthKey = getMonthKey(now);
  const resetAt = getNextMonthResetAt(now);

  const reserved = runInTransaction((db) => {
    const subRow = readSubscriptionRow(db, authUserId);
    const plan = resolveUserPlan(subRow, now);
    const limit = plan === "free" ? getFreeMonthlyVerifyLimit() : null;
    const currentCount = readUsageCount(db, authUserId, monthKey);

    if (limit !== null && currentCount >= limit) {
      return {
        allowed: false as const,
        code: "FREE_QUOTA_EXCEEDED" as const,
        error: formatQuotaError("FREE_QUOTA_EXCEEDED", limit),
        usage: {
          plan,
          used: currentCount,
          limit,
          remaining: 0,
          resetAt,
        },
      };
    }

    db.prepare(
      `INSERT INTO verify_usage (auth_user_id, month_key, count, updated_at)
       VALUES (?, ?, 1, datetime('now'))
       ON CONFLICT(auth_user_id, month_key) DO UPDATE SET
         count = verify_usage.count + 1,
         updated_at = datetime('now')`
    ).run(authUserId, monthKey);

    const nextUsed = currentCount + 1;
    const usage: UsageInfo = {
      plan,
      used: nextUsed,
      limit,
      remaining: limit === null ? null : Math.max(0, limit - nextUsed),
      resetAt,
    };
    return { allowed: true as const, usage };
  }, database);

  if (!reserved.allowed) {
    return reserved;
  }

  let settled = false;
  let usage = reserved.usage;
  return {
    allowed: true,
    get usage() {
      return usage;
    },
    commit: () => {
      settled = true;
      const liveUsed = readUsageCount(database, authUserId, monthKey);
      usage = {
        plan: usage.plan,
        used: liveUsed,
        limit: usage.limit,
        remaining:
          usage.limit === null ? null : Math.max(0, usage.limit - liveUsed),
        resetAt: usage.resetAt,
      };
      return usage;
    },
    rollback: () => {
      if (settled) return;
      settled = true;
      runInTransaction((db) => {
        db.prepare(
          `UPDATE verify_usage
           SET count = MAX(0, count - 1), updated_at = datetime('now')
           WHERE auth_user_id = ? AND month_key = ? AND count > 0`
        ).run(authUserId, monthKey);
      }, database);
    },
    applyCookie: () => {},
  };
}

const TID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const COUNT_RE = /^\d+$/;

export function signTrialCookie(tid: string, count: number): string {
  const payload = `${tid}.${count}`;
  const sig = createHmac("sha256", getTrialSigningSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyTrialCookie(
  raw: string | undefined
): { tid: string; count: number } | null {
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 3) return null;
  const [tid, countStr, sig] = parts;
  if (!TID_RE.test(tid) || !COUNT_RE.test(countStr) || !sig) return null;
  const count = Number(countStr);
  if (!Number.isSafeInteger(count) || count < 0) return null;

  const expectedSig = createHmac("sha256", getTrialSigningSecret())
    .update(`${tid}.${countStr}`)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!timingSafeEqual(sigBuf, expectedBuf)) return null;

  return { tid, count };
}

function extractClientIp(req: NextRequest): string | null {
  const cf = req.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;

  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  return null;
}

function hashIp(ip: string): string {
  return createHmac("sha256", getTrialSigningSecret())
    .update(`ip:${ip}`)
    .digest("base64url");
}

function isSecureCookie(req: NextRequest): boolean {
  if (req.nextUrl.protocol === "https:") return true;
  if (req.headers.get("x-forwarded-proto") === "https") return true;
  return process.env.BASE_URL?.trim().startsWith("https://") ?? false;
}

function pruneTrialStores(nowMs: number): void {
  const trialById = getTrialByIdStore();
  if (trialById.size >= MAX_TRIAL_STORE_ENTRIES) {
    const expiryCutoff = nowMs - TRIAL_COOKIE_MAX_AGE_SEC * 1000;
    trialById.forEach((entry, key) => {
      if (entry.updatedAt <= expiryCutoff) {
        trialById.delete(key);
      }
    });
    if (trialById.size >= MAX_TRIAL_STORE_ENTRIES) {
      for (const key of Array.from(trialById.keys())) {
        if (trialById.size < MAX_TRIAL_STORE_ENTRIES) break;
        trialById.delete(key);
      }
    }
  }

  const trialByIp = getTrialByIpStore();
  if (trialByIp.size >= MAX_TRIAL_STORE_ENTRIES) {
    trialByIp.forEach((entry, key) => {
      if (entry.resetAt <= nowMs) {
        trialByIp.delete(key);
      }
    });
    if (trialByIp.size >= MAX_TRIAL_STORE_ENTRIES) {
      for (const key of Array.from(trialByIp.keys())) {
        if (trialByIp.size < MAX_TRIAL_STORE_ENTRIES) break;
        trialByIp.delete(key);
      }
    }
  }
}

export function getTrialUsage(
  req: NextRequest,
  now: Date = new Date()
): UsageInfo {
  const limit = getTrialVerifyLimit();
  const parsed = verifyTrialCookie(req.cookies.get(TRIAL_COOKIE_NAME)?.value);
  const cookieCount = parsed?.count ?? 0;
  const tidCount = parsed ? (getTrialByIdStore().get(parsed.tid)?.count ?? 0) : 0;

  const ip = extractClientIp(req);
  const ipHash = ip ? hashIp(ip) : null;
  let ipCount = 0;
  if (ipHash) {
    const trialByIp = getTrialByIpStore();
    const ipEntry = trialByIp.get(ipHash);
    if (ipEntry) {
      if (ipEntry.resetAt > now.getTime()) {
        ipCount = ipEntry.count;
      } else {
        trialByIp.delete(ipHash);
      }
    }
  }

  const used = Math.max(cookieCount, tidCount, ipCount);
  return {
    plan: "trial",
    used,
    limit,
    remaining: Math.max(0, limit - used),
    resetAt: null,
  };
}

export function reserveTrialQuota(
  req: NextRequest,
  now: Date = new Date()
): QuotaReservation {
  const nowMs = now.getTime();
  const limit = getTrialVerifyLimit();
  const trialById = getTrialByIdStore();
  const trialByIp = getTrialByIpStore();

  const parsed = verifyTrialCookie(req.cookies.get(TRIAL_COOKIE_NAME)?.value);
  const cookieCount = parsed?.count ?? 0;
  const baseTidCount = parsed
    ? Math.max(cookieCount, trialById.get(parsed.tid)?.count ?? 0)
    : 0;

  const ip = extractClientIp(req);
  const ipHash = ip ? hashIp(ip) : null;
  let ipEntry = ipHash ? trialByIp.get(ipHash) : undefined;
  if (ipHash && ipEntry && ipEntry.resetAt <= nowMs) {
    trialByIp.delete(ipHash);
    ipEntry = undefined;
  }
  const ipCount = ipEntry?.count ?? 0;

  const effectiveUsed = Math.max(cookieCount, baseTidCount, ipCount);
  if (effectiveUsed >= limit) {
    return {
      allowed: false,
      code: "TRIAL_LIMIT_EXCEEDED",
      error: formatQuotaError("TRIAL_LIMIT_EXCEEDED", limit),
      usage: {
        plan: "trial",
        used: effectiveUsed,
        limit,
        remaining: 0,
        resetAt: null,
      },
    };
  }

  pruneTrialStores(nowMs);

  const tid = parsed?.tid ?? randomBytes(12).toString("base64url");
  const nextTidCount = baseTidCount + 1;
  trialById.delete(tid);
  trialById.set(tid, { count: nextTidCount, updatedAt: nowMs });

  let reservedIpResetAt: number | null = null;
  let nextIpCount = ipCount;
  if (ipHash) {
    if (ipEntry) {
      reservedIpResetAt = ipEntry.resetAt;
      nextIpCount = ipEntry.count + 1;
      trialByIp.set(ipHash, {
        count: nextIpCount,
        resetAt: reservedIpResetAt,
      });
    } else {
      reservedIpResetAt = nowMs + TRIAL_IP_WINDOW_MS;
      nextIpCount = 1;
      trialByIp.set(ipHash, {
        count: 1,
        resetAt: reservedIpResetAt,
      });
    }
  }

  const secure = isSecureCookie(req);
  const reservedUsed = Math.max(cookieCount, nextTidCount, nextIpCount);
  let usage: UsageInfo = {
    plan: "trial",
    used: reservedUsed,
    limit,
    remaining: Math.max(0, limit - reservedUsed),
    resetAt: null,
  };
  let signedCookie: string | null = null;

  const refreshLiveTrialState = () => {
    const liveTidCount = trialById.get(tid)?.count ?? 0;
    const liveIpEntry = ipHash ? trialByIp.get(ipHash) : undefined;
    const liveIpCount =
      liveIpEntry && liveIpEntry.resetAt > nowMs ? liveIpEntry.count : 0;
    const cookieCountToSign = Math.max(cookieCount, liveTidCount);
    const finalUsed = Math.max(cookieCount, liveTidCount, liveIpCount);
    signedCookie = signTrialCookie(tid, cookieCountToSign);
    usage = {
      plan: "trial",
      used: finalUsed,
      limit,
      remaining: Math.max(0, limit - finalUsed),
      resetAt: null,
    };
    return usage;
  };

  let settled = false;
  return {
    allowed: true,
    get usage() {
      return usage;
    },
    commit: () => {
      settled = true;
      return refreshLiveTrialState();
    },
    rollback: () => {
      if (settled) return;
      settled = true;

      const currentId = trialById.get(tid);
      if (currentId) {
        if (currentId.count <= 1) {
          trialById.delete(tid);
        } else {
          trialById.delete(tid);
          trialById.set(tid, {
            count: currentId.count - 1,
            updatedAt: currentId.updatedAt,
          });
        }
      }

      if (ipHash && reservedIpResetAt !== null) {
        const currentIp = trialByIp.get(ipHash);
        if (currentIp && currentIp.resetAt === reservedIpResetAt) {
          if (currentIp.count <= 1) {
            trialByIp.delete(ipHash);
          } else {
            trialByIp.set(ipHash, {
              count: currentIp.count - 1,
              resetAt: currentIp.resetAt,
            });
          }
        }
      }
    },
    applyCookie: (res: NextResponse) => {
      if (!signedCookie) {
        refreshLiveTrialState();
      }
      res.cookies.set(TRIAL_COOKIE_NAME, signedCookie!, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure,
        maxAge: TRIAL_COOKIE_MAX_AGE_SEC,
      });
    },
  };
}

export function getVerifyUsage(
  req: NextRequest,
  authUserId: string | null,
  now: Date = new Date(),
  database: DatabaseSync = getDb()
): UsageInfo {
  return authUserId
    ? getUserUsage(authUserId, now, database)
    : getTrialUsage(req, now);
}

export function reserveVerifyQuota(
  req: NextRequest,
  authUserId: string | null,
  now: Date = new Date(),
  database: DatabaseSync = getDb()
): QuotaReservation {
  return authUserId
    ? reserveUserQuota(authUserId, now, database)
    : reserveTrialQuota(req, now);
}
