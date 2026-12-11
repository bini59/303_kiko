# Kiko - 일본어 학습 플랫폼

## 프로젝트 개요
유튜브 영상 기반 일본어 학습 MVP. 자막 동기화 + LLM 번역 검증.

## Tech Stack
- Next.js 14 (App Router) + TypeScript
- Tailwind CSS (Hand-Drawn 디자인 시스템)
- Vitest + Playwright
- pnpm

## 주요 명령어
- `pnpm dev` - 개발 서버
- `pnpm build` - 프로덕션 빌드
- `pnpm test` - Vitest 테스트
- `pnpm test:e2e` - Playwright E2E 테스트

## API 키
- YouTube Data API v3: `.env.local` → `YOUTUBE_API_KEY`
- Translation Verification: 서버 전용 `LLM_API_KEY`, `LLM_BASE_URL`(기본 OpenAI v1), `LLM_MODEL`(기본 gpt-4o-mini). 운영 Compose는 OmniRoute 사용.

## 디자인 시스템
- `.claude/STYLE.md` 참조
- Hand-Drawn 스타일: wobbly borders, hard offset shadows, 수기체 폰트
- 색상: #fdfbf7 (배경), #2d2d2d (전경), #ff4d4d (강조), #2d5da1 (보조)

## 아키텍처
- LLM: 전략 패턴 (`LLMProvider` 인터페이스 → OpenAI 구현체)
- YouTube: Data API v3 + 자막 추출
- 공용 DB (`src/lib/db.ts`): `node:sqlite`(`DatabaseSync`, Node 22+) 단일 연결(WAL + `foreign_keys = ON`). `DATABASE_PATH` → `TRANSCRIPT_CACHE_PATH` → `data/kiko.db` 폴백. 테이블: `transcripts`, `auth_profile`, `membership_state`, `subscription`, `verify_usage`.
- 자막 캐시: 공용 DB를 사용하는 `TranscriptCache`에 `videoId` 키로 저장, 캐시 우선 조회.
- 인증·멤버십: `321_auth` SSO 연동(`src/lib/env.ts`, `src/lib/auth.ts`, `src/lib/session.ts`, `src/lib/membership.ts`, `src/lib/users.ts`, `src/lib/deletion-sync.ts`, `src/instrumentation.ts`, `src/middleware.ts`), `/api/me`, `/api/logout`, `/api/membership` 라우트. 서버 시작 시 `instrumentation.ts`가 `syncKikoDeletions` 주기 스케줄러(`DELETION_SYNC_INTERVAL_MS`, 기본 5분)를 등록해 `321_auth` `/deletions` 탈퇴 큐를 동기화. SSO 미설정 시에도 공개 기능(`/`, `/api/youtube`, `/api/verify`, `/api/verify/usage`)은 정상 동작.
- 검증 쿼터 (`src/lib/quota.ts`, `src/lib/quota-types.ts`): 비로그인 체험(`TRIAL_VERIFY_LIMIT`, 기본 3회, 서명 `kiko_trial` HttpOnly 쿠키 + 서버 `tid`/IP 버킷), 로그인 Free 월간(`FREE_MONTHLY_VERIFY_LIMIT`, 기본 30회, UTC `YYYY-MM` 기준 SQLite `verify_usage`), Pro/`pro_grace` 무제한(통계 기록). LLM/폭주 실패 시 예약 쿼터 롤백. `/api/verify/usage`로 사용량 조회.
- 구독·결제 (`src/lib/billing.ts`, `@polar-sh/sdk`): Polar Pro 월간/연간 Checkout(`GET /api/billing/checkout`), Customer Portal(`GET /api/billing/portal`), 구독 상태 조회(`GET /api/billing/status`), HMAC 검증 웹훅(`POST /api/billing/webhook`, 멱등/순서역전 방어 및 해지/미납/취소 시 7일 `grace_until`). `POLAR_*` 미설정 시 결제 엔드포인트만 503 비활성화. `/api/membership` 탈퇴 및 `syncKikoDeletions`에서 활성 Polar 구독 자동 해지 연동.
- 랜딩·요금제·네비게이션·법적 페이지 (`src/components/Header.tsx`, `src/components/Footer.tsx`, `src/components/PricingSection.tsx`, `src/components/LegalPageShell.tsx`, `src/lib/site.ts`, `/terms`, `/privacy`, `/refund`): 공통 헤더(브랜드/요금제/학습 기록/로그인·계정+Pro 배지), 월간($5)/연간($49, 약 18% 할인) 토글 요금제 섹션(`#pricing`), Polar 심사용 법적 페이지 및 공통 푸터.
- 계정·구독 관리 및 상태 배너 (`src/app/account/page.tsx`, `src/components/AccountClient.tsx`, `src/components/WithdrawConfirmDialog.tsx`, `src/components/GracePeriodBanner.tsx`, `src/lib/billing-types.ts`): 계정 정보·로그아웃(`/api/logout`), Free/Polar Pro/수동 부여 Pro/유예 기간(`pro_grace`)별 구독·사용량 표시, `?checkout=success` 웹훅 반영 폴링 배너, `pro_grace` 7일 유예 경고 배너(`/account`·`LearnView`), 확인 다이얼로그 포함 서비스 탈퇴(`POST /api/membership`).
- 관리자 유저/구독 API (`src/lib/require-admin.ts`, `src/lib/admin-users.ts`, `src/lib/admin-types.ts`, `/api/admin/users`, `/api/admin/users/[authUserId]/subscription`): `321_auth` `isAdminUser` 권한 검증(401/403/503), `auth_profile`·`subscription`·당월 `verify_usage` 조인 조회(검색/플랜 필터/페이지네이션), 수동 Pro 부여/해제(ISO 날짜 검증 및 활성 Polar 유료 구독 충돌 409 방어).
- 관리자 화면 및 네비게이션 (`src/app/admin/page.tsx`, `src/components/AdminUsersClient.tsx`, `src/components/ManualProDialog.tsx`, `src/lib/admin-format.ts`, `src/components/Header.tsx`): 서버 `verifyAdminBySid` 가드(401 로그인 리다이렉트·403/503 안내), 이메일/이름/ID 검색·플랜 필터(`전체`/`Pro`/`Free`)·페이지네이션 테이블, 수동 Pro 부여(`PUT`)/해제(`DELETE`) 및 활성 Polar 구독 변경 비활성 다이얼로그, `Header`의 `isAdmin === true` 전용 `/admin` 링크.
- 퍼널 분석·세션 리플레이·SEO (`src/lib/analytics.ts`, `src/components/ClarityScript.tsx`, `src/lib/site.ts`, `src/app/layout.tsx`, `src/app/robots.ts`, `src/app/sitemap.ts`): GA4 퍼널 이벤트 6종(`pricing_view`, `pricing_interval_toggle`, `checkout_click`, `checkout_success`, `verify_attempt`, `verify_quota_hit`) 안전 래퍼, 프로덕션 전용 Microsoft Clarity(`NEXT_PUBLIC_CLARITY_ID`) 및 PII 마스킹(`data-clarity-mask="true"`, `/privacy` 고지), `metadataBase`/canonical/OpenGraph/Twitter 메타데이터, `/account`·`/admin` noindex, `robots.txt` 및 `sitemap.xml`.
- 디자인 토큰·컴포넌트 (`tailwind.config.ts`, `src/app/globals.css`, `src/components/ui/Card.tsx`, `src/components/ui/Input.tsx`): `success`/`danger`/`warning` 시맨틱 컬러 토큰(텍스트·보더·연한 배경) 및 CSS 변수, `PRETENDARD` 스택 뒤 일본어 폰트 폴백(`Hiragino Sans`, `Hiragino Kaku Gothic ProN`, `Noto Sans JP`, `Yu Gothic`), 에러·오답·유예 경고 상태 시맨틱 컬러 통일, `Card` `padding` prop(`none`/`sm`/`md`) 및 기본 `p-6` 충돌 방지.
- 자막 동기화: YouTube IFrame API onStateChange + 타임스탬프 매칭

