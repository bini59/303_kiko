import type { EffectivePlan, SubscriptionSource } from "./billing-types";

export type AdminPlanFilter = "all" | "pro" | "free";

export type AdminUserErrorCode =
  | "INVALID_USER_ID"
  | "INVALID_EXPIRES_AT"
  | "USER_NOT_FOUND"
  | "USER_BLOCKED"
  | "POLAR_SUBSCRIPTION_ACTIVE";

export interface AdminUserItem {
  authUserId: string;
  email: string | null;
  name: string | null;
  effectivePlan: EffectivePlan;
  status: string;
  source: SubscriptionSource;
  currentPeriodEnd: string | null;
  graceUntil: string | null;
  monthlyVerifyCount: number;
  createdAt: string;
}

export interface AdminUsersListResult {
  users: AdminUserItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  monthKey: string;
}

export interface AdminSubscriptionMutationResponse {
  user: AdminUserItem;
}
