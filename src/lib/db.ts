import { mkdirSync } from "fs";
import { dirname } from "path";
import type { DatabaseSync } from "node:sqlite";
import { getEnv } from "./env";

export const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS transcripts (
    video_id   TEXT PRIMARY KEY,
    lang       TEXT NOT NULL,
    entries    TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS auth_profile (
    auth_user_id TEXT PRIMARY KEY,
    email        TEXT,
    name         TEXT,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS membership_state (
    auth_user_id   TEXT PRIMARY KEY,
    blocked        INTEGER NOT NULL DEFAULT 0,
    epoch          INTEGER NOT NULL DEFAULT 0,
    owner          TEXT,
    expires        INTEGER NOT NULL DEFAULT 0,
    version        INTEGER NOT NULL DEFAULT 0,
    cleanup_id     TEXT,
    rejoin_version INTEGER
  );

  CREATE TABLE IF NOT EXISTS subscription (
    auth_user_id          TEXT PRIMARY KEY,
    polar_customer_id     TEXT,
    polar_subscription_id TEXT,
    plan                  TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro')),
    status                TEXT NOT NULL DEFAULT 'free',
    current_period_end    TEXT,
    grace_until           TEXT,
    last_event_at         TEXT,
    updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_subscription_polar_customer
    ON subscription(polar_customer_id);
  CREATE INDEX IF NOT EXISTS idx_subscription_polar_sub
    ON subscription(polar_subscription_id);

  CREATE TABLE IF NOT EXISTS verify_usage (
    auth_user_id TEXT NOT NULL,
    month_key    TEXT NOT NULL,
    count        INTEGER NOT NULL DEFAULT 0,
    updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (auth_user_id, month_key)
  );
`;

function loadSqlite(): typeof import("node:sqlite") {
  // node:sqlite는 Node 22+ 내장 모듈. webpack이 번들링하지 않도록 런타임에 로드한다.
  return process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
}

export function openDatabase(dbPath?: string): DatabaseSync {
  const resolvedPath = dbPath ?? getEnv().DATABASE_PATH;
  if (resolvedPath !== ":memory:") {
    mkdirSync(dirname(resolvedPath), { recursive: true });
  }
  const { DatabaseSync } = loadSqlite();
  const database = new DatabaseSync(resolvedPath, { timeout: 5000 });
  database.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  database.exec(SCHEMA_SQL);
  ensureSubscriptionLastEventAtColumn(database);
  return database;
}

function ensureSubscriptionLastEventAtColumn(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(subscription)")
    .all() as Array<{ name: string }>;
  if (!columns.some((col) => col.name === "last_event_at")) {
    database.exec("ALTER TABLE subscription ADD COLUMN last_event_at TEXT");
  }
}

const g = globalThis as typeof globalThis & {
  __kikoDb?: DatabaseSync;
  __kikoTestDb?: DatabaseSync | null;
};

export function getDb(): DatabaseSync {
  if (g.__kikoTestDb) {
    return g.__kikoTestDb;
  }
  if (!g.__kikoDb) {
    g.__kikoDb = openDatabase();
  }
  return g.__kikoDb;
}

export function setDbForTest(instance: DatabaseSync | null): void {
  g.__kikoTestDb = instance;
}

export function resetDb(): void {
  if (g.__kikoDb) {
    try {
      g.__kikoDb.close();
    } catch {
      // Ignore already closed database handles.
    }
    g.__kikoDb = undefined;
  }
}

const txDepthMap = new WeakMap<DatabaseSync, number>();

export function runInTransaction<T>(
  fn: (database: DatabaseSync) => T,
  database: DatabaseSync = getDb()
): T {
  const depth = txDepthMap.get(database) ?? 0;

  if (depth === 0) {
    database.exec("BEGIN IMMEDIATE");
    txDepthMap.set(database, depth + 1);
    try {
      const result = fn(database);
      database.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        database.exec("ROLLBACK");
      } catch {
        // Ignore rollback failure if SQLite already rolled back.
      }
      throw error;
    } finally {
      txDepthMap.set(database, depth);
    }
  }

  const savepoint = `sp_${depth}`;
  database.exec(`SAVEPOINT ${savepoint}`);
  txDepthMap.set(database, depth + 1);
  try {
    const result = fn(database);
    database.exec(`RELEASE SAVEPOINT ${savepoint}`);
    return result;
  } catch (error) {
    try {
      database.exec(`ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}`);
    } catch {
      // Ignore savepoint rollback failure.
    }
    throw error;
  } finally {
    txDepthMap.set(database, depth);
  }
}
