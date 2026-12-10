import type { Metadata } from "next";
import { GoogleAnalytics } from "@next/third-parties/google";
import { ClarityScript } from "@/components/ClarityScript";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { getSiteUrl, SERVICE_NAME } from "@/lib/site";
import "./globals.css";

// GA4 측정 ID. 공개 식별자라 기본값을 코드에 두고, 필요 시 NEXT_PUBLIC_GA_ID로 override.
const GA_ID = process.env.NEXT_PUBLIC_GA_ID ?? "G-FCYK67GKZS";
// 개발 환경 데이터 오염을 막기 위해 프로덕션 빌드에서만 로드.
const GA_ENABLED = process.env.NODE_ENV === "production" && !!GA_ID;

const SITE_TITLE = `${SERVICE_NAME} - 일본어 학습 플랫폼`;
const SITE_DESCRIPTION =
  "유튜브 영상 자막 동기화와 AI 번역 검증으로 실전 일본어를 학습하세요.";

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "ko_KR",
    siteName: SERVICE_NAME,
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: "/",
  },
  twitter: {
    card: "summary",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <body className="antialiased min-h-screen flex flex-col">
        <Header />
        <div className="flex-1">{children}</div>
        <Footer />
        <ClarityScript />
      </body>
      {GA_ENABLED ? <GoogleAnalytics gaId={GA_ID} /> : null}
    </html>
  );
}
