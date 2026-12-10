import { NextRequest, NextResponse } from "next/server";
import { createLLMProvider } from "@/lib/llm/factory";
import { isVerifyResult } from "@/lib/llm/types";
import { isMembershipBlocked } from "@/lib/membership";
import { reserveVerifyQuota } from "@/lib/quota";
import { readSession } from "@/lib/session";

// Per-process burst and concurrency protection; monthly/trial quotas are enforced in src/lib/quota.ts.
const MAX_BODY_BYTES = 16 * 1024;
const MAX_FIELD_LENGTH = 2000;
let active = 0;
let minute = { start: Date.now(), count: 0 };

function checkBurst(): number {
  const now = Date.now();
  if (now - minute.start >= 60_000) minute = { start: now, count: 0 };
  if (minute.count >= 20) {
    return Math.max(1, Math.ceil((minute.start + 60_000 - now) / 1000));
  }
  if (active >= 2) return 1;
  return 0;
}

function acquireBurst(): void {
  const now = Date.now();
  if (now - minute.start >= 60_000) minute = { start: now, count: 0 };
  minute.count++;
  active++;
}

async function readBody(request: NextRequest): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    throw new RangeError();
  }
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new RangeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await readBody(request);
  } catch (error) {
    return NextResponse.json(
      { error: "요청 본문이 올바르지 않거나 너무 큽니다" },
      { status: error instanceof RangeError ? 413 : 400 }
    );
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { error: "검증할 문장이 필요합니다" },
      { status: 400 }
    );
  }
  const { japanese, userTranslation } = body as Record<string, unknown>;
  if (
    typeof japanese !== "string" ||
    !japanese.trim() ||
    typeof userTranslation !== "string" ||
    !userTranslation.trim()
  ) {
    return NextResponse.json(
      { error: "japanese와 userTranslation 필드가 필요합니다" },
      { status: 400 }
    );
  }
  if (
    japanese.length > MAX_FIELD_LENGTH ||
    userTranslation.length > MAX_FIELD_LENGTH
  ) {
    return NextResponse.json(
      { error: "각 문장은 2,000자 이하여야 합니다" },
      { status: 413 }
    );
  }
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey?.trim()) {
    return NextResponse.json(
      { error: "검증 기능이 설정되지 않았습니다" },
      { status: 503 }
    );
  }

  const authUserId = readSession(request);
  if (authUserId && isMembershipBlocked(authUserId)) {
    return NextResponse.json(
      { error: "forbidden" },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  const retryAfter = checkBurst();
  if (retryAfter) {
    return NextResponse.json(
      { error: "검증 요청이 많습니다. 잠시 후 다시 시도해주세요" },
      {
        status: 429,
        headers: {
          "Retry-After": String(retryAfter),
          "Cache-Control": "no-store",
        },
      }
    );
  }

  const reservation = reserveVerifyQuota(request, authUserId);
  if (!reservation.allowed) {
    return NextResponse.json(
      {
        error: reservation.error,
        code: reservation.code,
        usage: reservation.usage,
      },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  acquireBurst();

  try {
    const provider = createLLMProvider("openai", { apiKey });
    const result = await provider.verify({ japanese, userTranslation });
    if (!isVerifyResult(result)) {
      reservation.rollback();
      return NextResponse.json(
        { error: "검증 응답 형식이 올바르지 않습니다" },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }
    const usage = reservation.commit();
    const response = NextResponse.json(
      {
        ...result,
        usage,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
    reservation.applyCookie(response);
    return response;
  } catch {
    reservation.rollback();
    return NextResponse.json(
      { error: "검증에 실패했습니다. 잠시 후 다시 시도해주세요" },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  } finally {
    active--;
  }
}
