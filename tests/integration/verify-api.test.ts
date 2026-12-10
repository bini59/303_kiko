// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase, resetDb, setDbForTest } from "@/lib/db";
import { blockMembership, claimMembership, releaseMembership } from "@/lib/membership";
import { TRIAL_COOKIE_NAME, resetTrialStoreForTest } from "@/lib/quota";
import { USER_HEADER } from "@/lib/session";

vi.mock("@/lib/llm/factory", () => ({
  createLLMProvider: vi.fn(() => ({
    name: "openai",
    verify: vi.fn().mockResolvedValue({
      isCorrect: true,
      score: 95,
      correctedTranslation: "안녕하세요",
      explanation: "정확한 번역입니다",
    }),
  })),
}));

import { createLLMProvider } from "@/lib/llm/factory";

let POST: typeof import("@/app/api/verify/route").POST;
let GET_USAGE: typeof import("@/app/api/verify/usage/route").GET;
let db: DatabaseSync;

const request = (
  body: unknown = { japanese: "こんにちは", userTranslation: "안녕" },
  headers: Record<string, string> = {}
) =>
  new NextRequest("http://localhost/api/verify", {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "x-forwarded-for": String(Math.random()),
      ...headers,
    },
  });

describe("POST /api/verify & GET /api/verify/usage", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    resetTrialStoreForTest();
    db = openDatabase(":memory:");
    setDbForTest(db);

    vi.mocked(createLLMProvider).mockReturnValue({
      name: "test",
      verify: vi.fn().mockResolvedValue({
        isCorrect: true,
        score: 95,
        correctedTranslation: "안녕하세요",
        explanation: "",
      }),
    });
    vi.stubEnv("LLM_API_KEY", "server-key");
    vi.stubEnv("TRIAL_COOKIE_SECRET", "test-trial-secret");
    POST = (await import("@/app/api/verify/route")).POST;
    GET_USAGE = (await import("@/app/api/verify/usage/route")).GET;
  });

  afterEach(() => {
    resetTrialStoreForTest();
    setDbForTest(null);
    resetDb();
    vi.unstubAllEnvs();
  });

  it("returns verification result with usage info for valid anonymous request", async () => {
    const req = new NextRequest("http://localhost:3000/api/verify", {
      method: "POST",
      body: JSON.stringify({
        japanese: "こんにちは",
        userTranslation: "안녕하세요",
        apiKey: "ignored-client-key",
      }),
    });

    const response = await POST(req);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.isCorrect).toBe(true);
    expect(data.score).toBe(95);
    expect(data.usage).toEqual({
      plan: "trial",
      used: 1,
      limit: 3,
      remaining: 2,
      resetAt: null,
    });
    expect(response.cookies.get(TRIAL_COOKIE_NAME)?.value).toBeTruthy();
    expect(createLLMProvider).toHaveBeenCalledWith(
      "openai",
      expect.objectContaining({ apiKey: "server-key" })
    );
  });

  it("returns 400 for missing fields", async () => {
    const req = new NextRequest("http://localhost:3000/api/verify", {
      method: "POST",
      body: JSON.stringify({ japanese: "こんにちは" }),
    });

    const response = await POST(req);
    expect(response.status).toBe(400);
  });

  it("returns 503 when server key is missing", async () => {
    vi.stubEnv("LLM_API_KEY", "");
    const req = new NextRequest("http://localhost:3000/api/verify", {
      method: "POST",
      body: JSON.stringify({
        japanese: "こんにちは",
        userTranslation: "안녕하세요",
        apiKey: "cannot-enable-server",
      }),
    });

    const response = await POST(req);
    expect(response.status).toBe(503);
    expect(createLLMProvider).not.toHaveBeenCalled();
    const data = await response.json();
    expect(data.error).toBe("검증 기능이 설정되지 않았습니다");
  });

  it("rejects oversized and malformed bodies before creating a provider", async () => {
    for (const body of [
      null,
      {},
      { japanese: "a".repeat(2001), userTranslation: "b" },
      { japanese: "a", userTranslation: "b", padding: "x".repeat(17000) },
    ]) {
      expect([400, 413]).toContain((await POST(request(body))).status);
    }
    expect(createLLMProvider).not.toHaveBeenCalled();
  });

  it("bounds streamed bodies even without Content-Length", async () => {
    const oversized = new NextRequest("http://localhost/api/verify", {
      method: "POST",
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(9000));
          controller.enqueue(new Uint8Array(9000));
          controller.close();
        },
      }),
      duplex: "half",
    } as ConstructorParameters<typeof NextRequest>[1]);
    expect((await POST(oversized)).status).toBe(413);
    expect(createLLMProvider).not.toHaveBeenCalled();
  });

  it("limits simultaneous calls, releases slots, and rolls back quota on concurrency rejection", async () => {
    vi.stubEnv("FREE_MONTHLY_VERIFY_LIMIT", "5");
    const rejects: ((error: Error) => void)[] = [];
    vi.mocked(createLLMProvider).mockReturnValue({
      name: "test",
      verify: () =>
        new Promise((_, r) => {
          rejects.push(r);
        }),
    });
    const first = POST(request(undefined, { [USER_HEADER]: "u-conc" }));
    await vi.waitFor(() => expect(createLLMProvider).toHaveBeenCalledTimes(1));
    const second = POST(request(undefined, { [USER_HEADER]: "u-conc" }));
    await vi.waitFor(() => expect(createLLMProvider).toHaveBeenCalledTimes(2));

    const third = await POST(request(undefined, { [USER_HEADER]: "u-conc" }));
    expect(third.status).toBe(429);

    // Reject second -> its reserved quota rolls back as well
    rejects[1](new Error("provider failed"));
    const secondRes = await second;
    expect(secondRes.status).toBe(502);

    vi.mocked(createLLMProvider).mockReturnValue({
      name: "test",
      verify: async () => ({
        isCorrect: true,
        score: 100,
        correctedTranslation: "",
        explanation: "",
      }),
    });
    const successRes = await POST(request(undefined, { [USER_HEADER]: "u-conc" }));
    expect(successRes.status).toBe(200);
    // first is still in flight (1) + successRes (1) = 2; third (429) and second (502) rolled back!
    const successBody = await successRes.json();
    expect(successBody.usage.used).toBe(2);

    rejects[0](new Error("failed"));
    await first;
  });

  it("enforces per-minute burst limit without a global 200/day cap", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-10T00:00:00Z"));
      vi.resetModules();
      POST = (await import("@/app/api/verify/route")).POST;
      db.prepare(
        "INSERT INTO subscription (auth_user_id, plan, status, current_period_end) VALUES (?, 'pro', 'active', '2027-01-10T00:00:00Z')"
      ).run("u-heavy-pro");

      for (let minute = 0; minute < 11; minute++) {
        for (let i = 0; i < 20; i++) {
          const ok = await POST(
            request(undefined, { [USER_HEADER]: "u-heavy-pro" })
          );
          expect(ok.status).toBe(200);
        }
        const limited = await POST(
          request(undefined, { [USER_HEADER]: "u-heavy-pro" })
        );
        expect(limited.status).toBe(429);
        expect(limited.headers.get("Retry-After")).toBeTruthy();
        vi.advanceTimersByTime(60_000);
      }

      // 11 * 20 = 220 successful verifications in a single day for Pro
      expect(createLLMProvider).toHaveBeenCalledTimes(220);
    } finally {
      vi.useRealTimers();
    }
  });

  it("enforces anonymous trial limit and returns TRIAL_LIMIT_EXCEEDED with usage", async () => {
    vi.stubEnv("TRIAL_VERIFY_LIMIT", "3");
    let cookieHeader = "";

    for (let i = 1; i <= 3; i++) {
      const res = await POST(
        request(undefined, {
          "x-forwarded-for": "198.51.100.1",
          ...(cookieHeader ? { cookie: cookieHeader } : {}),
        })
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.usage).toEqual({
        plan: "trial",
        used: i,
        limit: 3,
        remaining: 3 - i,
        resetAt: null,
      });
      const cookieVal = res.cookies.get(TRIAL_COOKIE_NAME)?.value;
      expect(cookieVal).toBeTruthy();
      cookieHeader = `${TRIAL_COOKIE_NAME}=${cookieVal}`;
    }

    const blocked = await POST(
      request(undefined, {
        "x-forwarded-for": "198.51.100.1",
        cookie: cookieHeader,
      })
    );
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({
      code: "TRIAL_LIMIT_EXCEEDED",
      usage: { plan: "trial", used: 3, limit: 3, remaining: 0, resetAt: null },
    });

    // Clearing cookie from same IP is still blocked by auxiliary IP bucket
    const clearedCookie = await POST(
      request(undefined, { "x-forwarded-for": "198.51.100.1" })
    );
    expect(clearedCookie.status).toBe(429);
    expect((await clearedCookie.json()).code).toBe("TRIAL_LIMIT_EXCEEDED");
    expect(createLLMProvider).toHaveBeenCalledTimes(3);
  });

  it("enforces authenticated Free monthly quota and resets when UTC month advances", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-31T23:59:00Z"));
      vi.stubEnv("FREE_MONTHLY_VERIFY_LIMIT", "2");

      for (let i = 1; i <= 2; i++) {
        const res = await POST(request(undefined, { [USER_HEADER]: "u-free-1" }));
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.usage).toEqual({
          plan: "free",
          used: i,
          limit: 2,
          remaining: 2 - i,
          resetAt: "2027-01-01T00:00:00.000Z",
        });
      }

      const blocked = await POST(
        request(undefined, { [USER_HEADER]: "u-free-1" })
      );
      expect(blocked.status).toBe(429);
      expect(await blocked.json()).toMatchObject({
        code: "FREE_QUOTA_EXCEEDED",
        usage: {
          plan: "free",
          used: 2,
          limit: 2,
          remaining: 0,
          resetAt: "2027-01-01T00:00:00.000Z",
        },
      });

      // Advance into 2027-01 -> quota resets
      vi.setSystemTime(new Date("2027-01-01T00:00:05Z"));
      const nextMonth = await POST(
        request(undefined, { [USER_HEADER]: "u-free-1" })
      );
      expect(nextMonth.status).toBe(200);
      expect((await nextMonth.json()).usage).toEqual({
        plan: "free",
        used: 1,
        limit: 2,
        remaining: 1,
        resetAt: "2027-02-01T00:00:00.000Z",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows unlimited verification for Pro and pro_grace while tracking stats", async () => {
    vi.stubEnv("FREE_MONTHLY_VERIFY_LIMIT", "1");
    db.prepare(
      "INSERT INTO subscription (auth_user_id, plan, status, current_period_end) VALUES (?, 'pro', 'active', '2027-01-10T00:00:00Z')"
    ).run("u-pro-1");
    db.prepare(
      "INSERT INTO subscription (auth_user_id, plan, status, grace_until) VALUES (?, 'pro', 'pro_grace', '2027-01-10T00:00:00Z')"
    ).run("u-grace-1");

    for (const userId of ["u-pro-1", "u-grace-1"]) {
      for (let i = 1; i <= 3; i++) {
        const res = await POST(request(undefined, { [USER_HEADER]: userId }));
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.usage.used).toBe(i);
        expect(body.usage.limit).toBeNull();
        expect(body.usage.remaining).toBeNull();
      }
    }
  });

  it("rolls back both trial and Free quotas on LLM errors or malformed results", async () => {
    vi.stubEnv("TRIAL_VERIFY_LIMIT", "1");
    vi.stubEnv("FREE_MONTHLY_VERIFY_LIMIT", "1");

    // 1. Malformed result -> 502 and trial quota rolled back
    vi.mocked(createLLMProvider).mockReturnValue({
      name: "test",
      verify: vi.fn().mockResolvedValue(null),
    });
    const badTrial = await POST(
      request(undefined, { "x-forwarded-for": "198.51.100.55" })
    );
    expect(badTrial.status).toBe(502);
    expect(badTrial.cookies.get(TRIAL_COOKIE_NAME)).toBeUndefined();

    // 2. Provider throws timeout/network error -> 502 and Free quota rolled back
    vi.mocked(createLLMProvider).mockReturnValue({
      name: "test",
      verify: vi.fn().mockRejectedValue(new Error("timeout")),
    });
    const badFree = await POST(request(undefined, { [USER_HEADER]: "u-retry" }));
    expect(badFree.status).toBe(502);

    // Next attempt succeeds for both because quota was rolled back
    vi.mocked(createLLMProvider).mockReturnValue({
      name: "test",
      verify: vi.fn().mockResolvedValue({
        isCorrect: true,
        score: 100,
        correctedTranslation: "안녕",
        explanation: "좋습니다",
      }),
    });
    const retryTrial = await POST(
      request(undefined, { "x-forwarded-for": "198.51.100.55" })
    );
    expect(retryTrial.status).toBe(200);
    expect((await retryTrial.json()).usage.used).toBe(1);

    const retryFree = await POST(request(undefined, { [USER_HEADER]: "u-retry" }));
    expect(retryFree.status).toBe(200);
    expect((await retryFree.json()).usage.used).toBe(1);
  });

  it("blocks locally blocked users with 403 on POST /api/verify and GET /api/verify/usage", async () => {
    const owner = claimMembership("u-blocked", db)!;
    blockMembership("u-blocked", owner, 1, null, db);
    releaseMembership("u-blocked", owner, db);

    const postRes = await POST(request(undefined, { [USER_HEADER]: "u-blocked" }));
    expect(postRes.status).toBe(403);
    expect(createLLMProvider).not.toHaveBeenCalled();

    const getRes = await GET_USAGE(
      new NextRequest("http://localhost/api/verify/usage", {
        headers: { [USER_HEADER]: "u-blocked" },
      })
    );
    expect(getRes.status).toBe(403);
  });

  it("GET /api/verify/usage returns usage, auth status, and optional loginUrl", async () => {
    vi.stubEnv("TRIAL_VERIFY_LIMIT", "3");
    vi.stubEnv("FREE_MONTHLY_VERIFY_LIMIT", "30");

    // Auth unconfigured -> loginUrl is null
    const anonNoAuth = await GET_USAGE(
      new NextRequest("http://localhost/api/verify/usage", {
        headers: { "x-forwarded-for": "198.51.100.77" },
      })
    );
    expect(anonNoAuth.status).toBe(200);
    expect(anonNoAuth.headers.get("cache-control")).toBe("no-store");
    expect(await anonNoAuth.json()).toEqual({
      usage: { plan: "trial", used: 0, limit: 3, remaining: 3, resetAt: null },
      authenticated: false,
      loginUrl: null,
    });

    // Auth configured -> loginUrl returned for anonymous users
    vi.stubEnv("AUTH_ORIGIN", "https://auth.bini59.dev");
    vi.stubEnv("CLIENT_ID", "kiko");
    vi.stubEnv("APP_SECRET", "app-secret");
    vi.stubEnv("BASE_URL", "https://kiko.bini59.dev");

    // Verify once to consume 1 trial slot
    const verifyRes = await POST(
      request(undefined, { "x-forwarded-for": "198.51.100.77" })
    );
    const cookieVal = verifyRes.cookies.get(TRIAL_COOKIE_NAME)?.value;

    const anonAfter = await GET_USAGE(
      new NextRequest("http://localhost/api/verify/usage", {
        headers: {
          "x-forwarded-for": "198.51.100.77",
          cookie: `${TRIAL_COOKIE_NAME}=${cookieVal}`,
        },
      })
    );
    expect(await anonAfter.json()).toEqual({
      usage: { plan: "trial", used: 1, limit: 3, remaining: 2, resetAt: null },
      authenticated: false,
      loginUrl:
        "https://auth.bini59.dev/login?client_id=kiko&return_to=https%3A%2F%2Fkiko.bini59.dev%2F",
    });

    // Authenticated user -> authenticated: true, loginUrl: null
    const authed = await GET_USAGE(
      new NextRequest("http://localhost/api/verify/usage", {
        headers: { [USER_HEADER]: "u-authed-usage" },
      })
    );
    const authedBody = await authed.json();
    expect(authedBody.authenticated).toBe(true);
    expect(authedBody.loginUrl).toBeNull();
    expect(authedBody.usage).toMatchObject({
      plan: "free",
      used: 0,
      limit: 30,
      remaining: 30,
    });
  });
});
