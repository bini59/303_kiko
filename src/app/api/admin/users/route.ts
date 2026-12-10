import { NextResponse, type NextRequest } from "next/server";
import {
  DEFAULT_ADMIN_USERS_PAGE,
  DEFAULT_ADMIN_USERS_PAGE_SIZE,
  MAX_ADMIN_USERS_PAGE_SIZE,
  listAdminUsers,
  type AdminPlanFilter,
} from "@/lib/admin-users";
import { requireAdmin } from "@/lib/require-admin";

export const dynamic = "force-dynamic";

const VALID_PLANS = new Set<AdminPlanFilter>(["all", "pro", "free"]);
const POSITIVE_INT_RE = /^[1-9]\d*$/;

function noStoreJson(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function parsePositiveInt(raw: string | null, fallback: number): number | null {
  if (raw === null) return fallback;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return fallback;
  if (!POSITIVE_INT_RE.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) {
    return auth.response;
  }

  const { searchParams } = req.nextUrl;
  const q = searchParams.get("q") ?? undefined;

  const rawPlan = searchParams.get("plan")?.trim() ?? "";
  const plan: AdminPlanFilter =
    rawPlan.length === 0 ? "all" : (rawPlan as AdminPlanFilter);
  if (!VALID_PLANS.has(plan)) {
    return noStoreJson({ error: "Invalid plan filter" }, 400);
  }

  const page = parsePositiveInt(
    searchParams.get("page"),
    DEFAULT_ADMIN_USERS_PAGE
  );
  if (page === null) {
    return noStoreJson({ error: "Invalid page parameter" }, 400);
  }

  const parsedPageSize = parsePositiveInt(
    searchParams.get("pageSize"),
    DEFAULT_ADMIN_USERS_PAGE_SIZE
  );
  if (parsedPageSize === null) {
    return noStoreJson({ error: "Invalid pageSize parameter" }, 400);
  }
  const pageSize = Math.min(MAX_ADMIN_USERS_PAGE_SIZE, parsedPageSize);

  const result = listAdminUsers({ q, plan, page, pageSize });
  return noStoreJson(result, 200);
}
