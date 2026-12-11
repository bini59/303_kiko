"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { Button } from "./ui/Button";

export interface WithdrawConfirmDialogProps {
  open: boolean;
  hasPolarSubscription: boolean;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

export function WithdrawConfirmDialog({
  open,
  hasPolarSubscription,
  submitting,
  error,
  onClose,
  onConfirm,
}: WithdrawConfirmDialogProps) {
  const [agreed, setAgreed] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const checkboxRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setAgreed(false);
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    checkboxRef.current?.focus();

    return () => {
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    };
  }, [open]);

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

  if (!open) return null;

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
        aria-labelledby="withdraw-dialog-title"
        className="w-full max-w-[460px] rounded-[18px] border border-line bg-card p-6 shadow-card space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600">
              <AlertTriangle size={18} aria-hidden="true" />
            </div>
            <h3
              id="withdraw-dialog-title"
              className="font-heading text-[18px] font-extrabold -tracking-[0.01em] text-foreground"
            >
              정말 서비스에서 탈퇴하시겠습니까?
            </h3>
          </div>
          <button
            type="button"
            aria-label="닫기"
            disabled={submitting}
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-chip hover:text-foreground disabled:opacity-50 cursor-pointer"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <ul className="list-disc pl-5 space-y-1.5 text-[14px] leading-[1.6] text-muted">
          <li>
            {hasPolarSubscription
              ? "현재 이용 중인 Polar 유료 구독은 탈퇴와 함께 즉시 자동 해지됩니다."
              : "활성 Polar 유료 구독이 있는 경우 탈퇴와 함께 즉시 자동 해지됩니다."}
          </li>
          <li>
            Kiko 서비스에 저장된 프로필, 구독 상태, 월간 사용량 데이터가 삭제되며 복구할 수 없습니다.
          </li>
        </ul>

        <label className="flex items-start gap-2.5 rounded-2xl border border-line bg-chip/60 p-3.5 text-[14px] text-foreground cursor-pointer select-none">
          <input
            ref={checkboxRef}
            type="checkbox"
            checked={agreed}
            disabled={submitting}
            onChange={(event) => setAgreed(event.target.checked)}
            className="mt-1 h-4 w-4 rounded border-line accent-red-600 cursor-pointer"
          />
          <span>구독 자동 해지 및 데이터 삭제에 동의합니다.</span>
        </label>

        {error && (
          <p
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13.5px] text-red-700"
          >
            {error}
          </p>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="secondary"
            disabled={submitting}
            onClick={onClose}
            className="min-h-11"
          >
            취소
          </Button>
          <button
            type="button"
            disabled={!agreed || submitting}
            onClick={onConfirm}
            className="min-h-11 rounded-2xl bg-red-600 px-6 py-2.5 text-[15px] font-semibold text-white transition-colors duration-100 hover:bg-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600/40 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          >
            {submitting ? "탈퇴 처리 중…" : "탈퇴하기"}
          </button>
        </div>
      </div>
    </div>
  );
}
