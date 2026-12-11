import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageShell } from "@/components/LegalPageShell";
import { SERVICE_NAME, SUPPORT_EMAIL } from "@/lib/site";

const TITLE = `환불정책 - ${SERVICE_NAME}`;
const DESCRIPTION = `${SERVICE_NAME} 구독 결제·해지 및 환불정책`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/refund" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/refund",
  },
};

export default function RefundPage() {
  return (
    <LegalPageShell title="환불정책" currentPath="/refund">
      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          1. 결제 대행 및 Merchant of Record (Polar)
        </h2>
        <p>
          {SERVICE_NAME} Pro 구독 결제는 글로벌 Merchant of Record(MoR)인{" "}
          <strong className="text-foreground">Polar</strong>를 통해 처리됩니다. 결제 수단 처리, 부가가치세/판매세 산정, 영수증 및 인보이스 발행은 Polar의 결제 정책에 따라 안전하게 진행됩니다.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          2. 구독 주기 및 자동 갱신
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Pro 월간 플랜 ($5/월)</strong>: 결제일로부터 1개월 단위로 자동 갱신됩니다.
          </li>
          <li>
            <strong>Pro 연간 플랜 ($49/년)</strong>: 결제일로부터 1년 단위로 자동 갱신됩니다(월간 결제 대비 약 18% 할인).
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          3. 구독 해지 및 7일 유예 기간
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            이용자는 로그인 후{" "}
            <Link
              href="/account"
              className="text-foreground underline underline-offset-4 hover:text-accent"
            >
              계정 관리 페이지(/account)
            </Link>
            의 Polar 고객 포털을 통해 언제든지 자동 갱신을 해지할 수 있습니다.
          </li>
          <li>
            구독을 해지하더라도 이미 결제된 기간이 종료될 때까지 Pro 혜택을 계속 이용할 수 있으며, 회원 탈퇴를 진행하는 경우에는 활성화된 구독이 즉시 해지됩니다.
          </li>
          <li>
            결제 기간 만료, 해지 또는 결제 실패가 발생하더라도{" "}
            <strong className="text-foreground">7일 유예 기간</strong> 동안 Pro 검증 혜택을 유지할 수 있으며, 유예 기간이 지나면 자동으로 Free 플랜(월 30회 AI 번역 검증)으로 전환됩니다.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          4. 환불 기준 및 신청 방법
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            디지털 구독 서비스의 특성상 결제 기간 중 해지할 경우 잔여 기간에 대한 일할(부분) 환불은 원칙적으로 제공되지 않습니다.
          </li>
          <li>
            단, 다음 각 호에 해당하는 경우 결제일로부터{" "}
            <strong className="text-foreground">7일 이내</strong>에 환불을 요청하시면 검토 후 전액 환불해 드립니다:
            <ul className="list-disc pl-5 mt-1.5 space-y-1">
              <li>시스템 오류로 인한 중복 결제 또는 오청구</li>
              <li>최초 결제 후 서비스를 전혀 이용하지 않은 경우</li>
              <li>서비스 측의 중대한 장애로 정상적인 이용이 불가능했던 경우</li>
            </ul>
          </li>
          <li>
            환불이 승인되면 결제 수단에 따라 Polar를 통해 영업일 기준 약 5~10일 이내에 환불이 완료됩니다.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          5. 환불 문의
        </h2>
        <p>
          결제 영수증 정보 또는 계정 이메일과 함께{" "}
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            className="text-foreground underline underline-offset-4 hover:text-accent"
          >
            {SUPPORT_EMAIL}
          </a>
          으로 연락해 주세요.
        </p>
      </section>
    </LegalPageShell>
  );
}
