export type UsagePlan = "trial" | "free" | "pro" | "pro_grace";

export type QuotaErrorCode = "TRIAL_LIMIT_EXCEEDED" | "FREE_QUOTA_EXCEEDED";

export interface UsageInfo {
  plan: UsagePlan;
  used: number;
  limit: number | null;
  remaining: number | null;
  resetAt: string | null;
}

export interface VerifyUsageResponse {
  usage: UsageInfo;
  authenticated: boolean;
  loginUrl: string | null;
}

const VALID_PLANS = new Set<UsagePlan>(["trial", "free", "pro", "pro_grace"]);

function isNonNegativeInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

export function isUsageInfo(value: unknown): value is UsageInfo {
  if (!value || typeof value !== "object") return false;
  const info = value as Record<string, unknown>;
  if (typeof info.plan !== "string" || !VALID_PLANS.has(info.plan as UsagePlan)) {
    return false;
  }
  if (!isNonNegativeInt(info.used)) return false;
  if (info.limit !== null && !isNonNegativeInt(info.limit)) return false;
  if (info.remaining !== null && !isNonNegativeInt(info.remaining)) return false;
  if (info.resetAt !== null && typeof info.resetAt !== "string") return false;
  return true;
}

export function isQuotaErrorCode(value: unknown): value is QuotaErrorCode {
  return value === "TRIAL_LIMIT_EXCEEDED" || value === "FREE_QUOTA_EXCEEDED";
}
