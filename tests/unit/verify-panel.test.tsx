// @vitest-environment jsdom
import { createRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { VerifyPanel } from "@/components/VerifyPanel";
import { loadHistory } from "@/lib/history/storage";
import type { QuotaErrorCode, UsageInfo } from "@/lib/quota-types";

function mockApiFetch({
  usageResponse,
  verifyResponse,
}: {
  usageResponse?: unknown;
  verifyResponse?: { ok: boolean; status?: number; body: unknown };
}) {
  return vi.spyOn(global, "fetch").mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("/api/verify/usage")) {
      return {
        ok: true,
        status: 200,
        json: async () =>
          usageResponse ?? {
            usage: { plan: "trial", used: 0, limit: 3, remaining: 3, resetAt: null },
            authenticated: false,
            loginUrl: null,
          },
      } as Response;
    }
    return {
      ok: verifyResponse?.ok ?? true,
      status: verifyResponse?.status ?? (verifyResponse?.ok === false ? 500 : 200),
      json: async () => verifyResponse?.body,
    } as Response;
  });
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  delete window.gtag;
  vi.restoreAllMocks();
});

it("saves a successful verification without extra usage fields and updates remaining count", async () => {
  const result = {
    isCorrect: false,
    score: 40,
    correctedTranslation: "안녕하세요",
    explanation: "인사입니다",
  };
  const nextUsage: UsageInfo = {
    plan: "trial",
    used: 1,
    limit: 3,
    remaining: 2,
    resetAt: null,
  };
  const fetchMock = mockApiFetch({
    usageResponse: {
      usage: { plan: "trial", used: 0, limit: 3, remaining: 3, resetAt: null },
      authenticated: false,
      loginUrl: null,
    },
    verifyResponse: { ok: true, body: { ...result, usage: nextUsage } },
  });

  render(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 12, duration: 3 }}
    />
  );

  await screen.findByText("무료 체험 3/3회 남음");
  fireEvent.change(screen.getByLabelText("내 번역"), { target: { value: "안녕" } });
  fireEvent.click(screen.getByRole("button", { name: "검증하기" }));

  await screen.findByText("오답 · 40점");
  const statusBox = screen.getByRole("status");
  expect(statusBox).toHaveClass("border-danger-border", "bg-danger-soft");
  expect(screen.getByText("오답 · 40점")).toHaveClass("text-danger-text");
  await screen.findByText("무료 체험 2/3회 남음");
  expect(loadHistory()).toEqual([
    expect.objectContaining({
      videoId: "video-a",
      entry: { text: "こんにちは", start: 12, duration: 3 },
      userTranslation: "안녕",
      result,
    }),
  ]);
  const verifyCall = fetchMock.mock.calls.find(
    ([url]) => url === "/api/verify"
  )!;
  expect(JSON.parse(verifyCall[1]!.body as string)).toEqual({
    japanese: "こんにちは",
    userTranslation: "안녕",
  });
});

it("shows server errors without saving a record", async () => {
  mockApiFetch({
    verifyResponse: {
      ok: false,
      status: 503,
      body: { error: "검증 기능이 설정되지 않았습니다" },
    },
  });

  render(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 12, duration: 3 }}
    />
  );
  fireEvent.change(screen.getByLabelText("내 번역"), { target: { value: "안녕" } });
  fireEvent.click(screen.getByRole("button", { name: "검증하기" }));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe(
      "검증 기능이 설정되지 않았습니다"
    )
  );
  expect(screen.getByRole("alert")).toHaveClass("text-danger");
  expect(screen.getByRole("alert")).not.toHaveClass("text-accent");
  expect(loadHistory()).toEqual([]);
});

it.each([null, {}, { isCorrect: "yes", score: 90 }])(
  "rejects malformed success response %s",
  async (data) => {
    mockApiFetch({ verifyResponse: { ok: true, body: data } });
    render(
      <VerifyPanel
        videoId="video-a"
        entry={{ text: "こんにちは", start: 12, duration: 3 }}
      />
    );
    fireEvent.change(screen.getByLabelText("내 번역"), {
      target: { value: "안녕" },
    });
    fireEvent.click(screen.getByRole("button", { name: "검증하기" }));
    await screen.findByRole("alert");
    expect(loadHistory()).toEqual([]);
  }
);

