import { isAuthConfigured } from "./env";
import { syncKikoDeletions } from "./membership";

export const DEFAULT_DELETION_SYNC_INTERVAL_MS = 5 * 60 * 1000;
export const MIN_DELETION_SYNC_INTERVAL_MS = 10_000;
export const DEFAULT_DELETION_SYNC_INITIAL_DELAY_MS = 5_000;

interface DeletionSyncState {
  started: boolean;
  initialTimer: ReturnType<typeof setTimeout> | null;
  intervalTimer: ReturnType<typeof setInterval> | null;
  inFlight: Promise<number | null> | null;
}

const g = globalThis as typeof globalThis & {
  __kikoDeletionSync?: DeletionSyncState;
};

function getDeletionSyncState(): DeletionSyncState {
  if (!g.__kikoDeletionSync) {
    g.__kikoDeletionSync = {
      started: false,
      initialTimer: null,
      intervalTimer: null,
      inFlight: null,
    };
  }
  return g.__kikoDeletionSync;
}

export function parseDeletionSyncIntervalMs(raw?: string): number {
  if (typeof raw !== "string") return DEFAULT_DELETION_SYNC_INTERVAL_MS;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return DEFAULT_DELETION_SYNC_INTERVAL_MS;
  const parsed = Number(trimmed);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < MIN_DELETION_SYNC_INTERVAL_MS
  ) {
    return DEFAULT_DELETION_SYNC_INTERVAL_MS;
  }
  return parsed;
}

export async function runDeletionSyncOnce(
  syncFn: () => Promise<number> = () => syncKikoDeletions()
): Promise<number | null> {
  if (!isAuthConfigured()) {
    return null;
  }

  const state = getDeletionSyncState();
  if (state.inFlight) {
    return state.inFlight;
  }

  let task: Promise<number | null> | null = null;
  task = (async (): Promise<number | null> => {
    try {
      const acked = await syncFn();
      if (acked > 0) {
        console.info(`[kiko] synced ${acked} 321_auth account deletion(s)`);
      }
      return acked;
    } catch (error) {
      console.error(
        "[kiko] failed to sync 321_auth account deletions:",
        error
      );
      return null;
    } finally {
      if (state.inFlight === task) {
        state.inFlight = null;
      }
    }
  })();

  state.inFlight = task;
  return task;
}

export function startDeletionSyncScheduler(options?: {
  intervalMs?: number;
  initialDelayMs?: number;
  syncFn?: () => Promise<number>;
}): boolean {
  const state = getDeletionSyncState();
  if (
    process.env.NEXT_PHASE === "phase-production-build" ||
    !isAuthConfigured() ||
    state.started
  ) {
    return false;
  }

  const intervalMs =
    options?.intervalMs ??
    parseDeletionSyncIntervalMs(process.env.DELETION_SYNC_INTERVAL_MS);
  const initialDelayMs =
    options?.initialDelayMs ?? DEFAULT_DELETION_SYNC_INITIAL_DELAY_MS;

  state.started = true;

  state.initialTimer = setTimeout(() => {
    state.initialTimer = null;
    void runDeletionSyncOnce(options?.syncFn);
  }, initialDelayMs);
  state.initialTimer.unref?.();

  state.intervalTimer = setInterval(() => {
    void runDeletionSyncOnce(options?.syncFn);
  }, intervalMs);
  state.intervalTimer.unref?.();

  return true;
}

export function stopDeletionSyncScheduler(): void {
  const state = getDeletionSyncState();
  if (state.initialTimer !== null) {
    clearTimeout(state.initialTimer);
    state.initialTimer = null;
  }
  if (state.intervalTimer !== null) {
    clearInterval(state.intervalTimer);
    state.intervalTimer = null;
  }
  state.started = false;
  state.inFlight = null;
}