## 작업 플로우
모든 작업은 `dev-flow`로 시작한다.
- **이슈 인입**: `gh-issue` 스킬 ("이슈 가져와") → 스코프 grilling → planner
- **계획**: `planner` 에이전트 (트랙 판별 + `tmp/TODO.md`)
- **구현**: `dev-workflow` 스킬 (light/heavy 트랙)
- **리뷰**: `review-gate` 스킬 (머지 전 필수)
- **릴리즈**: `release` 스킬 ("릴리즈 하자") — main push → 자동 배포
- **도메인 용어/결정**: `CONTEXT.md` (ubiquitous language) 유지

## 작업 규칙
1. TDD: 테스트 먼저 → 구현 → 리팩토링
2. 모든 테스트 통과 전 다음 태스크 진행 금지
3. 각 태스크 완료 시 CLAUDE.md 업데이트
4. 커버리지 80% 이상 유지

## 진행 상황
- [x] Phase 0: 프로젝트 초기화
- [x] Phase 1: YouTube URL 파싱
- [x] Phase 2: YouTube API 연동
- [x] Phase 3: 일본어 감지
- [x] Phase 4: 영상 플레이어 & 자막 동기화
- [x] Phase 5: LLM 번역 검증
- [x] Phase 6: 통합 & E2E

## #25 학습 기록
- 검증 결과를 localStorage에 누적하고 학습 기록 화면에서 오답 우선 조회.
- LearnView에서 클릭한 자막을 번역 검증하며 키 입력 UI 없이 서버 게이트웨이 사용.
- `LLM_API_KEY` 미설정 시 503. 실제 LLM 호출은 테스트에서 mock 처리.
- 리뷰 보완: 서버 프로세스 전체 분당 20회/24시간 200회/동시 2회 제한(429 + Retry-After), 본문 16KiB 및 각 입력 2,000자 제한. provider는 30초 timeout 및 출력 1,000토큰 제한.
- 판정 응답은 서버/provider/UI/저장 시 구조 검사. 기록 로드 시 잘못된 원소만 제외하고 정상 기록 보존.

## 테스트 현황
- 단위/통합 테스트: 39개 파일, 253 테스트
- E2E 테스트: 1개 파일, 6 테스트
- 전체 통과 (typecheck + build 포함)

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
