"use client";

import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import Link from "next/link";
import { useSearchParams, usePathname, useRouter } from "next/navigation";
import { Navbar } from "@/workspace/components/layout/navbar";
import { BountyCard } from "@/workspace/components/bounty-card";
import { Button } from "@/workspace/components/ui/button";
import { Checkbox } from "@/workspace/components/ui/checkbox";
import {
  LayoutGrid,
  List,
  Grid3X3,
  Plus,
  ArrowRight,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Ban,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/workspace/components/ui/badge";
import { NewBountyModal } from "@/workspace/components/new-bounty-modal";
import { BountyDetailModal } from "@/workspace/components/bounty-detail-modal";
import { RepoFilter } from "@/workspace/components/repo-filter";
import {
  FilterPanel,
  FilterSection,
  FilterChip,
  FilterSelect,
  filterFieldClass,
} from "@/workspace/components/filter-panel";
import { bountyRepo } from "@/workspace/lib/repos";
import { Bounty } from "@/workspace/lib/types";
import { useBounty } from "@/workspace/lib/bounty-context";
import type { BountyStatus } from "@/workspace/lib/types";
import {
  DEFAULT_BOUNTY_BOARD_FILTERS,
  filterAndSortBounties,
  isSuggestedTask,
  readBountyBoardFilters,
  writeBountyBoardFilters,
  type BountyBoardFilters,
} from "@/workspace/lib/bounty-filters";
import { formatStatus } from "@/workspace/lib/utils";
import { ProtectedRoute } from "@/workspace/components/auth/protected-route";
import { FavoriteTeamsSidebar } from "@/workspace/components/favorite-teams-sidebar";
import { STATUS_COLORS } from "@/workspace/lib/bounty-status-colors";
import { HeroCarousel } from "@/workspace/components/hero-carousel";
import { MobileNavShell } from "@/workspace/components/layout/mobile-nav-shell";
import { useTaskCreationBlocked } from "@/workspace/hooks/use-task-creation-blocked";
import { RevisedBountyCard } from "@/workspace/components/revised-bounty-card";
import { ZecIcon } from "@/workspace/components/zec-icon";
import { LeaderboardSection } from "@/workspace/components/leaderboard-section";
import { DaoGrantsSection } from "@/workspace/components/dao-grants-section";
// import { useRoleGuard } from "@/workspace/hooks/use-role-guard";

const PAGE_SIZE = 10;

const KANBAN_COLUMNS: {
  status: BountyStatus;
  label: string;
  color: string;
  dotColor: string;
}[] = [
  {
    status: "TO_DO",
    label: "Todo",
    color: "border-t-slate-400",
    dotColor: "bg-slate-400",
  },
  {
    status: "IN_PROGRESS",
    label: "In Progress",
    color: "border-t-blue-500",
    dotColor: "bg-blue-500",
  },
  {
    status: "IN_REVIEW",
    label: "In Review",
    color: "border-t-yellow-500",
    dotColor: "bg-yellow-500",
  },
  {
    status: "DONE",
    label: "Done",
    color: "border-t-green-500",
    dotColor: "bg-green-500",
  },
];

// Windows 98-style defrag map colors (inspired by classic Disk Defragmenter)
const DEFRAG_STATUS_COLORS: Record<BountyStatus, string> = {
  TO_DO: "bg-cyan-400", // free / pending
  IN_PROGRESS: "bg-blue-800", // allocated / in use
  IN_REVIEW: "bg-red-500", // fragmented / needs attention
  DONE: "bg-blue-500", // contiguous / completed
  CANCELLED: "bg-zinc-700",
};

const DEFRAG_LEGEND: { status: BountyStatus; label: string; color: string }[] =
  [
    { status: "TO_DO", label: "Todo", color: "bg-cyan-400" },
    { status: "IN_PROGRESS", label: "In Progress", color: "bg-blue-800" },
    { status: "IN_REVIEW", label: "In Review", color: "bg-red-500" },
    { status: "DONE", label: "Done", color: "bg-blue-500" },
    { status: "CANCELLED", label: "Cancelled", color: "bg-zinc-700" },
  ];

// Order for defrag map so same-status blocks form contiguous runs (classic look)
const STATUS_ORDER: BountyStatus[] = [
  "TO_DO",
  "IN_PROGRESS",
  "IN_REVIEW",
  "DONE",
  "CANCELLED",
];

// YYYY-MM-DD in the user's local timezone, `days` from today
const dateInDays = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-CA");
};

