import { NextResponse, type NextRequest } from "next/server";
import { SID_COOKIE, forgetSid } from "@/lib/auth";
import { cancelActivePolarSubscription } from "@/lib/billing";
import { runInTransaction } from "@/lib/db";
import { getAuthEnv, isAuthConfigured } from "@/lib/env";
import {
  MembershipError,
  blockMembership,
  claimMembership,
  fenceMembership,
  membershipRequest,
  pendingRejoin,
  prepareRejoin,
  releaseMembership,
  unblockMembership,
  validMembershipCsrf,
} from "@/lib/membership";
import { deleteUserDataByAuthId, runBeforeUserDeleteHooks } from "@/lib/users";

export const dynamic = "force-dynamic";

const ALLOWED_ACTIONS = new Set(["withdraw", "cleanup", "rejoin"]);
const ALLOWED_BODY_KEYS = new Set(["action", "version", "consent"]);

function failure(error: unknown) {
  if (!(error instanceof MembershipError)) {
    console.error("Membership request failed:", error);
  }
  const status = error instanceof MembershipError ? error.status : 503;
  const message =
    error instanceof MembershipError
      ? "멤버십 상태를 확인하거나 변경할 수 없습니다"
      : "인증 서버와 통신할 수 없습니다";
  return NextResponse.json({ error: message }, { status });
}

export async function GET(req: NextRequest) {
  if (!isAuthConfigured()) {
    return NextResponse.json({ error: "auth not configured" }, { status: 503 });
  }

  try {
    const state = await membershipRequest(req);
    const env = getAuthEnv();
    const me = await fetch(`${env.AUTH_ORIGIN}/me`, {
      headers: { cookie: req.headers.get("cookie") ?? "" },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!me.ok) {
      throw new MembershipError(me.status === 401 ? 401 : 502);
    }

    const res = NextResponse.json({
      ...state,
      rejoinRecovery:
        state.state === "active" && pendingRejoin(state.userId) === state.version,
      accountUrl: `${env.AUTH_ORIGIN}/client`,
    });
    for (const cookie of me.headers.getSetCookie?.() ?? []) {
      res.headers.append("set-cookie", cookie);
    }
    res.headers.set("cache-control", "no-store");
    return res;
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: NextRequest) {
  if (!isAuthConfigured()) {
    return NextResponse.json({ error: "auth not configured" }, { status: 503 });
  }

  if (!validMembershipCsrf(req)) {
    return NextResponse.json(
      { error: "요청을 검증할 수 없습니다 (CSRF)" },
      { status: 403 }
    );
  }

  const rawBody: unknown = await req.json().catch(() => null);
  if (
    !rawBody ||
    typeof rawBody !== "object" ||
    Array.isArray(rawBody) ||
    Object.keys(rawBody).some((key) => !ALLOWED_BODY_KEYS.has(key))
  ) {
    return NextResponse.json(
      { error: "올바른 멤버십 요청과 동의가 필요합니다" },
      { status: 400 }
    );
  }

  const body = rawBody as Record<string, unknown>;
  if (
    typeof body.action !== "string" ||
    !ALLOWED_ACTIONS.has(body.action) ||
    typeof body.version !== "number" ||
    !Number.isSafeInteger(body.version) ||
    body.version < 0 ||
    body.consent !== true
  ) {
    return NextResponse.json(
      { error: "올바른 멤버십 요청과 동의가 필요합니다" },
      { status: 400 }
    );
  }

  let userId: string | undefined;
  let owner: string | null = null;

  try {
    const initial = await membershipRequest(req);
    userId = initial.userId;
    owner = claimMembership(userId);
    if (!owner) {
      throw new MembershipError(409);
    }

    const state = await membershipRequest(req);
    if (state.version !== body.version) {
      throw new MembershipError(409);
    }

    if (body.action === "rejoin") {
      if (state.state === "active" && pendingRejoin(userId) === state.version) {
        unblockMembership(userId, owner, state.version);
        const sid = req.cookies.get(SID_COOKIE)?.value;
        if (sid) forgetSid(sid);
        return NextResponse.json({ ok: true });
      }
      if (state.state !== "withdrawn" || state.cleanupPending) {
        throw new MembershipError(409);
      }

      fenceMembership(userId, owner);
      prepareRejoin(userId, owner, state.version);
      const joined = await membershipRequest(req, "rejoin", {
        version: state.version,
        consent: true,
      });
      if (
        joined.state !== "active" ||
        joined.version !== state.version + 1 ||
        joined.userId !== userId
      ) {
        throw new MembershipError(502);
      }
      unblockMembership(userId, owner, joined.version);
    } else {
      if (body.action === "cleanup" && state.state !== "withdrawn") {
        throw new MembershipError(409);
      }
      if (
        body.action === "withdraw" &&
        state.state !== "active" &&
        state.state !== "withdrawn"
      ) {
        throw new MembershipError(409);
      }

      blockMembership(userId, owner, state.version, state.cleanupId);
      let withdrawn = state;
      if (state.state !== "withdrawn") {
        try {
          withdrawn = await membershipRequest(req, "withdraw", {
            version: state.version,
          });
        } catch (error) {
          if (
            error instanceof MembershipError &&
            (error.status === 400 || error.status === 403)
          ) {
            unblockMembership(userId, owner, state.version);
          }
          throw error;
        }
      }

      if (withdrawn.state !== "withdrawn" || !withdrawn.cleanupId) {
        throw new MembershipError(502);
      }

      blockMembership(userId, owner, withdrawn.version, withdrawn.cleanupId);

      if (withdrawn.cleanupPending) {
        const current = await membershipRequest(req);
        if (
          current.state !== "withdrawn" ||
          current.version !== withdrawn.version ||
          current.cleanupId !== withdrawn.cleanupId
        ) {
          throw new MembershipError(409);
        }

        fenceMembership(userId, owner);
        await cancelActivePolarSubscription(userId);
        await runBeforeUserDeleteHooks(userId);
        const activeUserId = userId;
        const activeOwner = owner;
        runInTransaction(() => {
          fenceMembership(activeUserId, activeOwner);
          deleteUserDataByAuthId(activeUserId);
        });
        fenceMembership(userId, owner);

        const ack = await membershipRequest(req, "cleanup/ack", {
          version: withdrawn.version,
          cleanupId: withdrawn.cleanupId,
        });
        if (
          ack.state !== "withdrawn" ||
          ack.version !== withdrawn.version ||
          ack.cleanupId !== withdrawn.cleanupId ||
          ack.cleanupPending
        ) {
          throw new MembershipError(502);
        }
      }
    }

    const sid = req.cookies.get(SID_COOKIE)?.value;
    if (sid) forgetSid(sid);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failure(error);
  } finally {
    if (userId && owner) {
      releaseMembership(userId, owner);
    }
  }
}
