"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import Link from "next/link";
import { useSearchParams, usePathname, useRouter } from "next/navigation";
import { TeamNavbar } from "@/workspace/components/layout/teams/navbar";
import { DUMMY_BOUNTIES } from "@/workspace/lib/data";
import { BountyCard } from "@/workspace/components/bounty-card";
import { Button } from "@/workspace/components/ui/button";
import {
  LayoutGrid,
  List,
  Grid3X3,
  Plus,
  Filter,
  ArrowRight,
  Check,
  X,
  Loader2,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/workspace/components/ui/sheet";
import { Badge } from "@/workspace/components/ui/badge";
import { toast } from "sonner";
import { AdminBountyModal } from "@/workspace/components/admin-bounty-modal";
import { NewBountyModal } from "@/workspace/components/new-bounty-modal";
import { isSuggestedTask } from "@/workspace/lib/bounty-filters";
import { BountyDetailModal } from "@/workspace/components/bounty-detail-modal";
import { RepoFilter } from "@/workspace/components/repo-filter";
import { bountyRepo, type RepoId } from "@/workspace/lib/repos";
import { Bounty } from "@/workspace/lib/types";
import { useBounty } from "@/workspace/lib/bounty-context";
import { bountyMatchesQuery, parseUserSearchQuery } from "@/workspace/lib/userIdentity";
import type { BountyStatus } from "@/workspace/lib/types";
import { formatStatus } from "@/workspace/lib/utils";
import { ProtectedRoute } from "@/workspace/components/auth/protected-route";
import { Input } from "@/workspace/components/ui/input";
import { WalletGuard } from "@/workspace/components/settings/wallet-guard";
import { backendUrl } from "@/workspace/lib/configENV";
import { profileHref } from "@/workspace/lib/profileHref";
import { Avatar, AvatarFallback, AvatarImage } from "@/workspace/components/ui/avatar";
import {
  FilterPanel,
  FilterSection,
  FilterChip,
} from "@/workspace/components/filter-panel";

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

export default function MarketplacePage() {
  const {
    bounties: allBounties,
    bountiesLoading,
    hasMoreBounties,
    loadMoreBounties,
    loadAllBounties,
    currentUser,
    teams,
    favoriteTeamIds,
    categories,
    createCategory,
    fetchBountyById,
    fetchBounties,
  } = useBounty();

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [activeCategory, setActiveCategory] = useState("All");
  const [activeRepo, setActiveRepo] = useState<RepoId | "all" | "untagged">(
    "all",
  );
  const [viewMode, setViewMode] = useState<"grid" | "list" | "defrag">("grid");
  const [searchQuery, setSearchQuery] = useState("");
  const serverUser = parseUserSearchQuery(searchQuery).user;
  const [people, setPeople] = useState<
    Array<{
      id: string;
      name?: string | null;
      nickname?: string | null;
      avatar?: string | null;
      role?: string | null;
      discordUsername?: string | null;
    }>
  >([]);
  const [peopleLoading, setPeopleLoading] = useState(false);

  // Only show bounties the current user could actually apply to, plus the ones
  // they suggested themselves.
  const bounties = useMemo(() => {
    if (!currentUser) return allBounties;
    const myTeamIds = new Set(
      teams
        .filter((t) => t.members.some((m) => m.userId === currentUser.id))
        .map((t) => t.id),
    );
    return allBounties.filter((b) => {
      if (b.createdBy === currentUser.id) return isSuggestedTask(b);
      if (isSuggestedTask(b)) return false;
      if (b.teamId != null && myTeamIds.has(b.teamId)) return false;
      const isCommunityMember =
        currentUser.role !== "ADMIN" &&
        b.teamId != null &&
        favoriteTeamIds.has(b.teamId);
      const canViewPrivate =
        !b.isPrivate ||
        currentUser.role === "ADMIN" ||
        (b.teamId != null && teams.some((t) => t.id === b.teamId)) ||
        isCommunityMember;
      return canViewPrivate;
    });
  }, [allBounties, currentUser, teams, favoriteTeamIds]);

  useEffect(() => {
    if (!fetchBounties) return;
    const t = setTimeout(() => {
      // This cancels a full load in progress, so let it start again afterwards
      defragLoadStarted.current = false;
      fetchBounties(true, serverUser ? { user: serverUser } : { user: "" });
    }, serverUser ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverUser]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setPeople([]);
      return;
    }
    const t = setTimeout(async () => {
      setPeopleLoading(true);
      try {
        const token =
          typeof window !== "undefined"
            ? localStorage.getItem("authToken")
            : null;
        const res = await fetch(
          `${backendUrl}/api/users/search?q=${encodeURIComponent(q.replace(/^@/, "").replace(/^user:/i, ""))}`,
          {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          },
        );
        if (!res.ok) {
          setPeople([]);
          return;
        }
        const json = await res.json();
        setPeople(Array.isArray(json.data) ? json.data : []);
      } catch {
        setPeople([]);
      } finally {
        setPeopleLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const [statusView, setStatusView] = useState<StatusView>("open"); // default: open
  const activeStatus = STATUS_VIEWS.find((v) => v.value === statusView)!;
  const statusLabel = statusView === "all" ? "All" : activeStatus.label;
  const [isNewBountyModalOpen, setIsNewBountyModalOpen] = useState(false);
  const [selectedBounty, setSelectedBounty] = useState<Bounty | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [defragListOpen, setDefragListOpen] = useState(false);

  const [isAddingCategory, setIsAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [categoryError, setCategoryError] = useState("");

  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);

  const needsAllBounties = viewMode === "defrag" || statusView !== "open";

  useEffect(() => {
    if (!hasMoreBounties || needsAllBounties) return;

    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !bountiesLoading) {
          loadMoreBounties();
        }
      },
      { rootMargin: "400px" },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreBounties, bountiesLoading, loadMoreBounties, needsAllBounties]);

  const defragLoadStarted = useRef(false);
  useEffect(() => {
    if (!needsAllBounties) {
      defragLoadStarted.current = false;
      return;
    }
    if (!hasMoreBounties || bountiesLoading || defragLoadStarted.current)
      return;
    defragLoadStarted.current = true;
    void loadAllBounties().then((loaded) => {
      // Let it try again rather than leave the spinner up for good
      if (!loaded) defragLoadStarted.current = false;
    });
  }, [needsAllBounties, hasMoreBounties, bountiesLoading, loadAllBounties]);

  const openBounty = (bounty: Bounty) => {
    setSelectedBounty(bounty);
    setIsEditModalOpen(true);
    router.push(`${pathname}?bounty=${bounty.id}`, { scroll: false });
  };

  const closeBounty = () => {
    setIsEditModalOpen(false);
    router.push(pathname, { scroll: false });
  };

  const handleAddCategory = async () => {
    if (newCategoryName.trim() === "") return;

    if (categories.some((cat) => cat.name === newCategoryName.trim())) {
      setCategoryError("Category already exists!");
      return;
    }

    try {
      await createCategory(newCategoryName.trim());
      setNewCategoryName("");
      setIsAddingCategory(false);
      setCategoryError("");
    } catch (error) {
      console.error("Failed to create category:", error);
      setCategoryError(
        error instanceof Error ? error.message : "Failed to create category",
      );
    }
  };

  const handleCancelAddCategory = () => {
    setNewCategoryName("");
    setIsAddingCategory(false);
    setCategoryError("");
  };

  const displayCategories = ["All", ...categories.map((cat) => cat.name)];

  const categorySearchFilteredBounties = useMemo(() => {
    let filtered = bounties;

    if (activeCategory !== "All") {
      filtered = filtered.filter(
        (bounty) => bounty.categoryId === activeCategory,
      );
    }

    if (searchQuery.trim()) {
      filtered = filtered.filter((bounty) =>
        bountyMatchesQuery(bounty, searchQuery),
      );
    }

    return filtered;
  }, [bounties, activeCategory, searchQuery]);

  const repoCounts = useMemo(() => {
    const counts = {
      namada: 0,
      zechub: 0,
      "zechub-wiki": 0,
      "zec-bounties": 0,
      untagged: 0,
    };
    for (const bounty of categorySearchFilteredBounties) {
      const repo = bountyRepo(bounty);
      if (repo) counts[repo] += 1;
      else counts.untagged += 1;
    }
    return counts;
  }, [categorySearchFilteredBounties]);

  const activeFilterCount = activeRepo !== "all" ? 1 : 0;

  const resetFilters = () => {
    setActiveRepo("all");
  };

  const filteredBounties = useMemo(() => {
    let filtered = bounties;

    if (activeCategory !== "All") {
      filtered = filtered.filter(
        (bounty) => bounty.categoryId === activeCategory,
      );
    }

    if (searchQuery.trim()) {
      filtered = filtered.filter((bounty) =>
        bountyMatchesQuery(bounty, searchQuery),
      );
    }

    if (activeStatus.status !== null) {
      filtered = filtered.filter(
        (bounty) => bounty.status === activeStatus.status,
      );
    }

    if (activeRepo !== "all") {
      filtered = filtered.filter((bounty) =>
        activeRepo === "untagged"
          ? bountyRepo(bounty) == null
          : bountyRepo(bounty) === activeRepo,
      );
    }

    return [...filtered].sort((a, b) => {
      const ai = STATUS_ORDER.indexOf(a.status);
      const bi = STATUS_ORDER.indexOf(b.status);
      if (ai !== bi) return ai - bi;
      return (
        new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime()
      );
    });
  }, [bounties, searchQuery, activeCategory, activeStatus, activeRepo]);

  const defragBounties = useMemo(() => {
    return [...filteredBounties].sort((a, b) => {
      const ai = STATUS_ORDER.indexOf(a.status);
      const bi = STATUS_ORDER.indexOf(b.status);
      if (ai !== bi) return ai - bi;
      return (
        new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime()
      );
    });
  }, [filteredBounties]);

  const getCategoryCount = (categoryName: string) => {
    if (categoryName === "All") {
      return bounties.length;
    }
    return bounties.filter((bounty) => bounty.categoryId === categoryName)
      .length;
  };

  useEffect(() => {
    const bountyId = searchParams.get("bounty");
    if (!bountyId) return;

    const inMemory = allBounties.find((b) => b.id === bountyId);
    if (inMemory) {
      setSelectedBounty(inMemory);
      setIsEditModalOpen(true);
      return;
    }

    fetchBountyById(bountyId).then((bounty) => {
      if (bounty) {
        setSelectedBounty(bounty);
        setIsEditModalOpen(true);
      }
    });
  }, [searchParams, allBounties, fetchBountyById]);

  const isAdmin = currentUser?.role === "ADMIN";

  // Same address rule as the hunter pages. The modal itself explains the
  // completed-bounties and weekly limits.
  const handleNewBounty = () => {
    if (!isAdmin && !currentUser?.UA_address) {
      toast.warning("Unified Address required", {
        description: "Add a UA to your profile before creating a bounty.",
        action: {
          label: "Go to profile",
          onClick: () => router.push("/teams/profile"),
        },
        duration: 5000,
      });
      return;
    }
    setIsNewBountyModalOpen(true);
  };

  return (
    <main className="min-h-screen bg-background text-foreground">
      <TeamNavbar searchQuery={searchQuery} onSearchChange={setSearchQuery} />

      <div className="imd:container mx-auto px-4 py-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
          <div className="space-y-2">
            <h1 className="text-3xl font-extrabold">Team Console</h1>
            <p className="text-muted-foreground">
              Platform-wide overview and management
            </p>
          </div>
          <div className="flex gap-3">
            <Button
              className="rounded-full shadow-lg shadow-primary/20"
              onClick={handleNewBounty}
            >
              <Plus className="mr-2 h-4 w-4" /> New Bounty
            </Button>
          </div>
        </div>

        {isAdmin ? (
          <AdminBountyModal
            open={isNewBountyModalOpen}
            onOpenChange={setIsNewBountyModalOpen}
          />
        ) : (
          <NewBountyModal
            open={isNewBountyModalOpen}
            onOpenChange={setIsNewBountyModalOpen}
            onSuccess={() => setIsNewBountyModalOpen(false)}
            onCancel={() => setIsNewBountyModalOpen(false)}
          />
        )}

        <BountyDetailModal
          bounty={selectedBounty}
          open={isEditModalOpen}
          onOpenChange={(open) =>
            open ? setIsEditModalOpen(true) : closeBounty()
          }
        />

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
          <aside className="space-y-8">
            <div>
              <h3 className="text-sm font-semibold mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Filter className="h-4 w-4" /> Categories
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  onClick={() => setIsAddingCategory(!isAddingCategory)}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </h3>

              {isAddingCategory && (
                <div className="mb-3 p-2 border rounded-lg bg-card/50">
                  <div className="flex items-center gap-2 mb-2">
                    <Input
                      type="text"
                      placeholder="New category..."
                      value={newCategoryName}
                      onChange={(e) => {
                        setNewCategoryName(e.target.value);
                        setCategoryError("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          handleAddCategory();
                        } else if (e.key === "Escape") {
                          handleCancelAddCategory();
                        }
                      }}
                      className="h-8 text-sm"
                      autoFocus
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 flex-shrink-0 text-green-600 hover:text-green-700 hover:bg-green-50"
                      onClick={handleAddCategory}
                    >
                      <Check className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 flex-shrink-0 text-red-600 hover:text-red-700 hover:bg-red-50"
                      onClick={handleCancelAddCategory}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                  {categoryError && (
                    <p className="text-xs text-red-500 mt-1">{categoryError}</p>
                  )}
                </div>
              )}

              <div className="flex flex-col gap-1">
                {displayCategories.map((cat) => (
                  <Button
                    key={cat}
                    variant={activeCategory === cat ? "secondary" : "ghost"}
                    onClick={() => setActiveCategory(cat)}
                    className={`justify-start px-3 h-9 ${
                      activeCategory === cat
                        ? "font-bold text-primary"
                        : "text-muted-foreground hover:text-primary"
                    }`}
                  >
                    {cat}
                    <Badge variant="secondary" className="ml-auto text-[10px]">
                      {getCategoryCount(cat)}
                    </Badge>
                  </Button>
                ))}
              </div>
            </div>
          </aside>

          <div className="lg:col-span-3 space-y-6">
            <div className="flex items-center justify-between pb-4 border-b">
              <h2 className="text-xl font-bold">
                {activeCategory === "All"
                  ? "All Bounties"
                  : `${activeCategory} Bounties`}
              </h2>
              <div className="flex items-center gap-2">
                <FilterPanel
                  activeCount={activeFilterCount}
                  onClear={resetFilters}
                  applyLabel={`Show ${filteredBounties.length} bounties`}
                  loading={bountiesLoading}
                >
                  <FilterSection label="Repository">
                    <RepoFilter
                      value={activeRepo}
                      onChange={setActiveRepo}
                      counts={repoCounts}
                    />
                  </FilterSection>
                </FilterPanel>
                <div className="mx-1 hidden h-5 w-px bg-border sam:block" />
                <Button
                  variant={viewMode === "grid" ? "secondary" : "ghost"}
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setViewMode("grid")}
                >
                  <LayoutGrid className="h-4 w-4" />
                </Button>
                <Button
                  variant={viewMode === "list" ? "secondary" : "ghost"}
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setViewMode("list")}
                >
                  <List className="h-4 w-4" />
                </Button>
                <Button
                  variant={viewMode === "defrag" ? "secondary" : "ghost"}
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setViewMode("defrag")}
                  title="Defrag map view"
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
                  onClick={() => setStatusView(v.value)}
                >
                  {v.label}
                </FilterChip>
              ))}
            </div>

            {searchQuery.trim().length >= 2 && (
              <div className="rounded-xl border bg-card/40 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                    People
                  </h3>
                  <span className="text-[11px] text-muted-foreground">
                    {peopleLoading
                      ? "searching…"
                      : `${people.length} match${people.length === 1 ? "" : "es"}`}
                  </span>
                </div>
                {people.length === 0 && !peopleLoading ? (
                  <p className="text-sm text-muted-foreground">
                    No profiles for “{searchQuery.trim()}”. Bounty matches are
                    below.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {people.map((user) => (
                      <Link
                        key={user.id}
                        href={profileHref(user)}
                        className="inline-flex items-center gap-2 rounded-full border bg-background px-2.5 py-1 text-sm hover:border-primary/50 hover:bg-muted/60"
                        title="Open profile"
                      >
                        <Avatar className="h-6 w-6 border">
                          <AvatarImage src={user.avatar || undefined} />
                          <AvatarFallback className="text-[10px]">
                            {(user.nickname || user.name || "?").charAt(0)}
                          </AvatarFallback>
                        </Avatar>
                        <span className="font-medium">
                          {user.nickname || user.name || "User"}
                        </span>
                        {user.nickname &&
                          user.name &&
                          user.name !== user.nickname && (
                            <span className="text-xs text-muted-foreground">
                              {user.name}
                            </span>
                          )}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}

            {filteredBounties.length === 0 &&
            (bountiesLoading || hasMoreBounties) ? (
              <div
                role="status"
                className="flex flex-col items-center justify-center py-20"
              >
                <Loader2 className="mb-4 h-8 w-8 animate-spin text-primary" />
                <p className="text-muted-foreground">Loading bounties...</p>
              </div>
            ) : viewMode === "defrag" ? (
              filteredBounties.length === 0 ? (
                <div className="text-center py-20 border rounded-xl bg-muted/20">
                  <p className="text-muted-foreground">
                    No bounties found
                    {activeCategory !== "All" ? ` in ${activeCategory}` : ""}
                    {searchQuery ? " matching your search" : ""}.
                  </p>
                </div>
              ) : (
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
                    <div className="ml-auto flex items-center gap-2">
                      <span className="text-[11px] opacity-70">
                        {filteredBounties.length} bounties · click a block to
                        open
                      </span>
                      <Sheet
                        open={defragListOpen}
                        onOpenChange={setDefragListOpen}
                      >
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="h-7 gap-1.5 px-2.5 text-xs"
                          disabled={bountiesLoading}
                          onClick={async () => {
                            setDefragListOpen(true);
                            await loadAllBounties();
                          }}
                        >
                          {bountiesLoading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <List className="h-3.5 w-3.5" />
                          )}
                          List all
                        </Button>
                        <SheetContent
                          side="right"
                          className="flex w-full flex-col sm:max-w-md"
                        >
                          <SheetHeader>
                            <SheetTitle>
                              {activeCategory === "All"
                                ? `${statusLabel} Bounties`
                                : `${statusLabel} ${activeCategory} Bounties`}
                            </SheetTitle>
                            <SheetDescription>
                              {defragBounties.length} on the defrag map
                              {hasMoreBounties ? " · loading the rest…" : ""}
                            </SheetDescription>
                          </SheetHeader>
                          <div className="mt-4 flex-1 overflow-y-auto pr-1">
                            <ul className="space-y-1">
                              {defragListOpen &&
                                defragBounties.map((bounty) => {
                                  const color =
                                    DEFRAG_STATUS_COLORS[bounty.status] ??
                                    "bg-zinc-600";
                                  return (
                                    <li key={bounty.id}>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setDefragListOpen(false);
                                          openBounty(bounty);
                                        }}
                                        className="flex w-full items-start gap-2.5 rounded-md px-2 py-2 text-left hover:bg-accent"
                                      >
                                        <span
                                          className={`mt-1 inline-block h-3 w-3 shrink-0 border border-black/80 ${color}`}
                                        />
                                        <span className="min-w-0 flex-1">
                                          <span className="block truncate text-sm font-medium">
                                            {bounty.title}
                                          </span>
                                          <span className="mt-0.5 block text-[11px] text-muted-foreground">
                                            {formatStatus(bounty.status)}
                                            {typeof bounty.bountyAmount ===
                                            "number"
                                              ? ` · ${bounty.bountyAmount} ZEC`
                                              : ""}
                                          </span>
                                        </span>
                                      </button>
                                    </li>
                                  );
                                })}
                            </ul>
                          </div>
                        </SheetContent>
                      </Sheet>
                    </div>
                  </div>
                  <div
                    className="rounded border border-border bg-black p-1.5 overflow-hidden"
                    style={{ imageRendering: "pixelated" }}
                  >
                    <div
                      className="grid gap-px"
                      style={{
                        gridTemplateColumns: "repeat(auto-fill, 14px)",
                        justifyContent: "start",
                      }}
                    >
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
                              relative h-[14px] w-[14px]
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
                  {(hasMoreBounties || bountiesLoading) && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Loading remaining bounties…
                    </div>
                  )}
                </div>
              )
            ) : filteredBounties.length > 0 ? (
              <div
                className={
                  viewMode === "grid"
                    ? "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6"
                    : "flex flex-col gap-4"
                }
              >
                {filteredBounties.map((bounty) => (
                  <BountyCard
                    key={bounty.id}
                    bounty={bounty}
                    viewMode={viewMode}
                    onClick={() => openBounty(bounty)}
                  />
                ))}
              </div>
            ) : (
              <div className="text-center py-20 border rounded-xl bg-muted/20">
                <p className="text-muted-foreground">
                  No {statusLabel.toLowerCase()} bounties found
                  {activeCategory !== "All" ? ` in ${activeCategory}` : ""}
                  {searchQuery ? " matching your search" : ""}.
                </p>
              </div>
            )}

            {hasMoreBounties && !needsAllBounties && (
              <div
                ref={loadMoreSentinelRef}
                className="pt-8 flex justify-center text-xs text-muted-foreground"
              >
                {bountiesLoading && filteredBounties.length > 0 && (
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading more…
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
