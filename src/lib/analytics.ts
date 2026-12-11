import type { UsagePlan } from "@/lib/quota-types";

export type AnalyticsPlan = "trial" | "free" | "pro";
export type AnalyticsInterval = "month" | "year";
export type CheckoutSource = "pricing" | "account" | "verify_quota";
export type QuotaHitCode = "TRIAL_LIMIT_EXCEEDED" | "FREE_QUOTA_EXCEEDED";
export type AnalyticsEventParams = Record<
  string,
  string | number | boolean | undefined
>;

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

/**
 * Map internal usage plans (including pro_grace) to analytics plan buckets.
 */
export function toAnalyticsPlan(plan: UsagePlan | undefined): AnalyticsPlan {
  if (plan === "pro" || plan === "pro_grace") return "pro";
  if (plan === "free") return "free";
  return "trial";
}

/**
 * Safely send a GA4 custom event on the client; no-ops if gtag is unavailable.
 */
export function trackEvent(name: string, params?: AnalyticsEventParams): void {
  if (typeof window === "undefined") return;
  if (typeof window.gtag !== "function") return;
  if (!name.trim()) return;

  const cleanParams: Record<string, string | number | boolean> = {};
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) {
        cleanParams[key] = value;
      }
    }
  }

  try {
    if (Object.keys(cleanParams).length > 0) {
      window.gtag("event", name, cleanParams);
    } else {
      window.gtag("event", name);
    }
  } catch {
    // Analytics errors must never disrupt user flows.
  }
}
