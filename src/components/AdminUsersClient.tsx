"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  ADMIN_USERS_PAGE_SIZE,
  formatAdminDate,
  formatAdminExpiry,
  getAdminPlanBadge,
  getSubscriptionSourceLabel,
} from "@/lib/admin-format";
import type {
  AdminPlanFilter,
  AdminUserItem,
  AdminUsersListResult,
} from "@/lib/admin-types";
import { KIKO_AUTH_REFRESH_EVENT } from "./Header";
import { ManualProDialog } from "./ManualProDialog";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";

export interface AdminUsersClientProps {
  initialData?: AdminUsersListResult;
  searchDebounceMs?: number;
}

const PLAN_TABS: Array<{ value: AdminPlanFilter; label: string }> = [
  { value: "all", label: "전체" },
  { value: "pro", label: "Pro" },
  { value: "free", label: "Free" },
];

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const data = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (data && typeof data.error === "string" && data.error.trim().length > 0) {
    return data.error;
  }
  return fallback;
}

export function AdminUsersClient({
  initialData,
  searchDebounceMs = 300,
}: AdminUsersClientProps) {
  const [data, setData] = useState<AdminUsersListResult | null>(
    initialData ?? null
  );
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [plan, setPlan] = useState<AdminPlanFilter>("all");
  const [page, setPage] = useState(initialData?.page ?? 1);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [selectedUser, setSelectedUser] = useState<AdminUserItem | null>(null);
  const [mutationAction, setMutationAction] = useState<"grant" | "revoke" | null>(
    null
  );
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const skipInitialFetchRef = useRef(Boolean(initialData));
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const fetchUsers = useCallback(
    async (nextQuery: string, nextPlan: AdminPlanFilter, nextPage: number) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqId = ++requestIdRef.current;

      setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams();
        params.set("plan", nextPlan);
        params.set("page", String(nextPage));
        params.set("pageSize", String(ADMIN_USERS_PAGE_SIZE));
        if (nextQuery.trim().length > 0) {
          params.set("q", nextQuery.trim());
        }

        const res = await fetch(`/api/admin/users?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });

        if (!mountedRef.current || reqId !== requestIdRef.current) return;

        if (!res.ok) {
          const message = await readErrorMessage(
            res,
            "유저 목록을 불러오지 못했습니다."
          );
          if (!mountedRef.current || reqId !== requestIdRef.current) return;
          setError(message);
          return;
        }

        const result = (await res.json()) as AdminUsersListResult;
        if (!mountedRef.current || reqId !== requestIdRef.current) return;

        if (result.totalPages === 0 && nextPage > 1) {
          setPage(1);
          return;
        }
        if (result.totalPages > 0 && nextPage > result.totalPages) {
          setPage(result.totalPages);
          return;
        }

        setData(result);
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        if (!mountedRef.current || reqId !== requestIdRef.current) return;
        setError("유저 목록을 불러오는 중 네트워크 오류가 발생했습니다.");
      } finally {
        if (mountedRef.current && reqId === requestIdRef.current) {
          setLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (skipInitialFetchRef.current) {
      skipInitialFetchRef.current = false;
      return;
    }
    void fetchUsers(appliedQuery, plan, page);
  }, [appliedQuery, plan, page, reloadNonce, fetchUsers]);

  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const trimmed = value.trim();
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      setPage(1);
      setAppliedQuery(trimmed);
    }, searchDebounceMs);
  };

  const handleSearchSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const trimmed = searchInput.trim();
    setPage(1);
    if (trimmed === appliedQuery) {
      setReloadNonce((n) => n + 1);
    } else {
      setAppliedQuery(trimmed);
    }
  };

  const handleClearSearch = () => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setSearchInput("");
    setPage(1);
    if (appliedQuery !== "") {
      setAppliedQuery("");
    }
  };

  const handlePlanChange = (nextPlan: AdminPlanFilter) => {
    if (nextPlan === plan) return;
    setPlan(nextPlan);
    setPage(1);
  };

  const handleResetFilters = () => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setSearchInput("");
    setAppliedQuery("");
    setPlan("all");
    setPage(1);
    setReloadNonce((n) => n + 1);
  };

  const openManageDialog = (user: AdminUserItem) => {
    setMutationError(null);
    setSelectedUser(user);
  };

  const closeManageDialog = () => {
    if (mutationAction !== null) return;
    setSelectedUser(null);
    setMutationError(null);
  };

  const handleGrant = async (authUserId: string, expiresAt: string | null) => {
    const target = selectedUser;
    setMutationAction("grant");
    setMutationError(null);

    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(authUserId)}/subscription`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expiresAt }),
        }
      );

      if (!mountedRef.current) return;

      if (!res.ok) {
        const msg = await readErrorMessage(
          res,
          "수동 Pro 부여에 실패했습니다."
        );
        if (!mountedRef.current) return;
        setMutationError(msg);
        return;
      }

      const displayName = target?.name || target?.email || authUserId;
      setSelectedUser(null);
      setMutationError(null);
      setStatusMessage(`${displayName}님에게 수동 Pro를 부여했습니다.`);
      window.dispatchEvent(new Event(KIKO_AUTH_REFRESH_EVENT));
      setReloadNonce((n) => n + 1);
    } catch {
      if (!mountedRef.current) return;
      setMutationError("수동 Pro 부여 중 네트워크 오류가 발생했습니다.");
    } finally {
      if (mountedRef.current) {
        setMutationAction(null);
      }
    }
  };

  const handleRevoke = async (authUserId: string) => {
    const target = selectedUser;
    setMutationAction("revoke");
    setMutationError(null);

    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(authUserId)}/subscription`,
        { method: "DELETE" }
      );

      if (!mountedRef.current) return;

      if (!res.ok) {
        const msg = await readErrorMessage(
          res,
          "수동 Pro 해제에 실패했습니다."
        );
        if (!mountedRef.current) return;
        setMutationError(msg);
        return;
      }

      const displayName = target?.name || target?.email || authUserId;
      setSelectedUser(null);
      setMutationError(null);
      setStatusMessage(`${displayName}님의 수동 Pro를 해제했습니다.`);
      window.dispatchEvent(new Event(KIKO_AUTH_REFRESH_EVENT));
      setReloadNonce((n) => n + 1);
    } catch {
      if (!mountedRef.current) return;
      setMutationError("수동 Pro 해제 중 네트워크 오류가 발생했습니다.");
    } finally {
      if (mountedRef.current) {
        setMutationAction(null);
      }
    }
  };

  const users = data?.users ?? [];
  const total = data?.total ?? 0;
  const currentPage = data?.page ?? page;
  const totalPages = data?.totalPages ?? 0;

  return (
    <main className="px-5 py-10">
      <div className="max-w-5xl mx-auto space-y-6">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 font-body text-sm text-muted hover:text-foreground transition-colors duration-100"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span>홈으로</span>
        </Link>

        <header className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h1 className="font-heading text-[22px] md:text-[26px] font-extrabold -tracking-[0.02em] text-foreground">
                유저 관리
              </h1>
              <span className="inline-flex items-center rounded-lg bg-accent/10 px-2 py-0.5 text-[11px] font-bold uppercase tracking-[0.04em] text-accent border border-accent/30">
                Admin
              </span>
            </div>
            <p className="font-body text-[14.5px] text-muted">
              가입 유저 검색, 이번 달 번역 검증 사용량 조회 및 수동 Pro를 관리합니다.
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {data && (
              <span className="inline-flex items-center rounded-xl border border-line bg-card px-3 py-1.5 text-[12.5px] font-semibold text-muted">
                {data.monthKey} 기준 · 총 {total.toLocaleString("ko-KR")}명
              </span>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex items-center gap-1.5 min-h-10 rounded-xl border border-line bg-card px-3.5 py-2 text-[13.5px] font-semibold text-foreground hover:bg-chip disabled:opacity-50 cursor-pointer transition-colors duration-100"
            >
              <RefreshCw
                size={14}
                className={loading ? "animate-spin" : ""}
                aria-hidden="true"
              />
              <span>새로고침</span>
            </button>
          </div>
        </header>

        {statusMessage && (
          <div
            role="status"
            className="rounded-[18px] border border-emerald-300 bg-emerald-50 px-5 py-3.5 text-emerald-950 shadow-card flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 text-[14px] font-medium">
              <CheckCircle2
                size={18}
                className="text-emerald-700 shrink-0"
                aria-hidden="true"
              />
              <span data-clarity-mask="true">{statusMessage}</span>
            </div>
            <button
              type="button"
              aria-label="알림 닫기"
              onClick={() => setStatusMessage(null)}
              className="rounded-lg p-1 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}

        <Card className="!p-4 sm:!p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div
              role="tablist"
              aria-label="플랜 필터"
              className="inline-flex items-center gap-1.5 rounded-2xl bg-chip p-1 self-start"
            >
              {PLAN_TABS.map((tab) => {
                const selected = plan === tab.value;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => handlePlanChange(tab.value)}
                    className={`min-h-9 rounded-xl px-4 py-1.5 text-[13.5px] font-semibold transition-colors duration-100 cursor-pointer ${
                      selected
                        ? "bg-foreground text-white"
                        : "text-muted hover:text-foreground"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <form
              onSubmit={handleSearchSubmit}
              className="flex items-center gap-2 w-full md:w-auto md:min-w-[360px]"
            >
              <div className="relative flex-1">
                <Search
                  size={16}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="유저 검색"
                  data-clarity-mask="true"
                  value={searchInput}
                  onChange={(event) => handleSearchChange(event.target.value)}
                  placeholder="이메일, 이름 또는 사용자 ID 검색"
                  className="w-full h-11 rounded-2xl border border-line bg-card pl-10 pr-9 text-[14px] text-foreground placeholder:text-faint outline-none focus:border-accent focus:ring-2 focus:ring-accent/40 transition-colors"
                />
                {searchInput.length > 0 && (
                  <button
                    type="button"
                    aria-label="검색어 지우기"
                    onClick={handleClearSearch}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-muted hover:bg-chip hover:text-foreground cursor-pointer"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
              <Button
                type="submit"
                variant="secondary"
                className="h-11 !px-4 !py-2 !text-[14px] shrink-0"
              >
                검색
              </Button>
            </form>
          </div>
        </Card>

        {error && (
          <Card role="alert" className="space-y-3">
            <h2 className="font-heading text-[16.5px] font-extrabold text-foreground">
              유저 목록을 불러오지 못했습니다
            </h2>
            <p className="font-body text-[14px] text-muted">{error}</p>
            <div>
              <Button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
              >
                다시 시도
              </Button>
            </div>
          </Card>
        )}

        <Card className="!p-0 overflow-hidden">
          {loading && !data ? (
            <div className="p-6 space-y-3" aria-busy="true">
              <p className="font-body text-[14.5px] text-muted">
                유저 목록을 불러오는 중입니다…
              </p>
              <div className="h-4 w-full rounded-full bg-chip animate-pulse" />
              <div className="h-4 w-5/6 rounded-full bg-chip animate-pulse" />
              <div className="h-4 w-4/6 rounded-full bg-chip animate-pulse" />
            </div>
          ) : users.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="font-heading text-[16px] font-bold text-foreground">
                조건에 맞는 유저가 없습니다
              </p>
              <p className="font-body text-[14px] text-muted">
                {appliedQuery || plan !== "all"
                  ? "검색어나 플랜 필터를 변경해 다시 확인해 보세요."
                  : "아직 가입한 유저가 없습니다."}
              </p>
              {(appliedQuery || plan !== "all") && (
                <div className="pt-1">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={handleResetFilters}
                    className="!px-4 !py-2 !text-[14px]"
                  >
                    필터 초기화
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-line bg-chip/50 text-[12px] font-semibold uppercase tracking-[0.03em] text-muted">
                    <th scope="col" className="px-5 py-3.5">
                      이름 / 이메일
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      플랜
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      구독 출처
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-right">
                      이번 달 검증
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      만료일
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      가입일
                    </th>
                    <th scope="col" className="px-5 py-3.5 text-right">
                      관리
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-[14px]">
                  {users.map((user) => {
                    const badge = getAdminPlanBadge(user.effectivePlan);
                    const sourceLabel = getSubscriptionSourceLabel(user.source);
                    const expiryLabel = formatAdminExpiry(user);
                    const createdLabel = formatAdminDate(user.createdAt);
                    const targetLabel =
                      user.name || user.email || user.authUserId;

                    return (
                      <tr
                        key={user.authUserId}
                        className="hover:bg-chip/35 transition-colors duration-100"
                      >
                        <td data-clarity-mask="true" className="px-5 py-4 align-middle">
                          <div className="space-y-0.5 min-w-[180px]">
                            <p className="font-heading font-bold text-foreground">
                              {user.name || "(이름 없음)"}
                            </p>
                            <p className="font-body text-[13px] text-muted">
                              {user.email || "-"}
                            </p>
                            <p className="font-mono text-[11.5px] text-faint">
                              {user.authUserId}
                            </p>
                          </div>
                        </td>
                        <td className="px-4 py-4 align-middle whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded-lg px-2.5 py-1 text-[12px] font-semibold ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="px-4 py-4 align-middle whitespace-nowrap text-foreground font-medium">
                          {sourceLabel}
                        </td>
                        <td className="px-4 py-4 align-middle whitespace-nowrap text-right font-semibold text-foreground tabular-nums">
                          {user.monthlyVerifyCount.toLocaleString("ko-KR")}회
                        </td>
                        <td className="px-4 py-4 align-middle whitespace-nowrap text-muted">
                          {expiryLabel}
                        </td>
                        <td className="px-4 py-4 align-middle whitespace-nowrap text-muted">
                          {createdLabel}
                        </td>
                        <td className="px-5 py-4 align-middle whitespace-nowrap text-right">
                          <button
                            type="button"
                            aria-label={`${targetLabel} 수동 Pro 관리`}
                            onClick={() => openManageDialog(user)}
                            className="inline-flex items-center justify-center min-h-9 rounded-xl border border-line bg-card px-3.5 py-1.5 text-[13px] font-semibold text-foreground hover:bg-chip transition-colors duration-100 cursor-pointer"
                          >
                            관리
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {data && (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-line px-5 py-3.5 bg-card">
              <p className="font-body text-[13px] text-muted">
                총 {total.toLocaleString("ko-KR")}명 · {currentPage} /{" "}
                {Math.max(1, totalPages)} 페이지
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={loading || currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 min-h-9 rounded-xl border border-line bg-card px-3 py-1.5 text-[13px] font-semibold text-foreground hover:bg-chip disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronLeft size={15} aria-hidden="true" />
                  <span>이전</span>
                </button>
                <button
                  type="button"
                  disabled={
                    loading || totalPages === 0 || currentPage >= totalPages
                  }
                  onClick={() => setPage((p) => p + 1)}
                  className="inline-flex items-center gap-1 min-h-9 rounded-xl border border-line bg-card px-3 py-1.5 text-[13px] font-semibold text-foreground hover:bg-chip disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <span>다음</span>
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </Card>
      </div>

      <ManualProDialog
        user={selectedUser}
        submitting={mutationAction !== null}
        activeAction={mutationAction}
        error={mutationError}
        onClose={closeManageDialog}
        onGrant={handleGrant}
        onRevoke={handleRevoke}
      />
    </main>
  );
}
