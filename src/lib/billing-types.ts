import type { UsageInfo } from "./quota-types";

export type EffectivePlan = "pro" | "pro_grace" | "free";
export type SubscriptionSource = "polar" | "manual" | "none";

export interface AccountMeResponse {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  isAdmin?: boolean;
}

export interface BillingStatusResponse {
  effectivePlan: EffectivePlan;
  status: string;
  source: SubscriptionSource;
  currentPeriodEnd: string | null;
  graceUntil: string | null;
  expiresAt: string | null;
  isPro: boolean;
  billingConfigured: boolean;
  usage: UsageInfo;
}

export type MembershipState = "active" | "absent" | "suspended" | "withdrawn";

export interface MembershipResponse {
  userId: string;
  clientId: string;
  state: MembershipState;
  version: number;
  cleanupId: string | null;
  cleanupPending: boolean;
  rejoinRecovery?: boolean;
  accountUrl?: string;
}

export function formatUtcDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  const date = new Date(ts);
  return `${date.getUTCFullYear()}년 ${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일`;
}

export function readCookie(name: string): string | null {
  if (typeof document === "undefined" || !document.cookie) {
    return null;
  }
  const cookies = document.cookie.split(";");
  for (const part of cookies) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    if (key !== name) continue;
    const rawValue = trimmed.slice(eqIndex + 1);
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}

export function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
