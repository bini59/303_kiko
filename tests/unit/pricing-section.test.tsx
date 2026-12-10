// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PricingSection } from "@/components/PricingSection";

afterEach(() => {
  cleanup();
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
});
