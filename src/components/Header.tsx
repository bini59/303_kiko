"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { SERVICE_NAME } from "@/lib/site";
import { isUsageInfo } from "@/lib/quota-types";

export const KIKO_OPEN_HISTORY_EVENT = "kiko:open-history";
export const KIKO_GO_HOME_EVENT = "kiko:go-home";
export const KIKO_GO_PRICING_EVENT = "kiko:go-pricing";
export const KIKO_AUTH_REFRESH_EVENT = "kiko:auth-refresh";

interface HeaderProps {
  onOpenHistory?: () => void;
}

type HeaderAuthState =
  | { status: "guest"; loginUrl: string | null }
  | {
      status: "authenticated";
      name: string | null;
      isPro: boolean;
      isAdmin: boolean;
    }
  | { status: "blocked" };

export function Header({ onOpenHistory }: HeaderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [authState, setAuthState] = useState<HeaderAuthState>({
    status: "guest",
    loginUrl: null,
  });

  useEffect(() => {
    let cancelled = false;

    async function loadAuthState() {
      try {
        const res = await fetch("/api/verify/usage", { cache: "no-store" });
        if (cancelled) return;

        if (res.status === 403) {
          setAuthState({ status: "blocked" });
          return;
        }
        if (!res.ok) return;

        const data = (await res.json().catch(() => null)) as {
          authenticated?: unknown;
          loginUrl?: unknown;
          usage?: unknown;
        } | null;
        if (cancelled || !data || typeof data !== "object") return;

        if (data.authenticated === true) {
          const isPro =
            isUsageInfo(data.usage) &&
            (data.usage.plan === "pro" || data.usage.plan === "pro_grace");
          let name: string | null = null;
          let isAdmin = false;

          try {
            const meRes = await fetch("/api/me", { cache: "no-store" });
            if (!cancelled && meRes.ok) {
              const meData = (await meRes.json().catch(() => null)) as {
                name?: unknown;
                isAdmin?: unknown;
              } | null;
              if (meData && typeof meData === "object") {
                if (
                  typeof meData.name === "string" &&
                  meData.name.trim().length > 0
                ) {
                  name = meData.name.trim();
                }
                isAdmin = meData.isAdmin === true;
              }
            }
          } catch {
            // /api/me enrichment is optional; fall back to generic "계정" label.
          }

          if (!cancelled) {
            setAuthState({ status: "authenticated", name, isPro, isAdmin });
          }
          return;
        }

        const loginUrl =
          typeof data.loginUrl === "string" && data.loginUrl.trim().length > 0
            ? data.loginUrl
            : null;
        setAuthState({ status: "guest", loginUrl });
      } catch {
        // Soft-auth check failure must not block header navigation.
      }
    }

    loadAuthState();
    window.addEventListener(KIKO_AUTH_REFRESH_EVENT, loadAuthState);
    return () => {
      cancelled = true;
      window.removeEventListener(KIKO_AUTH_REFRESH_EVENT, loadAuthState);
    };
  }, [pathname]);

  const handleBrandClick = () => {
    if (pathname === "/") {
      window.dispatchEvent(new Event(KIKO_GO_HOME_EVENT));
    }
  };

  const handlePricingClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (pathname === "/") {
      e.preventDefault();
      window.dispatchEvent(new Event(KIKO_GO_PRICING_EVENT));
    }
  };

  const handleHistoryClick = () => {
    if (onOpenHistory) {
      onOpenHistory();
      return;
    }
    if (pathname === "/") {
      window.dispatchEvent(new Event(KIKO_OPEN_HISTORY_EVENT));
      return;
    }
    router.push("/?view=history");
  };

  return (
    <header className="sticky top-0 z-20 bg-background/95 backdrop-blur-sm border-b border-line">
      <div className="max-w-5xl mx-auto px-4 sm:px-5 h-14 flex items-center justify-between gap-3">
        <Link
          href="/"
          onClick={handleBrandClick}
          className="font-heading text-[18px] font-extrabold -tracking-[0.02em] text-foreground hover:text-accent transition-colors duration-100 shrink-0"
        >
          <span>{SERVICE_NAME}</span>
        </Link>

        <nav
          aria-label="주요 메뉴"
          className="flex items-center min-w-0 gap-0.5 sm:gap-2"
        >
          <Link
            href="/#pricing"
            onClick={handlePricingClick}
            className="inline-flex items-center whitespace-nowrap shrink-0 min-h-10 px-2 sm:px-3 rounded-xl text-[13px] sm:text-[14px] font-semibold text-muted hover:text-foreground hover:bg-chip transition-colors duration-100"
          >
            요금제
          </Link>

          <button
            type="button"
            onClick={handleHistoryClick}
            className="inline-flex items-center whitespace-nowrap shrink-0 min-h-10 px-2 sm:px-3 rounded-xl text-[13px] sm:text-[14px] font-semibold text-muted hover:text-foreground hover:bg-chip transition-colors duration-100 cursor-pointer"
          >
            학습 기록
          </button>

          {authState.status === "authenticated" && authState.isAdmin && (
            <Link
              href="/admin"
              aria-current={
                pathname === "/admin" || pathname.startsWith("/admin/")
                  ? "page"
                  : undefined
              }
              className={`inline-flex items-center whitespace-nowrap shrink-0 min-h-10 px-2 sm:px-3 rounded-xl text-[13px] sm:text-[14px] font-semibold transition-colors duration-100 ${
                pathname === "/admin" || pathname.startsWith("/admin/")
                  ? "bg-accent/10 text-accent"
                  : "text-muted hover:text-foreground hover:bg-chip"
              }`}
            >
              관리자
            </Link>
          )}

          {authState.status === "authenticated" ? (
            <Link
              href="/account"
              className="inline-flex items-center min-w-0 gap-1.5 min-h-10 rounded-xl border border-line bg-card px-2.5 sm:px-3 py-1.5 text-[13px] sm:text-[13.5px] font-semibold text-foreground transition-colors duration-100 hover:bg-chip"
            >
              <span
                data-clarity-mask="true"
                className="max-w-[68px] sm:max-w-[120px] truncate"
              >
                {authState.name || "계정"}
              </span>
              {authState.isPro && (
                <span className="inline-flex items-center shrink-0 rounded-md bg-accent/10 px-1.5 py-0.5 text-[11px] font-bold text-accent">
                  Pro
                </span>
              )}
            </Link>
          ) : authState.status === "blocked" ? (
            <Link
              href="/account"
              className="inline-flex items-center whitespace-nowrap shrink-0 min-h-10 rounded-xl border border-line bg-card px-2.5 sm:px-3 py-1.5 text-[13px] sm:text-[13.5px] font-semibold text-foreground transition-colors duration-100 hover:bg-chip"
            >
              계정
            </Link>
          ) : (
            <a
              href={authState.loginUrl ?? "/account"}
              className="inline-flex items-center whitespace-nowrap shrink-0 min-h-10 rounded-xl bg-foreground px-3 sm:px-3.5 py-1.5 text-[13px] sm:text-[13.5px] font-semibold text-white transition-colors duration-100 hover:bg-accent"
            >
              로그인
            </a>
          )}
        </nav>
      </div>
    </header>
  );
}
