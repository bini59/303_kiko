import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { AdminUsersClient } from "@/components/AdminUsersClient";
import { Card } from "@/components/ui/Card";
import { ADMIN_USERS_PAGE_SIZE } from "@/lib/admin-format";
import { listAdminUsers } from "@/lib/admin-users";
import { buildLoginUrl, SID_COOKIE } from "@/lib/auth";
import { isAuthConfigured } from "@/lib/env";
import { verifyAdminBySid } from "@/lib/require-admin";
import { SERVICE_NAME } from "@/lib/site";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `관리자 - ${SERVICE_NAME}`,
  description: `${SERVICE_NAME} 관리자 유저 조회 및 수동 Pro 구독 관리`,
  alternates: { canonical: null },
  robots: { index: false, follow: false },
};

const SECONDARY_LINK_CLASS =
  "inline-flex items-center justify-center min-h-11 rounded-2xl border border-line bg-card px-5 py-2.5 text-[14.5px] font-semibold text-foreground transition-colors duration-100 hover:bg-chip focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40";

export default async function AdminPage() {
  const sid = cookies().get(SID_COOKIE)?.value;
  const adminCheck = await verifyAdminBySid(sid);

  if (!adminCheck.ok) {
    if (adminCheck.status === 401 && isAuthConfigured()) {
      redirect(buildLoginUrl("/admin"));
    }

    const isForbidden = adminCheck.status === 403;
    return (
      <main className="px-5 py-12">
        <div className="max-w-[540px] mx-auto">
          <Card role="alert" className="space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-800 border border-amber-200">
                <ShieldAlert size={20} aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <p className="font-mono text-[12px] font-semibold text-muted">
                  {adminCheck.status}
                </p>
                <h1 className="font-heading text-[20px] font-extrabold -tracking-[0.02em] text-foreground">
                  {isForbidden
                    ? "접근 권한이 없습니다"
                    : "관리자 페이지를 불러올 수 없습니다"}
                </h1>
                <p className="font-body text-[14.5px] text-muted leading-[1.6]">
                  {isForbidden
                    ? "관리자(admin) 권한이 있는 계정으로만 접근할 수 있는 페이지입니다."
                    : adminCheck.error === "auth not configured"
                      ? "현재 서버에 321 SSO 인증이 연결되어 있지 않아 관리자 페이지를 이용할 수 없습니다."
                      : "인증 서버와 통신할 수 없습니다. 잠시 후 다시 시도해 주세요."}
                </p>
              </div>
            </div>

            <div className="pt-1 flex flex-wrap gap-2">
              <Link href="/" className={SECONDARY_LINK_CLASS}>
                홈으로 돌아가기
              </Link>
              <Link href="/account" className={SECONDARY_LINK_CLASS}>
                계정 페이지로
              </Link>
            </div>
          </Card>
        </div>
      </main>
    );
  }

  const initialData = listAdminUsers({
    page: 1,
    pageSize: ADMIN_USERS_PAGE_SIZE,
  });

  return <AdminUsersClient initialData={initialData} />;
}
