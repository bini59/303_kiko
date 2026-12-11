// @vitest-environment jsdom
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { GracePeriodBanner } from "@/components/GracePeriodBanner";
import { LearnView } from "@/components/LearnView";

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("GracePeriodBanner", () => {
  it("renders formatted UTC expiry date and Link CTA for internal routes", () => {
    render(
      <GracePeriodBanner
        graceUntil="2026-12-20T09:30:00.000Z"
        ctaHref="/account"
        ctaLabel="구독 갱신하기"
      />
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Pro 유예 기간이 진행 중입니다");
    expect(alert).toHaveTextContent("2026년 12월 20일 (UTC)까지");
    expect(alert).toHaveClass(
      "border-warning-border",
      "bg-warning-soft",
      "text-warning-text"
    );
    expect(alert.className).not.toMatch(/amber-/);
    expect(
      screen.getByRole("link", { name: "구독 갱신하기" })
    ).toHaveAttribute("href", "/account");
  });

  it("uses fallback copy when graceUntil is null and renders anchor for /api/ CTAs", () => {
    render(
      <GracePeriodBanner
        graceUntil={null}
        ctaHref="/api/billing/portal"
        ctaLabel="구독 갱신하기"
      />
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "7일 유예 기간 동안 Pro 혜택이 유지되며"
    );
    expect(
      screen.getByRole("link", { name: "구독 갱신하기" })
    ).toHaveAttribute("href", "/api/billing/portal");
  });
});

describe("LearnView pro_grace banner", () => {
  it("shows 7-day grace banner at top of LearnView with graceUntil date and /account CTA when plan is pro_grace", async () => {
    const fetchMock = vi.spyOn(global, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/verify/usage")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            authenticated: true,
            loginUrl: null,
            usage: {
              plan: "pro_grace",
              used: 5,
              limit: null,
              remaining: null,
              resetAt: "2027-01-01T00:00:00.000Z",
            },
          }),
        } as Response;
      }
      if (url.startsWith("/api/billing/status")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            effectivePlan: "pro_grace",
            status: "past_due",
            source: "polar",
            currentPeriodEnd: "2026-12-10T00:00:00.000Z",
            graceUntil: "2026-12-17T00:00:00.000Z",
            expiresAt: "2026-12-17T00:00:00.000Z",
            isPro: true,
            billingConfigured: true,
            usage: {
              plan: "pro_grace",
              used: 5,
              limit: null,
              remaining: null,
              resetAt: "2027-01-01T00:00:00.000Z",
            },
          }),
        } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    });

    render(
      <LearnView
        videoId="vid-1"
        videoInfo={{
          id: "vid-1",
          title: "테스트 영상",
          channelTitle: "채널",
          thumbnail: "https://example.com/t.jpg",
          duration: "PT1M",
        }}
        transcript={[{ text: "こんにちは", start: 0, duration: 2 }]}
        activeIndex={0}
        currentTime={0}
        duration={60}
        isPlaying={false}
        playerRef={createRef<HTMLDivElement>()}
        onSeek={vi.fn()}
        onPlay={vi.fn()}
        onPause={vi.fn()}
        onBack={vi.fn()}
      />
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Pro 유예 기간이 진행 중입니다");
    expect(await screen.findByText(/2026년 12월 17일 \(UTC\)/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "구독 갱신하기" })
    ).toHaveAttribute("href", "/account");
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).startsWith("/api/billing/status"))
    ).toBe(true);
  });

  it("does not render grace banner or fetch /api/billing/status for normal free or pro plans", async () => {
    const fetchMock = vi.spyOn(global, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/verify/usage")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            authenticated: true,
            loginUrl: null,
            usage: {
              plan: "pro",
              used: 10,
              limit: null,
              remaining: null,
              resetAt: "2027-01-01T00:00:00.000Z",
            },
          }),
        } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    });

    render(
      <LearnView
        videoId="vid-1"
        videoInfo={null}
        transcript={[{ text: "こんにちは", start: 0, duration: 2 }]}
        activeIndex={0}
        currentTime={0}
        duration={60}
        isPlaying={false}
        playerRef={createRef<HTMLDivElement>()}
        onSeek={vi.fn()}
        onPlay={vi.fn()}
        onPause={vi.fn()}
        onBack={vi.fn()}
      />
    );

    await screen.findByText("Pro 무제한");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).startsWith("/api/billing/status"))
    ).toBe(false);
  });
});
