// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import TermsPage from "@/app/terms/page";
import PrivacyPage from "@/app/privacy/page";
import RefundPage from "@/app/refund/page";

afterEach(() => {
  cleanup();
});

describe("Legal pages", () => {
  it("renders /terms with service details, AI disclaimer, prohibited acts, and subscription terms", () => {
    const { container } = render(<TermsPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: "이용약관" })
    ).toBeInTheDocument();
    expect(container.textContent).toContain("321 SSO");
    expect(container.textContent).toContain("AI 번역 검증 면책");
    expect(container.textContent).toContain("금지 행위");
    expect(container.textContent).toContain("Polar");
    expect(container.textContent).toContain("$5");
    expect(container.textContent).toContain("$49");
    expect(screen.getAllByRole("link", { name: "support@bini59.dev" }).length).toBeGreaterThan(0);
  });

  it("renders /privacy with SSO data, usage, third-party processors, and deletion policy", () => {
    const { container } = render(<PrivacyPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: "개인정보처리방침" })
    ).toBeInTheDocument();
    expect(container.textContent).toContain("321 SSO");
    expect(container.textContent).toContain("YouTube");
    expect(container.textContent).toContain("LLM");
    expect(container.textContent).toContain("Polar");
    expect(container.textContent).toContain("Google Analytics 4");
    expect(container.textContent).toContain("Microsoft Clarity");
    expect(container.textContent).toContain("마스킹");
    expect(container.textContent).toContain("탈퇴");
    expect(container.textContent).toContain("localStorage");
    expect(screen.getAllByRole("link", { name: "support@bini59.dev" }).length).toBeGreaterThan(0);
  });

  it("renders /refund with Polar MoR, auto-renewal, cancellation, 7-day grace period, and refund rules", () => {
    const { container } = render(<RefundPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: "환불정책" })
    ).toBeInTheDocument();
    expect(container.textContent).toContain("Merchant of Record");
    expect(container.textContent).toContain("Polar");
    expect(container.textContent).toContain("자동 갱신");
    expect(container.textContent).toContain("7일 유예 기간");
    expect(container.textContent).toContain("$5/월");
    expect(container.textContent).toContain("$49/년");
    expect(screen.getAllByRole("link", { name: "support@bini59.dev" }).length).toBeGreaterThan(0);
  });
});
