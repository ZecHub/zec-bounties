"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/workspace/components/ui/button";
import { useToast } from "@/workspace/hooks/use-toast";
import {
  enrollRecoveryPasskey,
  listRecoveryPasskeys,
  removeRecoveryPasskey,
  type RecoveryPasskey,
} from "@/workspace/lib/wallet-recovery-passkeys";

// Lists the user's recovery passkeys and lets them add or remove one. A new key
// is usable only after a delay, and the owner is emailed when one is added.
export function RecoveryPasskeys({
  onChange,
  description = "Revealing your seed needs a passkey as well as the emailed code. A new passkey can be used after you add it, and we email you when one is added or removed.",
}: {
  onChange?: () => void;
  description?: string;
}) {
  const { toast } = useToast();
  const [keys, setKeys] = useState<RecoveryPasskey[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setKeys(await listRecoveryPasskeys());
    } catch {
      /* the panel above reports errors */
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast({ title: done });
      await load();
      onChange?.();
    } catch (e: any) {
      toast({
        title: "Passkey action failed",
        description: e?.message,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const hasActive = keys.some((k) => k.active);

  return (
    <div className="rounded-lg border border-border p-4 space-y-3">
      <div>
        <p className="text-sm font-semibold">Recovery passkeys</p>
        <p className="text-xs text-muted-foreground mt-1">{description}</p>
      </div>

      {keys.map((k) => (
        <div
          key={k.id}
          className="flex items-center justify-between text-xs gap-2"
        >
          <span>
            {k.label || "Passkey"} ·{" "}
            {k.active
              ? "active"
              : `usable ${new Date(k.activatesAt).toLocaleString()}`}
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() =>
              run(() => removeRecoveryPasskey(k), "Passkey removed")
            }
          >
            Remove
          </Button>
        </div>
      ))}

      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() =>
          run(
            () => enrollRecoveryPasskey(undefined, hasActive),
            "Passkey added",
          )
        }
      >
        Add a passkey
      </Button>
    </div>
  );
}
