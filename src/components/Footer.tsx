import Link from "next/link";
import { SERVICE_NAME, SUPPORT_EMAIL } from "@/lib/site";

export function Footer() {
  return (
    <footer className="border-t border-line bg-background">
      <div className="max-w-5xl mx-auto px-4 sm:px-5 py-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="font-heading text-[15px] font-extrabold -tracking-[0.01em] text-foreground">
              {SERVICE_NAME}
            </span>
            <span className="font-body text-[13px] text-faint">
              유튜브 영상으로 배우는 일본어
            </span>
          </div>
          <p className="font-body text-[13px] text-muted">
            문의:{" "}
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="text-foreground underline underline-offset-4 hover:text-accent transition-colors duration-100"
            >
              {SUPPORT_EMAIL}
            </a>
          </p>
          <p className="font-body text-[12px] text-faint">
            © {new Date().getFullYear()} {SERVICE_NAME}. All rights reserved.
          </p>
        </div>

        <nav
          aria-label="법적 고지"
          className="flex flex-wrap items-center gap-4 text-[13.5px] font-medium text-muted"
        >
          <Link
            href="/terms"
            className="hover:text-foreground transition-colors duration-100"
          >
            이용약관
          </Link>
          <Link
            href="/privacy"
            className="hover:text-foreground transition-colors duration-100"
          >
            개인정보처리방침
          </Link>
          <Link
            href="/refund"
            className="hover:text-foreground transition-colors duration-100"
          >
            환불정책
          </Link>
        </nav>
      </div>
    </footer>
  );
}
