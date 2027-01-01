"use client";

import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useSearchParams, usePathname, useRouter } from "next/navigation";
import { Navbar } from "@/workspace/components/layout/navbar";
import { RevisedBountyCard } from "@/workspace/components/revised-bounty-card";
import { Button } from "@/workspace/components/ui/button";
import { Checkbox } from "@/workspace/components/ui/checkbox";
import {
  List,
  Grid3X3,
  ArrowRight,
  Loader2,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { BountyDetailModal } from "@/workspace/components/bounty-detail-modal";
import { RepoFilter } from "@/workspace/components/repo-filter";
import { bountyRepo } from "@/workspace/lib/repos";
import { Bounty } from "@/workspace/lib/types";
import { useBounty } from "@/workspace/lib/bounty-context";
import type { BountyStatus } from "@/workspace/lib/types";
import { formatStatus } from "@/workspace/lib/utils";
import {
  FilterPanel,
  FilterSection,
  FilterChip,
  FilterSelect,
  filterFieldClass,
} from "@/workspace/components/filter-panel";
import {
  DEFAULT_BOUNTY_BOARD_FILTERS,
  filterAndSortBounties,
  isSuggestedTask,
  readBountyBoardFilters,
  writeBountyBoardFilters,
  type BountyBoardFilters,
} from "@/workspace/lib/bounty-filters";
import { STATUS_COLORS } from "@/workspace/lib/bounty-status-colors";
import { HeroCarousel } from "@/workspace/components/hero-carousel";
import { ZecIcon } from "@/workspace/components/zec-icon";
import { LeaderboardSection } from "@/workspace/components/leaderboard-section";
import { DaoGrantsSection } from "@/workspace/components/dao-grants-section";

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

// Windows 98-style defrag map colors
const DEFRAG_STATUS_COLORS: Record<BountyStatus, string> = {
  TO_DO: "bg-cyan-400",
  IN_PROGRESS: "bg-blue-800",
  IN_REVIEW: "bg-red-500",
  DONE: "bg-blue-500",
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

const STATUS_ORDER: BountyStatus[] = [
  "TO_DO",
  "IN_PROGRESS",
  "IN_REVIEW",
  "DONE",
  "CANCELLED",
];

const PAGE_SIZE = 10;

const dateInDays = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-CA");
};

const DEADLINE_PRESETS = [
  { label: "This week", days: 7 },
  { label: "This month", days: 30 },
];

export default function RootPage() {
  const {
    bounties,
    currentUser,
    categories,
    bountiesLoading,
    isLoading,
    openBounties,
    openBountiesLoading,
    hasMoreOpenBounties,
    loadMoreOpenBounties,
    loadMoreBounties,
    loadAllBounties,
    hasMoreBounties,
    fetchBountyById,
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
  const [page, setPage] = useState(1);
  const listTopRef = useRef<HTMLDivElement | null>(null);
  const [statusView, setStatusView] = useState<StatusView>("open"); // default: open
  const [viewMode, setViewMode] = useState<"list" | "defrag">("list");
  const [selectedBounty, setSelectedBounty] = useState<Bounty | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const activeStatus = STATUS_VIEWS.find((v) => v.value === statusView)!;
  const statusLabel = statusView === "all" ? "All" : activeStatus.label;

  const {
    category: activeCategory,
    repo: activeRepo,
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

  const searchParamString = searchParams.toString();
  useEffect(() => {
    setFilters(readBountyBoardFilters(new URLSearchParams(searchParamString)));
  }, [searchParamString]);

  // Redirect logged-in users to the page for their role
  useEffect(() => {
    if (isLoading || !currentUser) return;

    switch (currentUser.role) {
      case "CLIENT":
        router.replace("/onboarding"); // legacy role — push through onboarding to become HUNTER
        break;
      case "HUNTER":
        router.replace("/home");
        break;
      case "TEAM":
        router.replace("/teams");
        break;
      case "ADMIN":
        router.replace("/admin");
        break;
      default:
        // Unknown/future role — don't leave the user on a blank page
        router.replace("/home");
        break;
    }
  }, [currentUser, isLoading, router]);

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

  const displayCategories = ["All", ...categories.map((c) => c.name)];

  const hasActiveFilters =
    filters.query.trim() !== "" ||
    filters.category !== "All" ||
    filters.repo !== "all" ||
    filters.minReward != null ||
    filters.maxReward != null ||
    filters.deadline !== "" ||
    filters.status !== "" ||
    filters.sort !== "newest";
  const useOpenFeed = statusView === "open" && !hasActiveFilters;
  const requiresCompleteResults = hasActiveFilters || statusView !== "open";

  const feedBounties = useOpenFeed ? openBounties : bounties;
  const sourceLoading = useOpenFeed ? openBountiesLoading : bountiesLoading;
  const sourceHasMore = useOpenFeed ? hasMoreOpenBounties : hasMoreBounties;

  // Dropped before counting, so chips, totals and pages match what is shown.
  const hideSuggested = statusView === "open" && !filters.showSuggested;
  const sourceBounties = useMemo(
    () =>
      hideSuggested
        ? feedBounties.filter((b) => !isSuggestedTask(b))
        : feedBounties,
    [feedBounties, hideSuggested],
  );

  const categoryFilteredBounties = useMemo(
    () =>
      filterAndSortBounties(sourceBounties, {
        ...filters,
        repo: "all",
        sort: "newest",
      }),
    [sourceBounties, filters],
  );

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

  const shownBounties = useMemo(
    () =>
      filterAndSortBounties(sourceBounties, { ...filters, status: "" }).filter(
        (b) => activeStatus.status === null || b.status === activeStatus.status,
      ),
    [sourceBounties, filters, activeStatus],
  );

  const totalPages = Math.max(1, Math.ceil(shownBounties.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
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
  }, [filters, statusView]);

  // Same-status blocks grouped into contiguous runs, newest first within a status
  const defragBounties = useMemo(
    () =>
      [...shownBounties].sort((a, b) => {
        const ai = STATUS_ORDER.indexOf(a.status);
        const bi = STATUS_ORDER.indexOf(b.status);
        if (ai !== bi) return ai - bi;
        return (
          new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime()
        );
      }),
    [shownBounties],
  );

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
      if (useOpenFeed) await loadMoreOpenBounties();
      else await loadMoreBounties();
    } finally {
      setIsLoadingMore(false);
    }
  }, [loadMoreBounties, loadMoreOpenBounties, useOpenFeed]);

  const activeFilterCount = [
    filters.category !== "All",
    filters.repo !== "all",
    filters.minReward != null,
    filters.maxReward != null,
    filters.deadline !== "",
    filters.status !== "",
    filters.sort !== "newest",
  ].filter(Boolean).length;

  const clearFilters = () => {
    const next = { ...DEFAULT_BOUNTY_BOARD_FILTERS };
    setFilters(next);
    const query = writeBountyBoardFilters(
      new URLSearchParams(window.location.search),
      next,
    ).toString();
    window.history.replaceState(
      null,
      "",
      `${pathname}${query ? `?${query}` : ""}`,
    );
  };

  const canLoadMore = sourceHasMore && !requiresCompleteResults;

  const isFetchingResults =
    sourceLoading ||
    isLoadingMore ||
    (requiresCompleteResults && hasMoreBounties && !filterLoadError) ||
    (canLoadMore && shownBounties.length === 0);

  useEffect(() => {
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
  ]);

  // Pagination needs the full list, so keep pulling pages in the background
  useEffect(() => {
    if (!canLoadMore || isLoadingMore || sourceLoading) return;
    handleLoadMore();
  }, [canLoadMore, isLoadingMore, sourceLoading, handleLoadMore]);

  const fullScreenSpinner = (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-background">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </div>
  );

  // While auth or bounties are loading, show spinner (but not during load-more)
  if (
    isLoading ||
    (sourceLoading &&
      sourceBounties.length === 0 &&
      !hasActiveFilters &&
      statusView === "open")
  ) {
    return fullScreenSpinner;
  }

  // Logged-in users are being redirected: keep the spinner up instead of a blank page
  if (currentUser) return fullScreenSpinner;

  return (
    <main className="min-h-screen bg-background text-foreground">
      <Navbar
        searchQuery={searchQuery}
        onSearchChange={(value) => updateFilter("query", value)}
      />

      <div className="nav:container nav:mx-auto px-4 py-8">
        <HeroCarousel
          onNewBounty={() => router.push("/login?redirect=/home")}
        />
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
          <div className="space-y-2">
            <h1 className="text-4xl font-extrabold tracking-tight">
              Browse Bounties
            </h1>
            <p className="text-muted-foreground text-lg max-w-2xl">
              Explore available bounties. Sign in to apply and start earning
              ZEC.
            </p>
          </div>
          <div className="flex gap-3">
            <Button
              variant="outline"
              className="rounded-full bg-transparent"
              onClick={() => router.push("/login?redirect=/home")}
            >
              Sign In <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          </div>
        </div>

        <BountyDetailModal
          bounty={selectedBounty}
          open={isDetailModalOpen}
          onOpenChange={(open) =>
            open ? setIsDetailModalOpen(true) : closeBounty()
          }
        />

        <div className="flex flex-col imd:flex-row gap-6 imd:gap-8 min-w-0">
          <div className="space-y-6 min-w-0 flex-1">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 pb-3 sm:pb-4 border-b">
              <h2 className="truncate text-base sm:text-xl font-bold">
                {activeCategory === "All"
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
                  </div>
                </FilterPanel>
                <div className="mx-1 hidden h-5 w-px bg-border sam:block" />
                <Button
                  variant={viewMode === "list" ? "secondary" : "ghost"}
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setViewMode("list")}
                  aria-label="Show bounties in list view"
                  aria-pressed={viewMode === "list"}
                  title="List view"
                >
                  <List className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  variant={viewMode === "defrag" ? "secondary" : "ghost"}
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setViewMode("defrag")}
                  aria-label="Show bounties in defrag map view"
                  aria-pressed={viewMode === "defrag"}
                  title="Defrag map view"
                >
                  <Grid3X3 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>

            {/* Status filter — defaults to Open */}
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
              <div className="text-center py-20 border rounded-xl bg-muted/20">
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
                  {canLoadMore && ""}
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

            <DaoGrantsSection />
          </div>
          <aside className="hidden nav:block nav:w-80 shrink-0 sticky top-20 self-start max-h-[calc(100vh-6rem)] overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <LeaderboardSection />
          </aside>
        </div>
      </div>
    </main>
  );
}
