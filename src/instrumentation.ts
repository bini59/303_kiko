export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startDeletionSyncScheduler } = await import("@/lib/deletion-sync");
    startDeletionSyncScheduler();
  }
}
