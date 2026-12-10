// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import AdminPage from "@/app/admin/page";
import { AdminUsersClient } from "@/components/AdminUsersClient";
import { KIKO_AUTH_REFRESH_EVENT } from "@/components/Header";
import {
  formatAdminDate,
  formatAdminExpiry,
  getAdminPlanBadge,
  getSubscriptionSourceLabel,
  isActivePolarUser,
  normalizeSqliteOrIsoTimestamp,
  toUtcDateInputValue,
} from "@/lib/admin-format";
import type { AdminUserItem, AdminUsersListResult } from "@/lib/admin-types";

const mockRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});
const mockCookieGet = vi.fn();
const mockVerifyAdminBySid = vi.fn();
const mockListAdminUsers = vi.fn();
const mockIsAuthConfigured = vi.fn();
const mockBuildLoginUrl = vi.fn(
  (path: string) =>
    `https://auth.bini59.dev/login?client_id=kiko&return_to=${encodeURIComponent(`https://kiko.bini59.dev${path}`)}`
);

vi.mock("next/navigation", () => ({
  redirect: (url: string) => mockRedirect(url),
  usePathname: () => "/admin",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => mockCookieGet(name),
  }),
}));

vi.mock("@/lib/require-admin", () => ({
  verifyAdminBySid: (sid: string | undefined) => mockVerifyAdminBySid(sid),
}));

vi.mock("@/lib/admin-users", () => ({
  listAdminUsers: (opts: unknown) => mockListAdminUsers(opts),
}));

vi.mock("@/lib/env", () => ({
  isAuthConfigured: () => mockIsAuthConfigured(),
}));

vi.mock("@/lib/auth", () => ({
  SID_COOKIE: "sid",
  buildLoginUrl: (path: string) => mockBuildLoginUrl(path),
}));

function makeUser(overrides: Partial<AdminUserItem> = {}): AdminUserItem {
  return {
    authUserId: "u-1",
    email: "user1@example.com",
    name: "유저일",
    effectivePlan: "free",
    status: "free",
    source: "none",
    currentPeriodEnd: null,
    graceUntil: null,
    monthlyVerifyCount: 5,
    createdAt: "2026-12-01 00:00:00",
    ...overrides,
  };
}