it("displays Free monthly remaining count and Pro unlimited badge", async () => {
  mockApiFetch({
    usageResponse: {
      usage: {
        plan: "free",
        used: 20,
        limit: 30,
        remaining: 10,
        resetAt: "2027-01-01T00:00:00.000Z",
      },
      authenticated: true,
      loginUrl: null,
    },
  });

  const { rerender } = render(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 0, duration: 2 }}
    />
  );
  await screen.findByText("이번 달 10/30회 남음");

  rerender(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 0, duration: 2 }}
      usage={{
        plan: "pro",
        used: 45,
        limit: null,
        remaining: null,
        resetAt: "2027-01-01T00:00:00.000Z",
      }}
    />
  );
  expect(screen.getByText("Pro 무제한")).toBeInTheDocument();
});

it("shows login CTA and disables submit when trial limit is reached", async () => {
  mockApiFetch({
    usageResponse: {
      usage: { plan: "trial", used: 3, limit: 3, remaining: 0, resetAt: null },
      authenticated: false,
      loginUrl: "https://auth.bini59.dev/login?client_id=kiko",
    },
  });

  render(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 0, duration: 2 }}
    />
  );

  await screen.findByText("무료 체험 0/3회 남음");
  expect(screen.getByText("무료 체험 횟수를 모두 사용했어요")).toBeInTheDocument();
  const cta = screen.getByRole("link", { name: "로그인하고 무료로 시작하기" });
  expect(cta).toHaveAttribute(
    "href",
    "https://auth.bini59.dev/login?client_id=kiko"
  );
  fireEvent.change(screen.getByLabelText("내 번역"), { target: { value: "안녕" } });
  expect(screen.getByRole("button", { name: "검증하기" })).toBeDisabled();
});

it("shows Pro upgrade CTA when 429 FREE_QUOTA_EXCEEDED is returned", async () => {
  const onUsageChange = vi.fn();
  mockApiFetch({
    verifyResponse: {
      ok: false,
      status: 429,
      body: {
        error: "이번 달 무료 번역 검증 횟수(30회)를 모두 사용했습니다.",
        code: "FREE_QUOTA_EXCEEDED",
        usage: {
          plan: "free",
          used: 30,
          limit: 30,
          remaining: 0,
          resetAt: "2027-01-01T00:00:00.000Z",
        },
      },
    },
  });

  render(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 0, duration: 2 }}
      usage={{
        plan: "free",
        used: 29,
        limit: 30,
        remaining: 1,
        resetAt: "2027-01-01T00:00:00.000Z",
      }}
      onUsageChange={onUsageChange}
    />
  );

  fireEvent.change(screen.getByLabelText("내 번역"), { target: { value: "안녕" } });
  fireEvent.click(screen.getByRole("button", { name: "검증하기" }));

  await screen.findByText("이번 달 무료 번역 검증 한도에 도달했어요");
  expect(screen.getByText(/2027년 1월 1일 UTC/)).toBeInTheDocument();
  const upgradeLink = screen.getByRole("link", { name: "Pro로 업그레이드" });
  expect(upgradeLink).toHaveAttribute("href", "/account#pricing");
  expect(onUsageChange).toHaveBeenCalledWith(
    expect.objectContaining({ plan: "free", remaining: 0 })
  );
  expect(loadHistory()).toEqual([]);
});

