// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import AccountPage from "@/app/account/page";
import { AccountClient } from "@/components/AccountClient";
import { KIKO_AUTH_REFRESH_EVENT } from "@/components/Header";
import type {
  AccountMeResponse,
  BillingStatusResponse,
  MembershipResponse,
} from "@/lib/billing-types";

const mockPush = vi.fn();
const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
}));

const DEFAULT_ME: AccountMeResponse = {
  userId: "u1",
  email: "taro@example.com",
  name: "타로",
  avatarUrl: null,
  isAdmin: false,
};

const DEFAULT_MEMBERSHIP: MembershipResponse = {
  userId: "u1",
  clientId: "kiko",
  state: "active",
  version: 3,
  cleanupId: null,
  cleanupPending: false,
  rejoinRecovery: false,
  accountUrl: "https://auth.bini59.dev/client",
};

function makeBilling(
  overrides: Partial<BillingStatusResponse> = {}
): BillingStatusResponse {
  return {
    effectivePlan: "free",
    status: "free",
    source: "none",
    currentPeriodEnd: null,
    graceUntil: null,
    expiresAt: null,
    isPro: false,
    billingConfigured: true,
    usage: {
      plan: "free",
      used: 12,
      limit: 30,
      remaining: 18,
      resetAt: "2027-01-01T00:00:00.000Z",
    },
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

interface MockHandlers {
  me?: () => Response | Promise<Response>;
  billing?: () => Response | Promise<Response>;
  membershipGet?: () => Response | Promise<Response>;
  membershipPost?: (init?: RequestInit) => Response | Promise<Response>;
  logout?: (init?: RequestInit) => Response | Promise<Response>;
}

function setupFetchMock(handlers: MockHandlers = {}) {
  return vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.startsWith("/api/membership")) {
      if (method === "POST") {
        return handlers.membershipPost
          ? handlers.membershipPost(init)
          : jsonResponse({ ok: true }, 200);
      }
      return handlers.membershipGet
        ? handlers.membershipGet()
        : jsonResponse(DEFAULT_MEMBERSHIP, 200);
    }
    if (url === "/api/me" || url.startsWith("/api/me?")) {
      return handlers.me ? handlers.me() : jsonResponse(DEFAULT_ME, 200);
    }
    if (url.startsWith("/api/billing/status")) {
      return handlers.billing
        ? handlers.billing()
        : jsonResponse(makeBilling(), 200);
    }
    if (url.startsWith("/api/logout") && method === "POST") {
      return handlers.logout
        ? handlers.logout(init)
        : jsonResponse({ ok: true }, 200);
    }

    return jsonResponse({ error: "not found" }, 404);
  });
}

