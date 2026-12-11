"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  LogOut,
  RefreshCw,
  ShieldAlert,
  User,
  X,
} from "lucide-react";
import {
  formatUtcDate,
  isSafeHttpUrl,
  readCookie,
  type AccountMeResponse,
  type BillingStatusResponse,
  type MembershipResponse,
} from "@/lib/billing-types";
import { SUPPORT_EMAIL } from "@/lib/site";
import { trackEvent } from "@/lib/analytics";
import { GracePeriodBanner } from "./GracePeriodBanner";
import { KIKO_AUTH_REFRESH_EVENT } from "./Header";
import { WithdrawConfirmDialog } from "./WithdrawConfirmDialog";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";

export interface AccountClientProps {
  initialCheckoutSuccess?: boolean;
  checkoutPollIntervalMs?: number;
  checkoutMaxPolls?: number;
}

type PageStatus =
  | { kind: "loading" }
  | { kind: "unconfigured" }
  | { kind: "unauthenticated" }
  | { kind: "blocked"; membership: MembershipResponse | null; error: string | null }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      me: AccountMeResponse;
      billing: BillingStatusResponse;
      membership: MembershipResponse | null;
      membershipError: string | null;
    };

type CheckoutSyncState = "idle" | "polling" | "confirmed" | "delayed";

const PRIMARY_LINK_CLASS =
  "inline-flex items-center justify-center min-h-12 rounded-2xl bg-foreground px-5 py-3 text-[15px] font-semibold text-white transition-colors duration-100 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40";

const SECONDARY_LINK_CLASS =
  "inline-flex items-center justify-center min-h-12 rounded-2xl border border-line bg-card px-5 py-3 text-[15px] font-semibold text-foreground transition-colors duration-100 hover:bg-chip focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40";

