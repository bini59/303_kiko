import type { Config } from "tailwindcss";

const PRETENDARD = [
  '"Pretendard Variable"',
  "Pretendard",
  "-apple-system",
  "BlinkMacSystemFont",
  '"Apple SD Gothic Neo"',
  '"Hiragino Sans"',
  '"Hiragino Kaku Gothic ProN"',
  '"Noto Sans JP"',
  '"Yu Gothic"',
  "sans-serif",
];

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "#f4f5f7", // 앱 캔버스 (뉴트럴 그레이)
        foreground: "#17181c", // 기본 텍스트 (ink)
        card: "#ffffff", // 카드/입력 surface
        muted: "#6b7280", // 보조 본문 텍스트
        faint: "#9aa0aa", // 메타/라벨 (가장 옅음)
        line: "#ecedf0", // 1px 보더
        chip: "#f1f3f6", // 칩/뱃지 배경
        accent: "#3e5bff", // 파란 accent
        success: {
          DEFAULT: "#047857", // 성공/정답 강조·아이콘 (emerald-700)
          text: "#065f46", // 연한 배경 위 성공 텍스트 (emerald-800)
          border: "#6ee7b7", // 성공 배너·카드 1px 보더 (emerald-300)
          soft: "#ecfdf5", // 성공 연한 배경 (emerald-50)
        },
        danger: {
          DEFAULT: "#dc2626", // 에러/오답 강조·보더 (red-600)
          text: "#b91c1c", // 연한 배경 위 에러·오답 텍스트 (red-700)
          border: "#fecaca", // 에러 배너·카드 1px 보더 (red-200)
          soft: "#fef2f2", // 에러·오답 연한 배경 (red-50)
        },
        warning: {
          DEFAULT: "#b45309", // 경고 강조·아이콘 (amber-700)
          text: "#78350f", // 연한 배경 위 경고 텍스트 (amber-900)
          border: "#fcd34d", // 경고 배너·카드 1px 보더 (amber-300)
          soft: "#fffbeb", // 경고 연한 배경 (amber-50)
        },
      },
      fontFamily: {
        heading: PRETENDARD,
        body: PRETENDARD,
      },
      boxShadow: {
        card: "0 1px 2px 0 rgba(20,22,30,0.04)",
      },
    },
  },
  plugins: [],
};
export default config;
