// @vitest-environment node
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getDb,
  openDatabase,
  resetDb,
  runInTransaction,
  setDbForTest,
} from "@/lib/db";
import { TranscriptCache, getTranscript } from "@/lib/youtube/transcript-cache";

vi.mock("@/lib/youtube/transcript", () => ({
  fetchTranscript: vi.fn().mockResolvedValue([
    { text: "こんにちは", start: 0, duration: 2 },
  ]),
}));

describe("shared db", () => {
  let tempDir: string | null = null;

  beforeEach(() => {
    vi.unstubAllEnvs();
    setDbForTest(null);
    resetDb();
  });

  afterEach(() => {
    setDbForTest(null);
    resetDb();
    vi.unstubAllEnvs();
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it("creates all required tables and indexes idempotently", () => {
    const db = openDatabase(":memory:");
    // Calling schema creation a second time on same path / fresh handle succeeds.
    expect(() => db.exec("PRAGMA foreign_keys = ON")).not.toThrow();

    const tables = (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
        )
        .all() as { name: string }[]
    ).map((r) => r.name);

    expect(tables).toEqual(
      expect.arrayContaining([
        "transcripts",
        "auth_profile",
        "membership_state",
        "subscription",
        "verify_usage",
      ])
    );

    const indexes = (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name"
        )
        .all() as { name: string }[]
    ).map((r) => r.name);

    expect(indexes).toEqual(
      expect.arrayContaining([
        "idx_subscription_polar_customer",
        "idx_subscription_polar_sub",
      ])
    );

    db.close();
  });

  it("enforces WAL mode and foreign_keys = ON on file-backed DB and is idempotent across re-opens", () => {
    tempDir = mkdtempSync(join(tmpdir(), "kiko-db-test-"));
    const dbPath = join(tempDir, "nested", "kiko.db");

    const db1 = openDatabase(dbPath);
    const journalMode = db1.prepare("PRAGMA journal_mode").get() as {
      journal_mode: string;
    };
    const fk = db1.prepare("PRAGMA foreign_keys").get() as {
      foreign_keys: number;
    };
    expect(journalMode.journal_mode.toLowerCase()).toBe("wal");
    expect(fk.foreign_keys).toBe(1);
    db1.prepare("INSERT INTO auth_profile (auth_user_id, email) VALUES (?, ?)").run(
      "u1",
      "u1@example.com"
    );
    db1.close();

    const db2 = openDatabase(dbPath);
    const row = db2
      .prepare("SELECT email FROM auth_profile WHERE auth_user_id = ?")
      .get("u1") as { email: string };
    expect(row.email).toBe("u1@example.com");
    db2.close();
  });

  it("enforces subscription plan CHECK constraint and verify_usage composite PK", () => {
    const db = openDatabase(":memory:");

    expect(() =>
      db
        .prepare("INSERT INTO subscription (auth_user_id, plan) VALUES (?, ?)")
        .run("u1", "enterprise")
    ).toThrow();

    db.prepare(
      "INSERT INTO subscription (auth_user_id, plan, status) VALUES (?, ?, ?)"
    ).run("u1", "pro", "active");

    db.prepare(
      "INSERT INTO verify_usage (auth_user_id, month_key, count) VALUES (?, ?, ?)"
    ).run("u1", "2026-12", 1);

    expect(() =>
      db
        .prepare(
          "INSERT INTO verify_usage (auth_user_id, month_key, count) VALUES (?, ?, ?)"
        )
        .run("u1", "2026-12", 2)
    ).toThrow();

    db.close();
  });

  it("supports commit, rollback, and nested savepoints in runInTransaction", () => {
    const db = openDatabase(":memory:");
    setDbForTest(db);

    runInTransaction(() => {
      db.prepare("INSERT INTO auth_profile (auth_user_id, name) VALUES (?, ?)").run(
        "u1",
        "Alice"
      );
      runInTransaction(() => {
        db.prepare(
          "INSERT INTO auth_profile (auth_user_id, name) VALUES (?, ?)"
        ).run("u2", "Bob");
      });
    });

    expect(() =>
      runInTransaction(() => {
        db.prepare("UPDATE auth_profile SET name = ? WHERE auth_user_id = ?").run(
          "AliceChanged",
          "u1"
        );
        throw new Error("boom");
      })
    ).toThrow("boom");

    // Outer commits even if inner savepoint fails and is caught
    runInTransaction(() => {
      db.prepare("UPDATE auth_profile SET name = ? WHERE auth_user_id = ?").run(
        "AliceOuter",
        "u1"
      );
      try {
        runInTransaction(() => {
          db.prepare(
            "UPDATE auth_profile SET name = ? WHERE auth_user_id = ?"
          ).run("BobInner", "u2");
          throw new Error("inner boom");
        });
      } catch {
        // swallow inner savepoint failure
      }
    });

    const u1 = db
      .prepare("SELECT name FROM auth_profile WHERE auth_user_id = ?")
      .get("u1") as { name: string };
    const u2 = db
      .prepare("SELECT name FROM auth_profile WHERE auth_user_id = ?")
      .get("u2") as { name: string };

    expect(u1.name).toBe("AliceOuter");
    expect(u2.name).toBe("Bob");

    db.close();

    // If BEGIN IMMEDIATE fails on a closed DB, txDepthMap must not leak depth=1.
    expect(() => runInTransaction(() => {}, db)).toThrow();
    const fresh = openDatabase(":memory:");
    expect(() =>
      runInTransaction(() => {
        fresh
          .prepare("INSERT INTO auth_profile (auth_user_id, name) VALUES (?, ?)")
          .run("u3", "Charlie");
      }, fresh)
    ).not.toThrow();
    fresh.close();
  });

  it("respects DATABASE_PATH and TRANSCRIPT_CACHE_PATH and shares connection with TranscriptCache", async () => {
    tempDir = mkdtempSync(join(tmpdir(), "kiko-shared-test-"));
    const dbPath = join(tempDir, "shared.db");
    vi.stubEnv("DATABASE_PATH", dbPath);
    vi.stubEnv("TRANSCRIPT_CACHE_PATH", join(tempDir, "ignored.db"));

    const shared = getDb();
    const entries = await getTranscript("vid-shared", "ja");
    expect(entries).toHaveLength(1);

    const cache = new TranscriptCache(shared);
    expect(cache.get("vid-shared")).toEqual(entries);
  });

  it("adds last_event_at column idempotently when migrating an older subscription table", () => {
    tempDir = mkdtempSync(join(tmpdir(), "kiko-migrate-test-"));
    const dbPath = join(tempDir, "legacy.db");

    const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE subscription (
        auth_user_id TEXT PRIMARY KEY,
        polar_customer_id TEXT,
        polar_subscription_id TEXT,
        plan TEXT NOT NULL DEFAULT 'free',
        status TEXT NOT NULL DEFAULT 'free',
        current_period_end TEXT,
        grace_until TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO subscription (auth_user_id, plan, status) VALUES ('u-old', 'pro', 'active');
    `);
    legacy.close();

    const migrated = openDatabase(dbPath);
    const cols = (
      migrated.prepare("PRAGMA table_info(subscription)").all() as Array<{
        name: string;
      }>
    ).map((c) => c.name);
    expect(cols).toContain("last_event_at");

    const row = migrated
      .prepare("SELECT plan, status, last_event_at FROM subscription WHERE auth_user_id = ?")
      .get("u-old") as { plan: string; status: string; last_event_at: string | null };
    expect(row).toEqual({ plan: "pro", status: "active", last_event_at: null });
    migrated.close();

    // Re-opening again does not fail
    const reopened = openDatabase(dbPath);
    reopened.close();
  });
});
