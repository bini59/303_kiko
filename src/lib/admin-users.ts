import type { DatabaseSync } from "node:sqlite";
import type {
  AdminPlanFilter,
  AdminUserErrorCode,
  AdminUserItem,
  AdminUsersListResult,
} from "./admin-types";
import {
  getSubscriptionRow,
  getSubscriptionSource,
  resolveEffectiveSubscription,
  type SubscriptionRow,
} from "./billing";
import { getDb, runInTransaction } from "./db";
import { getMonthKey } from "./quota";
import { getAuthProfile, isMembershipBlocked } from "./users";

export type {
  AdminPlanFilter,
  AdminSubscriptionMutationResponse,
  AdminUserErrorCode,
  AdminUserItem,
  AdminUsersListResult,
} from "./admin-types";

export const DEFAULT_ADMIN_USERS_PAGE = 1;
export const DEFAULT_ADMIN_USERS_PAGE_SIZE = 50;
export const MAX_ADMIN_USERS_PAGE_SIZE = 100;

export class AdminUserError extends Error {
  constructor(
    public readonly status: 400 | 404 | 409,
    public readonly code: AdminUserErrorCode,
    message: string
  ) {
    super(message);
    this.name = "AdminUserError";
  }
}

export function hasActivePolarSubscription(
  row: SubscriptionRow | null | undefined,
  now: Date = new Date()
): boolean {
  if (!row || getSubscriptionSource(row) !== "polar") {
    return false;
  }
  if (row.status === "active" || row.status === "trialing") {
    return true;
  }
  return resolveEffectiveSubscription(row, now).isPro;
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_TZ_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function parseManualProExpiresAt(
  raw: unknown,
  now: Date = new Date()
): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    throw new AdminUserError(
      400,
      "INVALID_EXPIRES_AT",
      "만료일은 ISO 날짜 문자열이어야 합니다."
    );
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let normalizedIso: string;

  const dateOnlyMatch = DATE_ONLY_RE.exec(trimmed);
  if (dateOnlyMatch) {
    const [, yStr, mStr, dStr] = dateOnlyMatch;
    const year = Number(yStr);
    const month = Number(mStr);
    const day = Number(dStr);
    if (!isValidCalendarDate(year, month, day)) {
      throw new AdminUserError(
        400,
        "INVALID_EXPIRES_AT",
        "유효하지 않은 날짜입니다."
      );
    }
    normalizedIso = `${yStr}-${mStr}-${dStr}T23:59:59.999Z`;
  } else {
    const dtMatch = ISO_DATETIME_TZ_RE.exec(trimmed);
    if (!dtMatch) {
      throw new AdminUserError(
        400,
        "INVALID_EXPIRES_AT",
        "올바른 ISO 8601 날짜 형식이 아닙니다."
      );
    }
    const [
      ,
      yStr,
      mStr,
      dStr,
      hourStr,
      minStr,
      secStr,
      ,
      tzRaw,
      ,
      tzHourStr,
      tzMinStr,
    ] = dtMatch;

    const year = Number(yStr);
    const month = Number(mStr);
    const day = Number(dStr);
    const hour = Number(hourStr);
    const min = Number(minStr);
    const sec = secStr ? Number(secStr) : 0;

    if (
      !isValidCalendarDate(year, month, day) ||
      hour > 23 ||
      min > 59 ||
      sec > 59
    ) {
      throw new AdminUserError(
        400,
        "INVALID_EXPIRES_AT",
        "유효하지 않은 날짜 또는 시각입니다."
      );
    }

    if (tzRaw !== "Z") {
      const tzHour = Number(tzHourStr);
      const tzMin = Number(tzMinStr);
      if (tzHour > 23 || tzMin > 59) {
        throw new AdminUserError(
          400,
          "INVALID_EXPIRES_AT",
          "유효하지 않은 시간대 오프셋입니다."
        );
      }
    }

    const parsedMs = Date.parse(trimmed);
    if (!Number.isFinite(parsedMs)) {
      throw new AdminUserError(
        400,
        "INVALID_EXPIRES_AT",
        "올바른 ISO 8601 날짜 형식이 아닙니다."
      );
    }
    normalizedIso = new Date(parsedMs).toISOString();
  }

  const finalMs = Date.parse(normalizedIso);
  if (!Number.isFinite(finalMs) || finalMs <= now.getTime()) {
    throw new AdminUserError(
      400,
      "INVALID_EXPIRES_AT",
      "만료일은 현재 시각 이후여야 합니다."
    );
  }

  return normalizedIso;
}

interface JoinedAdminUserRow {
  auth_user_id: string;
  email: string | null;
  name: string | null;
  created_at: string;
  sub_auth_user_id: string | null;
  polar_customer_id: string | null;
  polar_subscription_id: string | null;
  plan: string | null;
  status: string | null;
  current_period_end: string | null;
  grace_until: string | null;
  last_event_at: string | null;
  sub_updated_at: string | null;
  monthly_verify_count: number | null;
}

