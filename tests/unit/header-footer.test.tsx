// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  Header,
  KIKO_GO_HOME_EVENT,
  KIKO_OPEN_HISTORY_EVENT,
} from "@/components/Header";
import { Footer } from "@/components/Footer";

const mockPush = vi.fn();
let mockPathname = "/";

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    push: mockPush,
  }),
}));

function mockHeaderFetch({
  usageStatus = 200,
  usageBody,
  meStatus = 200,
  meBody,
}: {
  usageStatus?: number;
  usageBody?: unknown;
  meStatus?: number;
  meBody?: unknown;
}) {
  return vi.spyOn(global, "fetch").mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("/api/verify/usage")) {
      return {
        ok: usageStatus >= 200 && usageStatus < 300,
        status: usageStatus,
        json: async () => usageBody,
      } as Response;
    }
    if (url.startsWith("/api/me")) {
      return {
        ok: meStatus >= 200 && meStatus < 300,
        status: meStatus,
        json: async () => meBody,
      } as Response;
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({}),
    } as Response;
  });
}

beforeEach(() => {
  mockPathname = "/";
  mockPush.mockReset();
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Header", () => {
  it("renders brand without h1, pricing link, history button, and guest loginUrl", async () => {
    mockHeaderFetch({
      usageBody: {
        authenticated: false,
        loginUrl: "https://auth.bini59.dev/login?client_id=kiko",
        usage: { plan: "trial", used: 0, limit: 3, remaining: 3, resetAt: null },
      },
    });

    render(<Header />);

    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Kiko" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "요금제" })).toHaveAttribute(
      "href",
      "/#pricing"
    );
    expect(
      screen.getByRole("button", { name: "학습 기록" })
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "로그인" })).toHaveAttribute(
        "href",
        "https://auth.bini59.dev/login?client_id=kiko"
      );
    });
  });

  it("falls back to /account login link when SSO loginUrl is null", async () => {
    mockHeaderFetch({
      usageBody: {
        authenticated: false,
        loginUrl: null,
        usage: { plan: "trial", used: 0, limit: 3, remaining: 3, resetAt: null },
      },
    });

    render(<Header />);

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "로그인" })).toHaveAttribute(
        "href",
        "/account"
      );
    });
  });

  it("renders authenticated Free user name without Pro badge", async () => {
    mockHeaderFetch({
      usageBody: {
        authenticated: true,
        loginUrl: null,
        usage: {
          plan: "free",
          used: 5,
          limit: 30,
          remaining: 25,
          resetAt: "2027-01-01T00:00:00.000Z",
        },
      },
      meBody: { userId: "u1", name: "유빈" },
    });

    render(<Header />);

    const accountLink = await screen.findByRole("link", { name: "유빈" });
    expect(accountLink).toHaveAttribute("href", "/account");
    expect(screen.queryByText("Pro")).not.toBeInTheDocument();
  });

  it.each(["pro", "pro_grace"] as const)(
    "renders Pro badge for authenticated %s plan",
    async (plan) => {
      mockHeaderFetch({
        usageBody: {
          authenticated: true,
          loginUrl: null,
          usage: {
            plan,
            used: 12,
            limit: null,
            remaining: null,
            resetAt: "2027-01-01T00:00:00.000Z",
          },
        },
        meBody: { userId: "u2", name: "유빈" },
      });

      render(<Header />);

      await screen.findByText("Pro");
      expect(
        screen.getByRole("link", { name: /유빈\s*Pro/ })
      ).toHaveAttribute("href", "/account");
    }
  );

  it("renders account link when membership is blocked (403)", async () => {
    mockHeaderFetch({
      usageStatus: 403,
      usageBody: { error: "forbidden" },
    });

    render(<Header />);

    const accountLink = await screen.findByRole("link", { name: "계정" });
    expect(accountLink).toHaveAttribute("href", "/account");
  });

  it("dispatches open-history event on / and navigates to /?view=history on subpages", async () => {
    mockHeaderFetch({
      usageBody: {
        authenticated: false,
        loginUrl: null,
        usage: { plan: "trial", used: 0, limit: 3, remaining: 3, resetAt: null },
      },
    });

    const openHistoryListener = vi.fn();
    const goHomeListener = vi.fn();
    window.addEventListener(KIKO_OPEN_HISTORY_EVENT, openHistoryListener);
    window.addEventListener(KIKO_GO_HOME_EVENT, goHomeListener);

    const { unmount } = render(<Header />);
    await screen.findByRole("link", { name: "로그인" });
    fireEvent.click(screen.getByRole("button", { name: "학습 기록" }));
    expect(openHistoryListener).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("link", { name: "Kiko" }));
    expect(goHomeListener).toHaveBeenCalledTimes(1);

    unmount();
    window.removeEventListener(KIKO_OPEN_HISTORY_EVENT, openHistoryListener);
    window.removeEventListener(KIKO_GO_HOME_EVENT, goHomeListener);

    mockPathname = "/terms";
    render(<Header />);
    await screen.findByRole("link", { name: "로그인" });
    fireEvent.click(screen.getByRole("button", { name: "학습 기록" }));
    expect(mockPush).toHaveBeenCalledWith("/?view=history");
  });

  it("hides /admin link for guests, non-admin users, blocked users, and /api/me failures", async () => {
    // 1. Guest
    mockHeaderFetch({
      usageBody: {
        authenticated: false,
        loginUrl: null,
        usage: { plan: "trial", used: 0, limit: 3, remaining: 3, resetAt: null },
      },
    });
    const { unmount: unmountGuest } = render(<Header />);
    await screen.findByRole("link", { name: "로그인" });
    expect(screen.queryByRole("link", { name: "관리자" })).not.toBeInTheDocument();
    unmountGuest();

    // 2. Authenticated non-admin (isAdmin: false)
    mockHeaderFetch({
      usageBody: {
        authenticated: true,
        loginUrl: null,
        usage: { plan: "free", used: 1, limit: 30, remaining: 29, resetAt: null },
      },
      meBody: { userId: "u-member", name: "멤버", isAdmin: false },
    });
    const { unmount: unmountMember } = render(<Header />);
    await screen.findByRole("link", { name: "멤버" });
    expect(screen.queryByRole("link", { name: "관리자" })).not.toBeInTheDocument();
    unmountMember();

    // 3. Authenticated when /api/me omits isAdmin or returns 500
    mockHeaderFetch({
      usageBody: {
        authenticated: true,
        loginUrl: null,
        usage: { plan: "free", used: 1, limit: 30, remaining: 29, resetAt: null },
      },
      meStatus: 500,
      meBody: { error: "boom" },
    });
    const { unmount: unmountFail } = render(<Header />);
    await screen.findByRole("link", { name: "계정" });
    expect(screen.queryByRole("link", { name: "관리자" })).not.toBeInTheDocument();
    unmountFail();

    // 4. Blocked (403)
    mockHeaderFetch({
      usageStatus: 403,
      usageBody: { error: "forbidden" },
    });
    render(<Header />);
    await screen.findByRole("link", { name: "계정" });
    expect(screen.queryByRole("link", { name: "관리자" })).not.toBeInTheDocument();
  });

  it("exposes /admin link only when authenticated user has isAdmin === true and marks active route", async () => {
    mockPathname = "/admin";
    mockHeaderFetch({
      usageBody: {
        authenticated: true,
        loginUrl: null,
        usage: { plan: "pro", used: 0, limit: null, remaining: null, resetAt: null },
      },
      meBody: { userId: "u-admin", name: "운영자", isAdmin: true },
    });

    render(<Header />);

    const adminLink = await screen.findByRole("link", { name: "관리자" });
    expect(adminLink).toHaveAttribute("href", "/admin");
    expect(adminLink).toHaveAttribute("aria-current", "page");
  });
});

describe("Footer", () => {
  it("renders service name, support email, legal links, and no open-source/MIT/GitHub copy", () => {
    const { container } = render(<Footer />);

    expect(screen.getByText("Kiko")).toBeInTheDocument();
    const emailLink = screen.getByRole("link", { name: "support@bini59.dev" });
    expect(emailLink).toHaveAttribute("href", "mailto:support@bini59.dev");

    expect(screen.getByRole("link", { name: "이용약관" })).toHaveAttribute(
      "href",
      "/terms"
    );
    expect(
      screen.getByRole("link", { name: "개인정보처리방침" })
    ).toHaveAttribute("href", "/privacy");
    expect(screen.getByRole("link", { name: "환불정책" })).toHaveAttribute(
      "href",
      "/refund"
    );

    const text = container.textContent ?? "";
    expect(text).not.toMatch(/MIT|GitHub|오픈소스|open\s*source/i);
  });
});
