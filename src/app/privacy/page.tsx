import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";
import { SERVICE_NAME, SUPPORT_EMAIL } from "@/lib/site";

const TITLE = `개인정보처리방침 - ${SERVICE_NAME}`;
const DESCRIPTION = `${SERVICE_NAME} 개인정보처리방침`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/privacy" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/privacy",
  },
};

export default function PrivacyPage() {
  return (
    <LegalPageShell title="개인정보처리방침" currentPath="/privacy">
      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          1. 수집하는 개인정보 및 생성 정보
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>321 SSO 로그인 정보</strong>: 사용자 식별자(userId), 이메일 주소, 이름.
          </li>
          <li>
            <strong>서비스 이용 및 구독 정보</strong>: 월간 AI 번역 검증 사용량, 구독 플랜 및 상태, Polar 고객·구독 식별자.
          </li>
          <li>
            <strong>비로그인 체험 및 남용 방지 정보</strong>: 비로그인 체험 횟수 관리를 위한 서명된 HttpOnly 쿠키(
            <code className="text-foreground">kiko_trial</code>) 및 IP 기반 요청 제한 버킷 정보.
          </li>
          <li>
            <strong>브라우저 로컬 저장 정보</strong>: 학습 기록(검증한 문장·번역·결과)은 이용자의 브라우저{" "}
            <code className="text-foreground">localStorage</code>에만 저장되며 서비스 서버로 전송되거나 보관되지 않습니다.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          2. 개인정보의 이용 목적
        </h2>
        <p>
          수집한 정보는 회원 식별 및 로그인 유지, 월간 번역 검증 쿼터 확인, 유료 구독 결제·해지·유예 기간 처리, 부정 이용 및 과도한 트래픽 방어, 고객 문의 응대 및 서비스 품질 개선을 위해서만 이용합니다.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          3. 제3자 제공 및 외부 처리 안내
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>YouTube (Google LLC)</strong>: 입력한 영상 ID의 메타데이터·자막 조회 및 임베드 플레이어 재생을 위해 YouTube API 및 IFrame 플레이어가 연동됩니다.
          </li>
          <li>
            <strong>LLM 번역 검증 처리</strong>: 번역 검증 요청 시 일본어 자막 원문과 이용자가 입력한 한국어 번역 텍스트가 AI 모델 제공자(OpenAI 호환 LLM 게이트웨이)로 전송됩니다. 번역 입력창에 민감한 개인정보를 입력하지 않도록 주의해 주세요.
          </li>
          <li>
            <strong>Polar (Polar Software Inc.)</strong>: 유료 구독 결제, 세금 계산, 영수증 발행 및 구독 포털 제공을 위해 Merchant of Record인 Polar와 고객 식별자·이메일·이름이 연동됩니다.
          </li>
          <li>
            <strong>Google Analytics 4 (GA4)</strong>: 서비스 방문 및 사용 통계 분석을 위해 Google Analytics 4가 사용될 수 있습니다.
          </li>
          <li>
            <strong>Microsoft Clarity</strong>: 서비스 이용 흐름 개선을 위해 세션 행동 분석(히트맵·세션 리플레이) 도구인 Microsoft Clarity가 사용될 수 있습니다. 계정 정보(이름·이메일 등)와 번역 입력창 등 개인정보가 포함될 수 있는 영역은 마스킹 처리되어 기록되지 않습니다.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          4. 보관 기간 및 회원 탈퇴 시 삭제
        </h2>
        <p>
          개인정보는 회원 유지 기간 동안 보관하며, 이용자가 서비스 탈퇴를 요청하면 활성 Polar 구독을 즉시 해지하고 서비스 데이터베이스에 저장된 계정 프로필, 구독 정보 및 번역 검증 사용량 데이터를 지체 없이 삭제합니다. 다만, 관련 법령이나 결제 정산·부정 이용 방지를 위해 보관이 필요한 정보는 해당 법정 기간 또는 최소한의 필요 기간 동안만 분리 보관될 수 있습니다.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
          5. 이용자의 권리 및 문의처
        </h2>
        <p>
          이용자는 언제든지 자신의 계정 정보 조회, 수정, 탈퇴 및 개인정보 삭제를 요청할 수 있습니다. 브라우저 내 학습 기록은 브라우저 저장소 초기화를 통해 직접 삭제할 수 있습니다. 개인정보 관련 문의는{" "}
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