const ADMIN_USER_SELECT_FROM = `
  SELECT
    ap.auth_user_id,
    ap.email,
    ap.name,
    ap.created_at,
    s.auth_user_id AS sub_auth_user_id,
    s.polar_customer_id,
    s.polar_subscription_id,
    s.plan,
    s.status,
    s.current_period_end,
    s.grace_until,
    s.last_event_at,
    s.updated_at AS sub_updated_at,
    COALESCE(vu.count, 0) AS monthly_verify_count
  FROM auth_profile ap
  LEFT JOIN subscription s ON s.auth_user_id = ap.auth_user_id
  LEFT JOIN verify_usage vu ON vu.auth_user_id = ap.auth_user_id AND vu.month_key = ?
`;

function mapJoinedRowToAdminUser(
  row: JoinedAdminUserRow,
  now: Date
): AdminUserItem {
  const subRow: SubscriptionRow | null =
    row.sub_auth_user_id !== null && row.plan !== null && row.status !== null
      ? {
          auth_user_id: row.sub_auth_user_id,
          polar_customer_id: row.polar_customer_id,
          polar_subscription_id: row.polar_subscription_id,
          plan: row.plan,
          status: row.status,
          current_period_end: row.current_period_end,
          grace_until: row.grace_until,
          last_event_at: row.last_event_at,
          updated_at: row.sub_updated_at ?? undefined,
        }
      : null;

  const effective = resolveEffectiveSubscription(subRow, now);
  const source = getSubscriptionSource(subRow);

  return {
    authUserId: row.auth_user_id,
    email: row.email ?? null,
    name: row.name ?? null,
    effectivePlan: effective.plan,
    status: effective.status,
    source,
    currentPeriodEnd: effective.currentPeriodEnd,
    graceUntil: effective.graceUntil,
    monthlyVerifyCount: Number(row.monthly_verify_count ?? 0),
    createdAt: row.created_at,
  };
}

export function getAdminUserById(
  authUserId: string,
  options: { now?: Date; database?: DatabaseSync } = {}
): AdminUserItem | null {
  const now = options.now ?? new Date();
  const database = options.database ?? getDb();
  const monthKey = getMonthKey(now);

  const row = database
    .prepare(`${ADMIN_USER_SELECT_FROM} WHERE ap.auth_user_id = ?`)
    .get(monthKey, authUserId) as JoinedAdminUserRow | undefined;

  return row ? mapJoinedRowToAdminUser(row, now) : null;
}

export interface ListAdminUsersOptions {
  q?: string;
  plan?: AdminPlanFilter;
  page?: number;
  pageSize?: number;
  now?: Date;
  database?: DatabaseSync;
}

export function listAdminUsers(
  options: ListAdminUsersOptions = {}
): AdminUsersListResult {
  const now = options.now ?? new Date();
  const database = options.database ?? getDb();
  const monthKey = getMonthKey(now);
  const plan: AdminPlanFilter = options.plan ?? "all";

  const rawPage = options.page ?? DEFAULT_ADMIN_USERS_PAGE;
  const page = Number.isFinite(rawPage)
    ? Math.max(1, Math.floor(rawPage))
    : DEFAULT_ADMIN_USERS_PAGE;

  const rawPageSize = options.pageSize ?? DEFAULT_ADMIN_USERS_PAGE_SIZE;
  const pageSize = Number.isFinite(rawPageSize)
    ? Math.min(MAX_ADMIN_USERS_PAGE_SIZE, Math.max(1, Math.floor(rawPageSize)))
    : DEFAULT_ADMIN_USERS_PAGE_SIZE;

  const offset = (page - 1) * pageSize;

  const whereClauses: string[] = [];
  const filterParams: Array<string | number> = [];

  const trimmedQ = options.q?.trim() ?? "";
  if (trimmedQ.length > 0) {
    const escaped = trimmedQ.replace(/[\\%_]/g, "\\$&").toLowerCase();
    const pattern = `%${escaped}%`;
    whereClauses.push(
      "(LOWER(COALESCE(ap.email, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(ap.name, '')) LIKE ? ESCAPE '\\' OR LOWER(ap.auth_user_id) LIKE ? ESCAPE '\\')"
    );
    filterParams.push(pattern, pattern, pattern);
  }

  if (plan === "pro") {
    whereClauses.push("s.plan = 'pro'");
  }

  const whereSql =
    whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
  const orderSql = "ORDER BY ap.created_at DESC, ap.auth_user_id ASC";

  if (plan === "all") {
    const countRow = database
      .prepare(`SELECT COUNT(*) AS total FROM auth_profile ap ${whereSql}`)
      .get(...filterParams) as { total: number } | undefined;
    const total = Number(countRow?.total ?? 0);

    const rows = database
      .prepare(
        `${ADMIN_USER_SELECT_FROM} ${whereSql} ${orderSql} LIMIT ? OFFSET ?`
      )
      .all(monthKey, ...filterParams, pageSize, offset) as unknown as JoinedAdminUserRow[];

    const users = rows.map((row) => mapJoinedRowToAdminUser(row, now));
    const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
    return { users, total, page, pageSize, totalPages, monthKey };
  }

  const rows = database
    .prepare(`${ADMIN_USER_SELECT_FROM} ${whereSql} ${orderSql}`)
    .all(monthKey, ...filterParams) as unknown as JoinedAdminUserRow[];

  const mapped = rows.map((row) => mapJoinedRowToAdminUser(row, now));
  const filtered =
    plan === "pro"
      ? mapped.filter((item) => item.effectivePlan !== "free")
      : mapped.filter((item) => item.effectivePlan === "free");

  const total = filtered.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const users = filtered.slice(offset, offset + pageSize);

  return { users, total, page, pageSize, totalPages, monthKey };
}

