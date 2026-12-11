import type { DatabaseSync } from "node:sqlite";
import { getDb, runInTransaction } from "./db";

export interface AuthProfile {
  authUserId: string;
  email: string | null;
  name: string | null;
  createdAt: string;
  updatedAt: string;
}

export function upsertAuthProfile(
  input: { authUserId: string; email: string | null; name: string | null },
  database: DatabaseSync = getDb()
): boolean {
  return runInTransaction((db) => {
    const blocked = db
      .prepare(
        "SELECT 1 FROM membership_state WHERE auth_user_id = ? AND blocked = 1"
      )
      .get(input.authUserId);
    if (blocked) return false;

    db.prepare(
      `INSERT INTO auth_profile (auth_user_id, email, name, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(auth_user_id) DO UPDATE SET
         email = excluded.email,
         name = excluded.name,
         updated_at = datetime('now')`
    ).run(input.authUserId, input.email ?? null, input.name ?? null);
    return true;
  }, database);
}

export function getAuthProfile(
  authUserId: string,
  database: DatabaseSync = getDb()
): AuthProfile | null {
  const row = database
    .prepare(
      "SELECT auth_user_id, email, name, created_at, updated_at FROM auth_profile WHERE auth_user_id = ?"
    )
    .get(authUserId) as
    | {
        auth_user_id: string;
        email: string | null;
        name: string | null;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    authUserId: row.auth_user_id,
    email: row.email,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export type BeforeUserDeleteHook = (authUserId: string) => void | Promise<void>;

const beforeUserDeleteHooks = new Set<BeforeUserDeleteHook>();

export function registerBeforeUserDeleteHook(
  hook: BeforeUserDeleteHook
): () => void {
  beforeUserDeleteHooks.add(hook);
  return () => {
    beforeUserDeleteHooks.delete(hook);
  };
}

export async function runBeforeUserDeleteHooks(
  authUserId: string
): Promise<void> {
  for (const hook of Array.from(beforeUserDeleteHooks)) {
    await hook(authUserId);
  }
}

export function deleteUserDataByAuthId(
  authUserId: string,
  database: DatabaseSync = getDb()
): void {
  runInTransaction((db) => {
    db.prepare("DELETE FROM verify_usage WHERE auth_user_id = ?").run(
      authUserId
    );
    db.prepare("DELETE FROM subscription WHERE auth_user_id = ?").run(
      authUserId
    );
    db.prepare("DELETE FROM auth_profile WHERE auth_user_id = ?").run(
      authUserId
    );
  }, database);
}

export function isMembershipBlocked(
  authUserId: string,
  database: DatabaseSync = getDb()
): boolean {
  const row = database
    .prepare("SELECT blocked FROM membership_state WHERE auth_user_id = ?")
    .get(authUserId) as { blocked: number } | undefined;
  return Boolean(row?.blocked);
}

// 탈퇴 차단(blocked=1)을 먼저 기록하고 외부 정리 훅(예: Polar 해지)을 실행한 뒤 로컬 유저 데이터를 삭제한다.
// 훅이 실패하면 예외를 던져 syncDeletions가 다음 주기에 재시도할 수 있게 한다.
export async function purgeUserByAuthId(
  authUserId: string,
  database: DatabaseSync = getDb(),
  beforeDelete?: BeforeUserDeleteHook
): Promise<void> {
  database
    .prepare(
      `INSERT INTO membership_state (auth_user_id, blocked, epoch)
       VALUES (?, 1, 1)
       ON CONFLICT(auth_user_id) DO UPDATE SET
         blocked = 1,
         epoch = membership_state.epoch + 1`
    )
    .run(authUserId);

  if (beforeDelete) {
    await beforeDelete(authUserId);
  }
  await runBeforeUserDeleteHooks(authUserId);
  deleteUserDataByAuthId(authUserId, database);
}
