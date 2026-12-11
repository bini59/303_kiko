import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Card } from "./ui/Card";
import { SERVICE_NAME, SUPPORT_EMAIL } from "@/lib/site";

interface LegalPageShellProps {
  title: string;
  effectiveDate?: string;
  currentPath: "/terms" | "/privacy" | "/refund";
  children: React.ReactNode;
}

const LEGAL_LINKS = [
  { href: "/terms", label: "이용약관" },
  { href: "/privacy", label: "개인정보처리방침" },
  { href: "/refund", label: "환불정책" },
] as const;

export function LegalPageShell({
  title,
  effectiveDate = "2026년 12월 10일",
  currentPath,
  children,
}: LegalPageShellProps) {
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

        <header className="space-y-1.5">
          <p className="font-body text-xs font-semibold uppercase tracking-[0.04em] text-faint">
            {SERVICE_NAME} Legal
          </p>
          <h1 className="font-heading text-2xl md:text-3xl font-extrabold -tracking-[0.02em] text-foreground">
            {title}
          </h1>
          <p className="font-body text-[13px] text-faint">
            시행일: {effectiveDate}
          </p>
        </header>

        <Card className="space-y-6 text-[15px] leading-[1.65] text-muted">
          {children}
        </Card>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2 text-[13.5px]">
          <nav aria-label="관련 약관 문서" className="flex flex-wrap gap-4">
            {LEGAL_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={currentPath === item.href ? "page" : undefined}
                className={
                  currentPath === item.href
                    ? "font-semibold text-foreground underline underline-offset-4"
                    : "text-muted hover:text-foreground transition-colors duration-100"
                }
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <p className="text-muted">
            문의:{" "}
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="text-foreground underline underline-offset-4 hover:text-accent transition-colors duration-100"
            >
              {SUPPORT_EMAIL}
            </a>
          </p>
        </div>
      </div>
    </main>
  );
}
