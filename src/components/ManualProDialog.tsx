"use client";

import { useEffect, useRef, useState } from "react";
import { ShieldCheck, X } from "lucide-react";
import {
  formatAdminExpiry,
  getAdminPlanBadge,
  getSubscriptionSourceLabel,
  isActivePolarUser,
  toUtcDateInputValue,
} from "@/lib/admin-format";
import type { AdminUserItem } from "@/lib/admin-types";
import { Button } from "./ui/Button";

export interface ManualProDialogProps {
  user: AdminUserItem | null;
  submitting: boolean;
  activeAction: "grant" | "revoke" | null;
  error: string | null;
  onClose: () => void;
  onGrant: (authUserId: string, expiresAt: string | null) => void;
  onRevoke: (authUserId: string) => void;
}

export function ManualProDialog({
  user,
  submitting,
  activeAction,
  error,
  onClose,
  onGrant,
  onRevoke,
}: ManualProDialogProps) {
  const [expiresDate, setExpiresDate] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const open = user !== null;
  const userId = user?.authUserId ?? null;
  const polarActive = user ? isActivePolarUser(user) : false;

  useEffect(() => {
    if (!user) return;
    const initialDate =
      user.source === "manual" && user.effectivePlan !== "free"
        ? toUtcDateInputValue(user.currentPeriodEnd)
        : "";
    setExpiresDate(initialDate);
  }, [user]);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    if (!polarActive && dateInputRef.current) {
      dateInputRef.current.focus();
    } else {
      closeButtonRef.current?.focus();
    }

    return () => {
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    };
  }, [open, userId, polarActive]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        onClose();
        return;
      }
      if (event.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, submitting, onClose]);

  if (!user) return null;

  const badge = getAdminPlanBadge(user.effectivePlan);
  const sourceLabel = getSubscriptionSourceLabel(user.source);
  const expiryLabel = formatAdminExpiry(user);
  const hasManualPro = user.source === "manual" && user.effectivePlan !== "free";

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (polarActive || submitting) return;
    const trimmed = expiresDate.trim();
    onGrant(user.authUserId, trimmed.length > 0 ? trimmed : null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4 backdrop-blur-[1px]"
      onClick={(event) => {
        if (event.target === event.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-pro-dialog-title"
        className="w-full max-w-[480px] rounded-[18px] border border-line bg-card p-6 shadow-card space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
              <ShieldCheck size={18} aria-hidden="true" />
            </div>
            <div>
              <h3
                id="manual-pro-dialog-title"
                className="font-heading text-[18px] font-extrabold -tracking-[0.01em] text-foreground"
              >
                수동 Pro 관리
              </h3>
              <p className="font-body text-[13px] text-muted">
                운영자 권한으로 유저의 Pro 상태를 설정합니다.
              </p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="대화상자 닫기"
            disabled={submitting}
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-chip hover:text-foreground disabled:opacity-50 cursor-pointer"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div
          data-clarity-mask="true"
          className="rounded-2xl border border-line bg-chip/60 p-3.5 space-y-2 text-[13.5px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-heading font-bold text-foreground truncate">
              {user.name || "(이름 없음)"}
            </span>
            <span
              className={`inline-flex items-center shrink-0 rounded-lg px-2 py-0.5 text-[12px] font-semibold ${badge.className}`}
            >
              {badge.label}
            </span>
          </div>
          <p className="font-body text-muted truncate">{user.email || "-"}</p>
          <p className="font-mono text-[12px] text-faint break-all">
            ID: {user.authUserId}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 border-t border-line text-[12.5px] text-muted">
            <span>구독 출처: {sourceLabel}</span>
            <span>만료일: {expiryLabel}</span>
          </div>
        </div>

        {polarActive ? (
          <div className="space-y-4">
            <div
              role="status"
              className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-[13.5px] text-amber-950 space-y-1"
            >
              <p className="font-heading font-bold">Polar 유료 구독 이용 중</p>
              <p className="font-body leading-[1.55]">
                활성 Polar 유료 구독이 있는 유저는 수동 Pro를 부여하거나 해제할 수 없습니다. Polar 대시보드에서 구독을 관리해 주세요.
              </p>
            </div>

            <div className="space-y-1.5 opacity-60">
              <label
                htmlFor="manual-pro-expires-at-disabled"
                className="block font-body text-[13.5px] font-semibold text-foreground"
              >
                만료일 (선택, 미입력 시 무기한)
              </label>
              <input
                id="manual-pro-expires-at-disabled"
                type="date"
                value=""
                disabled
                readOnly
                className="w-full text-[14.5px] px-4 py-2.5 rounded-2xl border border-line bg-chip text-muted cursor-not-allowed"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                onClick={onClose}
                className="min-h-11"
              >
                닫기
              </Button>
              <Button type="button" disabled className="min-h-11">
                수동 Pro 부여
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="manual-pro-expires-at"
                  className="block font-body text-[13.5px] font-semibold text-foreground"
                >
                  만료일 (선택, 미입력 시 무기한)
                </label>
                {expiresDate.trim().length > 0 && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setExpiresDate("")}
                    className="text-[12.5px] font-semibold text-accent hover:underline disabled:opacity-50 cursor-pointer"
                  >
                    무기한으로 비우기
                  </button>
                )}
              </div>
              <input
                ref={dateInputRef}
                id="manual-pro-expires-at"
                type="date"
                value={expiresDate}
                disabled={submitting}
                onChange={(event) => setExpiresDate(event.target.value)}
                className="w-full text-[14.5px] px-4 py-2.5 rounded-2xl border border-line bg-card text-foreground outline-none focus:border-accent focus:ring-2 focus:ring-accent/40 disabled:opacity-50"
              />
              <p className="font-body text-[12.5px] text-muted leading-[1.5]">
                UTC 기준 선택한 날짜 23:59:59까지 적용됩니다. 비워두면 무기한으로 설정됩니다.
              </p>
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13.5px] text-red-700"
              >
                {error}
              </p>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-1">
              <div>
                {hasManualPro && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => onRevoke(user.authUserId)}
                    className="w-full sm:w-auto min-h-11 rounded-2xl bg-red-600 px-4 py-2.5 text-[14px] font-semibold text-white transition-colors duration-100 hover:bg-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600/40 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                  >
                    {activeAction === "revoke" ? "해제 중…" : "수동 Pro 해제"}
                  </button>
                )}
              </div>

              <div className="flex flex-col-reverse sm:flex-row gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={submitting}
                  onClick={onClose}
                  className="min-h-11 !px-5 !py-2.5"
                >
                  취소
                </Button>
                <Button
                  type="submit"
                  disabled={submitting}
                  className="min-h-11 !px-5 !py-2.5"
                >
                  {activeAction === "grant"
                    ? "저장 중…"
                    : hasManualPro
                      ? "만료일 저장"
                      : "수동 Pro 부여"}
                </Button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
