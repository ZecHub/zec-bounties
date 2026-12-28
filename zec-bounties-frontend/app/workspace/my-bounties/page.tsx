"use client";
import {
  Plus,
  Ban,
  Loader2,
  Download,
  ChevronLeft,
  ChevronRight,
  Search,
  LayoutGrid,
  List,
} from "lucide-react";
import { toast } from "sonner";
import { usePathname, useRouter } from "next/navigation";
import { Navbar } from "@/workspace/components/layout/navbar";
import { TeamNavbar } from "@/workspace/components/layout/teams/navbar";
import { Button } from "@/workspace/components/ui/button";
import { ProtectedRoute } from "@/workspace/components/auth/protected-route";
import { NewBountyModal } from "@/workspace/components/new-bounty-modal";
import { useBounty } from "@/workspace/lib/bounty-context";
import { escapeCsvValue } from "@/lib/csv";
import { BountyDetailModal } from "@/workspace/components/bounty-detail-modal";
import { useEffect, useState, useMemo } from "react";
import { Bounty } from "@/workspace/lib/types";
import type { BountyStatus } from "@/workspace/lib/types";
import { useTaskCreationBlocked } from "@/workspace/hooks/use-task-creation-blocked";
import { ZecIcon } from "@/workspace/components/zec-icon";

/* ───────────────────────── constants ───────────────────────── */

const STATUS_COLUMNS: {
  status: BountyStatus;
  label: string;
  dotColor: string;
  barColor: string;
}[] = [
  {
    status: "TO_DO",
    label: "Todo",
    dotColor: "bg-slate-400",
    barColor: "bg-slate-400",
  },
  {
    status: "IN_PROGRESS",
    label: "In progress",
    dotColor: "bg-blue-500",
    barColor: "bg-blue-500",
  },
  {
    status: "IN_REVIEW",
    label: "In review",
    dotColor: "bg-yellow-500",
    barColor: "bg-yellow-500",
  },
  {
    status: "DONE",
    label: "Done",
    dotColor: "bg-green-500",
    barColor: "bg-green-500",
  },
  {
    status: "CANCELLED",
    label: "Cancelled",
    dotColor: "bg-red-500",
    barColor: "bg-red-500",
  },
];

const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

type Tab = "contributions" | "created" | "earnings";
type Layout = "grid" | "list";
const PAGE_SIZE = 20;

/* ───────────────────────── helpers ───────────────────────── */

const isAssignee = (b: Bounty, uid?: string) =>
  !!uid && (b.assignee === uid || !!b.assignees?.some((a) => a.userId === uid));

/**
 * Whether a bounty counts as this user's work. Everyone on the roster shares it
 * while it is open; once DONE, `assignee` is the chosen winner and only they do.
 */
const isContribution = (b: Bounty, uid?: string) =>
  b.status === "DONE" ? !!uid && b.assignee === uid : isAssignee(b, uid);

/** Date a bounty counts toward in earnings. Falls back through whatever the API provides. */
const earnedDate = (b: Bounty): Date | null => {
  const x = b as any;
  const raw =
    x.paidAt ?? x.completedAt ?? x.updatedAt ?? x.dateCreated ?? x.createdAt;
  if (!raw) return null;
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
};

const fmtDate = (d: Date | null) =>
  d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";

const fmtZec = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 4 });

type Payout = "paid" | "exported" | "pending";
const payoutState = (b: Bounty): Payout =>
  b.isPaid ? "paid" : b.exportedAt ? "exported" : "pending";

const isEarned = (b: Bounty, uid?: string) =>
  b.status === "DONE" &&
  b.chain === "MAIN" &&
  (b.isPaid || !!b.exportedAt) &&
  isContribution(b, uid);

/* ───────────────────────── page ───────────────────────── */

