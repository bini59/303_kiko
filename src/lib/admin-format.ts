import type { AdminUserItem } from "./admin-types";
import {
  formatUtcDate,
  type EffectivePlan,
  type SubscriptionSource,
} from "./billing-types";

export const ADMIN_USERS_PAGE_SIZE = 20;

const SQLITE_UTC_DATETIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * Normalizes SQLite `datetime('now')` strings ("YYYY-MM-DD HH:MM:SS") to ISO UTC
 * so Date.parse interprets them in UTC rather than local timezone.
 */
export function normalizeSqliteOrIsoTimestamp(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (SQLITE_UTC_DATETIME_RE.test(trimmed)) {
    return `${trimmed.replace(" ", "T")}Z`;
  }
  return trimmed;
}

export function formatAdminDate(raw: string | null | undefined): string {
  const normalized = normalizeSqliteOrIsoTimestamp(raw);
  return formatUtcDate(normalized) ?? "-";
}

export function formatAdminExpiry(
  user: Pick<AdminUserItem, "effectivePlan" | "currentPeriodEnd" | "graceUntil">
): string {
  if (user.effectivePlan === "pro_grace") {
    return formatAdminDate(user.graceUntil ?? user.currentPeriodEnd);
  }
  if (user.effectivePlan === "pro") {
    if (!user.currentPeriodEnd) {
      return "무기한";
    }
    return formatAdminDate(user.currentPeriodEnd);
  }
  return "-";
}

export function getAdminPlanBadge(plan: EffectivePlan): {
  label: string;
  className: string;
} {
  if (plan === "pro_grace") {
    return {
      label: "Pro 유예",
      className: "bg-amber-50 text-amber-900 border border-amber-300",
    };
  }
  if (plan === "pro") {
    return {
      label: "Pro",
      className: "bg-accent/10 text-accent border border-accent/30",
    };
  }
  return {
    label: "Free",
    className: "bg-chip text-muted border border-line",
  };
}

export function getSubscriptionSourceLabel(source: SubscriptionSource): string {
  if (source === "polar") return "Polar";
  if (source === "manual") return "수동";
  return "-";
}

export function isActivePolarUser(
  user: Pick<AdminUserItem, "source" | "effectivePlan" | "status">
): boolean {
  if (user.source !== "polar") {
    return false;
  }
  return (
    user.effectivePlan !== "free" ||
    user.status === "active" ||
    user.status === "trialing"
  );
}

export function toUtcDateInputValue(raw: string | null | undefined): string {
  const normalized = normalizeSqliteOrIsoTimestamp(raw);
  if (!normalized) return "";
  const ts = Date.parse(normalized);
  if (!Number.isFinite(ts)) return "";
  return new Date(ts).toISOString().slice(0, 10);
}
