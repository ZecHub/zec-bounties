import type { SyncStatus } from "@/workspace/lib/bounty-context";
import { isSyncDone, syncPercent } from "@/workspace/lib/sync-progress";

export function SyncStatusSummary({ status }: { status: SyncStatus | null }) {
  if (!status) {
    return <p className="text-muted-foreground">No sync data yet.</p>;
  }
  const pct = syncPercent(status);
  const done = isSyncDone(status);
  return (
    <div className="space-y-1 font-mono">
      <div className="flex items-center justify-between">
        <span className="text-muted-foreground">Status</span>
        <span className={done ? "text-emerald-500" : "text-amber-400"}>
          {pct != null
            ? `${Number(pct).toFixed(2)}%`
            : done
              ? "Idle"
              : "Starting…"}
        </span>
      </div>
      {status.synced_blocks != null && status.total_blocks != null && (
        <div className="flex items-center justify-between text-muted-foreground/70">
          <span>Blocks</span>
          <span>
            {status.synced_blocks}/{status.total_blocks}
          </span>
        </div>
      )}
    </div>
  );
}
