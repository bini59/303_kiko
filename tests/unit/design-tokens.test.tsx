// @vitest-environment jsdom
import { createRef } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import tailwindConfig from "../../tailwind.config";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { VideoPlayer } from "@/components/VideoPlayer";
import { Landing } from "@/components/Landing";
import { HistoryView } from "@/components/HistoryView";
import type { StudyRecord } from "@/lib/history/storage";

const JAPANESE_FALLBACK_FONTS = [
  '"Hiragino Sans"',
  '"Hiragino Kaku Gothic ProN"',
  '"Noto Sans JP"',
  '"Yu Gothic"',
];

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

describe("design tokens (tailwind.config.ts & globals.css)", () => {
  it("defines success, danger, and warning semantic color tokens in tailwind.config.ts", () => {
    const colors = tailwindConfig.theme?.extend?.colors as Record<
      string,
      Record<string, string>
    >;

    for (const token of ["success", "danger", "warning"] as const) {
      expect(colors[token]).toEqual(
        expect.objectContaining({
          DEFAULT: expect.stringMatching(/^#[0-9a-f]{6}$/i),
          text: expect.stringMatching(/^#[0-9a-f]{6}$/i),
          border: expect.stringMatching(/^#[0-9a-f]{6}$/i),
          soft: expect.stringMatching(/^#[0-9a-f]{6}$/i),
        })
      );
    }
  });

  it("includes Japanese fallback fonts before sans-serif in heading and body stacks", () => {
    const fontFamily = tailwindConfig.theme?.extend?.fontFamily as Record<
      string,
      string[]
    >;

    for (const stackName of ["heading", "body"] as const) {
      const stack = fontFamily[stackName];
      const sansIndex = stack.indexOf("sans-serif");
      expect(sansIndex).toBeGreaterThan(0);
      for (const font of JAPANESE_FALLBACK_FONTS) {
        const idx = stack.indexOf(font);
        expect(idx).toBeGreaterThan(-1);
        expect(idx).toBeLessThan(sansIndex);
      }
    }
  });

  it("defines semantic CSS variables and Japanese fallback fonts in globals.css", () => {
    const css = readFileSync(
      resolve(process.cwd(), "src/app/globals.css"),
      "utf8"
    );

    for (const prefix of ["--color-success", "--color-danger", "--color-warning"]) {
      expect(css).toContain(`${prefix}:`);
      expect(css).toContain(`${prefix}-text:`);
      expect(css).toContain(`${prefix}-border:`);
      expect(css).toContain(`${prefix}-soft:`);
    }

    for (const font of JAPANESE_FALLBACK_FONTS) {
      expect(css).toContain(font);
    }
  });
});

describe("Card padding and VideoPlayer", () => {
  it("uses p-6 by default and resolves padding prop without p-6 collision", () => {
    const { container, rerender } = render(<Card>기본 카드</Card>);
    expect(container.firstChild).toHaveClass("p-6");

    rerender(<Card padding="none">패딩 없음</Card>);
    expect(container.firstChild).toHaveClass("p-0");
    expect(container.firstChild).not.toHaveClass("p-6");

    rerender(<Card padding="sm">작은 패딩</Card>);
    expect(container.firstChild).toHaveClass("p-4");
    expect(container.firstChild).not.toHaveClass("p-6");

    rerender(<Card padding="md">중간 패딩</Card>);
    expect(container.firstChild).toHaveClass("p-6");

    rerender(<Card className="overflow-hidden p-0">클래스 p-0</Card>);
    expect(container.firstChild).toHaveClass("overflow-hidden", "p-0");
    expect(container.firstChild).not.toHaveClass("p-6");

    rerender(<Card className="sm:p-8">반응형 패딩</Card>);
    expect(container.firstChild).toHaveClass("p-6", "sm:p-8");
  });

  it("renders VideoPlayer Card with p-0 and without p-6", () => {
    const { container } = render(
      <VideoPlayer playerRef={createRef<HTMLDivElement>()} title="テスト動画" />
    );
    expect(container.firstChild).toHaveClass("overflow-hidden", "p-0");
    expect(container.firstChild).not.toHaveClass("p-6");
  });
});

describe("semantic error and result states", () => {
  it("renders Input error state with danger border, ring, aria-invalid, and text-danger", () => {
    const { rerender } = render(<Input aria-label="URL" />);
    const normalInput = screen.getByLabelText("URL");
    expect(normalInput).toHaveClass("border-line", "focus:border-accent");
    expect(normalInput).not.toHaveAttribute("aria-invalid");

    rerender(<Input aria-label="URL" error="잘못된 URL입니다" />);
    const errorInput = screen.getByLabelText("URL");
    expect(errorInput).toHaveClass(
      "border-danger",
      "focus:border-danger",
      "focus:ring-danger/30"
    );
    expect(errorInput).toHaveAttribute("aria-invalid", "true");
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("잘못된 URL입니다");
    expect(alert).toHaveClass("text-danger");
    expect(alert).not.toHaveClass("text-accent");
  });

  it("renders Landing error message with text-danger instead of text-accent", () => {
    render(<Landing onSubmit={vi.fn()} error="영상을 불러올 수 없습니다" />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("영상을 불러올 수 없습니다");
    expect(alert).toHaveClass("text-danger");
    expect(alert).not.toHaveClass("text-accent");
  });

  it("renders HistoryView badges and recommended translation with success/danger semantic tokens", () => {
    const records: StudyRecord[] = [
      {
        id: "rec-wrong",
        videoId: "vid-1",
        entry: { text: "おはようございます", start: 0, duration: 2 },
        userTranslation: "안녕",
        result: {
          isCorrect: false,
          score: 35,
          correctedTranslation: "좋은 아침입니다",
          explanation: "아침 인사입니다.",
        },
        verifiedAt: "2026-12-10T00:00:00.000Z",
      },
      {
        id: "rec-correct",
        videoId: "vid-1",
        entry: { text: "ありがとうございます", start: 5, duration: 2 },
        userTranslation: "감사합니다",
        result: {
          isCorrect: true,
          score: 100,
          correctedTranslation: "감사합니다",
          explanation: "정확합니다.",
        },
        verifiedAt: "2026-12-10T00:01:00.000Z",
      },
    ];

    render(<HistoryView records={records} onBack={vi.fn()} />);

    const wrongBadge = screen.getByText("오답 · 35점");
    expect(wrongBadge).toHaveClass(
      "bg-danger-soft",
      "text-danger-text",
      "border-danger-border"
    );
    expect(wrongBadge).not.toHaveClass("text-accent");

    const recommended = screen.getByText("추천 번역: 좋은 아침입니다");
    expect(recommended).toHaveClass("text-success");
    expect(recommended).not.toHaveClass("text-accent");

    const correctBadge = screen.getByText("정답 · 100점");
    expect(correctBadge).toHaveClass(
      "bg-success-soft",
      "text-success-text",
      "border-success-border"
    );
  });
});
