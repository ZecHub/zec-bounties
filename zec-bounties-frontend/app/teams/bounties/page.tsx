"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Navbar } from "@/components/layout/navbar";
import { BountyCard } from "@/components/bounty-card";
import { BountyDetailModal } from "@/components/bounty-detail-modal";
import { Input } from "@/components/ui/input";
import { useBounty } from "@/lib/bounty-context";
import type { Bounty } from "@/lib/types";

export default function TeamBountiesPage() {
  const { bounties, bountiesLoading, fetchBounties, teams, favoriteTeamIds, currentUser } =
    useBounty();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Bounty | null>(null);

  useEffect(() => {
    fetchBounties(true);
  }, [fetchBounties]);

  const teamBounties = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return bounties.filter((bounty) => {
      if (!bounty.teamId) return false;
      const teamIsKnown = teams.some((team) => team.id === bounty.teamId);
      const isFavorite = favoriteTeamIds.has(bounty.teamId);
      const isMember = teams.some(
        (team) =>
          team.id === bounty.teamId &&
          team.members.some((member) => member.userId === currentUser?.id),
      );
      if (!teamIsKnown || (!isMember && !isFavorite && bounty.isPrivate)) return false;
      if (!normalized) return true;
      return `${bounty.title} ${bounty.description ?? ""}`
        .toLowerCase()
        .includes(normalized);
    });
  }, [bounties, currentUser?.id, favoriteTeamIds, query, teams]);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <Navbar />
      <div className="xl:container mx-auto px-4 py-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Team bounties</h1>
            <p className="text-sm text-muted-foreground">
              Browse bounties from teams you belong to or follow.
            </p>
          </div>
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search team bounties"
              className="pl-9"
            />
          </div>
        </div>
        {bountiesLoading && teamBounties.length === 0 ? (
          <div className="flex items-center justify-center py-20 gap-2 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
            Loading team bounties…
          </div>
        ) : teamBounties.length === 0 ? (
          <div className="rounded-xl border py-16 text-center text-sm text-muted-foreground">
            No team bounties found.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 imd:grid-cols-2 xl:grid-cols-3">
            {teamBounties.map((bounty) => (
              <BountyCard
                key={bounty.id}
                bounty={bounty}
                onClick={() => setSelected(bounty)}
              />
            ))}
          </div>
        )}
      </div>
      {selected && (
        <BountyDetailModal
          bounty={selected}
          open={!!selected}
          onOpenChange={(open) => {
            if (!open) setSelected(null);
          }}
        />
      )}
    </main>
  );
}
