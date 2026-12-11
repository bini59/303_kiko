// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PricingSection } from "@/components/PricingSection";

afterEach(() => {
  cleanup();
  delete window.gtag;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PricingSection", () => {
  it("defaults to yearly billing ($49) with 18% discount badge and checkout link", () => {
    const { container } = render(<PricingSection />);

    expect(container.querySelector("section#pricing")).toBeInTheDocument();

    const yearlyBtn = screen.getByRole("button", { name: /연간/ });
    const monthlyBtn = screen.getByRole("button", { name: "월간" });
    expect(yearlyBtn).toHaveAttribute("aria-pressed", "true");
    expect(monthlyBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("약 18% 할인")).toBeInTheDocument();

    expect(screen.getByText("$0")).toBeInTheDocument();
    expect(screen.getByText("$49")).toBeInTheDocument();
    expect(screen.queryByText("$5")).not.toBeInTheDocument();

    const proCta = screen.getByRole("link", { name: "Pro 시작하기" });
    expect(proCta).toHaveAttribute(
      "href",
      "/api/billing/checkout?interval=year"
    );
  });

  it("toggles between monthly ($5) and yearly ($49) pricing and checkout interval", () => {
    render(<PricingSection />);

    const monthlyBtn = screen.getByRole("button", { name: "월간" });
    const yearlyBtn = screen.getByRole("button", { name: /연간/ });

    fireEvent.click(monthlyBtn);
    expect(monthlyBtn).toHaveAttribute("aria-pressed", "true");
    expect(yearlyBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("$5")).toBeInTheDocument();
    expect(screen.queryByText("$49")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pro 시작하기" })).toHaveAttribute(
      "href",
      "/api/billing/checkout?interval=month"
    );

    fireEvent.click(yearlyBtn);
    expect(yearlyBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("$49")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pro 시작하기" })).toHaveAttribute(
      "href",
      "/api/billing/checkout?interval=year"
    );
  });

  it("renders Free tier details and calls onStartFree without colliding with Hero submit label", () => {
    const onStartFree = vi.fn();
    render(<PricingSection onStartFree={onStartFree} />);

    expect(screen.getAllByText("자막 동기화 무제한")).toHaveLength(2);
    expect(
      screen.getByText("비로그인 체험 가능 (무료 체험 3회)")
    ).toBeInTheDocument();
    expect(
      screen.getByText("로그인 시 월 30회 AI 번역 검증")
    ).toBeInTheDocument();
    expect(screen.getByText("AI 번역 검증 무제한")).toBeInTheDocument();
    expect(screen.getByText("우선 지원")).toBeInTheDocument();

    const freeCta = screen.getByRole("button", { name: "무료로 시작하기" });
    expect(freeCta.textContent).not.toMatch(/학습 시작/i);

    fireEvent.click(freeCta);
    expect(onStartFree).toHaveBeenCalledTimes(1);
  });

  it("tracks pricing_view once on intersection, pricing_interval_toggle on change, and checkout_click", () => {
    const gtag = vi.fn();
    window.gtag = gtag;

    let observerCallback: IntersectionObserverCallback | null = null;
    const disconnect = vi.fn();
    const observe = vi.fn();
    class MockIntersectionObserver {
      constructor(cb: IntersectionObserverCallback) {
        observerCallback = cb;
      }
      observe = observe;
      disconnect = disconnect;
      unobserve = vi.fn();
      takeRecords = vi.fn(() => []);
      root = null;
      rootMargin = "";
      thresholds = [0.2];
    }
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);

    render(<PricingSection />);
    expect(observe).toHaveBeenCalledTimes(1);

    // Non-intersecting callback does not trigger pricing_view
    observerCallback!(
      [{ isIntersecting: false } as IntersectionObserverEntry],
      {} as IntersectionObserver
    );
    expect(gtag).not.toHaveBeenCalled();

    // First intersecting callback triggers pricing_view once and disconnects
    observerCallback!(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver
    );
    expect(gtag).toHaveBeenCalledWith("event", "pricing_view");
    expect(disconnect).toHaveBeenCalledTimes(1);

    // Clicking already-selected "연간" does not fire toggle event
    fireEvent.click(screen.getByRole("button", { name: /연간/ }));
    expect(gtag).toHaveBeenCalledTimes(1);

    // Toggling to month and back to year tracks pricing_interval_toggle
    fireEvent.click(screen.getByRole("button", { name: "월간" }));
    expect(gtag).toHaveBeenCalledWith("event", "pricing_interval_toggle", {
      interval: "month",
    });

    fireEvent.click(
      screen.getByRole("link", { name: "Pro 시작하기" })
    );
    expect(gtag).toHaveBeenCalledWith("event", "checkout_click", {
      interval: "month",
      source: "pricing",
    });
  });
});