function getPlanBadge(billing: BillingStatusResponse): {
  label: string;
  className: string;
} {
  if (billing.effectivePlan === "pro_grace") {
    return {
      label: "Pro (유예 기간)",
      className: "bg-amber-50 text-amber-900 border border-amber-300",
    };
  }
  if (billing.effectivePlan === "pro" && billing.source === "manual") {
    return {
      label: "Pro (수동 부여)",
      className: "bg-accent/10 text-accent border border-accent/30",
    };
  }
  if (billing.effectivePlan === "pro") {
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

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const data = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (data && typeof data.error === "string" && data.error.trim().length > 0) {
    return data.error;
  }
  return fallback;
}

export function AccountClient({
  initialCheckoutSuccess = false,
  checkoutPollIntervalMs = 2000,
  checkoutMaxPolls = 5,
}: AccountClientProps) {
  const router = useRouter();
  const [pageState, setPageState] = useState<PageStatus>({ kind: "loading" });

  // Checkout success polling / banner state
  const [checkoutBannerDismissed, setCheckoutBannerDismissed] = useState(false);
  const [checkoutSyncState, setCheckoutSyncState] = useState<CheckoutSyncState>(
    initialCheckoutSuccess ? "polling" : "idle"
  );
  const [manualRefreshing, setManualRefreshing] = useState(false);

  // Logout & membership actions
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawSubmitting, setWithdrawSubmitting] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [blockedConsent, setBlockedConsent] = useState(false);
  const [blockedSubmitting, setBlockedSubmitting] = useState(false);
  const [blockedActionError, setBlockedActionError] = useState<string | null>(null);
  const [membershipRetrying, setMembershipRetrying] = useState(false);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const checkoutSuccessTrackedRef = useRef(false);

  useEffect(() => {
    if (!initialCheckoutSuccess || checkoutSuccessTrackedRef.current) {
      return;
    }
    checkoutSuccessTrackedRef.current = true;
    trackEvent("checkout_success");
  }, [initialCheckoutSuccess]);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadAccount = useCallback(async () => {
    setPageState({ kind: "loading" });
    try {
      const [meRes, billingRes, membershipRes] = await Promise.all([
        fetch("/api/me", { cache: "no-store" }),
        fetch("/api/billing/status", { cache: "no-store" }),
        fetch("/api/membership", { cache: "no-store" }),
      ]);

      if (!mountedRef.current) return;

      if (meRes.status === 503) {
        const message = await readErrorMessage(meRes, "");
        if (!mountedRef.current) return;
        if (message === "auth not configured") {
          setPageState({ kind: "unconfigured" });
        } else {
          setPageState({
            kind: "error",
            message: message || "인증 서버와 통신할 수 없습니다.",
          });
        }
        return;
      }

      if (meRes.status === 401 || billingRes.status === 401) {
        setPageState({ kind: "unauthenticated" });
        return;
      }

      if (meRes.status === 403 || billingRes.status === 403) {
        let membership: MembershipResponse | null = null;
        let membershipError: string | null = null;
        if (membershipRes.ok) {
          const parsed = (await membershipRes.json().catch(() => null)) as MembershipResponse | null;
          if (parsed && typeof parsed === "object" && typeof parsed.state === "string") {
            membership = parsed;
          } else {
            membershipError = "멤버십 응답 형식이 올바르지 않습니다.";
          }
        } else {
          membershipError = await readErrorMessage(
            membershipRes,
            "멤버십 상태를 불러오지 못했습니다."
          );
        }
        if (!mountedRef.current) return;
        setBlockedConsent(false);
        setBlockedActionError(null);
        setPageState({ kind: "blocked", membership, error: membershipError });
        return;
      }

      if (!meRes.ok) {
        const message = await readErrorMessage(meRes, "계정 정보를 불러오지 못했습니다.");
        if (!mountedRef.current) return;
        setPageState({ kind: "error", message });
        return;
      }

      if (!billingRes.ok) {
        const message = await readErrorMessage(
          billingRes,
          "구독 상태를 불러오지 못했습니다."
        );
        if (!mountedRef.current) return;
        setPageState({ kind: "error", message });
        return;
      }

      const me = (await meRes.json()) as AccountMeResponse;
      const billing = (await billingRes.json()) as BillingStatusResponse;
      let membership: MembershipResponse | null = null;
      let membershipError: string | null = null;
      if (membershipRes.ok) {
        const parsed = (await membershipRes.json().catch(() => null)) as MembershipResponse | null;
        if (parsed && typeof parsed === "object" && typeof parsed.state === "string") {
          membership = parsed;
        } else {
          membershipError = "멤버십 응답 형식이 올바르지 않습니다.";
        }
      } else {
        membershipError = await readErrorMessage(
          membershipRes,
          "멤버십 상태를 불러오지 못했습니다."
        );
      }

      if (!mountedRef.current) return;
      if (initialCheckoutSuccess) {
        setCheckoutSyncState(billing.effectivePlan === "pro" ? "confirmed" : "polling");
      }
      setPageState({
        kind: "ready",
        me,
        billing,
        membership,
        membershipError,
      });
    } catch {
      if (!mountedRef.current) return;
      setPageState({
        kind: "error",
        message: "계정 정보를 불러오는 중 네트워크 오류가 발생했습니다.",
      });
    }
  }, [initialCheckoutSuccess]);

  useEffect(() => {
    mountedRef.current = true;
    loadAccount();
    return () => {
      mountedRef.current = false;
      clearPollTimer();
    };
  }, [loadAccount, clearPollTimer]);

  const refreshBillingStatus = useCallback(async (): Promise<BillingStatusResponse | null> => {
    try {
      const res = await fetch("/api/billing/status", { cache: "no-store" });
      if (!res.ok) return null;
      const nextBilling = (await res.json().catch(() => null)) as BillingStatusResponse | null;
      if (!nextBilling || !mountedRef.current) return null;
      setPageState((prev) =>
        prev.kind === "ready" ? { ...prev, billing: nextBilling } : prev
      );
      if (nextBilling.effectivePlan === "pro") {
        setCheckoutSyncState("confirmed");
        window.dispatchEvent(new Event(KIKO_AUTH_REFRESH_EVENT));
      }
      return nextBilling;
    } catch {
      return null;
    }
  }, []);

  const readyPlan = pageState.kind === "ready" ? pageState.billing.effectivePlan : null;

  // Poll /api/billing/status after ?checkout=success until webhook reflects Pro or retries exhaust
  useEffect(() => {
    if (
      !initialCheckoutSuccess ||
      checkoutBannerDismissed ||
      pageState.kind !== "ready" ||
      readyPlan === "pro" ||
      checkoutSyncState !== "polling"
    ) {
      return;
    }

    if (checkoutMaxPolls <= 0) {
      setCheckoutSyncState("delayed");
      return;
    }

    let cancelled = false;
    let attempt = 0;

    const scheduleNext = () => {
      if (cancelled) return;
      pollTimerRef.current = setTimeout(async () => {
        if (cancelled) return;
        attempt += 1;
        const nextBilling = await refreshBillingStatus();
        if (cancelled) return;
        if (nextBilling?.effectivePlan === "pro") {
          return;
        }
        if (attempt >= checkoutMaxPolls) {
          setCheckoutSyncState("delayed");
          return;
        }
        scheduleNext();
      }, checkoutPollIntervalMs);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      clearPollTimer();
    };
  }, [
    initialCheckoutSuccess,
    checkoutBannerDismissed,
    pageState.kind,
    readyPlan,
    checkoutSyncState,
    checkoutPollIntervalMs,
    checkoutMaxPolls,
    refreshBillingStatus,
    clearPollTimer,
  ]);

  const handleManualBillingRefresh = async () => {
    setManualRefreshing(true);
    try {
      await refreshBillingStatus();
    } finally {
      if (mountedRef.current) {
        setManualRefreshing(false);
      }
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      const res = await fetch("/api/logout", { method: "POST" });
      if (!res.ok) {
        const msg = await readErrorMessage(res, "로그아웃에 실패했습니다.");
        setLogoutError(msg);
        return;
      }
      window.dispatchEvent(new Event(KIKO_AUTH_REFRESH_EVENT));
      router.push("/");
      router.refresh();
    } catch {
      setLogoutError("로그아웃 요청 중 오류가 발생했습니다.");
    } finally {
      if (mountedRef.current) {
        setLoggingOut(false);
      }
    }
  };

  const refreshMembershipOnly = async (): Promise<MembershipResponse | null> => {
    try {
      const res = await fetch("/api/membership", { cache: "no-store" });
      if (!res.ok) {
        const msg = await readErrorMessage(res, "멤버십 상태를 불러오지 못했습니다.");
        if (mountedRef.current) {
          setPageState((prev) =>
            prev.kind === "ready"
              ? { ...prev, membershipError: msg }
              : prev.kind === "blocked"
                ? { ...prev, error: msg }
                : prev
          );
        }
        return null;
      }
      const nextMembership = (await res.json()) as MembershipResponse;
      if (mountedRef.current) {
        setPageState((prev) =>
          prev.kind === "ready"
            ? { ...prev, membership: nextMembership, membershipError: null }
            : prev.kind === "blocked"
              ? { ...prev, membership: nextMembership, error: null }
              : prev
        );
      }
      return nextMembership;
    } catch {
      return null;
    }
  };

  const handleRetryMembership = async () => {
    setMembershipRetrying(true);
    try {
      await refreshMembershipOnly();
    } finally {
      if (mountedRef.current) {
        setMembershipRetrying(false);
      }
    }
  };

  const handleConfirmWithdraw = async () => {
    if (pageState.kind !== "ready" || !pageState.membership) return;
    const version = pageState.membership.version;

    setWithdrawSubmitting(true);
    setWithdrawError(null);
    try {
      const csrf = readCookie("csrf") ?? "";
      const res = await fetch("/api/membership", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": csrf,
        },
        body: JSON.stringify({
          action: "withdraw",
          version,
          consent: true,
        }),
      });

      if (!res.ok) {
        const msg = await readErrorMessage(res, "탈퇴 처리에 실패했습니다.");
        setWithdrawError(msg);
        await refreshMembershipOnly();
        return;
      }

      setWithdrawOpen(false);
      window.dispatchEvent(new Event(KIKO_AUTH_REFRESH_EVENT));

      let nextMembership: MembershipResponse | null = null;
      try {
        const membershipRes = await fetch("/api/membership", { cache: "no-store" });
        if (membershipRes.ok) {
          nextMembership = (await membershipRes.json().catch(() => null)) as MembershipResponse | null;
        }
      } catch {
        // Fallback to local withdrawn state below.
      }

      if (!mountedRef.current) return;
      setBlockedConsent(false);
      setBlockedActionError(null);
      setPageState({
        kind: "blocked",
        membership: nextMembership ?? {
          ...pageState.membership,
          state: "withdrawn",
          cleanupPending: false,
        },
        error: null,
      });
    } catch {
      setWithdrawError("탈퇴 요청 중 네트워크 오류가 발생했습니다.");
    } finally {
      if (mountedRef.current) {
        setWithdrawSubmitting(false);
      }
    }
  };

  const handleBlockedMembershipAction = async (action: "cleanup" | "rejoin") => {
    if (pageState.kind !== "blocked" || !pageState.membership) return;
    setBlockedSubmitting(true);
    setBlockedActionError(null);
    try {
      const csrf = readCookie("csrf") ?? "";
      const res = await fetch("/api/membership", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": csrf,
        },
        body: JSON.stringify({
          action,
          version: pageState.membership.version,
          consent: true,
        }),
      });

      if (!res.ok) {
        const msg = await readErrorMessage(res, "요청을 처리하지 못했습니다.");
        setBlockedActionError(msg);
        await refreshMembershipOnly();
        return;
      }

      window.dispatchEvent(new Event(KIKO_AUTH_REFRESH_EVENT));
      if (action === "rejoin") {
        await loadAccount();
      } else {
        await refreshMembershipOnly();
        setBlockedConsent(false);
      }
    } catch {
      setBlockedActionError("요청 중 네트워크 오류가 발생했습니다.");
    } finally {
      if (mountedRef.current) {
        setBlockedSubmitting(false);
      }
    }
  };

  return (
    <main className="px-5 py-10">
      <div className="max-w-[720px] mx-auto space-y-6">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 font-body text-sm text-muted hover:text-foreground transition-colors duration-100"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span>홈으로</span>
        </Link>

        <header className="space-y-1">
          <h1 className="font-heading text-[22px] md:text-[26px] font-extrabold -tracking-[0.02em] text-foreground">
            계정 및 구독
          </h1>
          <p className="font-body text-[14.5px] text-muted">
            계정 정보, 이번 달 번역 검증 사용량 및 Pro 구독을 관리합니다.
          </p>
        </header>

        {pageState.kind === "loading" && (
          <Card className="space-y-4" aria-busy="true">
            <p className="font-body text-[15px] text-muted">
              계정 정보를 불러오는 중입니다…
            </p>
            <div className="h-3 w-2/3 rounded-full bg-chip animate-pulse" />
            <div className="h-3 w-1/2 rounded-full bg-chip animate-pulse" />
          </Card>
        )}

        {pageState.kind === "unconfigured" && (
          <Card className="space-y-3">
            <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
              로그인 기능이 설정되지 않았습니다
            </h2>
            <p className="font-body text-[14.5px] text-muted leading-[1.6]">
              현재 서버에 321 SSO 인증이 연결되어 있지 않아 계정 관리 페이지를 이용할 수 없습니다.
            </p>
            <div>
              <Link href="/" className={SECONDARY_LINK_CLASS}>
                홈으로 돌아가기
              </Link>
            </div>
          </Card>
        )}

        {pageState.kind === "unauthenticated" && (
          <Card className="space-y-4">
            <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
              로그인이 필요합니다
            </h2>
            <p className="font-body text-[14.5px] text-muted leading-[1.6]">
              계정 및 구독 정보를 확인하려면 로그인해 주세요.
            </p>
            <div>
              <a href="/account" className={PRIMARY_LINK_CLASS}>
                로그인하기
              </a>
            </div>
          </Card>
        )}

        {pageState.kind === "error" && (
          <Card role="alert" className="space-y-4">
            <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
              계정 정보를 불러오지 못했습니다
            </h2>
            <p className="font-body text-[14.5px] text-muted">{pageState.message}</p>
            <div>
              <Button type="button" onClick={loadAccount}>
                다시 시도
              </Button>
            </div>
          </Card>
        )}

        {pageState.kind === "blocked" && (
          <Card className="space-y-5">
            <div className="space-y-1.5">
              <h2 className="font-heading text-[17px] font-extrabold -tracking-[0.01em] text-foreground">
                {pageState.membership?.rejoinRecovery
                  ? "재가입 마무리가 필요합니다"
                  : pageState.membership?.state === "withdrawn" &&
                      pageState.membership.cleanupPending
                    ? "탈퇴 마무리가 필요합니다"
                    : pageState.membership?.state === "withdrawn"
                      ? "서비스 탈퇴가 완료되었습니다"
                      : pageState.membership?.state === "suspended"
                        ? "이용이 정지된 계정입니다"
                        : "계정 이용이 제한되었습니다"}
              </h2>
              <p className="font-body text-[14.5px] text-muted leading-[1.6]">
                {pageState.membership?.rejoinRecovery
                  ? "이전 재가입 요청의 계정 복구를 마무리하면 서비스를 다시 이용할 수 있습니다."
                  : pageState.membership?.state === "withdrawn" &&
                      pageState.membership.cleanupPending
                    ? "이전 탈퇴 과정에서 남은 구독 해지 및 데이터 삭제 정리를 완료해 주세요."
                    : pageState.membership?.state === "withdrawn"
                      ? "이 계정은 Kiko 서비스에서 탈퇴 처리되었습니다. 원하실 경우 아래에서 다시 가입할 수 있습니다."
                      : pageState.membership?.state === "suspended"
                        ? `계정 이용 정지에 대한 자세한 사항은 ${SUPPORT_EMAIL}로 문의해 주세요.`
                        : pageState.error || "현재 계정의 멤버십 상태를 확인할 수 없습니다."}
              </p>
            </div>

            {!pageState.membership && pageState.error && (
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={membershipRetrying}
                  onClick={handleRetryMembership}
                >
                  {membershipRetrying ? "확인 중…" : "멤버십 상태 다시 확인"}
                </Button>
              </div>
            )}

            {pageState.membership &&
              (pageState.membership.state === "withdrawn" ||
                pageState.membership.rejoinRecovery) && (
                <div className="space-y-3">
                  <label className="flex items-start gap-2.5 rounded-2xl border border-line bg-chip/60 p-3.5 text-[14px] text-foreground cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={blockedConsent}
                      disabled={blockedSubmitting}
                      onChange={(event) => setBlockedConsent(event.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-line accent-accent cursor-pointer"
                    />
                    <span>
                      {pageState.membership.state === "withdrawn" &&
                      pageState.membership.cleanupPending
                        ? "남은 구독 자동 해지 및 서비스 데이터 삭제 완료에 동의합니다."
                        : "Kiko 이용약관 및 개인정보처리방침에 동의하고 서비스를 다시 이용합니다."}
                    </span>
                  </label>

                  {blockedActionError && (
                    <p role="alert" className="text-[13.5px] text-red-700">
                      {blockedActionError}
                    </p>
                  )}

                  <Button
                    type="button"
                    disabled={!blockedConsent || blockedSubmitting}
                    onClick={() =>
                      handleBlockedMembershipAction(
                        pageState.membership!.state === "withdrawn" &&
                          pageState.membership!.cleanupPending
                          ? "cleanup"
                          : "rejoin"
                      )
                    }
                  >
                    {blockedSubmitting
                      ? "처리 중…"
                      : pageState.membership.rejoinRecovery
                        ? "계정 복구 완료"
                        : pageState.membership.state === "withdrawn" &&
                            pageState.membership.cleanupPending
                          ? "남은 데이터 정리 및 구독 해지"
                          : "다시 이용하기 (재가입)"}
                  </Button>
                </div>
              )}

            {logoutError && (
              <p role="alert" className="text-[13.5px] text-red-700">
                {logoutError}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-line">
              <Button
                type="button"
                variant="secondary"
                disabled={loggingOut}
                onClick={handleLogout}
                className="inline-flex items-center gap-2"
              >
                <LogOut size={16} aria-hidden="true" />
                <span>{loggingOut ? "로그아웃 중…" : "로그아웃"}</span>
              </Button>
              <Link href="/" className={SECONDARY_LINK_CLASS}>
                홈으로
              </Link>
            </div>
          </Card>
        )}

        {pageState.kind === "ready" && (
          <>
            {/* Status Banners */}
            {initialCheckoutSuccess && !checkoutBannerDismissed && (
              <div
                role="status"
                className={`rounded-[18px] border px-5 py-4 shadow-card flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                  pageState.billing.effectivePlan === "pro" ||
                  checkoutSyncState === "confirmed"
                    ? "border-emerald-300 bg-emerald-50 text-emerald-950"
                    : "border-accent/30 bg-accent/10 text-foreground"
                }`}
              >
                <div className="flex items-start gap-3">
                  <CheckCircle2
                    size={20}
                    className={
                      pageState.billing.effectivePlan === "pro" ||
                      checkoutSyncState === "confirmed"
                        ? "text-emerald-700 shrink-0 mt-0.5"
                        : "text-accent shrink-0 mt-0.5"
                    }
                    aria-hidden="true"
                  />
                  <div className="space-y-1 text-[14px]">
                    {pageState.billing.effectivePlan === "pro" ||
                    checkoutSyncState === "confirmed" ? (
                      <>
                        <p className="font-heading font-bold">
                          결제가 완료되었습니다!
                        </p>
                        <p className="font-body leading-[1.55]">
                          Pro 플랜이 활성화되어 무제한 번역 검증을 이용할 수 있습니다.
                        </p>
                      </>
                    ) : checkoutSyncState === "polling" ? (
                      <>
                        <p className="font-heading font-bold">
                          결제가 완료되었습니다. 구독 상태를 반영하는 중입니다…
                        </p>
                        <p className="font-body text-muted leading-[1.55]">
                          결제 확인 웹훅 처리에 몇 초 정도 걸릴 수 있습니다.
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="font-heading font-bold">
                          결제가 접수되었지만 반영이 지연되고 있습니다.
                        </p>
                        <p className="font-body text-muted leading-[1.55]">
                          잠시 후 다시 확인하거나 상태 새로고침 버튼을 눌러 주세요.
                        </p>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {pageState.billing.effectivePlan !== "pro" &&
                    checkoutSyncState !== "confirmed" && (
                      <button
                        type="button"
                        disabled={manualRefreshing}
                        onClick={handleManualBillingRefresh}
                        className="inline-flex items-center gap-1.5 min-h-9 rounded-xl border border-line bg-card px-3.5 py-1.5 text-[13px] font-semibold text-foreground hover:bg-chip disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw size={14} aria-hidden="true" />
                        <span>{manualRefreshing ? "확인 중…" : "상태 새로고침"}</span>
                      </button>
                    )}
                  <button
                    type="button"
                    aria-label="결제 완료 안내 닫기"
                    onClick={() => setCheckoutBannerDismissed(true)}
                    className="rounded-lg p-1.5 text-muted hover:bg-card/60 hover:text-foreground cursor-pointer"
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {pageState.billing.effectivePlan === "pro_grace" && (
              <GracePeriodBanner
                graceUntil={
                  pageState.billing.graceUntil ?? pageState.billing.expiresAt
                }
                message={
                  pageState.billing.source === "manual"
                    ? `${
                        formatUtcDate(
                          pageState.billing.graceUntil ??
                            pageState.billing.expiresAt
                        ) ?? "유예 기간"
                      }${
                        formatUtcDate(
                          pageState.billing.graceUntil ??
                            pageState.billing.expiresAt
                        )
                          ? " (UTC)"
                          : ""
                      }까지 수동 부여된 Pro 유예 기간이 유지됩니다. 연장 문의는 ${SUPPORT_EMAIL}로 연락해 주세요.`
                    : undefined
                }
                ctaHref={
                  pageState.billing.source === "manual" ||
                  !pageState.billing.billingConfigured
                    ? null
                    : pageState.billing.status === "revoked"
                      ? "/api/billing/checkout?interval=month"
                      : "/api/billing/portal"
                }
                ctaLabel="구독 갱신하기"
                onCtaClick={
                  pageState.billing.status === "revoked" &&
                  pageState.billing.source !== "manual" &&
                  pageState.billing.billingConfigured
                    ? () =>
                        trackEvent("checkout_click", {
                          interval: "month",
                          source: "account",
                        })
                    : undefined
                }
              />
            )}

            {/* Section 1: 계정 정보 */}
            <Card className="space-y-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <User size={18} className="text-muted" aria-hidden="true" />
                  <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
                    계정 정보
                  </h2>
                </div>
                {isSafeHttpUrl(pageState.membership?.accountUrl) && (
                  <a
                    href={pageState.membership.accountUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[13px] font-semibold text-muted hover:text-foreground transition-colors duration-100"
                  >
                    <span>321 계정 관리</span>
                    <ExternalLink size={13} aria-hidden="true" />
                  </a>
                )}
              </div>

              <dl
                data-clarity-mask="true"
                className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-2xl border border-line bg-background/60 p-4"
              >
                <div>
                  <dt className="text-[12px] font-semibold uppercase tracking-[0.04em] text-faint">
                    이름
                  </dt>
                  <dd className="mt-1 text-[15px] font-semibold text-foreground">
                    {pageState.me.name?.trim() || "이름 미설정"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] font-semibold uppercase tracking-[0.04em] text-faint">
                    이메일
                  </dt>
                  <dd className="mt-1 text-[15px] font-medium text-foreground break-all">
                    {pageState.me.email?.trim() || "이메일 정보 없음"}
                  </dd>
                </div>
              </dl>

              {logoutError && (
                <p role="alert" className="text-[13.5px] text-red-700">
                  {logoutError}
                </p>
              )}

              <div className="flex items-center justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={loggingOut}
                  onClick={handleLogout}
                  className="inline-flex items-center gap-2 min-h-11 px-4 py-2 text-[14px]"
                >
                  <LogOut size={16} aria-hidden="true" />
                  <span>{loggingOut ? "로그아웃 중…" : "로그아웃"}</span>
                </Button>
              </div>
            </Card>

            {/* Section 2: 구독 및 사용량 */}
            <Card id="pricing" className="space-y-5 scroll-mt-20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CreditCard size={18} className="text-muted" aria-hidden="true" />
                  <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
                    구독 및 사용량
                  </h2>
                </div>
                {(() => {
                  const badge = getPlanBadge(pageState.billing);
                  return (
                    <span
                      data-testid="plan-badge"
                      className={`inline-flex items-center rounded-lg px-2.5 py-1 text-[12.5px] font-bold ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  );
                })()}
              </div>

              {/* Usage section */}
              {pageState.billing.effectivePlan === "free" ? (
                (() => {
                  const used = pageState.billing.usage.used;
                  const limit = pageState.billing.usage.limit ?? 30;
                  const percent =
                    limit > 0 ? Math.min(100, Math.max(0, Math.round((used / limit) * 100))) : 0;
                  const resetDate = formatUtcDate(pageState.billing.usage.resetAt);

                  return (
                    <div className="rounded-2xl border border-line bg-background/60 p-4 space-y-2.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[14px] font-semibold text-foreground">
                          이번 달 AI 번역 검증 사용량
                        </span>
                        <span className="text-[14px] font-bold text-foreground">
                          {used} / {limit}회
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label="이번 달 AI 번역 검증 사용량"
                        aria-valuemin={0}
                        aria-valuemax={limit}
                        aria-valuenow={used}
                        className="h-2.5 w-full overflow-hidden rounded-full bg-chip"
                      >
                        <div
                          className={`h-full rounded-full transition-all duration-200 ${
                            used >= limit ? "bg-amber-600" : "bg-accent"
                          }`}
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                      {resetDate && (
                        <p className="text-[12.5px] text-faint">
                          다음 리셋일: {resetDate} (UTC)
                        </p>
                      )}
                    </div>
                  );
                })()
              ) : (
                <div className="rounded-2xl border border-line bg-background/60 p-4 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[14px] font-semibold text-foreground">
                    이번 달 AI 번역 검증 사용량
                  </span>
                  <span className="text-[14px] font-bold text-accent">
                    이번 달 {pageState.billing.usage.used}회 사용 · 무제한
                  </span>
                </div>
              )}

              {/* Plan-specific actions & dates */}
              {pageState.billing.effectivePlan === "free" && (
                <div className="space-y-3">
                  <p className="text-[14px] text-muted leading-[1.55]">
                    Pro 플랜으로 업그레이드하면 월간 횟수 제한 없이 AI 번역 검증을 이용할 수 있습니다.
                  </p>
                  {pageState.billing.billingConfigured ? (
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <a
                        href="/api/billing/checkout?interval=month"
                        onClick={() =>
                          trackEvent("checkout_click", {
                            interval: "month",
                            source: "account",
                          })
                        }
                        className={SECONDARY_LINK_CLASS}
                      >
                        월간 Pro ($5/월)
                      </a>
                      <a
                        href="/api/billing/checkout?interval=year"
                        onClick={() =>
                          trackEvent("checkout_click", {
                            interval: "year",
                            source: "account",
                          })
                        }
                        className={PRIMARY_LINK_CLASS}
                      >
                        연간 Pro ($49/년 · 약 18% 할인)
                      </a>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <Button type="button" variant="secondary" disabled>
                          월간 Pro ($5/월)
                        </Button>
                        <Button type="button" disabled>
                          연간 Pro ($49/년)
                        </Button>
                      </div>
                      <p className="text-[13px] text-faint">
                        현재 결제 기능이 설정되지 않아 업그레이드를 이용할 수 없습니다.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {pageState.billing.effectivePlan !== "free" &&
                pageState.billing.source === "polar" && (
                  <div className="space-y-4">
                    {(() => {
                      const isGrace = pageState.billing.effectivePlan === "pro_grace";
                      const isCanceled = pageState.billing.status === "canceled";
                      const targetDate = isGrace
                        ? formatUtcDate(
                            pageState.billing.graceUntil ?? pageState.billing.expiresAt
                          )
                        : formatUtcDate(
                            pageState.billing.currentPeriodEnd ??
                              pageState.billing.expiresAt
                          );
                      const dateLabel = isGrace
                        ? "유예 기간 만료 예정일"
                        : isCanceled
                          ? "구독 만료일"
                          : "다음 결제일";

                      return (
                        <div className="space-y-1 text-[14px]">
                          {targetDate && (
                            <p className="text-foreground">
                              <span className="text-muted">{dateLabel}: </span>
                              <span className="font-semibold">{targetDate} (UTC)</span>
                            </p>
                          )}
                          {isCanceled && !isGrace && (
                            <p className="text-[13px] text-muted">
                              구독 해지가 예약되어 있으며, 만료일 이후 7일 유예 기간이 제공됩니다.
                            </p>
                          )}
                        </div>
                      );
                    })()}

                    {pageState.billing.billingConfigured ? (
                      <div className="flex flex-wrap gap-2.5">
                        <a href="/api/billing/portal" className={PRIMARY_LINK_CLASS}>
                          구독 관리 (Polar 포털)
                        </a>
                        {pageState.billing.effectivePlan === "pro_grace" &&
                          pageState.billing.status === "revoked" && (
                            <>
                              <a
                                href="/api/billing/checkout?interval=month"
                                onClick={() =>
                                  trackEvent("checkout_click", {
                                    interval: "month",
                                    source: "account",
                                  })
                                }
                                className={SECONDARY_LINK_CLASS}
                              >
                                월간 Pro 다시 구독 ($5/월)
                              </a>
                              <a
                                href="/api/billing/checkout?interval=year"
                                onClick={() =>
                                  trackEvent("checkout_click", {
                                    interval: "year",
                                    source: "account",
                                  })
                                }
                                className={SECONDARY_LINK_CLASS}
                              >
                                연간 Pro 다시 구독 ($49/년)
                              </a>
                            </>
                          )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <Button type="button" disabled>
                          구독 관리 (Polar 포털)
                        </Button>
                        <p className="text-[13px] text-faint">
                          현재 결제 기능이 설정되지 않아 구독 관리 포털을 열 수 없습니다.
                        </p>
                      </div>
                    )}
                  </div>
                )}

              {pageState.billing.effectivePlan !== "free" &&
                pageState.billing.source === "manual" && (
                  <div className="space-y-2 text-[14px]">
                    {(() => {
                      const expiry = formatUtcDate(
                        pageState.billing.expiresAt ??
                          pageState.billing.currentPeriodEnd
                      );
                      return (
                        <p className="text-foreground">
                          <span className="text-muted">만료일: </span>
                          <span className="font-semibold">
                            {expiry ? `${expiry} (UTC)` : "무기한"}
                          </span>
                        </p>
                      );
                    })()}
                    <p className="text-[13.5px] text-muted leading-[1.55]">
                      관리자가 수동으로 부여한 Pro 플랜입니다. 별도의 Polar 결제가 연결되어 있지 않습니다.
                    </p>
                  </div>
                )}
            </Card>

            {/* Section 3: 서비스 탈퇴 */}
            <Card className="space-y-4">
              <div className="flex items-center gap-2">
                <ShieldAlert size={18} className="text-red-600" aria-hidden="true" />
                <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
                  서비스 탈퇴
                </h2>
              </div>

              <p className="font-body text-[14px] text-muted leading-[1.6]">
                서비스에서 탈퇴하면 활성화된 Polar 구독이 즉시 자동 해지되며, Kiko에 저장된 계정 프로필, 구독 상태 및 월간 사용량 데이터가 삭제됩니다.
              </p>

              {pageState.membershipError ? (
                <div role="alert" className="space-y-2.5">
                  <p className="text-[13.5px] text-red-700">
                    {pageState.membershipError}
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={membershipRetrying}
                    onClick={handleRetryMembership}
                  >
                    {membershipRetrying ? "확인 중…" : "멤버십 상태 다시 확인"}
                  </Button>
                </div>
              ) : (
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!pageState.membership}
                    onClick={() => {
                      setWithdrawError(null);
                      setWithdrawOpen(true);
                    }}
                    className="border-red-200 text-red-700 hover:bg-red-50 min-h-11 px-4 py-2 text-[14px]"
                  >
                    서비스 탈퇴
                  </Button>
                </div>
              )}
            </Card>

            <WithdrawConfirmDialog
              open={withdrawOpen}
              hasPolarSubscription={pageState.billing.source === "polar"}
              submitting={withdrawSubmitting}
              error={withdrawError}
              onClose={() => setWithdrawOpen(false)}
              onConfirm={handleConfirmWithdraw}
            />
          </>
        )}
      </div>
    </main>
  );
}
