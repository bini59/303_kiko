// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { register } from "@/instrumentation";
import {
  DEFAULT_DELETION_SYNC_INTERVAL_MS,
  MIN_DELETION_SYNC_INTERVAL_MS,
  parseDeletionSyncIntervalMs,
  runDeletionSyncOnce,
  startDeletionSyncScheduler,
  stopDeletionSyncScheduler,
} from "@/lib/deletion-sync";

function configureAuthEnv() {
  vi.stubEnv("AUTH_ORIGIN", "https://auth.bini59.dev");
  vi.stubEnv("CLIENT_ID", "kiko");
  vi.stubEnv("APP_SECRET", "app-secret");
  vi.stubEnv("BASE_URL", "https://kiko.bini59.dev");
}

describe("deletion-sync scheduler and instrumentation", () => {
  beforeEach(() => {
    stopDeletionSyncScheduler();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    stopDeletionSyncScheduler();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("parseDeletionSyncIntervalMs validates numeric inputs and enforces minimum", () => {
    expect(parseDeletionSyncIntervalMs(undefined)).toBe(
      DEFAULT_DELETION_SYNC_INTERVAL_MS
    );
    expect(parseDeletionSyncIntervalMs("")).toBe(
      DEFAULT_DELETION_SYNC_INTERVAL_MS
    );
    expect(parseDeletionSyncIntervalMs("abc")).toBe(
      DEFAULT_DELETION_SYNC_INTERVAL_MS
    );
    expect(parseDeletionSyncIntervalMs("-1000")).toBe(
      DEFAULT_DELETION_SYNC_INTERVAL_MS
    );
    expect(
      parseDeletionSyncIntervalMs(String(MIN_DELETION_SYNC_INTERVAL_MS - 1))
    ).toBe(DEFAULT_DELETION_SYNC_INTERVAL_MS);
    expect(
      parseDeletionSyncIntervalMs(`  ${MIN_DELETION_SYNC_INTERVAL_MS}  `)
    ).toBe(MIN_DELETION_SYNC_INTERVAL_MS);
    expect(parseDeletionSyncIntervalMs("120000")).toBe(120_000);
  });

  it("startDeletionSyncScheduler skips when auth is unconfigured or during production build, and is idempotent", () => {
    expect(startDeletionSyncScheduler()).toBe(false);

    configureAuthEnv();
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    expect(startDeletionSyncScheduler()).toBe(false);

    vi.stubEnv("NEXT_PHASE", "");
    expect(
      startDeletionSyncScheduler({
        initialDelayMs: 1_000,
        intervalMs: 10_000,
        syncFn: vi.fn(async () => 0),
      })
    ).toBe(true);
    expect(startDeletionSyncScheduler()).toBe(false);
  });

  it("invokes syncFn on initial delay and interval, and stopDeletionSyncScheduler cancels timers", async () => {
    vi.useFakeTimers();
    configureAuthEnv();
    const syncFn = vi.fn(async () => 0);

    expect(
      startDeletionSyncScheduler({
        initialDelayMs: 5_000,
        intervalMs: 10_000,
        syncFn,
      })
    ).toBe(true);
    expect(syncFn).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(syncFn).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(syncFn).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(syncFn).toHaveBeenCalledTimes(3);

    stopDeletionSyncScheduler();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(syncFn).toHaveBeenCalledTimes(3);
  });

  it("runDeletionSyncOnce skips when unconfigured, deduplicates concurrent runs, logs info/errors safely", async () => {
    const syncFn = vi.fn(async () => 2);
    expect(await runDeletionSyncOnce(syncFn)).toBeNull();
    expect(syncFn).not.toHaveBeenCalled();

    configureAuthEnv();
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    let resolveSync!: (n: number) => void;
    const deferredSync = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          resolveSync = resolve;
        })
    );

    const p1 = runDeletionSyncOnce(deferredSync);
    const p2 = runDeletionSyncOnce(deferredSync);
    expect(deferredSync).toHaveBeenCalledTimes(1);

    resolveSync(2);
    expect(await Promise.all([p1, p2])).toEqual([2, 2]);
    expect(infoSpy).toHaveBeenCalledWith(
      "[kiko] synced 2 321_auth account deletion(s)"
    );

    const failingSync = vi.fn(async () => {
      throw new Error("auth down");
    });
    expect(await runDeletionSyncOnce(failingSync)).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(
      "[kiko] failed to sync 321_auth account deletions:",
      expect.any(Error)
    );
  });

  it("instrumentation register() starts scheduler only in nodejs runtime", async () => {
    configureAuthEnv();
    vi.stubEnv("NEXT_RUNTIME", "edge");
    await register();
    expect(startDeletionSyncScheduler()).toBe(true);

    stopDeletionSyncScheduler();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await register();
    expect(startDeletionSyncScheduler()).toBe(false);
  });
});
