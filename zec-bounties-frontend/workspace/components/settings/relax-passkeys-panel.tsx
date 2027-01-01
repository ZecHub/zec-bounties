"use client";

import { useEffect, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/workspace/components/ui/button";
import { Input } from "@/workspace/components/ui/input";
import { toast } from "sonner";
import { useBounty } from "@/workspace/lib/bounty-context";
import { displayName } from "@/workspace/lib/displayName";
import {
  listRelaxableAccounts,
  relaxAccount,
  stopRelaxing,
  type RelaxableAccount,
} from "@/workspace/lib/payout-passkeys";

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const nameOf = (a: RelaxableAccount) => displayName(a as any);
const roleOf = (a: RelaxableAccount) =>
  [
    a.role === "ADMIN" && "Site admin",
    a.teams.length > 0 && `Leads ${a.teams.join(", ")}`,
  ]
    .filter(Boolean)
    .join(" · ");

// Site admins pick an account here that may add one payout passkey without its old
// one. Turning it on is signed with the admin's own passkey; the server checks it.
export function RelaxPasskeysPanel() {
  const { isLoading, currentUser } = useBounty();
  const [accounts, setAccounts] = useState<RelaxableAccount[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    setFailed(false);
    try {
      setAccounts(await listRelaxableAccounts());
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => {
    if (!isLoading && currentUser) void load();
  }, [isLoading, currentUser?.id]);

  const setUntil = (id: string, relaxedUntil: string | null) =>
    setAccounts(
      (prev) =>
        prev?.map((a) => (a.id === id ? { ...a, relaxedUntil } : a)) ?? prev,
    );

  const change = async (account: RelaxableAccount) => {
    const on = !account.relaxedUntil;
    if (
      on &&
      !confirm(
        `Let ${nameOf(account)} add one new passkey without their old one? Anyone signed in to their account could do it in the next 24 hours, so check it's really them first, by phone or in person. You'll confirm with your own passkey.`,
      )
    )
      return;
    setBusy(account.id);
    try {
      if (on) {
        const { relaxedUntil } = await relaxAccount(account.id);
        setUntil(account.id, relaxedUntil);
        toast.success(`${nameOf(account)} can add a passkey`, {
          description: `Until ${when(relaxedUntil)}, or once they've added one.`,
        });
      } else {
        await stopRelaxing(account.id);
        setUntil(account.id, null);
        toast.success(`Normal rules are back for ${nameOf(account)}`);
      }
    } catch (e: any) {
      toast.error("Nothing was changed", { description: e?.message });
    } finally {
      setBusy(null);
    }
  };

  if (failed && !accounts)
    return (
      <div
        className="rounded-lg border border-border p-6 text-center"
        role="alert"
      >
        <p className="text-sm font-medium">Couldn't load accounts</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={load}>
          Try again
        </Button>
      </div>
    );
  if (!accounts)
    return (
      <div
        className="flex justify-center p-10"
        role="status"
        aria-label="Loading accounts"
      >
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );

  const q = query.trim().toLowerCase();
  const shown = accounts
    .filter((a) =>
      `${nameOf(a)} ${a.name ?? ""} ${roleOf(a)}`.toLowerCase().includes(q),
    )
    .sort((a, b) => Number(!!b.relaxedUntil) - Number(!!a.relaxedUntil));

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name or team"
          aria-label="Search accounts"
          className="pl-9"
        />
      </div>
      {shown.length === 0 ? (
        <p className="rounded-lg border border-border p-6 text-center text-sm text-muted-foreground">
          {accounts.length === 0
            ? "Nobody else approves payouts yet."
            : "No account matches that."}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {shown.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{nameOf(a)}</p>
                <p className="text-xs text-muted-foreground">{roleOf(a)}</p>
                <p
                  className={`text-xs ${a.relaxedUntil ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}
                >
                  {a.relaxedUntil
                    ? `Relaxed until ${when(a.relaxedUntil)}`
                    : a.hasPasskey
                      ? "Has a passkey"
                      : "No passkey yet"}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="min-w-24 gap-1.5"
                disabled={busy !== null}
                onClick={() => change(a)}
              >
                {busy === a.id && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                {a.relaxedUntil ? "Turn off" : "Relax"}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
