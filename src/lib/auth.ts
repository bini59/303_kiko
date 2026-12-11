import { getAuthEnv } from "./env";

// Edge-compatible 321_auth SSO client (no Node-only imports).
export const SID_COOKIE = "sid";

export interface AuthMembership {
  role: string;
  status: string;
  joinedAt: string;
}

export interface AuthUser {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  membership: AuthMembership | null;
}

export type Verdict = {
  status: 200 | 401 | 403;
  user: AuthUser | null;
};

export function isAdminUser(
  user: Pick<AuthUser, "membership"> | null | undefined
): boolean {
  return (
    user?.membership?.status === "active" && user.membership.role === "admin"
  );
}

const TTL_MS = 10_000;
const MAX_CACHE_ENTRIES = 1000;
const cache = new Map<string, { exp: number; verdict: Verdict }>();

export function forgetSid(sid: string): void {
  cache.delete(sid);
}

export function clearSidCache(): void {
  cache.clear();
}

export async function verifySid(sid: string): Promise<Verdict> {
  const hit = cache.get(sid);
  if (hit && hit.exp > Date.now()) {
    return hit.verdict;
  }

  const env = getAuthEnv();
  const res = await fetch(
    `${env.AUTH_ORIGIN}/verify?client_id=${encodeURIComponent(env.CLIENT_ID)}`,
    {
      headers: {
        cookie: `${SID_COOKIE}=${sid}`,
        "x-app-secret": env.APP_SECRET,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    }
  );

  let verdict: Verdict;
  if (res.status === 401 || res.status === 403) {
    verdict = { status: res.status, user: null };
  } else if (res.ok) {
    const user = (await res.json()) as AuthUser;
    if (typeof user?.userId !== "string" || user.userId.length === 0) {
      throw new Error("auth verify invalid payload");
    }
    verdict = {
      status: user.membership?.status === "active" ? 200 : 403,
      user,
    };
  } else {
    throw new Error(`auth verify failed: ${res.status}`);
  }

  if (cache.size >= MAX_CACHE_ENTRIES) {
    cache.clear();
  }
  cache.set(sid, { exp: Date.now() + TTL_MS, verdict });
  return verdict;
}

export async function syncDeletions(
  remove: (authUserId: string) => unknown
): Promise<number> {
  const env = getAuthEnv();
  const query = `client_id=${encodeURIComponent(env.CLIENT_ID)}`;
  const headers = { "x-app-secret": env.APP_SECRET };

  const res = await fetch(`${env.AUTH_ORIGIN}/deletions?${query}`, {
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`auth deletions failed: ${res.status}`);
  }

  const payload = (await res.json()) as {
    deletions?: { userId: string }[];
  };
  const deletions = Array.isArray(payload.deletions) ? payload.deletions : [];

  const errors: unknown[] = [];
  let acked = 0;

  for (const { userId } of deletions) {
    try {
      await remove(userId);
      const ack = await fetch(
        `${env.AUTH_ORIGIN}/deletions/${encodeURIComponent(userId)}/ack?${query}`,
        {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(10_000),
        }
      );
      if (!ack.ok) {
        throw new Error(`auth deletion ack failed: ${ack.status}`);
      }
      acked++;
    } catch (error) {
      errors.push(error);
    }
  }

  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw new AggregateError(
      errors,
      `auth deletion sync failed for ${errors.length} users`
    );
  }
  return acked;
}

export function buildLoginUrl(returnPath: string): string {
  const env = getAuthEnv();
  const login = new URL(`${env.AUTH_ORIGIN}/login`);
  login.searchParams.set("client_id", env.CLIENT_ID);
  const normalizedPath = returnPath.startsWith("/")
    ? returnPath
    : `/${returnPath}`;
  login.searchParams.set("return_to", `${env.BASE_URL}${normalizedPath}`);
  return login.toString();
}
