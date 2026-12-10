"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { trackEvent } from "@/lib/analytics";
import { Card } from "./ui/Card";
import { Button } from "./ui/Button";

type BillingInterval = "month" | "year";

interface PricingSectionProps {
  onStartFree?: () => void;
}

const FREE_FEATURES = [
  "자막 동기화 무제한",
  "비로그인 체험 가능 (무료 체험 3회)",
  "로그인 시 월 30회 AI 번역 검증",
  "학습 기록 및 오답 복습",
];

const PRO_FEATURES = [
  "자막 동기화 무제한",
  "AI 번역 검증 무제한",
  "우선 지원",
];

export function PricingSection({ onStartFree }: PricingSectionProps) {
  const [interval, setInterval] = useState<BillingInterval>("year");
  const sectionRef = useRef<HTMLElement>(null);
  const hasTrackedViewRef = useRef(false);

  useEffect(() => {
    if (
      hasTrackedViewRef.current ||
      !sectionRef.current ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          if (!hasTrackedViewRef.current) {
            hasTrackedViewRef.current = true;
            trackEvent("pricing_view");
          }
          observer.disconnect();
        }
      },
      { threshold: 0.2 }
    );

    observer.observe(sectionRef.current);
    return () => {
      observer.disconnect();
    };
  }, []);

  const handleIntervalChange = (next: BillingInterval) => {
    if (next === interval) return;
    setInterval(next);
    trackEvent("pricing_interval_toggle", { interval: next });
  };

  const handleStartFree = () => {
    if (onStartFree) {
      onStartFree();
      return;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <section
      id="pricing"
      ref={sectionRef}
      className="scroll-mt-20 px-5 pb-24"
    >
      <div className="max-w-[760px] mx-auto">
        <div className="text-center mb-8">
          <h2 className="font-heading text-2xl md:text-3xl font-extrabold -tracking-[0.02em] text-foreground">
            심플한 요금제
          </h2>
          <p className="font-body text-[15px] text-muted mt-2">
            자막 학습은 무료로, 더 집중하고 싶을 때 Pro로 확장하세요.
          </p>

          <div
            role="group"
            aria-label="결제 주기 선택"
            className="inline-flex items-center gap-1 rounded-2xl border border-line bg-card p-1 mt-6 shadow-card"
          >
            <button
              type="button"
              aria-pressed={interval === "month"}
              onClick={() => handleIntervalChange("month")}
              className={`min-h-10 px-4 py-1.5 rounded-xl text-[14px] font-semibold transition-colors duration-100 cursor-pointer ${
                interval === "month"
                  ? "bg-foreground text-white"
                  : "text-muted hover:text-foreground"
              }`}
            >
              월간
            </button>
            <button
              type="button"
              aria-pressed={interval === "year"}
              onClick={() => handleIntervalChange("year")}
              className={`inline-flex items-center gap-2 min-h-10 px-4 py-1.5 rounded-xl text-[14px] font-semibold transition-colors duration-100 cursor-pointer ${
                interval === "year"
                  ? "bg-foreground text-white"
                  : "text-muted hover:text-foreground"
              }`}
            >
              <span>연간</span>
              <span
                className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                  interval === "year"
                    ? "bg-accent text-white"
                    : "bg-accent/10 text-accent"
                }`}
              >
                약 18% 할인
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Free */}
          <Card className="flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-heading text-[18px] font-extrabold -tracking-[0.01em] text-foreground">
                  Free
                </h3>
              </div>
              <div className="mt-4 flex items-baseline gap-1.5">
                <span className="font-heading text-4xl font-extrabold -tracking-[0.02em] text-foreground">
                  $0
                </span>
                <span className="font-body text-sm text-muted">/ 월</span>
              </div>
              <p className="font-body text-[14px] text-muted mt-2">
                부담 없이 시작하는 일본어 영상 학습
              </p>

              <ul className="mt-6 space-y-3">
                {FREE_FEATURES.map((feature) => (
                  <li
                    key={feature}
                    className="flex items-start gap-2.5 font-body text-[14.5px] text-foreground"
                  >
                    <Check
                      size={16}
                      className="text-muted shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-8">
              <Button
                type="button"
                variant="secondary"
                className="w-full min-h-12"
                onClick={handleStartFree}
              >
                무료로 시작하기
              </Button>
            </div>
          </Card>

          {/* Pro */}
          <Card className="ring-[1.6px] ring-accent/40 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-heading text-[18px] font-extrabold -tracking-[0.01em] text-foreground">
                  Pro
                </h3>
                <span className="bg-accent/10 text-accent border border-accent/30 rounded-lg px-2 py-0.5 text-[12px] font-semibold">
                  추천
                </span>
              </div>
              <div className="mt-4 flex items-baseline gap-1.5">
                <span className="font-heading text-4xl font-extrabold -tracking-[0.02em] text-foreground">
                  {interval === "year" ? "$49" : "$5"}
                </span>
                <span className="font-body text-sm text-muted">
                  / {interval === "year" ? "년" : "월"}
                </span>
              </div>
              <p className="font-body text-[13px] text-muted mt-2">
                {interval === "year"
                  ? "월 약 $4.08 · 연간 결제 시 약 18% 할인"
                  : "언제든 해지 가능 · 자동 갱신"}
              </p>

              <ul className="mt-6 space-y-3">
                {PRO_FEATURES.map((feature) => (
                  <li
                    key={feature}
                    className="flex items-start gap-2.5 font-body text-[14.5px] text-foreground"
                  >
                    <Check
                      size={16}
                      className="text-accent shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-8">
              <a
                href={`/api/billing/checkout?interval=${interval}`}
                onClick={() =>
                  trackEvent("checkout_click", { interval, source: "pricing" })
                }
                className="w-full min-h-12 inline-flex items-center justify-center rounded-2xl bg-foreground px-6 py-3 text-[15px] font-semibold text-white transition-colors duration-100 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
              >
                Pro 시작하기
              </a>
            </div>
          </Card>
        </div>

        <p className="font-body text-[12.5px] text-faint text-center mt-6">
          결제는 Polar를 통해 안전하게 처리됩니다. 해지 시에도 결제 기간 종료 후 7일 유예 기간이 제공됩니다.{" "}
          <Link
            href="/refund"
            className="text-muted underline underline-offset-4 hover:text-foreground"
          >
            환불정책 보기
          </Link>
        </p>
      </div>
    </section>
  );
}