const DEADLINE_PRESETS = [
  { label: "This week", days: 7 },
  { label: "This month", days: 30 },
];

type StatusView =
  | "open"
  | "assigned"
  | "in_review"
  | "done"
  | "cancelled"
  | "all";

const STATUS_VIEWS: {
  value: StatusView;
  label: string;
  status: BountyStatus | null; // null = every status
}[] = [
  { value: "open", label: "Open", status: "TO_DO" },
  { value: "assigned", label: "In progress", status: "IN_PROGRESS" },
  { value: "in_review", label: "In review", status: "IN_REVIEW" },
  { value: "done", label: "Done", status: "DONE" },
  { value: "cancelled", label: "Cancelled", status: "CANCELLED" },
  { value: "all", label: "All", status: null },
];

function HomeContent() {
  const taskCreationBlocked = useTaskCreationBlocked();
  const { bountyQuota } = useBounty();
  const {
    bounties,
    currentUser,
    categories,
    communities,
    bountiesLoading,
    openBounties,
    openBountiesLoading,
    hasMoreOpenBounties,
    loadMoreOpenBounties,
    loadMoreBounties,
    loadAllBounties,
    hasMoreBounties,
    fetchBountyById,
    teamBounties,
    teamBountiesLoading,
    teamBountiesHasMore,
    fetchTeamBounties,
    loadMoreTeamBounties,
    activeTeamId: shellTeamId,
    setActiveTeamId,
  } = useBounty();

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [filters, setFilters] = useState<BountyBoardFilters>(() =>
    readBountyBoardFilters(searchParams),
  );
  const [filterLoadError, setFilterLoadError] = useState(false);
  const [filterLoadRetry, setFilterLoadRetry] = useState(0);
  const filterLoadStarted = useRef(false);
  const [viewMode, setViewMode] = useState<"list" | "defrag">("list");
  const [isNewBountyModalOpen, setIsNewBountyModalOpen] = useState(false);
  const [selectedBounty, setSelectedBounty] = useState<Bounty | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const [statusView, setStatusView] = useState<StatusView>("open"); // default: open

  const [page, setPage] = useState(1);
  const listTopRef = useRef<HTMLDivElement | null>(null);

  const activeStatus = STATUS_VIEWS.find((v) => v.value === statusView)!;
  const statusLabel = statusView === "all" ? "All" : activeStatus.label;

  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const {
    category: activeCategory,
    repo: activeRepo,
    teamId: activeTeamId,
    query: searchQuery,
  } = filters;

  const updateFilter = <K extends keyof BountyBoardFilters>(
    key: K,
    value: BountyBoardFilters[K],
  ) => {
    const nextFilters = { ...filters, [key]: value };
    setFilters(nextFilters);
    const params = writeBountyBoardFilters(
      new URLSearchParams(window.location.search),
      nextFilters,
    );
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${pathname}${query ? `?${query}` : ""}`,
    );
  };

  const prevShellTeam = useRef(shellTeamId);
  const teamSyncMounted = useRef(false);

  const searchParamString = searchParams.toString();
  useEffect(() => {
    setFilters(readBountyBoardFilters(new URLSearchParams(searchParamString)));
  }, [searchParamString]);

  useEffect(() => {
    if (prevShellTeam.current === shellTeamId) return;
    prevShellTeam.current = shellTeamId;
    if ((shellTeamId ?? "") !== filters.teamId) {
      updateFilter("teamId", shellTeamId ?? "");
    }
  }, [shellTeamId]);

  useEffect(() => {
    if (!teamSyncMounted.current) {
      teamSyncMounted.current = true;
      // First render: the URL wins; otherwise adopt the shell's selection
      // (covers the sheet pushing the user here from another page)
      if (!filters.teamId && shellTeamId) updateFilter("teamId", shellTeamId);
      else if (filters.teamId && filters.teamId !== (shellTeamId ?? "")) {
        prevShellTeam.current = filters.teamId;
        setActiveTeamId(filters.teamId);
      }
      return;
    }
    if ((shellTeamId ?? "") !== filters.teamId) {
      prevShellTeam.current = filters.teamId || null; // don't echo back
      setActiveTeamId(filters.teamId || null);
    }
  }, [filters.teamId]);

  // currentUser is guaranteed non-null here — ProtectedRoute handles the gate
  const displayCategories = ["All", ...categories.map((c) => c.name)];
  const filterTeams = useMemo(() => {
    const byId = new Map(communities.map((team) => [team.id, team]));
    for (const bounty of bounties) {
      if (bounty.teamId && bounty.team && !byId.has(bounty.teamId)) {
        byId.set(bounty.teamId, {
          id: bounty.teamId,
          name: bounty.team.name,
          description: null,
          memberCount: 0,
        });
      }
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [communities, bounties]);

  useEffect(() => {
    if (activeTeamId) fetchTeamBounties(activeTeamId);
  }, [activeTeamId]);

  const hasActiveFilters =
    filters.query.trim() !== "" ||
    filters.category !== "All" ||
    filters.repo !== "all" ||
    filters.minReward != null ||
    filters.maxReward != null ||
    filters.deadline !== "" ||
    filters.status !== "" ||
    filters.sort !== "newest";
  const useOpenFeed =
    !activeTeamId && statusView === "open" && !hasActiveFilters;

  const feedBounties = activeTeamId
    ? (teamBounties[activeTeamId] ?? [])
    : useOpenFeed
      ? openBounties
      : bounties;
  const sourceLoading = activeTeamId
    ? !!teamBountiesLoading[activeTeamId]
    : useOpenFeed
      ? openBountiesLoading
      : bountiesLoading;
  const sourceHasMore = activeTeamId
    ? !!teamBountiesHasMore[activeTeamId]
    : useOpenFeed
      ? hasMoreOpenBounties
      : hasMoreBounties;

  // Dropped before counting, so chips, totals and pages match what is shown.
  const hideSuggested = statusView === "open" && !filters.showSuggested;
  const sourceBounties = useMemo(
    () =>
      hideSuggested
        ? feedBounties.filter((b) => !isSuggestedTask(b))
        : feedBounties,
    [feedBounties, hideSuggested],
  );

  const categoryFilteredBounties = useMemo(() => {
    return filterAndSortBounties(sourceBounties, {
      ...filters,
      repo: "all",
      sort: "newest",
    });
  }, [sourceBounties, filters]);

  const repoCounts = useMemo(() => {
    const counts = {
      namada: 0,
      zechub: 0,
      "zechub-wiki": 0,
      "zec-bounties": 0,
      untagged: 0,
    };
    for (const bounty of categoryFilteredBounties) {
      const repo = bountyRepo(bounty);
      if (repo) counts[repo] += 1;
      else counts.untagged += 1;
    }
    return counts;
  }, [categoryFilteredBounties]);

  const filteredBounties = useMemo(
    () => filterAndSortBounties(sourceBounties, filters),
    [sourceBounties, filters],
  );

  const shownBounties = useMemo(
    () =>
      filterAndSortBounties(sourceBounties, { ...filters, status: "" }).filter(
        (b) => activeStatus.status === null || b.status === activeStatus.status,
      ),
    [sourceBounties, filters, activeStatus],
  );

  const totalPages = Math.max(1, Math.ceil(shownBounties.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages); // clamp if the list shrinks

  const pagedBounties = useMemo(
    () =>
      shownBounties.slice(
        (currentPage - 1) * PAGE_SIZE,
        currentPage * PAGE_SIZE,
      ),
    [shownBounties, currentPage],
  );

  const goToPage = (next: number) => {
    setPage(Math.min(Math.max(1, next), totalPages));
    listTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  useEffect(() => {
    setPage(1);
  }, [filters, statusView, activeTeamId]);

  const kanbanGroups = useMemo(
    () =>
      KANBAN_COLUMNS.map((col) => ({
        ...col,
        bounties: filteredBounties.filter((b) => b.status === col.status),
      })),
    [filteredBounties],
  );

  const defragBounties = useMemo(() => {
    return [...shownBounties].sort((a, b) => {
      const ai = STATUS_ORDER.indexOf(a.status);
      const bi = STATUS_ORDER.indexOf(b.status);
      if (ai !== bi) return ai - bi;
      return (
        new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime()
      );
    });
  }, [shownBounties]);

  const missingUA = !currentUser?.UA_address;

  // Open a bounty and reflect it in the URL
  const openBounty = (bounty: Bounty) => {
    setSelectedBounty(bounty);
    setIsDetailModalOpen(true);
    const params = new URLSearchParams(searchParams.toString());
    params.set("bounty", bounty.id);
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const closeBounty = () => {
    setIsDetailModalOpen(false);
    const params = new URLSearchParams(searchParams.toString());
    params.delete("bounty");
    const query = params.toString();
    router.push(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
  };

  const getCategoryCount = (name: string) =>
    name === "All"
      ? sourceBounties.length
      : sourceBounties.filter((b) => b.categoryId === name).length;

  const handleLoadMore = useCallback(async () => {
    setIsLoadingMore(true);
    try {
      if (activeTeamId) await loadMoreTeamBounties(activeTeamId);
      else if (useOpenFeed) await loadMoreOpenBounties();
      else await loadMoreBounties();
    } finally {
      setIsLoadingMore(false);
    }
  }, [
    loadMoreBounties,
    loadMoreOpenBounties,
    loadMoreTeamBounties,
    activeTeamId,
    useOpenFeed,
  ]);

  const handleNewBounty = () => {
    if (taskCreationBlocked) {
      toast.error("Task creation disabled", {
        description: "An admin has blocked your account from creating tasks.",
      });
      return;
    }
    if (!currentUser?.UA_address) {
      toast.warning("Unified Address required", {
        description: "Add a UA to your profile before creating a bounty.",
        action: {
          label: "Go to profile",
          onClick: () => router.push("/profile"),
        },
        duration: 5000,
      });
      return;
    }
    setIsNewBountyModalOpen(true);
  };

  const requiresCompleteResults = hasActiveFilters || statusView !== "open";

  const activeFilterCount = [
    filters.category !== "All",
    filters.repo !== "all",
    filters.minReward != null,
    filters.maxReward != null,
    filters.deadline !== "",
    filters.status !== "",
    filters.teamId !== "",
    filters.sort !== "newest",
  ].filter(Boolean).length;

  const clearFilters = () => {
    const nextFilters = { ...DEFAULT_BOUNTY_BOARD_FILTERS };
    setFilters(nextFilters);
    const params = writeBountyBoardFilters(
      new URLSearchParams(window.location.search),
      nextFilters,
    );
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${pathname}${query ? `?${query}` : ""}`,
    );
  };

  useEffect(() => {
    if (activeTeamId) return;
    if (!requiresCompleteResults) {
      filterLoadStarted.current = false;
      setFilterLoadError(false);
      return;
    }
    if (!hasMoreBounties || bountiesLoading || filterLoadStarted.current)
      return;

    filterLoadStarted.current = true;
    setFilterLoadError(false);
    void loadAllBounties().then((loaded) => {
      if (!loaded) setFilterLoadError(true);
    });
  }, [
    requiresCompleteResults,
    hasMoreBounties,
    bountiesLoading,
    loadAllBounties,
    filterLoadRetry,
    activeTeamId,
  ]);

  const canLoadMore = sourceHasMore && !requiresCompleteResults;

  const isFetchingResults =
    sourceLoading ||
    isLoadingMore ||
    (requiresCompleteResults && hasMoreBounties && !filterLoadError) ||
    (canLoadMore && shownBounties.length === 0);

  // Pagination needs the full list to know "of N", so keep pulling pages
  // in the background until the current source is exhausted.
  useEffect(() => {
    if (!canLoadMore || isLoadingMore || sourceLoading) return;
    handleLoadMore();
  }, [canLoadMore, isLoadingMore, sourceLoading, handleLoadMore]);

  // On load / when the URL param changes, open the matching bounty
  useEffect(() => {
    const bountyId = searchParams.get("bounty");
    if (!bountyId) return;

    // Prefer the copy already in the list (avoids a flash of stale data)
    const inMemory = bounties.find((b) => b.id === bountyId);
    if (inMemory) {
      setSelectedBounty(inMemory);
      setIsDetailModalOpen(true);
      return;
    }

    // Fall back to a direct fetch — handles deep links before bounties load,
    // or bounties the current filtered list doesn't include
    fetchBountyById(bountyId).then((bounty) => {
      if (bounty) {
        setSelectedBounty(bounty);
        setIsDetailModalOpen(true);
      }
    });
  }, [searchParams, bounties, fetchBountyById]);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <Navbar
        searchQuery={searchQuery}
        onSearchChange={(value) => updateFilter("query", value)}
      />

      <div className="nav:container nav:mx-auto px-3 imd:px-4 py-6 imd:py-8">
        <HeroCarousel onNewBounty={handleNewBounty} />

        {/* {taskCreationBlocked && (
          <div
            role="alert"
            className="mb-6 flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3"
          >
            <Ban className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div>
              <p className="text-sm font-semibold text-destructive">
                You can't create tasks
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                An admin has disabled task creation for your account. You can
                still browse bounties, apply, and submit work.
              </p>
            </div>
          </div>
        )} */}

        <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 sm:gap-6 mb-8 imd:mb-12">
          <div className="space-y-2 min-w-0">
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight">
              Welcome!
            </h1>
            <p className="text-muted-foreground text-sm sm:text-base md:text-lg max-w-2xl">
              Complete tasks to earn ZEC. You could also create yours and get
              ZEC for it.
            </p>
          </div>
          <div className="hidden imd:grid imd:grid-cols-2 gap-2 imd:gap-3 shrink-0">
            <Button
              title={
                taskCreationBlocked
                  ? bountyQuota?.postEligibility?.mode === "closed"
                    ? "Bounty suggestions are currently closed"
                    : bountyQuota?.postEligibility?.allowed === false
                      ? `Complete ${bountyQuota.postEligibility.required} bounties to post your own`
                      : "An admin has disabled task creation for your account"
                  : undefined
              }
              className={`w-full sm:w-auto rounded-full shadow-lg shadow-primary/20 ${
                taskCreationBlocked ? "opacity-50" : ""
              }`}
              onClick={handleNewBounty}
            >
              {taskCreationBlocked ? (
                <Ban className="mr-2 h-4 w-4" />
              ) : (
                <Plus className="mr-2 h-4 w-4" />
              )}{" "}
              New Bounty
            </Button>
            <Link href="/my-bounties" className="w-full sm:w-auto">
              <Button
                variant="outline"
                className="w-full sm:w-auto rounded-full bg-transparent"
              >
                My Bounties <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </Link>
          </div>
        </div>

        <NewBountyModal
          open={isNewBountyModalOpen}
          onOpenChange={setIsNewBountyModalOpen}
          onSuccess={() => setIsNewBountyModalOpen(false)}
          onCancel={() => setIsNewBountyModalOpen(false)}
        />
        <BountyDetailModal
          bounty={selectedBounty}
          open={isDetailModalOpen}
          onOpenChange={(open) =>
            open ? setIsDetailModalOpen(true) : closeBounty()
          }
        />

        <div className="flex flex-col imd:flex-row gap-6 imd:gap-8 min-w-0">
          <aside className="hidden imd:block imd:w-auto shrink-0 sticky top-20 self-start">
            <FavoriteTeamsSidebar
              activeTeamId={activeTeamId}
              onSelectTeam={(id) => updateFilter("teamId", id ?? "")}
            />
          </aside>

          <div className="space-y-6 min-w-0 flex-1">
            <div className="space-y-6 min-w-0 flex-1">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 pb-3 sm:pb-4 border-b">
                <h2 className="truncate text-base sm:text-xl font-bold">
                  {activeTeamId
                    ? `${communities.find((c) => c.id === activeTeamId)?.name ?? "Team"} Bounties`
                    : activeCategory === "All"
                      ? `${statusLabel} Bounties`
                      : `${statusLabel} ${activeCategory} Bounties`}
                </h2>

                <div className="flex shrink-0 items-center gap-1 sm:gap-2">
                  <FilterPanel
                    activeCount={activeFilterCount}
                    onClear={clearFilters}
                    applyLabel={`Show ${shownBounties.length} bounties`}
                    loading={
                      bountiesLoading &&
                      hasMoreBounties &&
                      requiresCompleteResults
                    }
                  >
                    <FilterSection label="Category">
                      <div className="flex flex-wrap gap-2">
                        {displayCategories.map((cat) => (
                          <FilterChip
                            key={cat}
                            active={activeCategory === cat}
                            onClick={() => updateFilter("category", cat)}
                            count={getCategoryCount(cat)}
                          >
                            {cat}
                          </FilterChip>
                        ))}
                      </div>
                    </FilterSection>

                    <FilterSection label="Repository">
                      <RepoFilter
                        value={activeRepo}
                        onChange={(repo) => updateFilter("repo", repo)}
                        counts={repoCounts}
                      />
                    </FilterSection>

                    <div className="grid grid-cols-1 gap-3 sam:grid-cols-2">
                      <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                        Min reward
                        <div className="relative">
                          <input
                            aria-label="Minimum reward"
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            placeholder="0"
                            value={filters.minReward ?? ""}
                            onChange={(e) =>
                              updateFilter(
                                "minReward",
                                e.target.value === ""
                                  ? null
                                  : Number(e.target.value),
                              )
                            }
                            className={`${filterFieldClass} pr-12 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
                          />
                          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center">
                            <ZecIcon className="h-4 w-4" />
                          </span>
                        </div>
                      </label>
                      <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                        Max reward
                        <div className="relative">
                          <input
                            aria-label="Maximum reward"
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            placeholder="Any"
                            value={filters.maxReward ?? ""}
                            onChange={(e) =>
                              updateFilter(
                                "maxReward",
                                e.target.value === ""
                                  ? null
                                  : Number(e.target.value),
                              )
                            }
                            className={`${filterFieldClass} pr-12 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
                          />
                          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center">
                            <ZecIcon className="h-4 w-4" />
                          </span>
                        </div>
                      </label>

                      <div className="flex min-w-0 flex-col gap-1.5 sam:col-span-2">
                        <label
                          htmlFor="filter-deadline"
                          className="text-xs font-medium text-muted-foreground"
                        >
                          Deadline (on or before)
                        </label>
                        <input
                          id="filter-deadline"
                          type="date"
                          value={filters.deadline}
                          onChange={(e) =>
                            updateFilter("deadline", e.target.value)
                          }
                          className={`${filterFieldClass} dark:[color-scheme:dark]`}
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          {DEADLINE_PRESETS.map((preset) => {
                            const presetValue = dateInDays(preset.days);
                            const active = filters.deadline === presetValue;
                            return (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() =>
                                  updateFilter(
                                    "deadline",
                                    active ? "" : presetValue,
                                  )
                                }
                                className={`h-7 rounded-full border px-3 text-xs transition ${
                                  active
                                    ? "border-primary bg-primary/10 font-semibold text-primary"
                                    : "border-border text-muted-foreground hover:border-primary/40 hover:text-primary"
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                          {filters.deadline !== "" && (
                            <button
                              type="button"
                              onClick={() => updateFilter("deadline", "")}
                              className="h-7 rounded-full px-2 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                            >
                              Clear date
                            </button>
                          )}
                        </div>
                      </div>

                      <FilterSelect
                        label="Sort by"
                        value={filters.sort}
                        options={[
                          { value: "newest", label: "Newest" },
                          { value: "highest_reward", label: "Highest reward" },
                          {
                            value: "soonest_deadline",
                            label: "Soonest deadline",
                          },
                        ]}
                        onChange={(v) =>
                          updateFilter("sort", v as BountyBoardFilters["sort"])
                        }
                      />
                      <FilterSelect
                        label="Team"
                        value={filters.teamId}
                        options={[
                          { value: "", label: "All teams" },
                          ...filterTeams.map((team) => ({
                            value: team.id,
                            label: team.name,
                          })),
                        ]}
                        onChange={(v) => updateFilter("teamId", v)}
                      />
                    </div>
                  </FilterPanel>
                  <div className="mx-1 hidden h-5 w-px bg-border sam:block" />
                  <Button
                    variant={viewMode === "list" ? "secondary" : "ghost"}
                    size="icon"
                    className="h-8 w-8"
                    onClick={() => setViewMode("list")}
                    title="List view"
                    aria-pressed={viewMode === "list"}
                  >
                    <List className="h-4 w-4" />
                  </Button>
                  <Button
                    variant={viewMode === "defrag" ? "secondary" : "ghost"}
                    size="icon"
                    className="h-8 w-8"
                    onClick={() => setViewMode("defrag")}
                    title="Defrag map view"
                    aria-pressed={viewMode === "defrag"}
                  >
                    <Grid3X3 className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Bounty status"
                className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {STATUS_VIEWS.map((v) => (
                  <FilterChip
                    key={v.value}
                    active={statusView === v.value}
                    activeClassName={
                      v.status
                        ? `font-semibold ${STATUS_COLORS[v.status]}`
                        : undefined
                    }
                    onClick={() => setStatusView(v.value)}
                  >
                    {v.label}
                  </FilterChip>
                ))}
              </div>

              {statusView === "open" && (
                <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                  <Checkbox
                    checked={filters.showSuggested}
                    onCheckedChange={(checked) =>
                      updateFilter("showSuggested", checked === true)
                    }
                  />
                  Show suggested tasks
                </label>
              )}

              {requiresCompleteResults && (
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span aria-live="polite">
                    {bountiesLoading && hasMoreBounties
                      ? "Loading all bounties for complete filter results…"
                      : filterLoadError
                        ? "Could not load all bounties. Showing the results currently available."
                        : `${shownBounties.length} matching bounties`}
                  </span>
                  {filterLoadError && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        filterLoadStarted.current = false;
                        setFilterLoadRetry((attempt) => attempt + 1);
                        setFilterLoadError(false);
                      }}
                    >
                      Retry
                    </Button>
                  )}
                </div>
              )}

              {isFetchingResults && shownBounties.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 sm:py-20">
                  <Loader2 className="h-8 w-8 animate-spin text-primary mb-4" />
                  <p className="text-muted-foreground">Loading bounties...</p>
                </div>
              ) : shownBounties.length === 0 ? (
                <div className="text-center py-12 sm:py-20 px-4 border rounded-xl bg-muted/20">
                  <p className="text-muted-foreground">
                    No {statusLabel.toLowerCase()} bounties found
                    {activeCategory !== "All" ? ` in ${activeCategory}` : ""}
                    {searchQuery ? " matching your search" : ""}.
                  </p>
                </div>
              ) : viewMode === "defrag" ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
                    {DEFRAG_LEGEND.map((item) => (
                      <div
                        key={item.status}
                        className="flex items-center gap-1.5"
                      >
                        <span
                          className={`inline-block h-3 w-3 border border-black/80 ${item.color}`}
                        />
                        <span>{item.label}</span>
                      </div>
                    ))}
                    <span className="w-full sm:w-auto sm:ml-auto text-[11px] opacity-70">
                      {shownBounties.length} bounties · click a block to open
                    </span>
                  </div>
                  <div
                    className="rounded border border-border bg-black p-1.5 overflow-hidden"
                    style={{ imageRendering: "pixelated" }}
                  >
                    <div className="grid gap-px [grid-template-columns:repeat(auto-fill,10px)] sm:[grid-template-columns:repeat(auto-fill,14px)] justify-start">
                      {defragBounties.map((bounty) => {
                        const color =
                          DEFRAG_STATUS_COLORS[bounty.status] ?? "bg-zinc-600";
                        return (
                          <button
                            key={bounty.id}
                            type="button"
                            title={`${bounty.title} — ${formatStatus(bounty.status)}`}
                            onClick={() => openBounty(bounty)}
                            className={`
                              relative h-[10px] w-[10px] sm:h-[14px] sm:w-[14px]
                              border border-black/90 ${color}
                              hover:z-10 hover:scale-[1.8] hover:border-white
                              focus:outline-none focus:ring-1 focus:ring-white
                              transition-transform duration-75
                              cursor-pointer
                            `}
                          >
                            {(bounty.status === "DONE" ||
                              bounty.status === "IN_PROGRESS") && (
                              <span className="absolute inset-0 m-auto h-1 w-1 rounded-full bg-white/80 pointer-events-none" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  ref={listTopRef}
                  className="scroll-mt-24 flex flex-col gap-2.5"
                >
                  {pagedBounties.map((bounty) => (
                    <RevisedBountyCard
                      key={bounty.id}
                      bounty={bounty}
                      onClick={() => openBounty(bounty)}
                    />
                  ))}
                </div>
              )}

              {viewMode === "list" && shownBounties.length > PAGE_SIZE && (
                <nav
                  aria-label="Pagination"
                  className="flex items-center justify-between gap-3 pt-2"
                >
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => goToPage(currentPage - 1)}
                    disabled={currentPage === 1}
                  >
                    <ChevronLeft className="mr-1 h-4 w-4" />
                    Previous
                  </Button>

                  <span
                    className="text-sm text-muted-foreground"
                    aria-live="polite"
                  >
                    Page {currentPage} of {totalPages}
                    {canLoadMore && "+"}
                  </span>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => goToPage(currentPage + 1)}
                    disabled={currentPage === totalPages}
                  >
                    Next
                    <ChevronRight className="ml-1 h-4 w-4" />
                  </Button>
                </nav>
              )}

              {canLoadMore && <div ref={sentinelRef} className="h-4" />}

              <DaoGrantsSection />
            </div>
          </div>

          <aside className="hidden nav:block nav:w-80 shrink-0 sticky top-20 self-start max-h-[calc(100vh-6rem)] overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <LeaderboardSection />
          </aside>
        </div>
      </div>
    </main>
  );
}

export default function HomePage() {
  // useRoleGuard("CLIENT");
  return (
    <ProtectedRoute blockAdmin blockTeam>
      <MobileNavShell>
        <HomeContent />
      </MobileNavShell>
    </ProtectedRoute>
  );
}