beforeEach(() => {
  mockPush.mockReset();
  mockRefresh.mockReset();
  document.cookie = "csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  delete window.gtag;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AccountPage & AccountClient", () => {
  it("renders Free user info, monthly progress bar, reset date, upgrade links, and handles logout", async () => {
    const authRefreshSpy = vi.fn();
    window.addEventListener(KIKO_AUTH_REFRESH_EVENT, authRefreshSpy);

    const fetchMock = setupFetchMock({
      billing: () => jsonResponse(makeBilling()),
    });

    render(<AccountPage />);

    await screen.findByText("타로");
    expect(screen.getByText("taro@example.com")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /321 계정 관리/ })).toHaveAttribute(
      "href",
      "https://auth.bini59.dev/client"
    );

    expect(screen.getByTestId("plan-badge")).toHaveTextContent("Free");
    expect(screen.getByText("12 / 30회")).toBeInTheDocument();
    const progressbar = screen.getByRole("progressbar", {
      name: "이번 달 AI 번역 검증 사용량",
    });
    expect(progressbar).toHaveAttribute("aria-valuenow", "12");
    expect(progressbar).toHaveAttribute("aria-valuemax", "30");
    expect(screen.getByText(/다음 리셋일: 2027년 1월 1일 \(UTC\)/)).toBeInTheDocument();

    expect(
      screen.getByRole("link", { name: "월간 Pro ($5/월)" })
    ).toHaveAttribute("href", "/api/billing/checkout?interval=month");
    expect(
      screen.getByRole("link", { name: "연간 Pro ($49/년 · 약 18% 할인)" })
    ).toHaveAttribute("href", "/api/billing/checkout?interval=year");

    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/");
    });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(authRefreshSpy).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/logout", { method: "POST" });

    window.removeEventListener(KIKO_AUTH_REFRESH_EVENT, authRefreshSpy);
  });

  it("disables Free upgrade buttons and shows notice when billingConfigured is false", async () => {
    setupFetchMock({
      billing: () => jsonResponse(makeBilling({ billingConfigured: false })),
    });

    render(<AccountClient />);

    await screen.findByTestId("plan-badge");
    expect(
      screen.getByRole("button", { name: "월간 Pro ($5/월)" })
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "연간 Pro ($49/년)" })
    ).toBeDisabled();
    expect(
      screen.getByText(
        "현재 결제 기능이 설정되지 않아 업그레이드를 이용할 수 없습니다."
      )
    ).toBeInTheDocument();
  });

  it("renders Polar Pro active & canceled states with unlimited usage and Polar portal link", async () => {
    const activeBilling = makeBilling({
      effectivePlan: "pro",
      status: "active",
      source: "polar",
      currentPeriodEnd: "2027-02-10T00:00:00.000Z",
      expiresAt: "2027-02-10T00:00:00.000Z",
      isPro: true,
      usage: {
        plan: "pro",
        used: 42,
        limit: null,
        remaining: null,
        resetAt: "2027-01-01T00:00:00.000Z",
      },
    });
    setupFetchMock({
      billing: () => jsonResponse(activeBilling),
    });

    const { unmount } = render(<AccountClient />);

    await screen.findByText("이번 달 42회 사용 · 무제한");
    expect(screen.getByTestId("plan-badge")).toHaveTextContent("Pro");
    expect(screen.getByText("다음 결제일:")).toBeInTheDocument();
    expect(screen.getByText("2027년 2월 10일 (UTC)")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "구독 관리 (Polar 포털)" })
    ).toHaveAttribute("href", "/api/billing/portal");

    unmount();

    setupFetchMock({
      billing: () =>
        jsonResponse({
          ...activeBilling,
          status: "canceled",
          billingConfigured: false,
        }),
    });

    render(<AccountClient />);
    await screen.findByText("구독 만료일:");
    expect(
      screen.getByText(
        "구독 해지가 예약되어 있으며, 만료일 이후 7일 유예 기간이 제공됩니다."
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "구독 관리 (Polar 포털)" })
    ).toBeDisabled();
  });

  it("renders Manual Pro with optional expiry date and hides Polar portal button", async () => {
    setupFetchMock({
      billing: () =>
        jsonResponse(
          makeBilling({
            effectivePlan: "pro",
            status: "manual",
            source: "manual",
            currentPeriodEnd: "2027-06-30T00:00:00.000Z",
            expiresAt: "2027-06-30T00:00:00.000Z",
            isPro: true,
            usage: {
              plan: "pro",
              used: 8,
              limit: null,
              remaining: null,
              resetAt: "2027-01-01T00:00:00.000Z",
            },
          })
        ),
    });

    const { unmount } = render(<AccountClient />);

    await screen.findByText("이번 달 8회 사용 · 무제한");
    expect(screen.getByTestId("plan-badge")).toHaveTextContent("Pro (수동 부여)");
    expect(screen.getByText("2027년 6월 30일 (UTC)")).toBeInTheDocument();
    expect(
      screen.getByText(/관리자가 수동으로 부여한 Pro 플랜입니다/)
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Polar 포털/ })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Polar 포털/ })
    ).not.toBeInTheDocument();

    unmount();

    setupFetchMock({
      billing: () =>
        jsonResponse(
          makeBilling({
            effectivePlan: "pro",
            status: "manual",
            source: "manual",
            currentPeriodEnd: null,
            expiresAt: null,
            isPro: true,
            usage: {
              plan: "pro",
              used: 0,
              limit: null,
              remaining: null,
              resetAt: "2027-01-01T00:00:00.000Z",
            },
          })
        ),
    });

    render(<AccountClient />);
    await screen.findByText("무기한");
  });

  it("renders pro_grace warning banner with expiry date and appropriate renewal CTA", async () => {
    setupFetchMock({
      billing: () =>
        jsonResponse(
          makeBilling({
            effectivePlan: "pro_grace",
            status: "past_due",
            source: "polar",
            graceUntil: "2026-12-20T00:00:00.000Z",
            expiresAt: "2026-12-20T00:00:00.000Z",
            isPro: true,
            usage: {
              plan: "pro_grace",
              used: 15,
              limit: null,
              remaining: null,
              resetAt: "2027-01-01T00:00:00.000Z",
            },
          })
        ),
    });

    const { unmount } = render(<AccountClient />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Pro 유예 기간이 진행 중입니다");
    expect(alert).toHaveTextContent("2026년 12월 20일 (UTC)");
    expect(screen.getByTestId("plan-badge")).toHaveTextContent("Pro (유예 기간)");
    expect(screen.getByText("이번 달 15회 사용 · 무제한")).toBeInTheDocument();

    const renewLink = screen.getByRole("link", { name: "구독 갱신하기" });
    expect(renewLink).toHaveAttribute("href", "/api/billing/portal");

    unmount();

    // Revoked Polar subscription in grace period points renewal CTA to checkout
    setupFetchMock({
      billing: () =>
        jsonResponse(
          makeBilling({
            effectivePlan: "pro_grace",
            status: "revoked",
            source: "polar",
            graceUntil: "2026-12-22T00:00:00.000Z",
            expiresAt: "2026-12-22T00:00:00.000Z",
            isPro: true,
            usage: {
              plan: "pro_grace",
              used: 3,
              limit: null,
              remaining: null,
              resetAt: "2027-01-01T00:00:00.000Z",
            },
          })
        ),
    });

    render(<AccountClient />);
    const revokedRenew = await screen.findByRole("link", { name: "구독 갱신하기" });
    expect(revokedRenew).toHaveAttribute(
      "href",
      "/api/billing/checkout?interval=month"
    );
    expect(
      screen.getByRole("link", { name: "월간 Pro 다시 구독 ($5/월)" })
    ).toHaveAttribute("href", "/api/billing/checkout?interval=month");
  });

  it("handles ?checkout=success: immediate Pro confirmation & dismiss, and webhook-delay polling", async () => {
    // 1. Immediate Pro confirmation from searchParams
    setupFetchMock({
      billing: () =>
        jsonResponse(
          makeBilling({
            effectivePlan: "pro",
            status: "active",
            source: "polar",
            currentPeriodEnd: "2027-01-10T00:00:00.000Z",
            isPro: true,
            usage: {
              plan: "pro",
              used: 0,
              limit: null,
              remaining: null,
              resetAt: "2027-01-01T00:00:00.000Z",
            },
          })
        ),
    });

    const pageRender = render(
      <AccountPage searchParams={{ checkout: "success" }} />
    );
    await screen.findByText("결제가 완료되었습니다!");
    expect(
      screen.getByText(/Pro 플랜이 활성화되어 무제한 번역 검증을 이용할 수 있습니다/)
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "결제 완료 안내 닫기" })
    );
    expect(screen.queryByText("결제가 완료되었습니다!")).not.toBeInTheDocument();
    pageRender.unmount();

    // 2. Webhook delay polling: first billing response is free, second poll returns pro
    const authRefreshSpy = vi.fn();
    window.addEventListener(KIKO_AUTH_REFRESH_EVENT, authRefreshSpy);

    let billingCalls = 0;
    setupFetchMock({
      billing: () => {
        billingCalls += 1;
        if (billingCalls === 1) {
          return jsonResponse(makeBilling());
        }
        return jsonResponse(
          makeBilling({
            effectivePlan: "pro",
            status: "active",
            source: "polar",
            currentPeriodEnd: "2027-01-10T00:00:00.000Z",
            isPro: true,
            usage: {
              plan: "pro",
              used: 12,
              limit: null,
              remaining: null,
              resetAt: "2027-01-01T00:00:00.000Z",
            },
          })
        );
      },
    });

    const pollingRender = render(
      <AccountClient
        initialCheckoutSuccess
        checkoutPollIntervalMs={10}
        checkoutMaxPolls={3}
      />
    );

    await screen.findByText(
      "결제가 완료되었습니다. 구독 상태를 반영하는 중입니다…"
    );
    await screen.findByText("결제가 완료되었습니다!");
    expect(screen.getByTestId("plan-badge")).toHaveTextContent("Pro");
    expect(authRefreshSpy).toHaveBeenCalled();
    pollingRender.unmount();

    // 3. Exhausted polling shows delayed notice and manual refresh button recovers
    let delayedCalls = 0;
    setupFetchMock({
      billing: () => {
        delayedCalls += 1;
        if (delayedCalls <= 2) {
          return jsonResponse(makeBilling());
        }
        return jsonResponse(
          makeBilling({
            effectivePlan: "pro",
            status: "active",
            source: "polar",
            isPro: true,
            usage: {
              plan: "pro",
              used: 12,
              limit: null,
              remaining: null,
              resetAt: "2027-01-01T00:00:00.000Z",
            },
          })
        );
      },
    });

    render(
      <AccountClient
        initialCheckoutSuccess
        checkoutPollIntervalMs={10}
        checkoutMaxPolls={1}
      />
    );

    await screen.findByText("결제가 접수되었지만 반영이 지연되고 있습니다.");
    fireEvent.click(screen.getByRole("button", { name: "상태 새로고침" }));
    await screen.findByText("결제가 완료되었습니다!");

    window.removeEventListener(KIKO_AUTH_REFRESH_EVENT, authRefreshSpy);
  });

  it("handles withdrawal confirmation dialog, CSRF header, POST /api/membership, and failure recovery", async () => {
    document.cookie = "csrf=csrf-token-123; path=/";

    let currentMembership: MembershipResponse = { ...DEFAULT_MEMBERSHIP, version: 5 };
    const membershipPosts: Array<{ headers: Headers; body: unknown }> = [];
    let failNextWithdraw = true;

    setupFetchMock({
      billing: () =>
        jsonResponse(
          makeBilling({
            effectivePlan: "pro",
            status: "active",
            source: "polar",
            isPro: true,
            usage: {
              plan: "pro",
              used: 2,
              limit: null,
              remaining: null,
              resetAt: "2027-01-01T00:00:00.000Z",
            },
          })
        ),
      membershipGet: () => jsonResponse(currentMembership, 200),
      membershipPost: async (init) => {
        const headers = new Headers(init?.headers);
        const body = JSON.parse(String(init?.body ?? "{}"));
        membershipPosts.push({ headers, body });

        if (failNextWithdraw) {
          failNextWithdraw = false;
          currentMembership = {
            ...currentMembership,
            state: "withdrawn",
            version: 6,
            cleanupId: "c-1",
            cleanupPending: true,
          };
          return jsonResponse(
            { error: "멤버십 상태를 확인하거나 변경할 수 없습니다" },
            503
          );
        }

        currentMembership = {
          ...currentMembership,
          state: "withdrawn",
          version: 6,
          cleanupPending: false,
        };
        return jsonResponse({ ok: true }, 200);
      },
    });

    render(<AccountClient />);

    await screen.findByText("타로");
    fireEvent.click(screen.getByRole("button", { name: "서비스 탈퇴" }));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      "현재 이용 중인 Polar 유료 구독은 탈퇴와 함께 즉시 자동 해지됩니다."
    );
    const confirmBtn = screen.getByRole("button", { name: "탈퇴하기" });
    expect(confirmBtn).toBeDisabled();

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "구독 자동 해지 및 데이터 삭제에 동의합니다.",
      })
    );
    expect(confirmBtn).toBeEnabled();

    // First attempt fails -> error shown in dialog & membership version refreshed
    fireEvent.click(confirmBtn);
    await screen.findByText("멤버십 상태를 확인하거나 변경할 수 없습니다");
    expect(membershipPosts[0].headers.get("x-csrf-token")).toBe(
      "csrf-token-123"
    );
    expect(membershipPosts[0].body).toEqual({
      action: "withdraw",
      version: 5,
      consent: true,
    });

    // Retry succeeds with refreshed version -> switches to withdrawn completion view
    fireEvent.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await screen.findByText("서비스 탈퇴가 완료되었습니다");
    expect(membershipPosts[1].body).toEqual({
      action: "withdraw",
      version: 6,
      consent: true,
    });
    expect(
      screen.getByRole("button", { name: "다시 이용하기 (재가입)" })
    ).toBeInTheDocument();
  });

  it("renders 403 withdrawn/suspended membership state and allows cleanup/rejoin or logout", async () => {
    const withdrawnPending: MembershipResponse = {
      userId: "u1",
      clientId: "kiko",
      state: "withdrawn",
      version: 2,
      cleanupId: "c-9",
      cleanupPending: true,
    };

    const postMock = vi.fn(async (_init?: RequestInit) =>
      jsonResponse({ ok: true }, 200)
    );
    let membershipState = withdrawnPending;
    setupFetchMock({
      me: () => jsonResponse({ error: "forbidden" }, 403),
      billing: () => jsonResponse({ error: "forbidden" }, 403),
      membershipGet: () => jsonResponse(membershipState, 200),
      membershipPost: async (init) => {
        membershipState = { ...membershipState, cleanupPending: false };
        return postMock(init);
      },
    });

    document.cookie = "csrf=csrf-403; path=/";
    render(<AccountClient />);

    await screen.findByText("탈퇴 마무리가 필요합니다");
    const actionBtn = screen.getByRole("button", {
      name: "남은 데이터 정리 및 구독 해지",
    });
    expect(actionBtn).toBeDisabled();

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "남은 구독 자동 해지 및 서비스 데이터 삭제 완료에 동의합니다.",
      })
    );
    await act(async () => {
      fireEvent.click(actionBtn);
    });

    await waitFor(() => {
      expect(postMock).toHaveBeenCalledTimes(1);
    });
    await screen.findByText("서비스 탈퇴가 완료되었습니다");
    expect(screen.getByRole("button", { name: "로그아웃" })).toBeInTheDocument();
    const homeLinks = screen.getAllByRole("link", { name: "홈으로" });
    expect(homeLinks.length).toBeGreaterThanOrEqual(1);
    for (const link of homeLinks) {
      expect(link).toHaveAttribute("href", "/");
    }
  });

  it("distinguishes transient 503 auth unavailable (retryable) from auth not configured", async () => {
    let returnConfigured = false;
    setupFetchMock({
      me: () =>
        returnConfigured
          ? jsonResponse(DEFAULT_ME, 200)
          : jsonResponse({ error: "auth unavailable" }, 503),
    });

    const { unmount } = render(<AccountClient />);
    await screen.findByText("계정 정보를 불러오지 못했습니다");
    returnConfigured = true;
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    await screen.findByText("타로");
    unmount();

    setupFetchMock({
      me: () => jsonResponse({ error: "auth not configured" }, 503),
    });
    render(<AccountClient />);
    await screen.findByText("로그인 기능이 설정되지 않았습니다");
    expect(screen.queryByRole("button", { name: "다시 시도" })).not.toBeInTheDocument();
  });

  it("tracks checkout_success once, checkout_click on account CTAs (not portal), and masks account PII", async () => {
    const gtag = vi.fn();
    window.gtag = gtag;

    setupFetchMock({
      billing: () => jsonResponse(makeBilling()),
    });

    const { unmount } = render(<AccountClient />);
    const emailEl = await screen.findByText("taro@example.com");
    expect(emailEl.closest("dl")).toHaveAttribute("data-clarity-mask", "true");
    expect(gtag).not.toHaveBeenCalledWith("event", "checkout_success");

    fireEvent.click(screen.getByRole("link", { name: "월간 Pro ($5/월)" }));
    expect(gtag).toHaveBeenCalledWith("event", "checkout_click", {
      interval: "month",
      source: "account",
    });

    fireEvent.click(
      screen.getByRole("link", { name: "연간 Pro ($49/년 · 약 18% 할인)" })
    );
    expect(gtag).toHaveBeenCalledWith("event", "checkout_click", {
      interval: "year",
      source: "account",
    });
    unmount();

    gtag.mockClear();
    setupFetchMock({
      billing: () =>
        jsonResponse(
          makeBilling({
            effectivePlan: "pro_grace",
            status: "revoked",
            source: "polar",
            graceUntil: "2026-12-22T00:00:00.000Z",
            expiresAt: "2026-12-22T00:00:00.000Z",
            isPro: true,
            usage: {
              plan: "pro_grace",
              used: 3,
              limit: null,
              remaining: null,
              resetAt: "2027-01-01T00:00:00.000Z",
            },
          })
        ),
    });

    render(<AccountClient initialCheckoutSuccess />);
    await waitFor(() => {
      expect(gtag).toHaveBeenCalledWith("event", "checkout_success");
    });
    expect(
      gtag.mock.calls.filter(
        ([action, name]) => action === "event" && name === "checkout_success"
      )
    ).toHaveLength(1);

    fireEvent.click(await screen.findByRole("link", { name: "구독 갱신하기" }));
    expect(gtag).toHaveBeenCalledWith("event", "checkout_click", {
      interval: "month",
      source: "account",
    });

    const callsBeforePortal = gtag.mock.calls.length;
    fireEvent.click(
      screen.getByRole("link", { name: "구독 관리 (Polar 포털)" })
    );
    expect(gtag).toHaveBeenCalledTimes(callsBeforePortal);
  });
});
