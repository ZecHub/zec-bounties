"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Star, Compass, Plus } from "lucide-react";
import { useBounty } from "@/workspace/lib/bounty-context";

const COLS = 4;

function initials(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

type Align = "start" | "center" | "end";

// Tooltip sits below the circle. Edge columns anchor to their own edge so the
// label doesn't spill outside the sidebar.
function Tooltip({ label, align }: { label: string; align: Align }) {
  const alignClass =
    align === "start"
      ? "left-0"
      : align === "end"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";

  return (
    <span
      role="tooltip"
      className={`pointer-events-none absolute top-full z-50 mt-2 whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-xs font-medium text-popover-foreground opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 ${alignClass}`}
    >
      {label}
    </span>
  );
}

function alignFor(index: number): Align {
  const col = index % COLS;
  if (col === 0) return "start";
  if (col === COLS - 1) return "end";
  return "center";
}

function circleClasses(active: boolean) {
  return `flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border text-sm font-semibold transition ${
    active
      ? "bg-secondary text-primary ring-2 ring-primary"
      : "bg-muted text-muted-foreground hover:text-primary hover:bg-muted/70"
  }`;
}

interface FavoriteTeamsSidebarProps {
  activeTeamId: string | null;
  onSelectTeam: (teamId: string | null) => void;
  /** "list" shows icon and name rows, for the phone sheet. */
  layout?: "grid" | "list";
}

function rowClasses(active: boolean) {
  return `flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm transition ${
    active
      ? "bg-secondary font-semibold text-primary"
      : "text-foreground hover:bg-muted/50"
  }`;
}

export function FavoriteTeamsSidebar({
  activeTeamId,
  onSelectTeam,
  layout = "grid",
}: FavoriteTeamsSidebarProps) {
  const {
    communities,
    communitiesLoading,
    fetchCommunities,
    favoriteTeamIds,
    favoriteTeamsLoading,
  } = useBounty();

  useEffect(() => {
    // Homepage doesn't otherwise load communities — fetch on mount so we
    // have names/avatars to render for whatever's in favoriteTeamIds.
    fetchCommunities();
  }, []);

  const favoritedTeams = communities.filter((c) => favoriteTeamIds.has(c.id));
  const loading = communitiesLoading || favoriteTeamsLoading;
  const isList = layout === "list";

  return (
    <div className={isList ? "w-full" : "imd:w-64"}>
      <div className="mb-4 flex items-center gap-2">
        <Star className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold">Favorite teams</h3>
      </div>

      {loading && isList ? (
        <div className="flex flex-col gap-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 px-2 py-2">
              <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-muted/50" />
              <div className="h-4 w-32 animate-pulse rounded bg-muted/50" />
            </div>
          ))}
        </div>
      ) : loading ? (
        <div className="grid grid-cols-4 justify-items-center gap-2">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-10 w-10 animate-pulse rounded-full bg-muted/50"
            />
          ))}
        </div>
      ) : favoritedTeams.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-muted/20 px-3 py-4 text-center">
          <p className="text-xs text-muted-foreground">
            You haven't favorited any teams yet.
          </p>
          <Link
            href="/explore"
            className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            <Compass className="h-3 w-3" /> Explore teams
          </Link>
        </div>
      ) : isList ? (
        <div className="flex flex-col gap-1">
          <button
            type="button"
            aria-pressed={activeTeamId === null}
            onClick={() => onSelectTeam(null)}
            className={rowClasses(activeTeamId === null)}
          >
            <span aria-hidden="true" className={circleClasses(false)}>
              A
            </span>
            All bounties
          </button>

          {favoritedTeams.map((team) => (
            <button
              key={team.id}
              type="button"
              aria-pressed={activeTeamId === team.id}
              onClick={() =>
                onSelectTeam(activeTeamId === team.id ? null : team.id)
              }
              className={rowClasses(activeTeamId === team.id)}
            >
              <span aria-hidden="true" className={circleClasses(false)}>
                {team.logo ? (
                  <img
                    src={team.logo}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : (
                  initials(team.name)
                )}
              </span>
              <span className="min-w-0 truncate">{team.name}</span>
            </button>
          ))}

          <Link href="/explore" className={rowClasses(false)}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-dashed text-muted-foreground">
              <Plus className="h-4 w-4" />
            </span>
            Add team
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-4 justify-items-center gap-2 w-50">
          {/* "All" is index 0, teams start at index 1 */}
          <div className="group relative">
            <button
              type="button"
              aria-label="All bounties"
              onClick={() => onSelectTeam(null)}
              className={circleClasses(activeTeamId === null)}
            >
              A
            </button>
            <Tooltip label="All" align={alignFor(0)} />
          </div>

          {favoritedTeams.map((team, i) => (
            <div key={team.id} className="group relative">
              <button
                type="button"
                aria-label={team.name}
                onClick={() =>
                  onSelectTeam(activeTeamId === team.id ? null : team.id)
                }
                className={circleClasses(activeTeamId === team.id)}
              >
                {team.logo ? (
                  <img
                    src={team.logo}
                    alt={`${team.name} logo`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  initials(team.name)
                )}
              </button>
              <Tooltip label={team.name} align={alignFor(i + 1)} />
            </div>
          ))}

          {/* Add team: last cell in the grid */}
          <div className="group relative">
            <Link
              href="/explore"
              aria-label="Add team"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-dashed text-muted-foreground transition hover:border-primary hover:bg-muted/50 hover:text-primary"
            >
              <Plus className="h-4 w-4" />
            </Link>
            <Tooltip
              label="Add team"
              align={alignFor(favoritedTeams.length + 1)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
