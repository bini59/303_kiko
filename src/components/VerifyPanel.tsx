"use client";

import { useEffect, useRef, useState } from "react";
import { TranscriptEntry } from "@/lib/youtube/types";
import { VerifyResult, isVerifyResult } from "@/lib/llm/types";
import { saveRecord } from "@/lib/history/storage";
import {
  QuotaErrorCode,
  UsageInfo,
  isQuotaErrorCode,
  isUsageInfo,
} from "@/lib/quota-types";
import { toAnalyticsPlan, trackEvent } from "@/lib/analytics";
import { Card } from "./ui/Card";
import { Button } from "./ui/Button";

export interface VerifyPanelProps {
  videoId: string;
  entry: TranscriptEntry;
  usage?: UsageInfo | null;
  loginUrl?: string | null;
  onUsageChange?: (usage: UsageInfo) => void;
  trackedQuotaCodeRef?: React.MutableRefObject<QuotaErrorCode | null>;
}

function formatUsageLabel(usage: UsageInfo): string {
  if (usage.plan === "pro" || usage.plan === "pro_grace") {
    return "Pro 무제한";
  }
  const remaining = usage.remaining ?? 0;
  const limit = usage.limit ?? 0;
  return usage.plan === "trial"
    ? `무료 체험 ${remaining}/${limit}회 남음`
    : `이번 달 ${remaining}/${limit}회 남음`;
}

function formatUtcResetDate(resetAt: string | null): string | null {
  if (!resetAt) return null;
  const ts = Date.parse(resetAt);
  if (!Number.isFinite(ts)) return null;
  const date = new Date(ts);
  return `${date.getUTCFullYear()}년 ${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일`;
}