it("clears stale limitCode and re-enables submit when controlled usage recovers", async () => {
  mockApiFetch({
    verifyResponse: {
      ok: false,
      status: 429,
      body: {
        error: "이번 달 무료 번역 검증 횟수(30회)를 모두 사용했습니다.",
        code: "FREE_QUOTA_EXCEEDED",
        usage: {
          plan: "free",
          used: 30,
          limit: 30,
          remaining: 0,
          resetAt: "2027-01-01T00:00:00.000Z",
        },
      },
    },
  });

  const { rerender } = render(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 0, duration: 2 }}
      usage={{
        plan: "free",
        used: 29,
        limit: 30,
        remaining: 1,
        resetAt: "2027-01-01T00:00:00.000Z",
      }}
    />
  );

  fireEvent.change(screen.getByLabelText("내 번역"), { target: { value: "안녕" } });
  fireEvent.click(screen.getByRole("button", { name: "검증하기" }));

  await screen.findByText("이번 달 무료 번역 검증 한도에 도달했어요");
  expect(screen.getByRole("button", { name: "검증하기" })).toBeDisabled();

  rerender(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 0, duration: 2 }}
      usage={{
        plan: "pro",
        used: 30,
        limit: null,
        remaining: null,
        resetAt: "2027-01-01T00:00:00.000Z",
      }}
    />
  );

  expect(
    screen.queryByText("이번 달 무료 번역 검증 한도에 도달했어요")
  ).not.toBeInTheDocument();
  expect(screen.getByText("Pro 무제한")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "검증하기" })).toBeEnabled();
});

it("omits broken login link on TRIAL_LIMIT_EXCEEDED when loginUrl is null", async () => {
  mockApiFetch({
    usageResponse: {
      usage: { plan: "trial", used: 3, limit: 3, remaining: 0, resetAt: null },
      authenticated: false,
      loginUrl: null,
    },
  });

  render(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 0, duration: 2 }}
    />
  );

  await screen.findByText("무료 체험 횟수를 모두 사용했어요");
  expect(
    screen.queryByRole("link", { name: "로그인하고 무료로 시작하기" })
  ).not.toBeInTheDocument();
});

it("tracks verify_attempt, verify_quota_hit without double-firing, checkout_click on verify_quota, and masks textarea", async () => {
  const gtag = vi.fn();
  window.gtag = gtag;

  mockApiFetch({
    verifyResponse: {
      ok: false,
      status: 429,
      body: {
        error: "이번 달 무료 번역 검증 횟수(30회)를 모두 사용했습니다.",
        code: "FREE_QUOTA_EXCEEDED",
        usage: {
          plan: "free",
          used: 30,
          limit: 30,
          remaining: 0,
          resetAt: "2027-01-01T00:00:00.000Z",
        },
      },
    },
  });

  const { rerender } = render(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 0, duration: 2 }}
      usage={{
        plan: "free",
        used: 29,
        limit: 30,
        remaining: 1,
        resetAt: "2027-01-01T00:00:00.000Z",
      }}
    />
  );

  const textarea = screen.getByLabelText("내 번역");
  expect(textarea).toHaveAttribute("data-clarity-mask", "true");

  fireEvent.change(textarea, { target: { value: "안녕" } });
  fireEvent.click(screen.getByRole("button", { name: "검증하기" }));

  expect(gtag).toHaveBeenCalledWith("event", "verify_attempt", {
    plan: "free",
  });

  await screen.findByText("이번 달 무료 번역 검증 한도에 도달했어요");
  const quotaCalls = gtag.mock.calls.filter(
    ([action, name]) => action === "event" && name === "verify_quota_hit"
  );
  expect(quotaCalls).toEqual([
    ["event", "verify_quota_hit", { code: "FREE_QUOTA_EXCEEDED" }],
  ]);

  fireEvent.click(screen.getByRole("link", { name: "Pro로 업그레이드" }));
  expect(gtag).toHaveBeenCalledWith("event", "checkout_click", {
    source: "verify_quota",
  });

  // pro_grace maps to "pro" analytics plan on verify_attempt
  mockApiFetch({
    verifyResponse: {
      ok: true,
      body: {
        isCorrect: true,
        score: 100,
        correctedTranslation: "안녕하세요",
        explanation: "정확합니다",
      },
    },
  });
  rerender(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 0, duration: 2 }}
      usage={{
        plan: "pro_grace",
        used: 30,
        limit: null,
        remaining: null,
        resetAt: "2027-01-01T00:00:00.000Z",
      }}
    />
  );
  fireEvent.change(screen.getByLabelText("내 번역"), {
    target: { value: "안녕하세요" },
  });
  fireEvent.click(screen.getByRole("button", { name: "검증하기" }));
  await screen.findByText("정답 · 100점");
  const correctBox = screen.getByRole("status");
  expect(correctBox).toHaveClass("border-success-border", "bg-success-soft");
  expect(screen.getByText("정답 · 100점")).toHaveClass("text-success-text");
  expect(gtag).toHaveBeenCalledWith("event", "verify_attempt", {
    plan: "pro",
  });
});

