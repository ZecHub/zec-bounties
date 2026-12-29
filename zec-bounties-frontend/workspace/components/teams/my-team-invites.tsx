"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/workspace/components/ui/avatar";
import { Button } from "@/workspace/components/ui/button";
import { useBounty } from "@/workspace/lib/bounty-context";
import {
  acceptInvite,
  declineInvite,
  fetchMyInvites,
  type InviteKey,
  type MyInvite,
} from "@/workspace/lib/team-invites";

export function InviteCard({
  invite,
  inviteKey,
  onDone,
}: {
  invite: MyInvite;
  inviteKey: InviteKey;
  onDone: () => void;
}) {
  const { currentUser, setCurrentUser, fetchTeams } = useBounty();
  const router = useRouter();
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const from = invite.invitedBy?.nickname || invite.invitedBy?.name;

  const accept = async () => {
    setBusy("accept");
    try {
      const { teamId, becameTeam } = await acceptInvite(inviteKey);
      if (becameTeam && currentUser)
        setCurrentUser({ ...currentUser, role: "TEAM" });
      toast.success(`You now lead ${invite.team.name}`, {
        description:
          "Add a passkey under Treasury so you can vote on its payouts.",
      });
      onDone();
      fetchTeams();
      router.push(`/teams/${teamId}`);
    } catch (err) {
      toast.error("Couldn't accept the invite", {
        description: err instanceof Error ? err.message : undefined,
        duration: 8000,
      });
      setBusy(null);
    }
  };

  const decline = async () => {
    setBusy("decline");
    try {
      await declineInvite(inviteKey);
      toast.success("Invite declined");
      onDone();
    } catch (err) {
      toast.error("Couldn't decline the invite", {
        description: err instanceof Error ? err.message : undefined,
      });
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-card p-4 imd:flex-row imd:items-center imd:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <Avatar className="h-10 w-10 shrink-0 border">
          {invite.team.logo && (
            <AvatarImage src={invite.team.logo} alt="" />
          )}
          <AvatarFallback>{invite.team.name.slice(0, 2)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="wrap-break-word font-semibold">{invite.team.name}</p>
          <p className="text-sm text-muted-foreground">
            {from ? `${from} invited you` : "You're invited"} to help lead this
            team. Leaders manage its bounties and vote on its payouts.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {!invite.team.isVerified && "This team isn't verified yet. "}
            Expires{" "}
            {formatDistanceToNow(new Date(invite.expiresAt), {
              addSuffix: true,
            })}
          </p>
        </div>
      </div>
      {currentUser && (
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" onClick={decline} disabled={busy !== null}>
            {busy === "decline" && <Loader2 className="h-4 w-4 animate-spin" />}
            Decline
          </Button>
          <Button onClick={accept} disabled={busy !== null}>
            {busy === "accept" && <Loader2 className="h-4 w-4 animate-spin" />}
            Accept
          </Button>
        </div>
      )}
    </div>
  );
}

/** The signed-in person's pending invites. Renders `empty` when there are none. */
export function MyTeamInvites({
  empty = null,
  className,
}: {
  empty?: React.ReactNode;
  className?: string;
}) {
  const { currentUser } = useBounty();
  const [invites, setInvites] = useState<MyInvite[] | null>(null);

  const load = useCallback(() => {
    fetchMyInvites()
      .then(setInvites)
      .catch((err) => {
        console.error("Failed to load team invites:", err);
        setInvites((prev) => prev ?? []);
      });
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    load();
    window.addEventListener("bounty-notification", load);
    return () => window.removeEventListener("bounty-notification", load);
  }, [currentUser?.id, load]);

  if (!currentUser || !invites) return null;
  if (invites.length === 0) return <>{empty}</>;
  return (
    <section className={className} aria-label="Team invites">
      <h2 className="mb-3 text-sm font-semibold text-muted-foreground">
        Team invites
      </h2>
      <div className="space-y-3">
        {invites.map((invite) => (
          <InviteCard
            key={invite.id}
            invite={invite}
            inviteKey={{ inviteId: invite.id }}
            onDone={() =>
              setInvites((prev) =>
                (prev ?? []).filter((i) => i.id !== invite.id),
              )
            }
          />
        ))}
      </div>
    </section>
  );
}
