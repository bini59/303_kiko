import { randomUUID } from "crypto";
import type { DatabaseSync } from "node:sqlite";
import type { NextRequest } from "next/server";
import { syncDeletions } from "./auth";
import { getDb, runInTransaction } from "./db";
import { getAuthEnv, getEnv } from "./env";
import { purgeUserByAuthId } from "./users";

export type MembershipState = "active" | "absent" | "suspended" | "withdrawn";

export type Membership = {
  userId: string;
  clientId: string;
  state: MembershipState;
  version: number;
  cleanupId: string | null;
  cleanupPending: boolean;
};

export class MembershipError extends Error {
  constructor(public status: number) {
    super(`Membership request failed (${status})`);
  }
}

const VALID_STATES = new Set<MembershipState>([
  "active",
  "absent",
  "suspended",
  "withdrawn",
]);

export async function membershipRequest(
  req: NextRequest,
  path = "identity",
  body?: object
): Promise<Membership> {
  const env = getAuthEnv();
  const res = await fetch(
    `${env.AUTH_ORIGIN}/memberships/${path}?client_id=${encodeURIComponent(env.CLIENT_ID)}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        cookie: req.headers.get("cookie") ?? "",
        "x-app-secret": env.APP_SECRET,
        ...(body
          ? {
              "content-type": "application/json",
              "x-csrf-token": req.headers.get("x-csrf-token") ?? "",
              origin: req.headers.get("origin") ?? "",
            }
          : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    }
  );

  if (!res.ok) {
    throw new MembershipError(
      [400, 401, 403, 409, 429].includes(res.status) ? res.status : 502
    );
  }

  const value = (await res.json()) as Membership & { purpose?: string };
  if (
    !value ||
    typeof value.userId !== "string" ||
    value.userId.length === 0 ||
    value.clientId !== env.CLIENT_ID ||
    !Number.isSafeInteger(value.version) ||
    !VALID_STATES.has(value.state) ||
    (!body && value.purpose !== "membership-lifecycle")
  ) {
    throw new MembershipError(502);
  }
  return value;
}

export function validMembershipCsrf(req: NextRequest): boolean {
  const csrf = req.cookies.get("csrf")?.value;
  const origin = req.headers.get("origin");
  if (!origin || !csrf) return false;
  return (
    origin === new URL(getEnv().BASE_URL).origin &&
    csrf === req.headers.get("x-csrf-token")
  );
}

const LEASE_MS = 60_000;

export function claimMembership(
  userId: string,
  database: DatabaseSync = getDb()
): string | null {
  const owner = randomUUID();
  const now = Date.now();
  const result = database
    .prepare(
      `INSERT INTO membership_state (auth_user_id, owner, expires)
       VALUES (?, ?, ?)
       ON CONFLICT(auth_user_id) DO UPDATE SET
         owner = excluded.owner,
         expires = excluded.expires
       WHERE membership_state.expires < ?`
    )
    .run(userId, owner, now + LEASE_MS, now);
  return result.changes ? owner : null;
}

export function fenceMembership(
  userId: string,
  owner: string,
  database: DatabaseSync = getDb()
): void {
  const row = database
    .prepare("SELECT owner, expires FROM membership_state WHERE auth_user_id = ?")
    .get(userId) as { owner: string | null; expires: number } | undefined;
  if (!row || row.owner !== owner || row.expires <= Date.now()) {
    throw new Error("membership lease expired");
  }
}

export function releaseMembership(
  userId: string,
  owner: string,
  database: DatabaseSync = getDb()
): void {
  database
    .prepare(
      "UPDATE membership_state SET owner = NULL, expires = 0 WHERE auth_user_id = ? AND owner = ?"
    )
    .run(userId, owner);
}

export function blockMembership(
  userId: string,
  owner: string,
  version: number,
  cleanupId: string | null,
  database: DatabaseSync = getDb()
): void {
  runInTransaction((db) => {
    fenceMembership(userId, owner, db);
    db.prepare(
      "UPDATE membership_state SET blocked = 1, epoch = epoch + 1, version = ?, cleanup_id = ? WHERE auth_user_id = ?"
    ).run(version, cleanupId, userId);
  }, database);
}

export function unblockMembership(
  userId: string,
  owner: string,
  version: number,
  database: DatabaseSync = getDb()
): void {
  runInTransaction((db) => {
    fenceMembership(userId, owner, db);
    db.prepare(
      "UPDATE membership_state SET blocked = 0, epoch = epoch + 1, version = ?, cleanup_id = NULL, rejoin_version = NULL WHERE auth_user_id = ?"
    ).run(version, userId);
  }, database);
}

export function membershipEpoch(
  userId: string,
  database: DatabaseSync = getDb()
): number {
  const row = database
    .prepare(
      "SELECT blocked, epoch FROM membership_state WHERE auth_user_id = ?"
    )
    .get(userId) as { blocked: number; epoch: number } | undefined;
  if (row?.blocked) {
    throw new Error("membership blocked");
  }
  return row?.epoch ?? 0;
}

export function isMembershipBlocked(
  userId: string,
  database: DatabaseSync = getDb()
): boolean {
  const row = database
    .prepare("SELECT blocked FROM membership_state WHERE auth_user_id = ?")
    .get(userId) as { blocked: number } | undefined;
  return Boolean(row?.blocked);
}

export function pendingRejoin(
  userId: string,
  database: DatabaseSync = getDb()
): number | null {
  const row = database
    .prepare(
      "SELECT rejoin_version FROM membership_state WHERE auth_user_id = ?"
    )
    .get(userId) as { rejoin_version: number | null } | undefined;
  return row?.rejoin_version ?? null;
}

export function prepareRejoin(
  userId: string,
  owner: string,
  version: number,
  database: DatabaseSync = getDb()
): void {
  runInTransaction((db) => {
    fenceMembership(userId, owner, db);
    db.prepare(
      "UPDATE membership_state SET rejoin_version = ? WHERE auth_user_id = ?"
    ).run(version + 1, userId);
  }, database);
}

export async function syncKikoDeletions(
  database: DatabaseSync = getDb()
): Promise<number> {
  return syncDeletions((userId) => purgeUserByAuthId(userId, database));
}