export default function MyBountiesPage() {
  const router = useRouter();
  const taskCreationBlocked = useTaskCreationBlocked();
  const {
    bountyQuota,
    myBounties,
    myBountiesLoading,
    fetchMyBounties,
    currentUser,
  } = useBounty();

  const uid = currentUser?.id;

  // Team accounts see this page inside their console, at /teams/my-bounties
  const isTeam = currentUser?.role === "TEAM";
  const pathname = usePathname();
  useEffect(() => {
    if (isTeam && pathname === "/my-bounties") {
      router.replace("/teams/my-bounties");
    }
  }, [isTeam, pathname, router]);

  const [tab, setTab] = useState<Tab>("contributions");
  const [statusFilter, setStatusFilter] = useState<BountyStatus | "ALL">("ALL");
  const [query, setQuery] = useState("");
  const [layout, setLayout] = useState<Layout>("grid");
  const [page, setPage] = useState(1);
  const [year, setYear] = useState(new Date().getFullYear());
  const [selectedMonthIdx, setSelectedMonthIdx] = useState<number | null>(null);

  const [selectedBountyId, setSelectedBountyId] = useState<string | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isNewBountyModalOpen, setIsNewBountyModalOpen] = useState(false);

  const selectedBounty =
    myBounties.find((b) => b.id === selectedBountyId) ?? null;

  /* ── Partition: work I do vs. bounties I posted ── */
  const contributions = useMemo(
    () => myBounties.filter((b) => isContribution(b, uid)),
    [myBounties, uid],
  );
  const created = useMemo(
    () =>
      myBounties.filter(
        (b) =>
          b.createdBy === uid &&
          !isContribution(b, uid) &&
          // Bounties posted for a team are managed on that team's page
          !(isTeam && b.teamId),
      ),
    [myBounties, uid, isTeam],
  );

  /* ── Earnings (mainnet, paid/exported, you were the winner) ── */
  const earned = useMemo(
    () => myBounties.filter((b) => isEarned(b, uid)),
    [myBounties, uid],
  );
  const awaitingPayout = useMemo(
    () =>
      contributions.filter(
        (b) =>
          b.status === "DONE" &&
          b.chain === "MAIN" &&
          payoutState(b) === "pending",
      ),
    [contributions],
  );

  const totalEarned = earned.reduce((s, b) => s + b.bountyAmount, 0);
  const pendingAmount = awaitingPayout.reduce((s, b) => s + b.bountyAmount, 0);

  /* ── Summary + pipeline ── */
  const counts = useMemo(() => {
    const c: Record<BountyStatus, number> = {
      TO_DO: 0,
      IN_PROGRESS: 0,
      IN_REVIEW: 0,
      DONE: 0,
      CANCELLED: 0,
    };
    contributions.forEach((b) => {
      c[b.status] = (c[b.status] ?? 0) + 1;
    });
    return c;
  }, [contributions]);

  const pipelineTotal =
    counts.TO_DO + counts.IN_PROGRESS + counts.IN_REVIEW + counts.DONE;

  /* ── List for the active tab ── */
  const sourceList = tab === "created" ? created : contributions;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const order = STATUS_COLUMNS.map((c) => c.status);
    return sourceList
      .filter((b) => statusFilter === "ALL" || b.status === statusFilter)
      .filter((b) => !q || b.title.toLowerCase().includes(q))
      .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  }, [sourceList, statusFilter, query]);

  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = visible.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  /* ── Monthly earnings for the selected year ── */
  const years = useMemo(() => {
    const ys = new Set<number>([new Date().getFullYear()]);
    earned.forEach((b) => {
      const d = earnedDate(b);
      if (d) ys.add(d.getFullYear());
    });
    return [...ys].sort((a, b) => a - b);
  }, [earned]);

  const monthly = useMemo(() => {
    const amount: number[] = Array(12).fill(0);
    const list: Bounty[][] = Array.from({ length: 12 }, () => []);
    earned.forEach((b) => {
      const d = earnedDate(b);
      if (!d || d.getFullYear() !== year) return;
      amount[d.getMonth()] += b.bountyAmount;
      list[d.getMonth()].push(b);
    });
    return MONTH_LABELS.map((label, i) => ({
      label,
      amount: amount[i],
      bounties: list[i],
    }));
  }, [earned, year]);

  const maxMonth = Math.max(...monthly.map((m) => m.amount), 1);
  const yearTotal = monthly.reduce((s, m) => s + m.amount, 0);
  const yearIdx = years.indexOf(year);

  /* ── Actions ── */
  const openBounty = (b: Bounty) => {
    setSelectedBountyId(b.id);
    setIsDetailModalOpen(true);
  };

  const handleNewBounty = () => {
    if (taskCreationBlocked) {
      toast.error("Task creation disabled", {
        description: newBountyTitle,
      });
      return;
    }
    if (!currentUser?.UA_address) {
      toast.warning("Unified Address required", {
        description: "Add a UA to your profile before creating a bounty.",
        action: {
          label: "Go to profile",
          onClick: () => router.push(isTeam ? "/teams/profile" : "/profile"),
        },
        duration: 5000,
      });
      return;
    }
    setIsNewBountyModalOpen(true);
  };

  const exportCsv = () => {
    const rows = [
      ["Title", "Amount (ZEC)", "Date", "Payout"],
      ...earned.map((b) => [
        escapeCsvValue(b.title),
        escapeCsvValue(b.bountyAmount),
        escapeCsvValue(earnedDate(b)?.toISOString().slice(0, 10) ?? ""),
        escapeCsvValue(payoutState(b)),
      ]),
    ];
    const blob = new Blob([rows.map((r) => r.join(",")).join("\n")], {
      type: "text/csv",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "zec-earnings.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const newBountyTitle = taskCreationBlocked
    ? bountyQuota?.postEligibility?.mode === "closed"
      ? "Bounty suggestions are currently closed"
      : bountyQuota?.postEligibility?.allowed === false
        ? `Complete ${bountyQuota.postEligibility.required} bounties to post your own`
        : "An admin has disabled task creation for your account"
    : undefined;

  const tabs: { id: Tab; label: string; count?: number }[] = [
    {
      id: "contributions",
      label: "Contributions",
      count: contributions.length,
    },
    { id: "created", label: "Posted by me", count: created.length },
    { id: "earnings", label: "Earnings" },
  ];

  const loading = myBountiesLoading && myBounties.length === 0;

  return (
    <ProtectedRoute blockAdmin>
      <main className="min-h-screen bg-background">
        {isTeam ? (
          <TeamNavbar
            searchQuery={query}
            onSearchChange={(value) => {
              setQuery(value);
              setPage(1);
            }}
          />
        ) : (
          <Navbar />
        )}
        <BountyDetailModal
          bounty={selectedBounty}
          open={isDetailModalOpen}
          onOpenChange={(open) => {
            setIsDetailModalOpen(open);
            if (!open) fetchMyBounties();
          }}
        />
        <NewBountyModal
          open={isNewBountyModalOpen}
          onOpenChange={setIsNewBountyModalOpen}
          onSuccess={() => {
            setIsNewBountyModalOpen(false);
            fetchMyBounties();
          }}
          onCancel={() => setIsNewBountyModalOpen(false)}
        />

        <div className="max-w-7xl mx-auto px-3 sam:px-4 imd:px-6 lg:px-8 py-5 imd:py-8">
          {/* ── Header ── */}
          <div className="flex flex-wrap imd:flex-nowrap items-end justify-between gap-3 mb-6 imd:mb-8">
            <div>
              <h1 className="text-2xl sam:text-3xl font-extrabold mb-1">
                My contributions
              </h1>
              <p className="text-sm text-muted-foreground">
                What you're working on, what's been reviewed, and what you've
                earned.
              </p>
            </div>
            <Button
              title={newBountyTitle}
              // Phones have the bottom bar's button, except in the team console
              className={`${isTeam ? "flex" : "hidden imd:flex"} gap-2 rounded-full shrink-0 ${
                taskCreationBlocked ? "opacity-50" : ""
              }`}
              onClick={handleNewBounty}
            >
              {taskCreationBlocked ? (
                <Ban className="w-4 h-4" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              New bounty
            </Button>
          </div>

          {/* ── Summary ── */}
          <section className="mb-6 imd:mb-8">
            <div className="grid grid-cols-2 imd:grid-cols-4 gap-y-5 gap-x-4 pb-5">
              <Stat
                label="Earned (mainnet)"
                value={
                  <Zec
                    amount={totalEarned}
                    iconClass="h-4 w-4 sam:h-5 sam:w-5"
                  />
                }
                strong
              />
              <Stat
                label="Awaiting payout"
                value={<Zec amount={pendingAmount} iconClass="h-4 w-4" />}
                hint={
                  awaitingPayout.length
                    ? `${awaitingPayout.length} bount${awaitingPayout.length === 1 ? "y" : "ies"}`
                    : undefined
                }
              />
              <Stat
                label="In progress"
                value={counts.IN_PROGRESS + counts.TO_DO}
              />
              <Stat label="In review" value={counts.IN_REVIEW} />
            </div>

            {/* Pipeline: where all your contributions currently sit */}
            {pipelineTotal > 0 && (
              <div>
                <div
                  className="flex h-2 w-full overflow-hidden rounded-full bg-muted gap-px"
                  role="img"
                  aria-label="Contribution pipeline by status"
                >
                  {STATUS_COLUMNS.filter((c) => c.status !== "CANCELLED").map(
                    (c) =>
                      counts[c.status] > 0 && (
                        <div
                          key={c.status}
                          className={`${c.barColor} transition-all duration-500`}
                          style={{
                            width: `${(counts[c.status] / pipelineTotal) * 100}%`,
                          }}
                        />
                      ),
                  )}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-muted-foreground">
                  {STATUS_COLUMNS.filter((c) => c.status !== "CANCELLED").map(
                    (c) => (
                      <span
                        key={c.status}
                        className="flex items-center gap-1.5"
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${c.dotColor}`}
                        />
                        {c.label}{" "}
                        <span className="tabular-nums text-foreground">
                          {counts[c.status]}
                        </span>
                      </span>
                    ),
                  )}
                </div>
              </div>
            )}
          </section>

          {/* ── Tabs ── */}
          <div className="flex items-center gap-4 sam:gap-6 border-b mb-4 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  setTab(t.id);
                  setStatusFilter("ALL");
                  setPage(1);
                }}
                className={`relative pb-3 text-sm whitespace-nowrap transition-colors ${
                  tab === t.id
                    ? "text-foreground font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t.label}
                {t.count !== undefined && (
                  <span className="ml-1.5 text-xs tabular-nums text-muted-foreground">
                    {t.count}
                  </span>
                )}
                {tab === t.id && (
                  <span className="absolute inset-x-0 -bottom-px h-0.5 bg-primary rounded-full" />
                )}
              </button>
            ))}
          </div>

          {/* ───────── Contributions / Posted by me ───────── */}
          {tab !== "earnings" && (
            <>
              <div className="flex flex-col imd:flex-row imd:items-center gap-2 imd:gap-4 mb-2">
                <div className="overflow-x-auto -mx-3 px-3 sam:-mx-4 sam:px-4 imd:mx-0 imd:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <div className="flex items-center gap-1 min-w-max">
                    <FilterPill
                      active={statusFilter === "ALL"}
                      onClick={() => {
                        setStatusFilter("ALL");
                        setPage(1);
                      }}
                      label="All"
                      count={sourceList.length}
                    />
                    {STATUS_COLUMNS.map((c) => (
                      <FilterPill
                        key={c.status}
                        active={statusFilter === c.status}
                        onClick={() => {
                          setStatusFilter(c.status);
                          setPage(1);
                        }}
                        label={c.label}
                        dot={c.dotColor}
                        count={
                          sourceList.filter((b) => b.status === c.status).length
                        }
                      />
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2 imd:ml-auto">
                  <div className="relative flex-1 imd:w-56 imd:flex-none">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <input
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setPage(1);
                      }}
                      placeholder="Search by title"
                      className="w-full h-8 pl-8 pr-3 rounded-full border bg-transparent text-sm outline-none focus-visible:ring-1 focus-visible:ring-primary"
                    />
                  </div>
                  <div className="flex items-center rounded-full border p-0.5 shrink-0">
                    {(
                      [
                        ["grid", LayoutGrid, "Grid view"],
                        ["list", List, "List view"],
                      ] as const
                    ).map(([id, Icon, title]) => (
                      <button
                        key={id}
                        title={title}
                        aria-label={title}
                        aria-pressed={layout === id}
                        onClick={() => setLayout(id)}
                        className={`h-7 w-7 rounded-full flex items-center justify-center transition-colors ${
                          layout === id
                            ? "bg-muted text-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {loading ? (
                <Loading text="Loading your bounties…" />
              ) : sourceList.length === 0 ? (
                <Empty
                  text={
                    tab === "created"
                      ? "You haven't posted any bounties yet."
                      : "No contributions yet. Pick up a bounty in the marketplace and it will show up here."
                  }
                />
              ) : visible.length === 0 ? (
                <Empty text="Nothing matches these filters." />
              ) : (
                <>
                  {layout === "grid" ? (
                    <div className="grid grid-cols-1 sam:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 imd:gap-4">
                      {pageItems.map((b) => (
                        <BountyCard
                          key={b.id}
                          bounty={b}
                          showPayout={tab === "contributions"}
                          onOpen={() => openBounty(b)}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="divide-y divide-border/50">
                      {pageItems.map((b) => (
                        <BountyRow
                          key={b.id}
                          bounty={b}
                          showPayout={tab === "contributions"}
                          onOpen={() => openBounty(b)}
                        />
                      ))}
                    </div>
                  )}
                  {totalPages > 1 && (
                    <div className="flex items-center justify-between gap-3 mt-6 pt-4 border-t">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="gap-1 rounded-full"
                        disabled={currentPage <= 1}
                        onClick={() => setPage(currentPage - 1)}
                      >
                        <ChevronLeft className="h-4 w-4" />
                        Previous
                      </Button>
                      <span className="text-sm text-muted-foreground tabular-nums">
                        Page {currentPage} of {totalPages}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="gap-1 rounded-full"
                        disabled={currentPage >= totalPages}
                        onClick={() => setPage(currentPage + 1)}
                      >
                        Next
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {/* ───────── Earnings ───────── */}
          {tab === "earnings" && (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    disabled={yearIdx <= 0}
                    onClick={() => {
                      setYear(years[yearIdx - 1]);
                      setSelectedMonthIdx(null);
                    }}
                    aria-label="Previous year"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="text-lg font-bold tabular-nums w-14 text-center">
                    {year}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    disabled={yearIdx === -1 || yearIdx >= years.length - 1}
                    onClick={() => {
                      setYear(years[yearIdx + 1]);
                      setSelectedMonthIdx(null);
                    }}
                    aria-label="Next year"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <p className="text-xs text-muted-foreground">Year total</p>
                    <p className="text-lg imd:text-xl font-bold tabular-nums">
                      <Zec amount={yearTotal} iconClass="h-4 w-4" />
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    title="Export earnings as CSV"
                    disabled={earned.length === 0}
                    onClick={exportCsv}
                  >
                    <Download className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              {myBountiesLoading ? (
                <Loading text="Loading earnings…" />
              ) : earned.length === 0 ? (
                <Empty text="No paid mainnet bounties yet. Testnet and unpaid work isn't counted here." />
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 lg:gap-8 items-start">
                  {/* Chart + month list */}
                  <div className="lg:col-span-3 space-y-4">
                    <div>
                      <div className="flex items-end gap-1 imd:gap-1.5 h-32 imd:h-44">
                        {monthly.map((m, i) => {
                          const pct = (m.amount / maxMonth) * 100;
                          const selected = selectedMonthIdx === i;
                          const has = m.amount > 0;
                          return (
                            <button
                              key={m.label}
                              disabled={!has}
                              onClick={() =>
                                setSelectedMonthIdx(selected ? null : i)
                              }
                              title={
                                has ? `${fmtZec(m.amount)} ZEC` : undefined
                              }
                              className="group flex-1 h-full flex items-end rounded-sm bg-muted/60 overflow-hidden disabled:cursor-default"
                            >
                              <span
                                className={`w-full rounded-sm transition-all duration-500 ${
                                  selected
                                    ? "bg-emerald-500"
                                    : "bg-emerald-500/50 group-hover:bg-emerald-500/80"
                                }`}
                                style={{ height: `${pct}%` }}
                              />
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex gap-1 imd:gap-1.5 mt-1.5">
                        {monthly.map((m, i) => (
                          <span
                            key={m.label}
                            className={`flex-1 text-center text-[9px] imd:text-[10px] font-medium ${
                              selectedMonthIdx === i
                                ? "text-primary"
                                : "text-muted-foreground"
                            }`}
                          >
                            {m.label}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="divide-y divide-border/50">
                      {monthly.map(
                        (m, i) =>
                          m.amount > 0 && (
                            <button
                              key={m.label}
                              onClick={() =>
                                setSelectedMonthIdx(
                                  selectedMonthIdx === i ? null : i,
                                )
                              }
                              className={`w-full flex items-center justify-between py-3 text-left min-h-[48px] transition-colors ${
                                selectedMonthIdx === i
                                  ? "text-primary"
                                  : "hover:text-primary"
                              }`}
                            >
                              <span className="text-sm">
                                {m.label}
                                <span className="ml-2 text-xs text-muted-foreground">
                                  {m.bounties.length}{" "}
                                  {m.bounties.length === 1
                                    ? "bounty"
                                    : "bounties"}
                                </span>
                              </span>
                              <span className="text-sm font-semibold tabular-nums">
                                <Zec amount={m.amount} />
                              </span>
                            </button>
                          ),
                      )}
                    </div>
                  </div>

                  {/* Drill-down */}
                  <div className="lg:col-span-2 lg:border-l lg:pl-8">
                    {selectedMonthIdx === null ? (
                      <p className="text-sm text-muted-foreground py-6">
                        Select a month to see which bounties made it up.
                      </p>
                    ) : (
                      <>
                        <p className="text-xs text-muted-foreground">
                          {MONTH_LABELS[selectedMonthIdx]} {year}
                        </p>
                        <p className="text-xl font-bold tabular-nums mb-2">
                          <Zec
                            amount={monthly[selectedMonthIdx].amount}
                            iconClass="h-5 w-5"
                          />
                        </p>
                        <div className="divide-y divide-border/50 max-h-80 overflow-y-auto">
                          {monthly[selectedMonthIdx].bounties.map((b) => (
                            <button
                              key={b.id}
                              onClick={() => openBounty(b)}
                              className="group w-full flex items-center gap-3 py-3 text-left min-h-[48px]"
                            >
                              <span className="flex-1 min-w-0">
                                <span className="block text-sm truncate group-hover:text-primary transition-colors">
                                  {b.title}
                                </span>
                                <span className="block text-xs text-muted-foreground">
                                  {fmtDate(earnedDate(b))} ·{" "}
                                  {payoutState(b) === "paid"
                                    ? "Paid"
                                    : "Exported"}
                                </span>
                              </span>
                              <span className="text-sm font-semibold tabular-nums shrink-0">
                                <Zec amount={b.bountyAmount} />
                              </span>
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </ProtectedRoute>
  );
}

/* ───────────────────────── pieces ───────────────────────── */

function Zec({
  amount,
  iconClass = "h-3 w-3",
}: {
  amount: number;
  iconClass?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1 tabular-nums">
      <ZecIcon className={iconClass} />
      {fmtZec(amount)}
    </span>
  );
}

function Stat({
  label,
  value,
  hint,
  strong,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  strong?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={`mt-0.5 truncate tabular-nums font-bold ${
          strong ? "text-xl sam:text-2xl" : "text-lg sam:text-xl"
        }`}
      >
        {value}
      </p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function FilterPill({
  active,
  onClick,
  label,
  count,
  dot,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
  dot?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 px-2.5 sam:px-3 py-1.5 rounded-full border text-xs sam:text-sm whitespace-nowrap transition-all ${
        active
          ? "border-border bg-muted font-medium text-foreground"
          : "border-transparent text-muted-foreground hover:bg-muted/50"
      }`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dot}`} />}
      {label}
      <span className="text-[10px] sam:text-[11px] bg-muted text-muted-foreground rounded-full px-1.5 py-px tabular-nums">
        {count}
      </span>
    </button>
  );
}

function payoutLabel(b: Bounty, showPayout: boolean): string | null {
  if (!showPayout || b.status !== "DONE" || b.chain !== "MAIN") return null;
  const p = payoutState(b);
  return p === "paid"
    ? "Paid"
    : p === "exported"
      ? "Exported for payout"
      : "Awaiting payout";
}

function BountyCard({
  bounty: b,
  showPayout,
  onOpen,
}: {
  bounty: Bounty;
  showPayout: boolean;
  onOpen: () => void;
}) {
  const col = STATUS_COLUMNS.find((c) => c.status === b.status)!;
  const payout = payoutLabel(b, showPayout);
  const date = fmtDate(earnedDate(b));
  const awaiting = payout === "Awaiting payout";

  return (
    <button
      onClick={onOpen}
      className="group flex flex-col justify-between text-left rounded-xl border border-border bg-card p-3.5 sam:p-4 min-h-[132px] transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
    >
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5 min-w-0">
          <span
            className={`h-1.5 w-1.5 rounded-full shrink-0 ${col.dotColor}`}
          />
          <span className="truncate">{col.label}</span>
        </span>
        {b.chain !== "MAIN" && <span className="shrink-0">Testnet</span>}
      </div>

      <p className="mt-2 text-sm font-medium leading-snug line-clamp-3 group-hover:text-primary transition-colors">
        {b.title}
      </p>

      <div className="mt-3 flex items-end justify-between gap-2">
        <span className="text-xs text-muted-foreground truncate">
          {payout ? (
            <span
              className={awaiting ? "text-yellow-600 dark:text-yellow-500" : ""}
            >
              {payout}
            </span>
          ) : (
            date
          )}
        </span>
        <span className="text-base font-bold tabular-nums shrink-0">
          <Zec amount={b.bountyAmount} iconClass="h-3.5 w-3.5" />
        </span>
      </div>
    </button>
  );
}

function BountyRow({
  bounty: b,
  showPayout,
  onOpen,
}: {
  bounty: Bounty;
  showPayout: boolean;
  onOpen: () => void;
}) {
  const col = STATUS_COLUMNS.find((c) => c.status === b.status)!;
  const payout = payoutState(b);

  // Muted metadata line: status · network · payout
  const meta = [
    col.label,
    b.chain !== "MAIN" ? "Testnet" : null,
    showPayout && b.status === "DONE" && b.chain === "MAIN"
      ? payout === "paid"
        ? "Paid"
        : payout === "exported"
          ? "Exported for payout"
          : "Awaiting payout"
      : null,
  ].filter(Boolean);

  return (
    <button
      onClick={onOpen}
      className="group w-full flex items-center gap-3 py-3 sam:py-3.5 text-left"
    >
      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${col.dotColor}`} />
      <span className="flex-1 min-w-0">
        <span className="block text-sm text-foreground truncate group-hover:text-primary transition-colors">
          {b.title}
        </span>
        <span className="block text-xs text-muted-foreground truncate">
          {meta.join(" · ")}
        </span>
      </span>
      <span className="text-xs tabular-nums text-muted-foreground shrink-0">
        <Zec amount={b.bountyAmount} />
      </span>
    </button>
  );
}

function Loading({ text }: { text: string }) {
  return (
    <div className="flex items-center justify-center py-16 gap-3 text-muted-foreground">
      <Loader2 className="h-5 w-5 animate-spin" />
      <span className="text-sm">{text}</span>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="text-center py-16">
      <p className="text-sm text-muted-foreground max-w-sm mx-auto">{text}</p>
    </div>
  );
}
