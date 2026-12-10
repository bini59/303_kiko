// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { VerifyPanel } from "@/components/VerifyPanel";
import { loadHistory } from "@/lib/history/storage";
import type { UsageInfo } from "@/lib/quota-types";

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
