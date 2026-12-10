import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageShell } from "@/components/LegalPageShell";
import { SERVICE_NAME, SUPPORT_EMAIL } from "@/lib/site";

const TITLE = `이용약관 - ${SERVICE_NAME}`;
const DESCRIPTION = `${SERVICE_NAME} 서비스 이용약관`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/terms" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/terms",
  },
};

export default function TermsPage() {
  return (
    <LegalPageShell title="이용약관" currentPath="/terms">
      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          1. 목적 및 서비스 내용
        </h2>
        <p>
          본 약관은 {SERVICE_NAME}(이하 &ldquo;서비스&rdquo;)가 제공하는 YouTube 영상 기반 일본어 학습 기능의 이용 조건과 권리·의무를 정합니다. 서비스는 YouTube 영상 자막 추출 및 재생 동기화, AI 기반 한국어 번역 검증, 브라우저 로컬 학습 기록 관리 기능을 제공합니다.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          2. 계정 및 321 SSO 인증
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            비로그인 상태에서도 자막 동기화 기능과 제한된 횟수의 AI 번역 검증 체험을 이용할 수 있습니다.
          </li>
          <li>
            월간 무료 검증 한도 및 Pro 구독 기능을 이용하려면 321 SSO 계정을 통한 로그인이 필요합니다.
          </li>
          <li>
            이용자는 자신의 계정 정보를 안전하게 관리할 책임이 있으며, 타인에게 계정을 양도·대여·공유할 수 없습니다.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          3. 요금제 및 구독 조건
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Free ($0)</strong>: 자막 동기화 무제한, 로그인 시 월 30회 AI 번역 검증(UTC 기준 매월 초기화)을 제공합니다.
          </li>
          <li>
            <strong>Pro (월 $5 / 연 $49)</strong>: 자막 동기화 무제한, AI 번역 검증 무제한(단, 서비스 안정성 보호를 위한 단기 과도 요청 제한은 적용될 수 있음) 및 우선 지원을 제공합니다.
          </li>
          <li>
            유료 구독 결제 및 세금·청구 처리는 Merchant of Record인 Polar를 통해 이루어집니다. 구독은 해지 전까지 선택한 주기(월간/연간)마다 자동 갱신되며, 자세한 해지·유예·환불 기준은{" "}
            <Link
              href="/refund"
              className="text-foreground underline underline-offset-4 hover:text-accent"
            >
              환불정책
            </Link>
            을 따릅니다.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          4. AI 번역 검증 면책
        </h2>
        <p>
          AI 번역 검증 결과, 점수 및 추천 번역은 대규모 언어 모델(LLM)을 통해 생성되는 학습 참고 자료입니다. 서비스는 번역 결과의 절대적 정확성, 완전성, 특정 시험이나 업무 목적에의 적합성을 보증하지 않으며, AI 판정 결과를 근거로 발생한 손해에 대해 법령상 허용되는 범위 내에서 책임을 지지 않습니다.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          5. 금지 행위
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>자동화 스크립트·봇 등을 이용한 비정상적 대량 호출 및 자막·API 스크래핑 행위</li>
          <li>비로그인 체험 또는 월간 무료 검증 쿼터를 우회하거나 조작하는 행위</li>
          <li>유료 계정을 다수 인원과 공유하거나 상업적으로 재판매하는 행위</li>
          <li>서비스의 정상 운영을 방해하거나 타인의 권리 및 YouTube 이용약관을 침해하는 행위</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          6. 서비스 변경·중단 및 탈퇴
        </h2>
        <p>
          서비스는 운영상·기술상 필요에 따라 기능이나 요금제 정책을 변경할 수 있으며, 유료 이용자에게 불리한 중대한 변경이 있는 경우 사전에 고지합니다. 이용자는 계정 관리 페이지에서 언제든 탈퇴할 수 있으며, 탈퇴 시 활성화된 Polar 구독은 즉시 자동 해지됩니다.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          7. 문의
        </h2>
        <p>
          약관 및 서비스 이용과 관련한 문의는{" "}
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
