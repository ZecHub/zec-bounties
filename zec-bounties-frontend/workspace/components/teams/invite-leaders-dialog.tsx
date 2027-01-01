"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/workspace/components/ui/avatar";
import { Badge } from "@/workspace/components/ui/badge";
import { Button } from "@/workspace/components/ui/button";
import { Checkbox } from "@/workspace/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/workspace/components/ui/dialog";
import { Input } from "@/workspace/components/ui/input";
import { Label } from "@/workspace/components/ui/label";
import { useBounty } from "@/workspace/lib/bounty-context";
import { sendTeamInvites, type TeamInvite } from "@/workspace/lib/team-invites";

export function InviteLeadersDialog({
  open,
  onOpenChange,
  team,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  team: { id: string; name: string; members: { userId: string }[] };
  onSent: (invites: TeamInvite[]) => void;
}) {
  const { users, usersLoading, fetchUsers } = useBounty();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [emailText, setEmailText] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSearch("");
    setSelected([]);
    setEmailText("");
    fetchUsers();
  }, [open]);

  const candidates = useMemo(() => {
    const leaders = new Set(team.members.map((m) => m.userId));
    const q = search.trim().toLowerCase();
    return users.filter(
      (u) =>
        (u.role === "TEAM" || u.role === "ADMIN") &&
        !leaders.has(u.id) &&
        (!q || `${u.nickname ?? ""} ${u.name ?? ""}`.toLowerCase().includes(q)),
    );
  }, [users, team.members, search]);

  const emails = emailText.split(/[\s,;]+/).filter(Boolean);
  const count = selected.length + emails.length;

  const send = async () => {
    setSending(true);
    try {
      onSent(await sendTeamInvites(team.id, { userIds: selected, emails }));
      toast.success(count === 1 ? "Invite sent" : `${count} invites sent`, {
        description: "They join the team once they accept.",
      });
      onOpenChange(false);
    } catch (err) {
      toast.error("Couldn't send the invites", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Invite team leaders</DialogTitle>
          <DialogDescription>
            Leaders manage {team.name}, use its wallet and vote on its payouts.
            You'll confirm with your payout passkey. They join when they accept.
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="invite-search">Team accounts and site admins</Label>
            <Input
              id="invite-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name"
            />
            <div className="max-h-52 divide-y overflow-y-auto rounded-md border">
              {candidates.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                  {usersLoading ? "Loading..." : "No accounts found"}
                </p>
              ) : (
                candidates.map((u) => {
                  const name = u.nickname || u.name || "Unnamed";
                  return (
                    <label
                      key={u.id}
                      className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/50"
                    >
                      <Checkbox
                        checked={selected.includes(u.id)}
                        onCheckedChange={(on) =>
                          setSelected((prev) =>
                            on === true
                              ? [...prev, u.id]
                              : prev.filter((id) => id !== u.id),
                          )
                        }
                      />
                      <Avatar className="h-7 w-7">
                        <AvatarImage src={u.avatar || undefined} alt="" />
                        <AvatarFallback className="text-[10px]">
                          {name.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <span className="min-w-0 flex-1 truncate">{name}</span>
                      {u.role === "ADMIN" && (
                        <Badge variant="outline">Site admin</Badge>
                      )}
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="invite-emails">Or by email</Label>
            <Input
              id="invite-emails"
              value={emailText}
              onChange={(e) => setEmailText(e.target.value)}
              placeholder="name@example.com, other@example.com"
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">
              They don&apos;t need an account yet. Hunter accounts can&apos;t
              join a team.
            </p>
          </div>

          <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            More leaders can mean more payout votes are needed, up to 3. A new
            leader&apos;s passkey can take 72 hours to start working.
          </p>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={sending}
          >
            Cancel
          </Button>
          <Button onClick={send} disabled={count === 0 || sending}>
            {sending && <Loader2 className="h-4 w-4 animate-spin" />}
            {count > 1 ? `Send ${count} invites` : "Send invite"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
