"use client";

import { useCallback, useEffect, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Mail, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/workspace/components/ui/button";
import { InviteLeadersDialog } from "@/workspace/components/teams/invite-leaders-dialog";
import {
  cancelTeamInvite,
  fetchTeamInvites,
  type TeamInvite,
} from "@/workspace/lib/team-invites";

/** Invite button and the invites still waiting for an answer. Leaders only. */
export function TeamInvites({
  team,
}: {
  team: { id: string; name: string; members: { userId: string }[] };
}) {
  const [invites, setInvites] = useState<TeamInvite[]>([]);
  const [open, setOpen] = useState(false);

  const load = useCallback(() => {
    fetchTeamInvites(team.id)
      .then(setInvites)
      .catch((err) => console.error("Failed to load invites:", err));
  }, [team.id]);

  // Someone accepting changes the member count; other changes notify leaders.
  useEffect(() => {
    load();
    window.addEventListener("bounty-notification", load);
    return () => window.removeEventListener("bounty-notification", load);
  }, [load, team.members.length]);

  const cancel = async (invite: TeamInvite) => {
    setInvites((prev) => prev.filter((i) => i.id !== invite.id));
    try {
      await cancelTeamInvite(team.id, invite.id);
      toast.success("Invite cancelled");
    } catch (err) {
      toast.error("Couldn't cancel the invite", {
        description: err instanceof Error ? err.message : undefined,
      });
      load();
    }
  };

  return (
    <div className="mb-6">
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          <UserPlus className="mr-1.5 h-4 w-4" /> Invite leader
        </Button>
      </div>

      {invites.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-semibold text-muted-foreground">
            Waiting for an answer
          </h3>
          <ul className="divide-y rounded-xl border border-dashed bg-card">
            {invites.map((invite) => {
              const who =
                invite.invitedEmail ||
                invite.invitee?.nickname ||
                invite.invitee?.name ||
                "Unnamed";
              const by = invite.invitedBy?.nickname || invite.invitedBy?.name;
              return (
                <li
                  key={invite.id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Mail className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{who}</p>
                      <p className="text-xs text-muted-foreground">
                        {by && `Invited by ${by}. `}Expires{" "}
                        {formatDistanceToNow(new Date(invite.expiresAt), {
                          addSuffix: true,
                        })}
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Cancel the invite to ${who}`}
                    onClick={() => cancel(invite)}
                  >
                    Cancel
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <InviteLeadersDialog
        open={open}
        onOpenChange={setOpen}
        team={team}
        onSent={setInvites}
      />
    </div>
  );
}