export function VerifyPanel({
  videoId,
  entry,
  usage: controlledUsage,
  loginUrl: controlledLoginUrl,
  onUsageChange,
  trackedQuotaCodeRef,
}: VerifyPanelProps) {
  const [translation, setTranslation] = useState("");
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [limitCode, setLimitCode] = useState<QuotaErrorCode | null>(null);
  const [internalUsage, setInternalUsage] = useState<UsageInfo | null>(null);
  const [internalLoginUrl, setInternalLoginUrl] = useState<string | null>(null);
  const usageUpdatedByVerifyRef = useRef(false);
  const internalTrackedQuotaCodeRef = useRef<QuotaErrorCode | null>(null);
  const lastTrackedQuotaCodeRef =
    trackedQuotaCodeRef ?? internalTrackedQuotaCodeRef;

  const isControlledUsage = controlledUsage !== undefined;
  const usage = isControlledUsage ? controlledUsage : internalUsage;
  const loginUrl =
    controlledLoginUrl !== undefined ? controlledLoginUrl : internalLoginUrl;

  useEffect(() => {
    if (isControlledUsage) return;
    let cancelled = false;

    async function loadUsage() {
      try {
        const res = await fetch("/api/verify/usage", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (cancelled || !data || typeof data !== "object") return;
        if (!usageUpdatedByVerifyRef.current && isUsageInfo(data.usage)) {
          setInternalUsage(data.usage);
        }
        if (typeof data.loginUrl === "string" || data.loginUrl === null) {
          setInternalLoginUrl(data.loginUrl);
        }
      } catch {
        // Quota badge fetch failure must not block translation verification.
      }
    }

    loadUsage();
    return () => {
      cancelled = true;
    };
  }, [isControlledUsage]);

  useEffect(() => {
    if (!controlledUsage) return;
    if (
      controlledUsage.plan === "pro" ||
      controlledUsage.plan === "pro_grace" ||
      (controlledUsage.remaining !== null && controlledUsage.remaining > 0)
    ) {
      setLimitCode(null);
    }
  }, [controlledUsage]);

  const effectiveLimitCode: QuotaErrorCode | null =
    limitCode ??
    (usage?.plan === "trial" && usage.remaining === 0
      ? "TRIAL_LIMIT_EXCEEDED"
      : usage?.plan === "free" && usage.remaining === 0
        ? "FREE_QUOTA_EXCEEDED"
        : null);
  const isLimitReached = effectiveLimitCode !== null;

  useEffect(() => {
    if (!effectiveLimitCode) {
      lastTrackedQuotaCodeRef.current = null;
      return;
    }
    if (lastTrackedQuotaCodeRef.current === effectiveLimitCode) {
      return;
    }
    lastTrackedQuotaCodeRef.current = effectiveLimitCode;
    trackEvent("verify_quota_hit", { code: effectiveLimitCode });
  }, [effectiveLimitCode, lastTrackedQuotaCodeRef]);

  function applyUsageUpdate(nextUsage: UsageInfo) {
    usageUpdatedByVerifyRef.current = true;
    if (!isControlledUsage) {
      setInternalUsage(nextUsage);
    }
    onUsageChange?.(nextUsage);
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (pending || !translation.trim() || isLimitReached) return;
    let trackedAttempt = false;
    if (usage) {
      trackedAttempt = true;
      trackEvent("verify_attempt", { plan: toAnalyticsPlan(usage.plan) });
    }
    setPending(true);
    setError("");
    setResult(null);
    const userTranslation = translation.trim();
    try {
      const response = await fetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ japanese: entry.text, userTranslation }),
      });
      const data = await response.json().catch(() => null);
      if (isUsageInfo(data?.usage)) {
        if (!trackedAttempt) {
          trackedAttempt = true;
          trackEvent("verify_attempt", {
            plan: toAnalyticsPlan(data.usage.plan),
          });
        }
        applyUsageUpdate(data.usage);
      }
      if (!response.ok) {
        if (isQuotaErrorCode(data?.code)) {
          setLimitCode(data.code);
          return;
        }
        throw new Error(data?.error || "검증에 실패했습니다");
      }
      if (!isVerifyResult(data)) {
        throw new Error("검증 응답 형식이 올바르지 않습니다");
      }
      const verifyResult: VerifyResult = {
        isCorrect: data.isCorrect,
        score: data.score,
        correctedTranslation: data.correctedTranslation,
        explanation: data.explanation,
      };
      setLimitCode(null);
      saveRecord({
        videoId,
        entry: { ...entry },
        userTranslation,
        result: verifyResult,
      });
      setResult(verifyResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : "검증에 실패했습니다");
    } finally {
      if (!trackedAttempt) {
        trackEvent("verify_attempt", { plan: "trial" });
      }
      setPending(false);
    }
  }

  const resetDateText = formatUtcResetDate(usage?.resetAt ?? null);
  const isProPlan = usage?.plan === "pro" || usage?.plan === "pro_grace";

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-heading font-extrabold text-[16.5px]">
          번역 검증
        </h2>
        {usage && (
          <span
            data-testid="verify-usage"
            className={`inline-flex items-center rounded-lg px-2 py-1 text-[12px] font-semibold ${
              isProPlan
                ? "bg-accent/10 text-accent border border-accent/30"
                : "bg-chip text-muted"
            }`}
          >
            {formatUsageLabel(usage)}
          </span>
        )}
      </div>
      <p className="text-sm text-muted">
        자막을 클릭해 번역할 문장을 선택하세요.
      </p>
      <p>{entry.text}</p>
      <form onSubmit={verify} className="space-y-3">
        <label htmlFor="translation" className="block text-sm text-muted">
          내 번역
        </label>
        <textarea
          id="translation"
          data-clarity-mask="true"
          value={translation}
          onChange={(e) => {
            setTranslation(e.target.value);
            setResult(null);
          }}
          disabled={pending}
          required
          rows={3}
          className="w-full rounded-2xl border border-line p-3 bg-card focus:ring-2 focus:ring-accent/40"
        />
        <Button
          type="submit"
          disabled={pending || !translation.trim() || isLimitReached}
        >
          {pending ? "검증 중…" : "검증하기"}
        </Button>
      </form>
      {effectiveLimitCode === "TRIAL_LIMIT_EXCEEDED" && (
        <div
          role="alert"
          className="rounded-2xl border border-line bg-chip p-3.5 space-y-2.5 text-sm"
        >
          <p className="font-semibold text-foreground">
            무료 체험 횟수를 모두 사용했어요
          </p>
          <p className="text-muted">
            로그인하면 매월 무료로 번역 검증을 계속 이용할 수 있습니다.
          </p>
          {loginUrl && (
            <a
              href={loginUrl}
              className="inline-flex items-center justify-center rounded-2xl bg-foreground px-4 py-2 text-[14px] font-semibold text-white transition-colors duration-100 hover:bg-accent"
            >
              로그인하고 무료로 시작하기
            </a>
          )}
        </div>
      )}
      {effectiveLimitCode === "FREE_QUOTA_EXCEEDED" && (
        <div
          role="alert"
          className="rounded-2xl border border-line bg-chip p-3.5 space-y-2.5 text-sm"
        >
          <p className="font-semibold text-foreground">
            이번 달 무료 번역 검증 한도에 도달했어요
          </p>
          <p className="text-muted">
            Pro 플랜으로 업그레이드하면 월간 제한 없이 이용할 수 있습니다.
            {resetDateText ? ` (다음 초기화: ${resetDateText} UTC)` : ""}
          </p>
          <a
            href="/account#pricing"
            onClick={() =>
              trackEvent("checkout_click", { source: "verify_quota" })
            }
            className="inline-flex items-center justify-center rounded-2xl bg-foreground px-4 py-2 text-[14px] font-semibold text-white transition-colors duration-100 hover:bg-accent"
          >
            Pro로 업그레이드
          </a>
        </div>
      )}
      {error && !isLimitReached && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      {result && (
        <div
          role="status"
          className={`rounded-2xl border p-3.5 space-y-2 text-sm ${
            result.isCorrect
              ? "border-success-border bg-success-soft"
              : "border-danger-border bg-danger-soft"
          }`}
        >
          <p
            className={`font-bold ${
              result.isCorrect ? "text-success-text" : "text-danger-text"
            }`}
          >
            {result.isCorrect ? "정답" : "오답"} · {result.score}점
          </p>
          <p className="text-foreground">
            추천 번역: {result.correctedTranslation}
          </p>
          <p className="text-muted">{result.explanation}</p>
        </div>
      )}
    </Card>
  );
}
