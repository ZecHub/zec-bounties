"use client";

import { useEffect, useState } from "react";
import {
  Trophy,
  Crown,
  Medal,
  HelpCircle,
  Activity,
  CheckCircle2,
} from "lucide-react";
import { Badge } from "@/workspace/components/ui/badge";
import { ZecIcon } from "@/workspace/components/zec-icon";
import { useBounty } from "@/workspace/lib/bounty-context";
import type { LeaderboardEntry } from "@/workspace/lib/types";

type TimeRange = "30d" | "90d" | "all";

const PERIODS: { value: TimeRange; label: string }[] = [
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "all", label: "All time" },
];

const HOW_IT_WORKS = [
  {
    title: "Complete bounties",
    body: "Every approved, completed bounty counts toward your rank.",
  },
  {
    title: "Earn ZEC",
    body: "Earnings are shown for contributors who opt in on their profile.",
  },
  {
    title: "Climb the ranks",
    body: "Ranked by total ZEC earned.",
  },
];

function initials(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function RankBadge({ rank }: { rank: number }) {
  if (rank === 1)
    return <Crown className="h-4 w-4 text-yellow-500" aria-label="1st" />;
  if (rank === 2)
    return <Medal className="h-4 w-4 text-slate-400" aria-label="2nd" />;
  if (rank === 3)
    return <Medal className="h-4 w-4 text-amber-700" aria-label="3rd" />;
  return (
    <span className="text-xs font-semibold text-muted-foreground tabular-nums">
      {rank}
    </span>
  );
}

function Card({
  icon: Icon,
  title,
  action,
  children,
}: {
  icon: typeof Trophy;
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border bg-card text-card-foreground">
      <header className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <h3 className="flex items-center gap-2 text-sm font-bold">
          <Icon className="h-4 w-4 text-primary" />
          {title}
        </h3>
        {action}
      </header>
      {children}
    </section>
  );
}

function LeaderboardSkeleton() {
  return (
    <ul className="p-2" aria-busy="true">
      {Array.from({ length: 5 }).map((_, i) => (
        <li key={i} className="flex items-center gap-3 px-2 py-2">
          <span className="h-4 w-5 animate-pulse rounded bg-muted" />
          <span className="h-8 w-8 animate-pulse rounded-full bg-muted" />
          <div className="flex-1 space-y-1.5">
            <span className="block h-3 w-1/2 animate-pulse rounded bg-muted" />
            <span className="block h-2.5 w-1/3 animate-pulse rounded bg-muted" />
          </div>
          <span className="h-3 w-10 animate-pulse rounded bg-muted" />
        </li>
      ))}
    </ul>
  );
}

const ROW_H = 52; // px, every row must be exactly this tall
const VISIBLE_ROWS = 5; // viewport shows this many rows
const SECONDS_PER_ROW = 2.2; // lower = faster

function LeaderboardRow({
  row,
  rank,
}: {
  row: LeaderboardEntry;
  rank: number;
}) {
  const label = row.nickname || row.name;
  return (
    <div
      className={`flex items-center gap-3 rounded-lg px-2 hover:bg-muted/50 ${
        rank <= 3 ? "bg-muted/30" : ""
      }`}
      style={{ height: ROW_H }}
    >
      <span className="flex w-5 shrink-0 justify-center">
        <RankBadge rank={rank} />
      </span>
      {row.avatar ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={row.avatar}
          alt=""
          className="h-8 w-8 shrink-0 rounded-full object-cover"
        />
      ) : (
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
          {initials(row.name)}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium leading-tight">{label}</p>
        {row.nickname && (
          <p className="truncate text-xs text-muted-foreground">{row.name}</p>
        )}
      </div>
      <div className="shrink-0 text-right">
        <p className="text-sm font-semibold tabular-nums">
          {row.completed ?? "—"}
          <span className="ml-1 text-xs font-normal text-muted-foreground">
            done
          </span>
        </p>
        {row.earned != null && (
          <p className="flex items-center justify-end gap-1 text-[11px] tabular-nums text-muted-foreground">
            <ZecIcon className="h-3 w-3" />
            {row.earned.toFixed(2)}
          </p>
        )}
      </div>
    </div>
  );
}

function LeaderboardTicker({ rows }: { rows: LeaderboardEntry[] }) {
  // Repeat the list until one "half" is at least as tall as the viewport,
  // then render two halves and slide by exactly 50% for a seamless loop.
  const repeats = Math.max(1, Math.ceil(VISIBLE_ROWS / rows.length));
  const duration = rows.length * repeats * SECONDS_PER_ROW;

  return (
    <>
      <style>{`
        @keyframes lb-scroll {
          from { transform: translateY(0); }
          to   { transform: translateY(-50%); }
        }
        .lb-track { animation: lb-scroll var(--lb-duration) linear infinite; }
        .lb-viewport:hover .lb-track,
        .lb-viewport:focus-within .lb-track { animation-play-state: paused; }
        @media (prefers-reduced-motion: reduce) {
          .lb-viewport { overflow-y: auto !important; }
          .lb-track { animation: none; }
          .lb-dup { display: none; }
        }
      `}</style>

      <div
        className="lb-viewport overflow-hidden p-2"
        style={{
          height: ROW_H * VISIBLE_ROWS + 16,
          maskImage:
            "linear-gradient(to bottom, transparent, black 8%, black 92%, transparent)",
          WebkitMaskImage:
            "linear-gradient(to bottom, transparent, black 8%, black 92%, transparent)",
        }}
      >
        <ol
          className="lb-track"
          style={{ ["--lb-duration" as string]: `${duration}s` }}
        >
          {[0, 1].flatMap((loop) =>
            Array.from({ length: repeats }).flatMap((_, copy) =>
              rows.map((row, i) => {
                const isReal = loop === 0 && copy === 0;
                return (
                  <li
                    key={`${loop}-${copy}-${row.id}`}
                    aria-hidden={isReal ? undefined : true}
                    className={isReal ? undefined : "lb-dup"}
                  >
                    <LeaderboardRow row={row} rank={i + 1} />
                  </li>
                );
              }),
            ),
          )}
        </ol>
      </div>
    </>
  );
}

function timeAgo(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

// Adapter: adjust field names to your Bounty type.
function toActivity(b: any) {
  const u = b.assigneeUser ?? b.assignees?.[0]?.user ?? b.assignees?.[0];
  return {
    id: b.id as string,
    user: (u?.nickname || u?.name || "Someone") as string,
    title: b.title as string,
    time: b.completedAt as string,
  };
}

function RecentActivityList({ bounties }: { bounties: any[] }) {
  const items = bounties
    .filter((b) => b.status === "DONE" && b.completedAt)
    .sort(
      (a, b) =>
        new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime(),
    )
    .slice(0, 6)
    .map(toActivity);

  if (items.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-xs text-muted-foreground">
        No completed bounties yet.
      </p>
    );
  }

  return (
    <ul className="divide-y">
      {items.map((item) => (
        <li key={item.id} className="flex gap-3 px-4 py-3">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-500" />
          <div className="min-w-0 flex-1">
            <p className="text-xs leading-snug text-muted-foreground">
              <span className="font-semibold text-foreground">{item.user}</span>{" "}
              completed “{item.title}”
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground/70">
              {timeAgo(item.time)}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function LeaderboardSection({ className = "" }: { className?: string }) {
  const {
    currentUser,
    isLoading: authLoading,
    leaderboard,
    leaderboardLoading,
    fetchLeaderboard,
    bounties,
  } = useBounty();
  const [timeRange, setTimeRange] = useState<TimeRange>("30d");

  useEffect(() => {
    if (authLoading || !currentUser) return;
    fetchLeaderboard({ timeRange, chain: "MAIN", limit: 10 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeRange, authLoading, currentUser?.id]);

  const rows = currentUser ? leaderboard.slice(0, 10) : [];
  const showSkeleton = (authLoading || leaderboardLoading) && rows.length === 0;

  return (
    <div className={`space-y-4 ${className}`}>
      {/* 1. How it works */}
      <Card icon={HelpCircle} title="How it works">
        <ol className="space-y-3 p-4">
          {HOW_IT_WORKS.map((step, i) => (
            <li key={step.title} className="flex gap-3">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold leading-tight">
                  {step.title}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {step.body}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </Card>

      {/* 2. Leaderboard */}
      <Card
        icon={Trophy}
        title="Leaderboard"
        action={
          <Badge variant="secondary" className="text-[10px]">
            Top 10
          </Badge>
        }
      >
        <div
          role="tablist"
          aria-label="Leaderboard period"
          className="flex gap-1 px-3 pt-3"
        >
          {PERIODS.map((p) => (
            <button
              key={p.value}
              role="tab"
              type="button"
              aria-selected={timeRange === p.value}
              onClick={() => setTimeRange(p.value)}
              className={`h-7 flex-1 rounded-full border text-xs transition ${
                timeRange === p.value
                  ? "border-primary bg-primary/10 font-semibold text-primary"
                  : "border-border text-muted-foreground hover:border-primary/40 hover:text-primary"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {showSkeleton ? (
          <LeaderboardSkeleton />
        ) : rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">
            {currentUser
              ? "No contributors in this period yet."
              : "Sign in to see the leaderboard."}
          </p>
        ) : (
          <div
            className={`transition-opacity ${leaderboardLoading ? "opacity-60" : ""}`}
          >
            <LeaderboardTicker key={timeRange} rows={rows} />
          </div>
        )}
      </Card>

      {/* 3. Recent activity */}
      <Card icon={Activity} title="Recent activity">
        <RecentActivityList bounties={bounties} />
      </Card>
    </div>
  );
}