function makeListResult(
  overrides: Partial<AdminUsersListResult> = {}
): AdminUsersListResult {
  return {
    users: [
      makeUser({
        authUserId: "u-polar",
        email: "polar@example.com",
        name: "폴라유저",
        effectivePlan: "pro",
        status: "active",
        source: "polar",
        currentPeriodEnd: "2027-01-15T00:00:00.000Z",
        monthlyVerifyCount: 120,
        createdAt: "2026-11-10 08:30:00",
      }),
      makeUser({
        authUserId: "u-manual",
        email: "manual@example.com",
        name: "수동유저",
        effectivePlan: "pro",
        status: "active",
        source: "manual",
        currentPeriodEnd: null,
        monthlyVerifyCount: 42,
        createdAt: "2026-11-20 12:00:00",
      }),
      makeUser({
        authUserId: "u-grace",
        email: "grace@example.com",
        name: "유예유저",
        effectivePlan: "pro_grace",
        status: "past_due",
        source: "polar",
        currentPeriodEnd: "2026-12-01T00:00:00.000Z",
        graceUntil: "2026-12-18T00:00:00.000Z",
        monthlyVerifyCount: 9,
        createdAt: "2026-11-25 15:00:00",
      }),
      makeUser({
        authUserId: "u-free",
        email: "free@example.com",
        name: "무료유저",
        effectivePlan: "free",
        status: "free",
        source: "none",
        currentPeriodEnd: null,
        monthlyVerifyCount: 3,
        createdAt: "2026-12-05 23:50:00",
      }),
    ],
    total: 4,
    page: 1,
    pageSize: 20,
    totalPages: 1,
    monthKey: "2026-12",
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

beforeEach(() => {
  vi.restoreAllMocks();
  mockRedirect.mockClear();
  mockCookieGet.mockReset();
  mockVerifyAdminBySid.mockReset();
  mockListAdminUsers.mockReset();
  mockIsAuthConfigured.mockReset();
  mockBuildLoginUrl.mockClear();
  mockIsAuthConfigured.mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("admin-format helpers", () => {
  it("normalizes SQLite UTC datetime strings and formats dates in UTC", () => {
    expect(normalizeSqliteOrIsoTimestamp("2026-12-05 23:50:00")).toBe(
      "2026-12-05T23:50:00Z"
    );
    expect(formatAdminDate("2026-12-05 23:50:00")).toBe("2026년 12월 5일");
    expect(formatAdminDate(null)).toBe("-");
    expect(toUtcDateInputValue("2027-06-30T23:59:59.999Z")).toBe("2027-06-30");
  });

  it("formats expiry, plan badges, source labels, and active Polar state", () => {
    expect(
      formatAdminExpiry(makeUser({ effectivePlan: "pro", currentPeriodEnd: null }))
    ).toBe("무기한");
    expect(
      formatAdminExpiry(
        makeUser({
          effectivePlan: "pro",
          currentPeriodEnd: "2027-03-10T23:59:59.999Z",
        })
      )
    ).toBe("2027년 3월 10일");
    expect(
      formatAdminExpiry(
        makeUser({
          effectivePlan: "pro_grace",
          graceUntil: "2026-12-20T00:00:00.000Z",
        })
      )
    ).toBe("2026년 12월 20일");
    expect(formatAdminExpiry(makeUser({ effectivePlan: "free" }))).toBe("-");

    expect(getAdminPlanBadge("pro").label).toBe("Pro");
    expect(getAdminPlanBadge("pro_grace").label).toBe("Pro 유예");
    expect(getAdminPlanBadge("free").label).toBe("Free");

    expect(getSubscriptionSourceLabel("polar")).toBe("Polar");
    expect(getSubscriptionSourceLabel("manual")).toBe("수동");
    expect(getSubscriptionSourceLabel("none")).toBe("-");

    expect(
      isActivePolarUser(
        makeUser({ source: "polar", effectivePlan: "pro", status: "active" })
      )
    ).toBe(true);
    expect(
      isActivePolarUser(
        makeUser({
          source: "polar",
          effectivePlan: "pro_grace",
          status: "past_due",
        })
      )
    ).toBe(true);
    expect(
      isActivePolarUser(
        makeUser({ source: "manual", effectivePlan: "pro", status: "active" })
      )
    ).toBe(false);
    expect(
      isActivePolarUser(
        makeUser({ source: "polar", effectivePlan: "free", status: "canceled" })
      )
    ).toBe(false);
  });
});

describe("AdminPage (Server Component guard)", () => {
  it("redirects to login when 401 and auth is configured without querying users", async () => {
    mockCookieGet.mockReturnValue(undefined);
    mockVerifyAdminBySid.mockResolvedValue({
      ok: false,
      status: 401,
      error: "unauthorized",
    });

    await expect(AdminPage()).rejects.toThrow("NEXT_REDIRECT:");
    expect(mockRedirect).toHaveBeenCalledWith(
      "https://auth.bini59.dev/login?client_id=kiko&return_to=https%3A%2F%2Fkiko.bini59.dev%2Fadmin"
    );
    expect(mockListAdminUsers).not.toHaveBeenCalled();
  });

  it("renders 403 forbidden UI for non-admin users without querying users", async () => {
    mockCookieGet.mockReturnValue({ value: "sid-member" });
    mockVerifyAdminBySid.mockResolvedValue({
      ok: false,
      status: 403,
      error: "forbidden",
    });

    const ui = await AdminPage();
    render(ui);

    expect(mockListAdminUsers).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("403")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "접근 권한이 없습니다" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("renders 503 unavailable UI when auth is unconfigured without querying users", async () => {
    mockIsAuthConfigured.mockReturnValue(false);
    mockCookieGet.mockReturnValue(undefined);
    mockVerifyAdminBySid.mockResolvedValue({
      ok: false,
      status: 503,
      error: "auth not configured",
    });

    const ui = await AdminPage();
    render(ui);

    expect(mockListAdminUsers).not.toHaveBeenCalled();
    expect(screen.getByText("503")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "관리자 페이지를 불러올 수 없습니다" })
    ).toBeInTheDocument();
  });

  it("loads initial page and renders AdminUsersClient when admin is verified", async () => {
    mockCookieGet.mockReturnValue({ value: "sid-admin" });
    mockVerifyAdminBySid.mockResolvedValue({
      ok: true,
      user: {
        userId: "admin-1",
        email: "admin@bini59.dev",
        name: "운영자",
        avatarUrl: null,
        membership: { role: "admin", status: "active", joinedAt: "2026-12-01" },
      },
    });
    mockListAdminUsers.mockReturnValue(makeListResult());

    const ui = await AdminPage();
    render(ui);

    expect(mockVerifyAdminBySid).toHaveBeenCalledWith("sid-admin");
    expect(mockListAdminUsers).toHaveBeenCalledWith({ page: 1, pageSize: 20 });
    expect(
      screen.getByRole("heading", { name: "유저 관리" })
    ).toBeInTheDocument();
    expect(screen.getByText("폴라유저")).toBeInTheDocument();
    expect(screen.getByText("수동유저")).toBeInTheDocument();
  });
});

describe("AdminUsersClient & ManualProDialog", () => {
  it("renders user rows with plan badges, subscription sources, usage counts, expiry, and dates", () => {
    render(<AdminUsersClient initialData={makeListResult()} />);

    const table = screen.getByRole("table");
    expect(within(table).getByText("폴라유저")).toBeInTheDocument();
    expect(within(table).getByText("polar@example.com")).toBeInTheDocument();
    expect(within(table).getByText("120회")).toBeInTheDocument();
    expect(within(table).getByText("2027년 1월 15일")).toBeInTheDocument();

    expect(within(table).getByText("수동유저")).toBeInTheDocument();
    expect(within(table).getByText("수동")).toBeInTheDocument();
    expect(within(table).getByText("무기한")).toBeInTheDocument();
    expect(within(table).getByText("42회")).toBeInTheDocument();

    expect(within(table).getByText("유예유저")).toBeInTheDocument();
    expect(within(table).getByText("Pro 유예")).toBeInTheDocument();
    expect(within(table).getByText("2026년 12월 18일")).toBeInTheDocument();

    expect(within(table).getByText("무료유저")).toBeInTheDocument();
    expect(within(table).getByText("2026년 12월 5일")).toBeInTheDocument();

    // Clarity PII masking on admin table, search box, and dialog summary
    expect(
      within(table).getByText("polar@example.com").closest("td")
    ).toHaveAttribute("data-clarity-mask", "true");
    expect(screen.getByRole("searchbox", { name: "유저 검색" })).toHaveAttribute(
      "data-clarity-mask",
      "true"
    );
    fireEvent.click(
      screen.getByRole("button", { name: "폴라유저 수동 Pro 관리" })
    );
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText("polar@example.com").closest("div")
    ).toHaveAttribute("data-clarity-mask", "true");
  });

  it("filters by plan tabs, searches by query, and paginates", async () => {
    const fetchMock = vi.spyOn(global, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      const parsed = new URL(url, "https://kiko.bini59.dev");
      const plan = parsed.searchParams.get("plan");
      const q = parsed.searchParams.get("q");
      const page = Number(parsed.searchParams.get("page") ?? "1");

      if (q === "alpha") {
        return jsonResponse(
          makeListResult({
            users: [makeUser({ authUserId: "u-alpha", name: "알파", email: "alpha@example.com" })],
            total: 1,
            page: 1,
            totalPages: 1,
          })
        );
      }

      if (plan === "pro") {
        return jsonResponse(
          makeListResult({
            users: [
              makeUser({
                authUserId: "u-manual",
                name: "수동유저",
                effectivePlan: "pro",
                source: "manual",
              }),
            ],
            total: 25,
            page,
            totalPages: 2,
          })
        );
      }

      return jsonResponse(makeListResult({ page, total: 25, totalPages: 2 }));
    });

    render(<AdminUsersClient initialData={makeListResult({ total: 25, totalPages: 2 })} />);

    // 1. Switch plan tab to Pro
    fireEvent.click(screen.getByRole("tab", { name: "Pro" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/users?plan=pro&page=1&pageSize=20",
        expect.objectContaining({ cache: "no-store" })
      );
    });
    expect(screen.getByText(/1 \/ 2 페이지/)).toBeInTheDocument();

    // 2. Paginate to page 2
    fireEvent.click(screen.getByRole("button", { name: /다음/ }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/users?plan=pro&page=2&pageSize=20",
        expect.objectContaining({ cache: "no-store" })
      );
    });

    // 3. Submit search query (resets page to 1)
    const searchInput = screen.getByRole("searchbox", { name: "유저 검색" });
    fireEvent.change(searchInput, { target: { value: "alpha" } });
    fireEvent.click(screen.getByRole("button", { name: "검색" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/users?plan=pro&page=1&pageSize=20&q=alpha",
        expect.objectContaining({ cache: "no-store" })
      );
    });
    expect(await screen.findByText("알파")).toBeInTheDocument();
  });

  it("debounces search input and clears search with clear button", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(jsonResponse(makeListResult()));

    render(
      <AdminUsersClient initialData={makeListResult()} searchDebounceMs={250} />
    );

    const searchInput = screen.getByRole("searchbox", { name: "유저 검색" });
    fireEvent.change(searchInput, { target: { value: "beta" } });

    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(250);
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/users?plan=all&page=1&pageSize=20&q=beta",
      expect.objectContaining({ cache: "no-store" })
    );

    fireEvent.click(screen.getByRole("button", { name: "검색어 지우기" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/users?plan=all&page=1&pageSize=20",
      expect.objectContaining({ cache: "no-store" })
    );
  });

  it("grants unlimited and dated manual Pro, shows server errors, and refreshes list", async () => {
    const refreshListener = vi.fn();
    window.addEventListener(KIKO_AUTH_REFRESH_EVENT, refreshListener);

    let putCallCount = 0;
    const fetchMock = vi
      .spyOn(global, "fetch")
      .mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();

        if (
          url === "/api/admin/users/u-free/subscription" &&
          method === "PUT"
        ) {
          putCallCount += 1;
          if (putCallCount === 1) {
            return jsonResponse(
              { error: "만료일은 현재 시각 이후여야 합니다." },
              400
            );
          }
          return jsonResponse({
            user: makeUser({
              authUserId: "u-free",
              name: "무료유저",
              effectivePlan: "pro",
              status: "active",
              source: "manual",
              currentPeriodEnd: "2027-06-30T23:59:59.999Z",
            }),
          });
        }

        if (url.startsWith("/api/admin/users?")) {
          return jsonResponse(
            makeListResult({
              users: [
                makeUser({
                  authUserId: "u-free",
                  name: "무료유저",
                  effectivePlan: "pro",
                  status: "active",
                  source: "manual",
                  currentPeriodEnd: "2027-06-30T23:59:59.999Z",
                }),
              ],
              total: 1,
            })
          );
        }

        return jsonResponse({ error: "not found" }, 404);
      });

    render(<AdminUsersClient initialData={makeListResult()} />);

    fireEvent.click(
      screen.getByRole("button", { name: "무료유저 수동 Pro 관리" })
    );

    const dialog = screen.getByRole("dialog");
    const dateInput = within(dialog).getByLabelText(
      "만료일 (선택, 미입력 시 무기한)"
    ) as HTMLInputElement;
    expect(dateInput.value).toBe("");

    // First attempt: unlimited (null) -> simulate 400 validation error
    fireEvent.click(
      within(dialog).getByRole("button", { name: "수동 Pro 부여" })
    );

    expect(
      await within(dialog).findByText("만료일은 현재 시각 이후여야 합니다.")
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/users/u-free/subscription",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ expiresAt: null }),
      })
    );

    // Second attempt: set explicit date -> succeeds
    fireEvent.change(dateInput, { target: { value: "2027-06-30" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "수동 Pro 부여" })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/users/u-free/subscription",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ expiresAt: "2027-06-30" }),
      })
    );
    expect(
      screen.getByText("무료유저님에게 수동 Pro를 부여했습니다.")
    ).toBeInTheDocument();
    expect(refreshListener).toHaveBeenCalledTimes(1);

    window.removeEventListener(KIKO_AUTH_REFRESH_EVENT, refreshListener);
  });

  it("revokes manual Pro and dispatches DELETE request", async () => {
    const fetchMock = vi
      .spyOn(global, "fetch")
      .mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        if (
          url === "/api/admin/users/u-manual/subscription" &&
          method === "DELETE"
        ) {
          return jsonResponse({
            user: makeUser({
              authUserId: "u-manual",
              name: "수동유저",
              effectivePlan: "free",
              status: "free",
              source: "none",
            }),
          });
        }
        if (url.startsWith("/api/admin/users?")) {
          return jsonResponse(makeListResult());
        }
        return jsonResponse({ error: "not found" }, 404);
      });

    render(<AdminUsersClient initialData={makeListResult()} />);

    fireEvent.click(
      screen.getByRole("button", { name: "수동유저 수동 Pro 관리" })
    );

    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("button", { name: "만료일 저장" })
    ).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "수동 Pro 해제" })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/users/u-manual/subscription",
      expect.objectContaining({ method: "DELETE" })
    );
    expect(
      screen.getByText("수동유저님의 수동 Pro를 해제했습니다.")
    ).toBeInTheDocument();
  });

  it("disables manual Pro changes for active Polar and Polar pro_grace users", () => {
    const fetchMock = vi.spyOn(global, "fetch");

    render(<AdminUsersClient initialData={makeListResult()} />);

    // 1. Active Polar pro user
    fireEvent.click(
      screen.getByRole("button", { name: "폴라유저 수동 Pro 관리" })
    );
    const polarDialog = screen.getByRole("dialog");
    expect(
      within(polarDialog).getByText("Polar 유료 구독 이용 중")
    ).toBeInTheDocument();
    expect(
      within(polarDialog).getByLabelText("만료일 (선택, 미입력 시 무기한)")
    ).toBeDisabled();
    expect(
      within(polarDialog).getByRole("button", { name: "수동 Pro 부여" })
    ).toBeDisabled();
    expect(
      within(polarDialog).queryByRole("button", { name: "수동 Pro 해제" })
    ).not.toBeInTheDocument();

    fireEvent.click(within(polarDialog).getByRole("button", { name: "닫기" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // 2. Active Polar pro_grace user
    fireEvent.click(
      screen.getByRole("button", { name: "유예유저 수동 Pro 관리" })
    );
    const graceDialog = screen.getByRole("dialog");
    expect(
      within(graceDialog).getByText("Polar 유료 구독 이용 중")
    ).toBeInTheDocument();
    expect(
      within(graceDialog).getByRole("button", { name: "수동 Pro 부여" })
    ).toBeDisabled();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles empty state reset and fetch error retry", async () => {
    const fetchMock = vi
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(jsonResponse({ error: "서버 오류" }, 500))
      .mockResolvedValueOnce(
        jsonResponse(makeListResult({ users: [], total: 0, totalPages: 0 }))
      )
      .mockResolvedValueOnce(jsonResponse(makeListResult()));

    render(<AdminUsersClient initialData={makeListResult()} />);

    fireEvent.click(screen.getByRole("tab", { name: "Free" }));
    expect(
      await screen.findByText("유저 목록을 불러오지 못했습니다")
    ).toBeInTheDocument();
    expect(screen.getByText("서버 오류")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(
      await screen.findByText("조건에 맞는 유저가 없습니다")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "필터 초기화" }));
    await waitFor(() => {
      expect(screen.getByText("폴라유저")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
