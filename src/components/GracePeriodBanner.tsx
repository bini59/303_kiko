import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { formatUtcDate } from "@/lib/billing-types";

export interface GracePeriodBannerProps {
  graceUntil: string | null;
  ctaHref?: string | null;
  ctaLabel?: string;
  onCtaClick?: () => void;
  message?: string;
  className?: string;
}

export function GracePeriodBanner({
  graceUntil,
  ctaHref,
  ctaLabel = "구독 갱신하기",
  onCtaClick,
  message,
  className = "",
}: GracePeriodBannerProps) {
  const formattedDate = formatUtcDate(graceUntil);
  const bodyText =
    message ??
    (formattedDate
      ? `${formattedDate} (UTC)까지 Pro 혜택이 유지되며, 기간 종료 후 Free 플랜으로 전환됩니다. 계속 이용하시려면 구독을 갱신해 주세요.`
      : "7일 유예 기간 동안 Pro 혜택이 유지되며, 기간 종료 후 Free 플랜으로 전환됩니다. 계속 이용하시려면 구독을 갱신해 주세요.");

  const ctaClasses =
    "inline-flex items-center justify-center shrink-0 min-h-10 rounded-xl bg-warning-text px-4 py-2 text-[13.5px] font-semibold text-white transition-colors duration-100 hover:bg-warning focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warning/40";

  return (
    <div
      role="alert"
      className={`rounded-[18px] border border-warning-border bg-warning-soft px-5 py-4 text-warning-text shadow-card flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${className}`}
    >
      <div className="flex items-start gap-3">
        <AlertTriangle
          size={20}
          className="text-warning shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="space-y-1 text-[14px]">
          <p className="font-heading font-bold text-warning-text">
            Pro 유예 기간이 진행 중입니다
          </p>
          <p className="font-body text-warning-text/90 leading-[1.55]">{bodyText}</p>
        </div>
      </div>

      {ctaHref ? (
        ctaHref.startsWith("/api/") ? (
          <a href={ctaHref} onClick={onCtaClick} className={ctaClasses}>
            {ctaLabel}
          </a>
        ) : (
          <Link href={ctaHref} onClick={onCtaClick} className={ctaClasses}>
            {ctaLabel}
          </Link>
        )
      ) : null}
    </div>
  );
}
