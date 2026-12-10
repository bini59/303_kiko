import { NextResponse, type NextRequest } from "next/server";
import {
  AdminUserError,
  grantManualPro,
  revokeManualPro,
} from "@/lib/admin-users";
import { isCrossSiteAdminMutation, requireAdmin } from "@/lib/require-admin";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: {
    authUserId: string;
  };
}

function noStoreJson(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function handleAdminError(error: unknown): NextResponse {
  if (error instanceof AdminUserError) {
    return noStoreJson(
      { error: error.message, code: error.code },
      error.status
    );
  }
  console.error("Admin subscription mutation failed:", error);
  return noStoreJson({ error: "Internal server error" }, 500);
}

export async function PUT(req: NextRequest, context: RouteContext) {
  const auth = await requireAdmin(req);
  if (!auth.ok) {
    return auth.response;
  }

  if (isCrossSiteAdminMutation(req)) {
    return noStoreJson({ error: "forbidden" }, 403);
  }

  const authUserId = context.params?.authUserId?.trim() ?? "";
  if (!authUserId) {
    return noStoreJson(
      { error: "유효하지 않은 사용자 ID입니다.", code: "INVALID_USER_ID" },
      400
    );
  }

  let expiresAt: string | null = null;
  const rawText = await req.text();
  if (rawText.trim().length > 0) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return noStoreJson(
        { error: "Invalid JSON body", code: "INVALID_BODY" },
        400
      );
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return noStoreJson(
        { error: "Invalid JSON body", code: "INVALID_BODY" },
        400
      );
    }

    const rawExpiresAt = (parsed as Record<string, unknown>).expiresAt ?? null;
    if (rawExpiresAt !== null && typeof rawExpiresAt !== "string") {
      return noStoreJson(
        {
          error: "만료일은 ISO 날짜 문자열이거나 null이어야 합니다.",
          code: "INVALID_EXPIRES_AT",
        },
        400
      );
    }
    expiresAt = rawExpiresAt;
  }

  try {
    const user = grantManualPro(authUserId, expiresAt);
    return noStoreJson({ user }, 200);
  } catch (error) {
    return handleAdminError(error);
  }
}

export async function DELETE(req: NextRequest, context: RouteContext) {
  const auth = await requireAdmin(req);
  if (!auth.ok) {
    return auth.response;
  }

  if (isCrossSiteAdminMutation(req)) {
    return noStoreJson({ error: "forbidden" }, 403);
  }

  const authUserId = context.params?.authUserId?.trim() ?? "";
  if (!authUserId) {
    return noStoreJson(
      { error: "유효하지 않은 사용자 ID입니다.", code: "INVALID_USER_ID" },
      400
    );
  }

  try {
    const user = revokeManualPro(authUserId);
    return noStoreJson({ user }, 200);
  } catch (error) {
    return handleAdminError(error);
  }
}
