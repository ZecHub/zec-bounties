import { useEffect, useState } from "react";
import { Button } from "@/workspace/components/ui/button";
import { Badge } from "@/workspace/components/ui/badge";
import {
  KeyRound,
  Loader2,
  Plus,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { useBounty } from "@/workspace/lib/bounty-context";
import { displayName } from "@/workspace/lib/displayName";
import {
  approvePayoutKey,
  enrollPayoutKey,
  listPayoutKeys,
  revokePayoutKey,
  type PayoutKey,
} from "@/workspace/lib/payout-passkeys";

// Keep the spinner up at least this long on first load, so fast responses
// don't make the card flash.
const MIN_LOADING_MS = 1500;

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

// "in 5h", "in 2d", "in 12m"
function timeUntil(iso: string) {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "now";
  const m = Math.ceil(ms / 60000);
  if (m < 60) return `in ${m}m`;
  const h = Math.ceil(m / 60);
  if (h < 48) return `in ${h}h`;
  return `in ${Math.ceil(h / 24)}d`;
}

function KeyRow({
  title,
  subtitle,
  active,
  actionLabel,
  destructive,
  busy,
  onAction,
  onApprove,
}: {
  title: string;
  subtitle: string;
  active?: boolean;
  actionLabel: string;
  destructive?: boolean;
  busy: boolean;
  onAction?: () => void;
  onApprove?: () => void;
}) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <div
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${
          active
            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
            : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
        }`}
      >
        {active ? (
          <ShieldCheck className="h-4 w-4" />
        ) : (
          <ShieldAlert className="h-4 w-4" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium leading-tight">{title}</p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {subtitle}
        </p>
      </div>
      {onApprove && (
        <Button size="sm" className="h-8" disabled={busy} onClick={onApprove}>
          Approve
        </Button>
      )}
      {onAction && (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={onAction}
          className={
            destructive
              ? "h-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
              : "h-8 text-muted-foreground"
          }
        >
          {actionLabel}
        </Button>
      )}
    </li>
  );
}

const isActive = (k: PayoutKey) => new Date(k.activatesAt) <= new Date();

// Approvers manage their payout passkeys here, and can approve or veto another
// approver's still-pending passkey.
export function PayoutKeysCard() {
  const { isLoading, currentUser } = useBounty();
  const [mine, setMine] = useState<PayoutKey[]>([]);
  const [pending, setPending] = useState<PayoutKey[]>([]);
  const [colleagues, setColleagues] = useState<PayoutKey[]>([]);
  const [relaxedUntil, setRelaxedUntil] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const data = await listPayoutKeys();
      setMine(data.mine);
      setPending(data.pending);
      setColleagues(data.colleagues ?? []);
      setRelaxedUntil(data.relaxedUntil ?? null);
    } catch {
      /* not an approver, or offline */
    }
  };

  useEffect(() => {
    if (isLoading || !currentUser) return;
    let cancelled = false;
    (async () => {
      const started = Date.now();
      await load(); // swallows its own errors
      const remaining = MIN_LOADING_MS - (Date.now() - started);
      if (remaining > 0) await new Promise((r) => setTimeout(r, remaining));
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [isLoading, currentUser?.id]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const add = () =>
    run(async () => {
      if (mine.some(isActive) && !relaxedUntil)
        toast.message("First, confirm with the passkey you already have", {
          description: "Then your browser will create the new one.",
        });
      const key = await enrollPayoutKey();
      if (isActive(key))
        toast.success("Passkey added", { description: "You can use it now." });
      else
        toast.message("Passkey waiting for approval", {
          description: `Ask another approver to approve it. Otherwise it activates ${when(key.activatesAt)}.`,
          duration: 10000,
        });
    });

  const revoke = (k: PayoutKey) => {
    const own = mine.some((m) => m.id === k.id);
    const name = k.user ? displayName(k.user as any) : "this approver";
    const question = !isActive(k)
      ? null
      : !own
        ? `Remove ${name}'s passkey? They won't be able to approve payouts until they add a new one. Do this only if they told you it's lost. You'll confirm with your own passkey.`
        : "Remove this passkey? You'll confirm with your passkey.";
    if (question && !confirm(question)) return;
    run(() => revokePayoutKey(k.id).then(() => undefined));
  };

  const approve = (k: PayoutKey) => {
    const name = k.user ? displayName(k.user as any) : "this approver";
    if (
      !confirm(
        `Approve ${name}'s new passkey? It can approve payouts straight away. Check with them first, by phone or in person: someone using a stolen session would look the same here.`,
      )
    )
      return;
    run(async () => {
      await approvePayoutKey(k.id);
      toast.success(`${name}'s passkey is active`);
    });
  };

  return (
    <section className="flex h-full flex-col imd:min-h-[24rem] overflow-hidden rounded-xl border bg-card">
      <header className="flex flex-col gap-3 p-4 imd:flex-row imd:items-start imd:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <KeyRound className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold leading-tight">
              Payout passkeys
            </h3>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
              Set once, then used to approve payouts. It can't be reset with
              your login. Changing device? Add the new one first. Lost it?
              Another approver can help you replace it.
            </p>
          </div>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || loading}
          onClick={add}
          className="shrink-0 gap-1.5"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}
          Add passkey
        </Button>
      </header>

      {!loading && relaxedUntil && (
        <p className="border-t bg-emerald-500/10 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-200">
          A site admin lets you add one new passkey without your old one, until{" "}
          {when(relaxedUntil)}.
        </p>
      )}

      <div className="flex-1 overflow-y-auto border-t">
        {loading ? (
          <div
            className="flex h-full min-h-[10rem] flex-col items-center justify-center gap-2 px-4 py-8 text-center"
            role="status"
            aria-live="polite"
          >
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            <p className="text-xs text-muted-foreground">Loading passkeys…</p>
          </div>
        ) : mine.length === 0 ? (
          <div className="flex h-full min-h-[10rem] flex-col items-center justify-center gap-1 px-4 py-8 text-center">
            <p className="text-sm font-medium">No passkey yet</p>
            <p className="text-xs text-muted-foreground">
              Add one to be able to vote on payouts.
            </p>
          </div>
        ) : (
          <ul className="divide-y">
            {mine.map((k) => {
              const active = isActive(k);
              // Your last working passkey stays set
              const removable = !active || mine.filter(isActive).length > 1;
              return (
                <KeyRow
                  key={k.id}
                  title={k.label || "Passkey"}
                  subtitle={
                    active
                      ? `Active · added ${when(k.createdAt)}`
                      : `Waiting for approval · or active ${timeUntil(k.activatesAt)}`
                  }
                  active={active}
                  actionLabel="Remove"
                  destructive
                  busy={busy}
                  onAction={removable ? () => revoke(k) : undefined}
                />
              );
            })}
          </ul>
        )}
      </div>

      {!loading && pending.length > 0 && (
        <div className="border-t bg-amber-500/5">
          <div className="flex items-center justify-between px-4 pb-1 pt-3">
            <p className="text-xs font-medium">Awaiting your review</p>
            <Badge
              variant="outline"
              className="border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-400"
            >
              {pending.length}
            </Badge>
          </div>
          <p className="px-4 text-xs text-muted-foreground">
            Check with the person before you approve. Veto it if it isn't
            theirs.
          </p>
          <ul className="mt-1 divide-y divide-amber-500/10 pb-1">
            {pending.map((k) => (
              <KeyRow
                key={k.id}
                title={k.user ? displayName(k.user as any) : "Approver"}
                subtitle={`Added ${when(k.createdAt)} · activates ${timeUntil(k.activatesAt)}`}
                actionLabel="Veto"
                destructive
                busy={busy}
                onApprove={k.canApprove ? () => approve(k) : undefined}
                onAction={() => revoke(k)}
              />
            ))}
          </ul>
        </div>
      )}

      {/* Rarely needed, so folded away: for a colleague who lost their device */}
      {!loading && colleagues.length > 0 && (
        <details className="border-t">
          <summary className="cursor-pointer px-4 py-3 text-xs font-medium">
            Someone lost their passkey?
          </summary>
          <ul className="divide-y border-t">
            {colleagues.map((k) => (
              <KeyRow
                key={k.id}
                title={k.user ? displayName(k.user as any) : "Approver"}
                subtitle={`${k.label || "Passkey"} · added ${when(k.createdAt)}`}
                active
                actionLabel="Remove"
                destructive
                busy={busy}
                onAction={() => revoke(k)}
              />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
