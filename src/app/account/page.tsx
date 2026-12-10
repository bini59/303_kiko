import type { Metadata } from "next";
import { AccountClient } from "@/components/AccountClient";
import { SERVICE_NAME } from "@/lib/site";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `계정 및 구독 - ${SERVICE_NAME}`,
  description: `${SERVICE_NAME} 계정 정보, 구독 및 번역 검증 사용량 관리`,
  alternates: { canonical: null },
  robots: { index: false, follow: false },
};

interface AccountPageProps {
  searchParams?: {
    checkout?: string | string[];
  };
}

export default function AccountPage({ searchParams }: AccountPageProps) {
  const rawCheckout = searchParams?.checkout;
  const checkoutValue = Array.isArray(rawCheckout) ? rawCheckout[0] : rawCheckout;
  const checkoutSuccess = checkoutValue === "success";

  return <AccountClient initialCheckoutSuccess={checkoutSuccess} />;
}
