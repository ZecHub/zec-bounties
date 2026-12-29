"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/workspace/components/ui/button";
import { Navbar } from "@/workspace/components/layout/navbar";
import { InviteCard, MyTeamInvites } from "@/workspace/components/teams/my-team-invites";
import { useBounty } from "@/workspace/lib/bounty-context";
import {
  clearInviteToken,
  lookupInvite,
  readInviteToken,
  saveInviteToken,
  type MyInvite,
} from "@/workspace/lib/team-invites";

export default function TeamInvitesPage() {
  const { currentUser, isLoading } = useBounty();
  const [token, setToken] = useState<string | null>(null);
  const [invite, setInvite] = useState<MyInvite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  // The emailed link carries its token in the fragment. Move it into this
  // tab's storage, so it survives signing in and leaves the address bar.
  useEffect(() => {
    const fromLink = new URLSearchParams(window.location.hash.slice(1)).get(
      "invite",
    );
    if (fromLink) {
      saveInviteToken(fromLink);
      window.history.replaceState(null, "", window.location.pathname);
    }
    const saved = fromLink || readInviteToken();
    if (!saved) {
      setReady(true);
      return;
    }
    setToken(saved);
    lookupInvite(saved)
      .then(setInvite)
      .catch((err: Error) => {
        clearInviteToken();
        setError(err.message);
      })
      .finally(() => setReady(true));
  }, []);

  const finishLinkInvite = () => {
    clearInviteToken();
    setInvite(null);
  };

  return (
    <main className="min-h-screen bg-background text-foreground">
      <Navbar />
      <div className="mx-auto w-full max-w-2xl space-y-6 px-4 py-8">
        <h1 className="text-2xl font-bold">Team invites</h1>

        {isLoading || !ready ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            {error && (
              <p role="alert" className="rounded-xl border px-4 py-3 text-sm">
                {error}. Ask the team to send you a new one.
              </p>
            )}
            {invite && token && (
              <InviteCard
                invite={invite}
                inviteKey={{ token }}
                onDone={finishLinkInvite}
              />
            )}
            {currentUser ? (
              <MyTeamInvites
                empty={
                  !invite && !error ? (
                    <p className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
                      You have no team invites.
                    </p>
                  ) : null
                }
              />
            ) : (
              <div className="space-y-3 rounded-xl border p-4">
                <p className="text-sm text-muted-foreground">
                  {invite
                    ? "Sign in to answer this invite. If you're new here, signing in creates your account."
                    : "Sign in to see your team invites."}
                </p>
                <Button asChild>
                  <Link href="/login">Sign in</Link>
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