export function grantManualPro(
  authUserId: string,
  expiresAt: string | null,
  options: { now?: Date; database?: DatabaseSync } = {}
): AdminUserItem {
  const trimmedId = authUserId.trim();
  if (!trimmedId) {
    throw new AdminUserError(
      400,
      "INVALID_USER_ID",
      "유효하지 않은 사용자 ID입니다."
    );
  }

  const now = options.now ?? new Date();
  const database = options.database ?? getDb();
  const normalizedExpiresAt = parseManualProExpiresAt(expiresAt, now);

  return runInTransaction((db) => {
    const profile = getAuthProfile(trimmedId, db);
    if (!profile) {
      throw new AdminUserError(404, "USER_NOT_FOUND", "유저를 찾을 수 없습니다.");
    }

    if (isMembershipBlocked(trimmedId, db)) {
      throw new AdminUserError(
        409,
        "USER_BLOCKED",
        "탈퇴 처리 중인 유저의 구독은 변경할 수 없습니다."
      );
    }

    const existing = getSubscriptionRow(trimmedId, db);
    if (hasActivePolarSubscription(existing, now)) {
      throw new AdminUserError(
        409,
        "POLAR_SUBSCRIPTION_ACTIVE",
        "활성 Polar 유료 구독이 있는 유저에게 수동 Pro를 부여할 수 없습니다."
      );
    }

    db.prepare(
      `INSERT INTO subscription (
         auth_user_id, polar_subscription_id, plan, status,
         current_period_end, grace_until, last_event_at, updated_at
       ) VALUES (?, NULL, 'pro', 'active', ?, NULL, NULL, datetime('now'))
       ON CONFLICT(auth_user_id) DO UPDATE SET
         polar_subscription_id = NULL,
         plan = 'pro',
         status = 'active',
         current_period_end = excluded.current_period_end,
         grace_until = NULL,
         last_event_at = NULL,
         updated_at = datetime('now')`
    ).run(trimmedId, normalizedExpiresAt);

    return getAdminUserById(trimmedId, { now, database: db })!;
  }, database);
}

export function revokeManualPro(
  authUserId: string,
  options: { now?: Date; database?: DatabaseSync } = {}
): AdminUserItem {
  const trimmedId = authUserId.trim();
  if (!trimmedId) {
    throw new AdminUserError(
      400,
      "INVALID_USER_ID",
      "유효하지 않은 사용자 ID입니다."
    );
  }

  const now = options.now ?? new Date();
  const database = options.database ?? getDb();

  return runInTransaction((db) => {
    const profile = getAuthProfile(trimmedId, db);
    if (!profile) {
      throw new AdminUserError(404, "USER_NOT_FOUND", "유저를 찾을 수 없습니다.");
    }

    if (isMembershipBlocked(trimmedId, db)) {
      throw new AdminUserError(
        409,
        "USER_BLOCKED",
        "탈퇴 처리 중인 유저의 구독은 변경할 수 없습니다."
      );
    }

    const existing = getSubscriptionRow(trimmedId, db);
    if (hasActivePolarSubscription(existing, now)) {
      throw new AdminUserError(
        409,
        "POLAR_SUBSCRIPTION_ACTIVE",
        "활성 Polar 유료 구독은 수동으로 해제할 수 없습니다. Polar에서 관리해주세요."
      );
    }

    if (existing) {
      db.prepare(
        `UPDATE subscription
         SET plan = 'free',
             status = 'free',
             polar_subscription_id = NULL,
             current_period_end = NULL,
             grace_until = NULL,
             last_event_at = NULL,
             updated_at = datetime('now')
         WHERE auth_user_id = ?`
      ).run(trimmedId);
    }

    return getAdminUserById(trimmedId, { now, database: db })!;
  }, database);
}