it("tracks TRIAL_LIMIT_EXCEEDED without firing checkout_click on login CTA", async () => {
  const gtag = vi.fn();
  window.gtag = gtag;

  mockApiFetch({
    usageResponse: {
      usage: { plan: "trial", used: 3, limit: 3, remaining: 0, resetAt: null },
      authenticated: false,
      loginUrl: "https://auth.bini59.dev/login?client_id=kiko",
    },
  });

  render(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 0, duration: 2 }}
    />
  );

  await screen.findByText("무료 체험 횟수를 모두 사용했어요");
  expect(gtag).toHaveBeenCalledWith("event", "verify_quota_hit", {
    code: "TRIAL_LIMIT_EXCEEDED",
  });

  fireEvent.click(
    screen.getByRole("link", { name: "로그인하고 무료로 시작하기" })
  );
  expect(gtag).not.toHaveBeenCalledWith(
    "event",
    "checkout_click",
    expect.anything()
  );
});

it("resolves verify_attempt plan from /api/verify response when submitted before usage loads, and avoids duplicate verify_quota_hit across subtitle remounts", async () => {
  const gtag = vi.fn();
  window.gtag = gtag;

  let resolveUsageFetch!: (value: Response) => void;
  vi.spyOn(global, "fetch").mockImplementation((input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("/api/verify/usage")) {
      return new Promise<Response>((resolve) => {
        resolveUsageFetch = resolve;
      });
    }
    return Promise.resolve({
      ok: false,
      status: 429,
      json: async () => ({
        error: "이번 달 무료 번역 검증 횟수(30회)를 모두 사용했습니다.",
        code: "FREE_QUOTA_EXCEEDED",
        usage: {
          plan: "free",
          used: 30,
          limit: 30,
          remaining: 0,
          resetAt: "2027-01-01T00:00:00.000Z",
        },
      }),
    } as Response);
  });

  const sharedQuotaRef = createRef<QuotaErrorCode | null>() as {
    current: QuotaErrorCode | null;
  };
  sharedQuotaRef.current = null;

  const { unmount } = render(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "こんにちは", start: 0, duration: 2 }}
      trackedQuotaCodeRef={sharedQuotaRef}
    />
  );

  // Submit before /api/verify/usage finishes -> usage is null, should use server response plan ("free")
  fireEvent.change(screen.getByLabelText("내 번역"), {
    target: { value: "안녕" },
  });
  fireEvent.click(screen.getByRole("button", { name: "검증하기" }));

  await screen.findByText("이번 달 무료 번역 검증 한도에 도달했어요");
  expect(gtag).toHaveBeenCalledWith("event", "verify_attempt", {
    plan: "free",
  });
  expect(gtag).not.toHaveBeenCalledWith("event", "verify_attempt", {
    plan: "trial",
  });
  expect(
    gtag.mock.calls.filter(
      ([action, name]) => action === "event" && name === "verify_quota_hit"
    )
  ).toHaveLength(1);

  // Cleanup pending usage promise and remount for a new subtitle with sharedQuotaRef
  await act(async () => {
    resolveUsageFetch({
      ok: true,
      status: 200,
      json: async () => ({
        usage: {
          plan: "free",
          used: 30,
          limit: 30,
          remaining: 0,
          resetAt: "2027-01-01T00:00:00.000Z",
        },
        authenticated: true,
        loginUrl: null,
      }),
    } as Response);
  });
  unmount();

  render(
    <VerifyPanel
      videoId="video-a"
      entry={{ text: "さようなら", start: 3, duration: 2 }}
      usage={{
        plan: "free",
        used: 30,
        limit: 30,
        remaining: 0,
        resetAt: "2027-01-01T00:00:00.000Z",
      }}
      trackedQuotaCodeRef={sharedQuotaRef}
    />
  );

  expect(
    gtag.mock.calls.filter(
      ([action, name]) => action === "event" && name === "verify_quota_hit"
    )
  ).toHaveLength(1);
});
