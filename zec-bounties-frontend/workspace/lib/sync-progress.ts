import type { SyncStatus } from "@/workspace/lib/bounty-context";

export const SYNC_POLL_MS = 10_000;

/**
 * Percentage scanned, or null while the wallet process is still starting.
 * A freshly started zingo-cli reports zeros (sync_start_height 0) until its
 * sync has fetched the chain tip, whatever the wallet has already scanned.
 */
export function syncPercent(status: SyncStatus | null | undefined) {
  if (!status || status.sync_start_height === 0) return null;
  return (
    status.percentage_total_blocks_scanned ||
    status.percentage_total_outputs_scanned
  );
}

export function isSyncDone(status: SyncStatus | null | undefined) {
  return syncPercent(status) === 100 || status?.in_progress === false;
}
