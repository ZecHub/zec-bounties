"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { AdminNavbar } from "@/workspace/components/layout/admin/navbar";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/workspace/components/ui/card";
import { Badge } from "@/workspace/components/ui/badge";
import { Button } from "@/workspace/components/ui/button";
import {
  BarChart3,
  Users,
  CheckCircle2,
  MoreHorizontal,
  TrendingUp,
  Settings2,
  UserPlus,
  AlertTriangle,
  Upload,
  ExternalLink,
  FileText,
  XCircle,
  Clock,
  Loader2,
  RefreshCw,
  CreditCard,
  Download,
  Plus,
  Eye,
  Pencil,
} from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/workspace/components/ui/table";
import { Avatar, AvatarImage, AvatarFallback } from "@/workspace/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/workspace/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/workspace/components/ui/dialog";
import { Switch } from "@/workspace/components/ui/switch";
import { Label } from "@/workspace/components/ui/label";
import { Checkbox } from "@/workspace/components/ui/checkbox";
import { Textarea } from "@/workspace/components/ui/textarea";
import { AdminBountyModal } from "@/workspace/components/admin-bounty-modal";
import { BountyRepoMark, RepoFilter } from "@/workspace/components/repo-filter";
import { bountyRepo, type RepoId } from "@/workspace/lib/repos";
import { ProtectedRoute } from "@/workspace/components/auth/protected-route";
import { useBounty } from "@/workspace/lib/bounty-context";
import { BountyStatus, WorkSubmission, Bounty } from "@/workspace/lib/types";
import { formatStatus } from "@/workspace/lib/utils";
import { format, startOfWeek } from "date-fns";
import { GlobalSettingsModal } from "@/workspace/components/settings/global-settings-modal";
import { PaymentTxIdsTable } from "@/workspace/components/transactions/payment-tx-table";
import { PaymentRecordsTable } from "@/workspace/components/transactions/payment-records-table";
import { AuthorizePaymentPanel } from "@/workspace/components/payments/authorize-payment-panel";
import { NymSendingBanner } from "@/workspace/components/nym-sending-indicator";
import { useRoleGuard } from "@/workspace/hooks/use-role-guard";
import { EditBountyModal } from "@/workspace/components/admin/edit-bounty-modal";
import { SelectWinnerModal } from "@/workspace/components/admin/select-winner-modal";
import { SubmitOnBehalfModal } from "@/workspace/components/admin/submit-on-behalf-modal";
import { toast } from "sonner";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/workspace/components/ui/tooltip";
import { ExportCompletedModal } from "@/workspace/components/payments/export-completed-modal";
import { displayName } from "@/workspace/lib/displayName";
import { bountyMatchesQuery, parseUserSearchQuery } from "@/workspace/lib/userIdentity";
import { ProfileLink } from "@/workspace/components/profile-link";
import { profileHref } from "@/workspace/lib/profileHref";
import { backendUrl } from "@/workspace/lib/configENV";
import Link from "next/link";
import { parseLinks } from "@/workspace/lib/links";
import { BountyDetailModal } from "@/workspace/components/bounty-detail-modal";
import {
  FilterPanel,
  FilterSection,
  FilterChip,
  FilterSelect,
  FilterSwitch,
} from "@/workspace/components/filter-panel";
import { ZecAmount } from "@/workspace/components/zec-amount";

/* ------------------------------------------------------------------ */
/* Status metadata — single source of truth (kills the repeated ternaries) */
/* ------------------------------------------------------------------ */

const STATUS_DOT: Record<string, string> = {
  TO_DO: "bg-slate-400",
  IN_PROGRESS: "bg-blue-500",
  IN_REVIEW: "bg-yellow-500",
  DONE: "bg-green-500",
  CANCELLED: "bg-red-500",
};

function StatusDot({
  status,
  className = "",
}: {
  status: string;
  className?: string;
}) {
  return (
    <span
      className={`rounded-full flex-shrink-0 ${STATUS_DOT[status] ?? "bg-muted-foreground"} ${className}`}
    />
  );
}

const STATUS_FILTERS: {
  status: BountyStatus | "ALL";
  label: string;
  dotColor?: string;
}[] = [
  { status: "ALL", label: "All" },
  { status: "TO_DO", label: "Todo", dotColor: STATUS_DOT.TO_DO },
  {
    status: "IN_PROGRESS",
    label: "In Progress",
    dotColor: STATUS_DOT.IN_PROGRESS,
  },
  { status: "IN_REVIEW", label: "In Review", dotColor: STATUS_DOT.IN_REVIEW },
  { status: "DONE", label: "Done", dotColor: STATUS_DOT.DONE },
  { status: "CANCELLED", label: "Cancelled", dotColor: STATUS_DOT.CANCELLED },
];

/* ------------------------------------------------------------------ */
/* Small presentational helpers                                        */
/* ------------------------------------------------------------------ */

function StatCard({
  label,
  value,
  icon: Icon,
  hint,
  hintTone = "muted",
  onClick,
  emphasis = false,
}: {
  label: string;
  value: React.ReactNode;
  icon: React.ElementType;
  hint?: React.ReactNode;
  hintTone?: "muted" | "positive";
  onClick?: () => void;
  emphasis?: boolean;
}) {
  const Wrapper: any = onClick ? "button" : "div";
  return (
    <Wrapper
      onClick={onClick}
      className={`group flex w-full flex-col text-left rounded-xl border bg-card/50 p-3 imd:p-4 transition-colors ${
        onClick ? "hover:bg-muted/40 cursor-pointer" : ""
      } ${emphasis ? "border-primary/20" : "border-border"}`}
    >
      <div className="flex w-full items-center justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
        <Icon
          className={`h-4 w-4 ${emphasis ? "text-primary" : "text-muted-foreground"}`}
        />
      </div>
      <div className="mt-3 text-xl font-bold leading-none imd:text-2xl tabular-nums">
        {value}
      </div>
      {hint && (
        <p
          className={`mt-2 text-xs flex items-center gap-1 ${
            hintTone === "positive"
              ? "text-green-500 font-medium"
              : "text-muted-foreground"
          }`}
        >
          {hint}
        </p>
      )}
    </Wrapper>
  );
}

function CountPill({
  count,
  pending,
  icon: Icon,
  onClick,
  emptyLabel = "None",
}: {
  count: number;
  pending: number;
  icon: React.ElementType;
  onClick: () => void;
  emptyLabel?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11px] font-medium transition-colors ${
        pending > 0
          ? "border border-yellow-500/50 bg-yellow-500/10 text-yellow-700 dark:text-yellow-400 hover:bg-yellow-500/20"
          : count > 0
            ? "border border-green-500/50 bg-green-500/10 text-green-700 dark:text-green-400 hover:bg-green-500/20"
            : "border border-dashed text-muted-foreground hover:bg-muted/50"
      }`}
    >
      <Icon className="h-3 w-3" />
      {count > 0
        ? pending > 0
          ? `${count} · ${pending} new`
          : count
        : emptyLabel}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Shared row-actions menu — used by both the desktop table and the    */
/* mobile card list so "view" vs "edit" vs status/manage actions stay  */
/* in exactly one place.                                               */
/* ------------------------------------------------------------------ */

function BountyActionsMenu({
  bounty,
  pendingApps,
  pendingSubs,
  onView,
  onEdit,
  onStatusChange,
  onApprovalChange,
  onViewApplications,
  onViewSubmissions,
  onSubmitOnBehalf,
  onCancel,
  triggerClassName = "h-8 w-8",
}: {
  bounty: Bounty;
  pendingApps: number;
  pendingSubs: number;
  onView: () => void;
  onEdit: () => void;
  onStatusChange: (status: BountyStatus) => void;
  onApprovalChange: (approved: boolean) => void;
  onViewApplications: () => void;
  onViewSubmissions: () => void;
  onSubmitOnBehalf: () => void;
  onCancel: () => void;
  triggerClassName?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={triggerClassName}
          aria-label={`Actions for ${bounty.title}`}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onClick={onView}>
          <Eye className="mr-2 h-4 w-4" />
          View Details
        </DropdownMenuItem>

        <DropdownMenuSeparator />
        <DropdownMenuLabel>Change Status</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => onStatusChange("TO_DO")}>
          <StatusDot status="TO_DO" className="mr-2 h-2 w-2" />
          Set To Do
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onStatusChange("IN_PROGRESS")}>
          <StatusDot status="IN_PROGRESS" className="mr-2 h-2 w-2" />
          Set In Progress
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onStatusChange("IN_REVIEW")}>
          <StatusDot status="IN_REVIEW" className="mr-2 h-2 w-2" />
          Set In Review
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onStatusChange("DONE")}>
          <StatusDot status="DONE" className="mr-2 h-2 w-2" />
          Mark as Done
        </DropdownMenuItem>

        <DropdownMenuSeparator />
        <DropdownMenuLabel>Manage</DropdownMenuLabel>
        <DropdownMenuItem onClick={onViewApplications}>
          <Users className="mr-2 h-4 w-4" />
          View Applications
          {pendingApps > 0 && (
            <span className="ml-auto text-[11px] text-muted-foreground">
              {pendingApps}
            </span>
          )}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onViewSubmissions}>
          <Upload className="mr-2 h-4 w-4" />
          Review Submissions
          {pendingSubs > 0 && (
            <span className="ml-auto text-[11px] text-muted-foreground">
              {pendingSubs}
            </span>
          )}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={onSubmitOnBehalf}
          disabled={
            !bounty.isApproved ||
            !(bounty.assignees?.length || bounty.assignee) ||
            !["TO_DO", "IN_PROGRESS", "IN_REVIEW"].includes(bounty.status)
          }
        >
          <FileText className="mr-2 h-4 w-4" />
          Submit on Behalf
        </DropdownMenuItem>

        <DropdownMenuSeparator />
        <DropdownMenuLabel>Approval</DropdownMenuLabel>
        <DropdownMenuItem
          onClick={() => onApprovalChange(true)}
          disabled={bounty.isApproved}
        >
          <CheckCircle2 className="mr-2 h-4 w-4" />
          Approve Bounty
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => onApprovalChange(false)}
          disabled={!bounty.isApproved}
          className="text-destructive"
        >
          <AlertTriangle className="mr-2 h-4 w-4" />
          Reject Bounty
        </DropdownMenuItem>

        {/* Destructive action isolated at the bottom */}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onCancel} className="text-destructive">
          <XCircle className="mr-2 h-4 w-4" />
          Cancel Bounty
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ------------------------------------------------------------------ */
/* Assignee grouping — collapses identical assignee sets into one       */
/* header row with an open count, sorted alphabetically (unassigned     */
/* last).                                                                */
/* ------------------------------------------------------------------ */

function getAssigneeGroup(bounty: Bounty): { key: string; label: string } {
  if (bounty.assignees && bounty.assignees.length > 0) {
    const ids = bounty.assignees
      .map((a) => a.userId)
      .sort()
      .join(",");
    const label =
      bounty.assignees.length === 1
        ? displayName(bounty.assignees[0].user)
        : bounty.assignees
            .map((a) => displayName(a.user))
            .sort((a, b) =>
              a.localeCompare(b, undefined, { sensitivity: "base" }),
            )
            .join(", ");
    return { key: `ids:${ids}`, label };
  }

  if (bounty.assignee && bounty.assigneeUser) {
    return {
      key: `ids:${bounty.assignee}`,
      label: displayName(bounty.assigneeUser),
    };
  }

  return { key: "unassigned", label: "Unassigned" };
}

/* ------------------------------------------------------------------ */
/* Week grouping — collapses bounties into the ISO-ish (Mon-start) week */
/* they were created in, newest week first. "This Week" / "Last Week"   */
/* get friendly labels; anything older gets a date range.               */
/* ------------------------------------------------------------------ */

function getWeekGroup(bounty: Bounty): {
  key: string;
  label: string;
  start: Date;
} {
  const created = bounty.dateCreated
    ? new Date(bounty.dateCreated)
    : new Date(0);
  const start = startOfWeek(created, { weekStartsOn: 1 });
  const key = start.toISOString();

  const thisWeekStart = startOfWeek(new Date(), { weekStartsOn: 1 });
  const diffWeeks = Math.round(
    (thisWeekStart.getTime() - start.getTime()) / (7 * 24 * 60 * 60 * 1000),
  );

  let label: string;
  if (diffWeeks === 0) {
    label = "This Week";
  } else if (diffWeeks === 1) {
    label = "Last Week";
  } else {
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    const sameYear = start.getFullYear() === end.getFullYear();
    label = sameYear
      ? `${format(start, "MMM d")} – ${format(end, "MMM d, yyyy")}`
      : `${format(start, "MMM d, yyyy")} – ${format(end, "MMM d, yyyy")}`;
  }

  return { key, label, start };
}

type BountyRow = {
  bounty: Bounty;
  appCount: number;
  pendingApps: number;
  submissionCount: number;
  pendingSubs: number;
};

type BountyTableRow =
  | { type: "week"; key: string; label: string; count: number }
  | { type: "group"; key: string; label: string; count: number }
  | ({ type: "bounty" } & BountyRow);

/* ------------------------------------------------------------------ */

export default function AdminDashboard() {
  useRoleGuard("ADMIN");
  const {
    bounties,
    currentUser,
    nonAdminUsers,
    totalBountyAmount,
    bountiesLoading,
    hasMoreBounties,
    loadMoreBounties,
    loadAllBounties,
    updateBountyStatus,
    updateBounty,
    approveBounty,
    getAllApplicationsForBounty,
    acceptApplication,
    rejectApplication,
    fetchBountyApplications,
    fetchWorkSubmissions,
    reviewWorkSubmission,
    rejectOtherSubmissions,
    paymentIDs,
    paymentChain,
    paymentServerUrl,
    fetchTransactionHashes,
    transactionsLoading,
    paymentRecords,
    fetchPaymentRecords,
    allSubmissions,
    fetchAllSubmissions,
    totalActiveCount,
    statusCounts,
    unpaidDoneCount,
    categories,
    fetchBounties,
  } = useBounty();

  const [activeTab, setActiveTab] = useState<"overview" | "payments" | "txids">(
    "overview",
  );
  const [bountyStatusFilter, setBountyStatusFilter] = useState<
    BountyStatus | "ALL"
  >("ALL");
  const [categoryFilter, setCategoryFilter] = useState<string | "ALL">("ALL");
  const [repoFilter, setRepoFilter] = useState<RepoId | "all" | "untagged">(
    "all",
  );

  const [showAdminBountyModal, setShowAdminBountyModal] = useState(false);
  const [selectedBounty, setSelectedBounty] = useState<string | null>(null);
  const [isManagingApplications, setIsManagingApplications] = useState(false);
  const [isManagingSubmissions, setIsManagingSubmissions] = useState(false);
  const [workSubmissions, setWorkSubmissions] = useState<WorkSubmission[]>([]);
  const [submissionsLoading, setSubmissionsLoading] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [showGlobalSettings, setShowGlobalSettings] = useState(false);

  // Read-only detail view — kept for the "View Details" menu action, but
  // no longer the default click target for a bounty's title/row.
  const [editingBounty, setEditingBounty] = useState<Bounty | null>(null);
  const [viewingBounty, setViewingBounty] = useState<Bounty | null>(null);
  const [assigneeSectionBounty, setAssigneeSectionBounty] =
    useState<Bounty | null>(null);
  const [winnerBounty, setWinnerBounty] = useState<Bounty | null>(null);
  const [proxyBounty, setProxyBounty] = useState<Bounty | null>(null);
  const [editingProxySub, setEditingProxySub] = useState<WorkSubmission | null>(
    null,
  );
  const [chainFilter, setChainFilter] = useState<"MAIN" | "TEST">("MAIN");
  const [showCancelledBounties, setShowCancelledBounties] = useState(false);
  const [suggestionOnly, setSuggestionOnly] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [txSubTab, setTxSubTab] = useState<"payouts" | "wallet">("wallet");
  const [loadingAll, setLoadingAll] = useState(false);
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
  const [groupByAssignee, setGroupByAssignee] = useState(false);
  const [groupByWeek, setGroupByWeek] = useState(true);

  // User search stays on the admin list. Server does the involvement filter;
  // we load every page and skip the client-side re-filter so cancelled and
  // partial matches are not dropped.
  useEffect(() => {
    if (!fetchBounties) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      await fetchBounties(
        true,
        serverUser ? { user: serverUser } : { user: "" },
      );
      if (cancelled || !serverUser) return;
      await loadAllBounties();
    }, serverUser ? 250 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverUser]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setPeople([]);
      return;
    }
    const timer = setTimeout(async () => {
      setPeopleLoading(true);
      try {
        const token =
          typeof window !== "undefined"
            ? localStorage.getItem("authToken")
            : null;
        const cleaned = q.replace(/^@/, "").replace(/^user:/i, "");
        const res = await fetch(
          `${backendUrl}/api/users/search?q=${encodeURIComponent(cleaned)}`,
          { headers: token ? { Authorization: `Bearer ${token}` } : {} },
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
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const PROXY_EDIT_WINDOW_MS = 15 * 60 * 1000;

  const canEditProxySubmission = (s: WorkSubmission) =>
    !!currentUser &&
    s.filedBy === currentUser.id &&
    (s.status === "needs_revision" ||
      (s.status === "pending" &&
        Date.now() - new Date(s.submittedAt).getTime() <=
          PROXY_EDIT_WINDOW_MS));

  // Filtered bounties for the table
  const chainFilteredBounties = useMemo(
    () =>
      bounties.filter(
        (b) =>
          b.chain === chainFilter &&
          (!b.teamId || b.suggestionReviewStatus === "PENDING"),
      ),
    [bounties, chainFilter],
  );

  const filteredBounties = useMemo(() => {
    let result =
      bountyStatusFilter === "ALL"
        ? chainFilteredBounties
        : chainFilteredBounties.filter((b) => b.status === bountyStatusFilter);

    // User search already filtered by involvement server-side. Keep cancelled
    // and skip the title/description re-filter so the admin table matches the
    // full involvement set.
    if (bountyStatusFilter === "ALL" && !showCancelledBounties && !serverUser) {
      result = result.filter((b) => b.status !== "CANCELLED");
    }

    if (categoryFilter !== "ALL") {
      result = result.filter((b) => b.categoryId === categoryFilter);
    }

    if (searchQuery.trim() && !serverUser) {
      result = result.filter((b) => bountyMatchesQuery(b, searchQuery));
    }

    if (repoFilter !== "all") {
      result = result.filter((b) =>
        repoFilter === "untagged"
          ? bountyRepo(b) == null
          : bountyRepo(b) === repoFilter,
      );
    }

    if (suggestionOnly) {
      result = result.filter((b) => b.suggestionReviewStatus === "PENDING");
    }

    return result;
  }, [
    chainFilteredBounties,
    bountyStatusFilter,
    showCancelledBounties,
    categoryFilter,
    searchQuery,
    repoFilter,
    suggestionOnly,
  ]);

  const repoCounts = useMemo(() => {
    let result =
      bountyStatusFilter === "ALL"
        ? chainFilteredBounties
        : chainFilteredBounties.filter((b) => b.status === bountyStatusFilter);
    if (bountyStatusFilter === "ALL" && !showCancelledBounties && !serverUser) {
      result = result.filter((b) => b.status !== "CANCELLED");
    }
    if (categoryFilter !== "ALL") {
      result = result.filter((b) => b.categoryId === categoryFilter);
    }
    if (searchQuery.trim() && !serverUser) {
      result = result.filter((b) => bountyMatchesQuery(b, searchQuery));
    }
    const counts = {
      namada: 0,
      zechub: 0,
      "zechub-wiki": 0,
      "zec-bounties": 0,
      untagged: 0,
    };
    for (const bounty of result) {
      const repo = bountyRepo(bounty);
      if (repo) counts[repo] += 1;
      else counts.untagged += 1;
    }
    return counts;
  }, [
    chainFilteredBounties,
    bountyStatusFilter,
    showCancelledBounties,
    categoryFilter,
    searchQuery,
  ]);

  // Precompute per-bounty application/submission counts once, so the
  // desktop table and the mobile card list can share the exact same data
  // instead of re-deriving it in two places.
  const bountyRows = useMemo(
    () =>
      filteredBounties.map((bounty) => {
        const applications = getAllApplicationsForBounty(bounty.id);
        const appCount = applications?.length || 0;
        const pendingApps =
          applications?.filter((a) => a.status === "pending").length || 0;

        const submissions = allSubmissions.filter(
          (s) => s.bountyId === bounty.id,
        );
        const submissionCount = submissions.length;
        const pendingSubs = submissions.filter(
          (s) => s.status === "pending",
        ).length;

        return { bounty, appCount, pendingApps, submissionCount, pendingSubs };
      }),
    [filteredBounties, getAllApplicationsForBounty, allSubmissions],
  );

  // Desktop-only grouping: collapses bounties under week headers (by
  // creation date, newest first) and/or assignee headers with an open
  // count. When both are on, weeks are the outer grouping and assignees
  // are nested inside each week. Mobile cards stay flat regardless.
  const bountyTableRows = useMemo<BountyTableRow[]>(() => {
    if (!groupByWeek && !groupByAssignee) {
      return bountyRows.map((row) => ({ type: "bounty" as const, ...row }));
    }

    const assigneeCompare = (a: BountyRow, b: BountyRow) => {
      const ga = getAssigneeGroup(a.bounty);
      const gb = getAssigneeGroup(b.bounty);
      if (ga.key === "unassigned" && gb.key !== "unassigned") return 1;
      if (gb.key === "unassigned" && ga.key !== "unassigned") return -1;
      const byName = ga.label.localeCompare(gb.label, undefined, {
        sensitivity: "base",
      });
      if (byName !== 0) return byName;
      return a.bounty.title.localeCompare(b.bounty.title, undefined, {
        sensitivity: "base",
      });
    };

    if (groupByWeek) {
      const weekBuckets = new Map<
        string,
        { label: string; rows: BountyRow[] }
      >();

      for (const row of bountyRows) {
        const week = getWeekGroup(row.bounty);
        if (!weekBuckets.has(week.key)) {
          weekBuckets.set(week.key, { label: week.label, rows: [] });
        }
        weekBuckets.get(week.key)!.rows.push(row);
      }

      const rows: BountyTableRow[] = [];

      for (const [weekKey, bucket] of weekBuckets) {
        rows.push({
          type: "week",
          key: weekKey,
          label: bucket.label,
          count: bucket.rows.length,
        });

        if (groupByAssignee) {
          const assigneeBuckets = new Map<
            string,
            { label: string; rows: BountyRow[] }
          >();
          for (const row of bucket.rows) {
            const group = getAssigneeGroup(row.bounty);
            if (!assigneeBuckets.has(group.key)) {
              assigneeBuckets.set(group.key, { label: group.label, rows: [] });
            }
            assigneeBuckets.get(group.key)!.rows.push(row);
          }

          for (const [assigneeKey, aBucket] of assigneeBuckets) {
            rows.push({
              type: "group",
              key: `${weekKey}::${assigneeKey}`,
              label: aBucket.label,
              count: aBucket.rows.length,
            });
            for (const row of aBucket.rows) {
              rows.push({ type: "bounty", ...row });
            }
          }
        } else {
          for (const row of bucket.rows) {
            rows.push({ type: "bounty", ...row });
          }
        }
      }

      return rows;
    }

    // Assignee-only grouping (no week grouping).
    const sorted = [...bountyRows].sort(assigneeCompare);

    const counts = new Map<string, number>();
    for (const row of sorted) {
      const key = getAssigneeGroup(row.bounty).key;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    const rows: BountyTableRow[] = [];
    let lastKey: string | null = null;
    for (const row of sorted) {
      const group = getAssigneeGroup(row.bounty);
      if (group.key !== lastKey) {
        rows.push({
          type: "group",
          key: group.key,
          label: group.label,
          count: counts.get(group.key) ?? 0,
        });
        lastKey = group.key;
      }
      rows.push({ type: "bounty", ...row });
    }
    return rows;
  }, [bountyRows, groupByAssignee, groupByWeek]);

  const groupIndentClass = groupByWeek ? "pl-8 sm:pl-10" : "pl-4 sm:pl-6";

  const pendingSuggestionCount = chainFilteredBounties.filter(
    (b) => b.suggestionReviewStatus === "PENDING",
  ).length;

  const activeFilterCount =
    (bountyStatusFilter !== "ALL" ? 1 : 0) +
    (categoryFilter !== "ALL" ? 1 : 0) +
    (repoFilter !== "all" ? 1 : 0) +
    (showCancelledBounties ? 1 : 0) +
    (suggestionOnly ? 1 : 0);

  const statusCountFor = (status: BountyStatus | "ALL") =>
    status === "ALL"
      ? chainFilteredBounties.length
      : chainFilteredBounties.filter((b) => b.status === status).length;

  const resetFilters = () => {
    setBountyStatusFilter("ALL");
    setCategoryFilter("ALL");
    setRepoFilter("all");
    setShowCancelledBounties(false);
    setSuggestionOnly(false);
  };

  const handleShowAll = async () => {
    if (!hasMoreBounties || loadingAll) return;
    setLoadingAll(true);
    try {
      await loadAllBounties();
    } finally {
      setLoadingAll(false);
    }
  };

  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);

  // An empty table only means "no bounties" once every page has been checked.
  const stillLoadingBounties = bountiesLoading || hasMoreBounties;

  useEffect(() => {
    if (!hasMoreBounties) return;

    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !bountiesLoading) {
          loadMoreBounties();
        }
      },
      { rootMargin: "600px" },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreBounties, bountiesLoading, loadMoreBounties]);

  const handleStatusChange = async (
    bountyId: string,
    newStatus: BountyStatus,
  ) => {
    if (newStatus !== "DONE") {
      updateBountyStatus(bountyId, newStatus);
      return;
    }

    const bounty = bounties.find((b) => b.id === bountyId);
    if (!bounty) return;

    const assigneeCount = bounty.assignees?.length ?? 0;

    if (assigneeCount === 0) {
      const createdByUser = bounty.createdByUser;
      const hasLegacyAssignee = !!bounty.assigneeUser;
      const createdByHunter = createdByUser?.role === "HUNTER";

      if (hasLegacyAssignee && createdByHunter) {
        try {
          await updateBountyStatus(bountyId, "DONE");
        } catch (err) {
          console.error(err);
        }
        return;
      }

      toast.error("Cannot mark as done", {
        description:
          "This bounty has no assignees. Assign at least one person before marking it done.",
      });
      return;
    }

    if (assigneeCount === 1) {
      try {
        await updateBountyStatus(bountyId, "DONE");
      } catch (err) {
        console.error(err);
      }
    } else {
      setWinnerBounty(bounty);
    }
  };

  const handleWinnerConfirm = async (bountyId: string, winnerId: string) => {
    await updateBountyStatus(bountyId, "DONE", winnerId);
    try {
      await updateBounty(bountyId, { userIds: [winnerId] } as any);
    } catch (err) {
      console.error("Failed to trim assignees to winner:", err);
    }
    setWinnerBounty(null);
  };

  const handleApprovalChange = async (bountyId: string, approved: boolean) => {
    setIsUpdating(true);
    try {
      approveBounty(bountyId, approved);
    } finally {
      setIsUpdating(false);
    }
  };

  const handleRejectOthers = async (submissionId: string) => {
    setIsUpdating(true);
    try {
      await rejectOtherSubmissions(submissionId);
      await Promise.all([loadWorkSubmissions(), fetchAllSubmissions()]);
    } catch (error) {
      console.error("Failed to reject other submissions:", error);
      toast.error("Failed to reject other submissions");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleApplicationAction = async (
    applicationId: string,
    action: "accept" | "reject",
  ) => {
    setIsUpdating(true);
    try {
      if (action === "accept") {
        await acceptApplication(applicationId);
      } else {
        await rejectApplication(applicationId);
      }
    } finally {
      setIsUpdating(false);
    }
  };

  const proxyCandidates = proxyBounty
    ? proxyBounty.assignees?.length
      ? proxyBounty.assignees.map((a) => ({ id: a.userId, user: a.user }))
      : proxyBounty.assignee && proxyBounty.assigneeUser
        ? [{ id: proxyBounty.assignee, user: proxyBounty.assigneeUser }]
        : []
    : [];

  const handleSubmissionReview = async (
    submissionId: string,
    action: "approved" | "rejected" | "needs_revision",
    reviewNotes?: string,
  ) => {
    setIsUpdating(true);
    try {
      await reviewWorkSubmission(submissionId, { status: action, reviewNotes });
      await Promise.all([loadWorkSubmissions(), fetchAllSubmissions()]);
    } catch (error) {
      console.error("Failed to review submission:", error);
    } finally {
      setIsUpdating(false);
    }
  };

  const loadWorkSubmissions = async () => {
    if (!selectedBounty) return;
    setSubmissionsLoading(true);
    try {
      const submissions = await fetchWorkSubmissions(selectedBounty);
      setWorkSubmissions(submissions);
    } catch (error) {
      console.error("Failed to load work submissions:", error);
      setWorkSubmissions([]);
    } finally {
      setSubmissionsLoading(false);
    }
  };

  useEffect(() => {
    if (isManagingSubmissions && selectedBounty) {
      loadWorkSubmissions();
    }
  }, [isManagingSubmissions, selectedBounty]);

  const handleFetchTransactionHashes = async () => {
    await Promise.all([fetchTransactionHashes(), fetchPaymentRecords()]);
  };

  // The tab used to sit empty until someone clicked Refresh, which made it
  // useless for verifying a payout you just sent.
  useEffect(() => {
    if (activeTab === "txids") {
      fetchPaymentRecords();
      fetchTransactionHashes();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const totalRewards = totalBountyAmount;
  const activeBountiesAmount = totalActiveCount;
  const totalHunters = nonAdminUsers.filter(
    (u) => u.role === "HUNTER" && !!u.UA_address?.trim(),
  ).length;
  const completedBounties = bounties.filter(
    (b) => b.status === "DONE" && !b.isPaid,
  );

  const pendingReviewCount = allSubmissions.filter(
    (s) => s.status === "pending",
  ).length;

  const tabs = [
    {
      id: "overview",
      label: "Overview",
      icon: BarChart3,
      badge: null as number | null,
    },
    {
      id: "payments",
      label: "Payments Due",
      icon: CreditCard,
      badge: unpaidDoneCount > 0 ? unpaidDoneCount : null,
    },
    {
      id: "txids",
      label: "Transactions",
      icon: RefreshCw,
      badge: null as number | null,
    },
  ];

  return (
    <ProtectedRoute>
      <main className="min-h-screen bg-background">
        <AdminNavbar
          isAdmin={true}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />

        {searchQuery.trim().length >= 2 && (
          <div className="imd:container mx-auto max-w-7xl px-4 pt-4">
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
                  No profiles for “{searchQuery.trim()}”. Matching bounties stay
                  in the table below.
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
          </div>
        )}

        {/* ---------------------------------------------------------- */}
        {/* Sticky command bar: identity + environment + primary action */}
        {/* ---------------------------------------------------------- */}
        <div className="border-b border-border imd:sticky imd:top-0 imd:z-30 bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/60">
          <div className="imd:container mx-auto max-w-7xl px-4 pt-2 imd:pt-8">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-1 imd:mb-12 py-3">
              <div className="min-w-0">
                <h1 className="text-2xl imd:text-3xl font-extrabold">
                  Admin Console
                </h1>
                <p className="text-sm text-muted-foreground">
                  Platform-wide overview and management
                </p>
              </div>

              <div className="order-last flex basis-full justify-center max-imd:empty:hidden imd:order-none imd:flex-1 imd:basis-0 imd:px-4">
                <NymSendingBanner />
              </div>

              <div className="flex w-full items-center gap-2 imd:w-auto">
                {/* Environment switch reads as a setting, not a CTA */}
                <div className="flex items-center gap-2 rounded-full border bg-muted/40 px-3 py-1.5">
                  <span
                    className={`text-xs font-medium transition-colors ${
                      chainFilter === "TEST"
                        ? "text-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    Test
                  </span>
                  <Switch
                    checked={chainFilter === "MAIN"}
                    onCheckedChange={(checked) =>
                      setChainFilter(checked ? "MAIN" : "TEST")
                    }
                  />
                  <span
                    className={`text-xs font-medium transition-colors ${
                      chainFilter === "MAIN"
                        ? "text-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    Main
                  </span>
                </div>

                {/* Settings demoted to an icon button, CTA stays last */}
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-9 w-9 bg-transparent"
                        onClick={() => setShowGlobalSettings(true)}
                        aria-label="Global settings"
                      >
                        <Settings2 className="h-4 w-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Global settings</TooltipContent>
                  </Tooltip>
                </TooltipProvider>

                <Button
                  onClick={() => setShowAdminBountyModal(true)}
                  className="ml-auto h-9 gap-2 imd:ml-0"
                  aria-label="New bounty"
                >
                  <Plus className="h-4 w-4" />
                  <span className="hidden sam:inline">New Bounty</span>
                </Button>
              </div>
            </div>

            {/* Tabs sit inside the same bar so they scroll with context */}
            <div
              className="-mb-px flex items-center gap-1 overflow-x-auto"
              style={{
                scrollbarWidth: "none",
                msOverflowStyle: "none",
              }}
            >
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id as typeof activeTab)}
                    className={`relative flex flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap border-b-2 px-1.5 py-2.5 text-sm font-medium transition-colors imd:flex-none imd:gap-2 imd:px-3 ${
                      active
                        ? "border-primary text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Icon className="hidden h-4 w-4 imd:block" />
                    {tab.label}
                    {tab.badge ? (
                      <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">
                        {tab.badge}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="imd:container mx-auto max-w-7xl px-4 py-6">
          {activeTab === "overview" && (
            <>
              {/* -------------------- KPI row -------------------- */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard
                  label="Total Rewards"
                  value={
                    <ZecAmount amount={totalRewards} className="h-5 w-5" />
                  }
                  icon={BarChart3}
                  hintTone="positive"
                  hint={
                    <>
                      <TrendingUp className="h-3 w-3" /> +12.5% from last month
                    </>
                  }
                />
                <StatCard
                  label="Active Bounties"
                  value={activeBountiesAmount}
                  icon={Clock}
                  hint={`${statusCounts?.TO_DO ?? 0} pending approval`}
                  onClick={() => setBountyStatusFilter("IN_PROGRESS")}
                />
                <StatCard
                  label="Total Hunters"
                  value={totalHunters}
                  icon={Users}
                  hintTone="positive"
                  hint={
                    <>
                      <TrendingUp className="h-3 w-3" /> +8 this week
                    </>
                  }
                />
                <StatCard
                  label="Needs Action"
                  value={pendingReviewCount + unpaidDoneCount}
                  icon={AlertTriangle}
                  emphasis
                  hint={`${pendingReviewCount} to review · ${unpaidDoneCount} to pay`}
                  onClick={() => setActiveTab("payments")}
                />
              </div>

              {/* ---------------- Bounties workspace ---------------- */}
              <Card className="mt-4 overflow-hidden border-muted bg-card/50 gap-0 py-0 imd:mt-6 imd:py-6">
                <CardHeader className="gap-4 border-b p-4 [.border-b]:pb-4 imd:p-5 imd:[.border-b]:pb-6">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <CardTitle className="text-base">Bounties</CardTitle>
                      <CardDescription>
                        {filteredBounties.length} of{" "}
                        {chainFilteredBounties.length} on{" "}
                        {chainFilter === "MAIN" ? "mainnet" : "testnet"}
                      </CardDescription>
                    </div>

                    <div className="flex items-center gap-2">
                      <FilterPanel
                        activeCount={activeFilterCount}
                        onClear={resetFilters}
                        applyLabel={`Show ${filteredBounties.length} bounties`}
                      >
                        <FilterSection label="Status">
                          <div className="flex flex-wrap gap-2">
                            {STATUS_FILTERS.map((f) => (
                              <FilterChip
                                key={f.status}
                                active={bountyStatusFilter === f.status}
                                onClick={() => setBountyStatusFilter(f.status)}
                                dotClassName={f.dotColor}
                                count={statusCountFor(f.status)}
                              >
                                {f.label}
                              </FilterChip>
                            ))}
                          </div>
                        </FilterSection>

                        <FilterSelect
                          label="Category"
                          value={categoryFilter === "ALL" ? "" : categoryFilter}
                          options={[
                            { value: "", label: "All Categories" },
                            ...categories.map((c) => ({
                              value: c.name,
                              label: c.name,
                            })),
                          ]}
                          onChange={(v) =>
                            setCategoryFilter(v === "" ? "ALL" : v)
                          }
                        />

                        <FilterSection label="Repository">
                          <RepoFilter
                            value={repoFilter}
                            onChange={setRepoFilter}
                            counts={repoCounts}
                          />
                        </FilterSection>

                        <div className="space-y-2">
                          <FilterSwitch
                            id="show-cancelled"
                            label="Show cancelled"
                            checked={showCancelledBounties}
                            onCheckedChange={setShowCancelledBounties}
                          />
                          {(pendingSuggestionCount > 0 || suggestionOnly) && (
                            <FilterSwitch
                              id="suggestion-only"
                              label="Suggestion review only"
                              hint={`${pendingSuggestionCount} pending`}
                              checked={suggestionOnly}
                              onCheckedChange={setSuggestionOnly}
                            />
                          )}
                        </div>
                      </FilterPanel>
                    </div>
                  </div>
                  {hasMoreBounties && (
                    <div className="pt-2 flex justify-end">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleShowAll}
                        disabled={loadingAll || bountiesLoading}
                        className="gap-2"
                      >
                        {(loadingAll || bountiesLoading) && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        Show all bounties
                      </Button>
                    </div>
                  )}
                </CardHeader>

                <CardContent className="p-0">
                  {/* ============================================== */}
                  {/* Mobile: stacked cards (below sm)                */}
                  {/* ============================================== */}
                  <div className="sm:hidden divide-y divide-border">
                    {bountyRows.length === 0 && stillLoadingBounties ? (
                      <div
                        role="status"
                        className="flex items-center justify-center gap-2 px-4 py-16 text-sm text-muted-foreground"
                      >
                        <Loader2 className="h-5 w-5 animate-spin" />
                        Loading bounties…
                      </div>
                    ) : bountyRows.length === 0 ? (
                      <div className="flex flex-col items-center px-4 py-16 text-center">
                        <FileText className="mb-3 h-9 w-9 text-muted-foreground/40" />
                        <p className="text-sm text-muted-foreground">
                          No bounties match these filters.
                        </p>
                        <div className="mt-4 flex gap-2">
                          {activeFilterCount > 0 && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={resetFilters}
                            >
                              Clear filters
                            </Button>
                          )}
                          <Button
                            size="sm"
                            className="gap-2"
                            onClick={() => setShowAdminBountyModal(true)}
                          >
                            <Plus className="h-3.5 w-3.5" /> New Bounty
                          </Button>
                        </div>
                      </div>
                    ) : (
                      bountyRows.map(
                        ({
                          bounty,
                          appCount,
                          pendingApps,
                          submissionCount,
                          pendingSubs,
                        }) => (
                          <div key={bounty.id} className="px-4 py-3">
                            <div className="flex items-start justify-between gap-2">
                              <button
                                className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                                onClick={() => setEditingBounty(bounty)}
                              >
                                <Avatar className="mt-0.5 h-8 w-8 flex-shrink-0 border">
                                  <AvatarImage
                                    src={
                                      bounty.createdByUser?.avatar ||
                                      "/placeholder-user.jpg"
                                    }
                                  />
                                  <AvatarFallback>
                                    {displayName(bounty.createdByUser)[0]}
                                  </AvatarFallback>
                                </Avatar>
                                <div className="min-w-0 flex-1">
                                  <p className="line-clamp-2 break-words text-sm font-medium leading-snug">
                                    {bounty.title}
                                  </p>
                                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                                    <BountyRepoMark bounty={bounty} />
                                    <span className="flex items-center gap-1">
                                      <StatusDot
                                        status={bounty.status}
                                        className="h-1.5 w-1.5"
                                      />
                                      <span className="text-[11px] text-muted-foreground">
                                        {formatStatus(bounty.status)}
                                      </span>
                                    </span>
                                    <Badge
                                      variant="outline"
                                      className="text-[9px] font-bold uppercase tracking-tight"
                                    >
                                      {bounty.categoryId}
                                    </Badge>
                                    <span className="font-mono text-[11px] text-muted-foreground">
                                      <ZecAmount
                                        amount={bounty.bountyAmount}
                                        className="h-3 w-3"
                                      />
                                    </span>
                                  </div>
                                  {(pendingApps > 0 || pendingSubs > 0) && (
                                    <p className="mt-1 text-[11px] font-medium text-yellow-700 dark:text-yellow-400">
                                      {pendingApps + pendingSubs} pending action
                                      {pendingApps + pendingSubs !== 1
                                        ? "s"
                                        : ""}
                                    </p>
                                  )}
                                </div>
                              </button>

                              <BountyActionsMenu
                                bounty={bounty}
                                pendingApps={pendingApps}
                                pendingSubs={pendingSubs}
                                onView={() => setViewingBounty(bounty)}
                                onEdit={() => setEditingBounty(bounty)}
                                onStatusChange={(status) =>
                                  handleStatusChange(bounty.id, status)
                                }
                                onApprovalChange={(approved) =>
                                  handleApprovalChange(bounty.id, approved)
                                }
                                onViewApplications={() => {
                                  setSelectedBounty(bounty.id);
                                  setIsManagingApplications(true);
                                  fetchBountyApplications(bounty.id);
                                }}
                                onViewSubmissions={() => {
                                  setSelectedBounty(bounty.id);
                                  setIsManagingSubmissions(true);
                                }}
                                onSubmitOnBehalf={() => setProxyBounty(bounty)}
                                onCancel={() =>
                                  handleStatusChange(bounty.id, "CANCELLED")
                                }
                              />
                            </div>

                            <div className="mt-2.5 flex items-center gap-1.5 pl-[42px]">
                              {bounty.assignees &&
                              bounty.assignees.length > 0 ? (
                                <button
                                  className="flex min-w-0 items-center gap-1.5"
                                  onClick={() =>
                                    setAssigneeSectionBounty(bounty)
                                  }
                                >
                                  <div className="flex items-center">
                                    {bounty.assignees
                                      .slice(0, 3)
                                      .map((a, i) => (
                                        <Avatar
                                          key={a.userId}
                                          className="h-5 w-5 border-2 border-background"
                                          style={{
                                            marginLeft: i === 0 ? 0 : "-6px",
                                            zIndex: 3 - i,
                                          }}
                                        >
                                          <AvatarImage
                                            src={
                                              a.user?.avatar ||
                                              "/placeholder-user.jpg"
                                            }
                                          />
                                          <AvatarFallback className="text-[8px]">
                                            {displayName(a.user)[0]}
                                          </AvatarFallback>
                                        </Avatar>
                                      ))}
                                  </div>
                                  <span className="truncate text-[11px] font-medium text-muted-foreground">
                                    {bounty.assignees.length === 1
                                      ? displayName(bounty.assignees[0].user)
                                      : `${bounty.assignees.length} assignees`}
                                  </span>
                                </button>
                              ) : (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 gap-1 border border-dashed px-2 text-[10px]"
                                  onClick={() =>
                                    setAssigneeSectionBounty(bounty)
                                  }
                                >
                                  <UserPlus className="h-3 w-3" /> Assign
                                </Button>
                              )}

                              <span className="text-muted-foreground/40">
                                ·
                              </span>

                              <CountPill
                                count={appCount}
                                pending={pendingApps}
                                icon={Users}
                                onClick={() => {
                                  setSelectedBounty(bounty.id);
                                  setIsManagingApplications(true);
                                  fetchBountyApplications(bounty.id);
                                }}
                              />
                              <CountPill
                                count={submissionCount}
                                pending={pendingSubs}
                                icon={Upload}
                                onClick={() => {
                                  setSelectedBounty(bounty.id);
                                  setIsManagingSubmissions(true);
                                }}
                              />
                            </div>
                          </div>
                        ),
                      )
                    )}
                  </div>

                  {/* ============================================== */}
                  {/* Desktop: table (sm and up)                      */}
                  {/* ============================================== */}
                  <div className="hidden sm:block">
                    <Table>
                      <TableHeader className="sticky top-[0px] z-10 bg-muted/50 backdrop-blur">
                        <TableRow>
                          <TableHead className="py-3 pl-4 sm:pl-6">
                            <TooltipProvider>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <label className="inline-flex cursor-pointer select-none items-center gap-2">
                                    <Checkbox
                                      checked={groupByWeek}
                                      onCheckedChange={(value) =>
                                        setGroupByWeek(value === true)
                                      }
                                      aria-label="Group by week"
                                    />
                                    Bounty
                                  </label>
                                </TooltipTrigger>
                                <TooltipContent>
                                  Group bounties by the week they were created
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          </TableHead>
                          <TableHead className="hidden sm:table-cell">
                            Status
                          </TableHead>
                          <TableHead className="hidden md:table-cell">
                            Category
                          </TableHead>
                          <TableHead className="hidden lg:table-cell">
                            <TooltipProvider>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <label className="inline-flex cursor-pointer select-none items-center gap-2">
                                    <Checkbox
                                      checked={groupByAssignee}
                                      onCheckedChange={(value) =>
                                        setGroupByAssignee(value === true)
                                      }
                                      aria-label="Group by assignee"
                                    />
                                    Assignee
                                  </label>
                                </TooltipTrigger>
                                <TooltipContent>
                                  Group identical assignees and show open counts
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          </TableHead>
                          <TableHead className="hidden lg:table-cell">
                            Activity
                          </TableHead>
                          <TableHead className="hidden sm:table-cell text-right">
                            Reward
                          </TableHead>
                          <TableHead className="w-12 pr-4 text-right sm:pr-6">
                            <span className="sr-only">Actions</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {bountyRows.length === 0 && stillLoadingBounties ? (
                          <TableRow>
                            <TableCell colSpan={7} className="py-16">
                              <div
                                role="status"
                                className="flex items-center justify-center gap-2 text-sm text-muted-foreground"
                              >
                                <Loader2 className="h-5 w-5 animate-spin" />
                                Loading bounties…
                              </div>
                            </TableCell>
                          </TableRow>
                        ) : bountyRows.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={7} className="py-16">
                              <div className="flex flex-col items-center text-center">
                                <FileText className="mb-3 h-9 w-9 text-muted-foreground/40" />
                                <p className="text-sm text-muted-foreground">
                                  No bounties match these filters.
                                </p>
                                <div className="mt-4 flex gap-2">
                                  {activeFilterCount > 0 && (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={resetFilters}
                                    >
                                      Clear filters
                                    </Button>
                                  )}
                                  <Button
                                    size="sm"
                                    className="gap-2"
                                    onClick={() =>
                                      setShowAdminBountyModal(true)
                                    }
                                  >
                                    <Plus className="h-3.5 w-3.5" /> New Bounty
                                  </Button>
                                </div>
                              </div>
                            </TableCell>
                          </TableRow>
                        ) : (
                          bountyTableRows.map((row) => {
                            if (row.type === "week") {
                              return (
                                <TableRow
                                  key={`week-${row.key}`}
                                  className="hover:bg-transparent"
                                >
                                  <TableCell
                                    colSpan={7}
                                    className="bg-muted/60 py-2 pl-4 text-xs font-semibold text-foreground sm:pl-6"
                                  >
                                    {row.label}
                                    <span className="ml-2 tabular-nums font-normal text-muted-foreground opacity-70">
                                      {row.count}{" "}
                                      {row.count === 1 ? "bounty" : "bounties"}
                                    </span>
                                  </TableCell>
                                </TableRow>
                              );
                            }

                            if (row.type === "group") {
                              return (
                                <TableRow
                                  key={`group-${row.key}`}
                                  className="hover:bg-transparent"
                                >
                                  <TableCell
                                    colSpan={7}
                                    className={`bg-muted/40 py-1.5 text-xs font-medium text-muted-foreground ${groupIndentClass}`}
                                  >
                                    <span className="text-foreground">
                                      {row.label}
                                    </span>
                                    <span className="ml-2 tabular-nums opacity-70">
                                      {row.count} open
                                    </span>
                                  </TableCell>
                                </TableRow>
                              );
                            }

                            const {
                              bounty,
                              appCount,
                              pendingApps,
                              submissionCount,
                              pendingSubs,
                            } = row;

                            return (
                              <TableRow
                                key={bounty.id}
                                className="transition-colors hover:bg-muted/30"
                              >
                                {/* Title + creator + mobile meta */}
                                <TableCell className="max-w-[180px] py-3 pl-4 font-medium sm:max-w-[240px] sm:pl-6 imd:max-w-[400px]">
                                  <div className="flex items-center gap-3 min-w-0">
                                    <ProfileLink
                                      user={bounty.createdByUser}
                                      className="inline-flex"
                                    >
                                      <TooltipProvider>
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <Avatar className="h-7 w-7 flex-shrink-0 border">
                                              <AvatarImage
                                                src={
                                                  bounty.createdByUser
                                                    ?.avatar ||
                                                  "/placeholder-user.jpg"
                                                }
                                              />
                                              <AvatarFallback>
                                                {
                                                  displayName(
                                                    bounty.createdByUser,
                                                  )[0]
                                                }
                                              </AvatarFallback>
                                            </Avatar>
                                          </TooltipTrigger>
                                          <TooltipContent>
                                            Created by{" "}
                                            {displayName(bounty.createdByUser)}
                                          </TooltipContent>
                                        </Tooltip>
                                      </TooltipProvider>
                                    </ProfileLink>
                                    <div className="min-w-0 flex-1">
                                      {/* Clicking the title opens the edit
                                          form directly. */}
                                      <button
                                        className="block w-full truncate text-left text-sm font-medium transition-colors hover:text-primary hover:underline"
                                        onClick={() => setEditingBounty(bounty)}
                                      >
                                        {bounty.title}
                                      </button>
                                      <BountyRepoMark bounty={bounty} />
                                    </div>
                                  </div>
                                </TableCell>

                                {/* Status moved next to title for scannability */}
                                <TableCell className="hidden sm:table-cell">
                                  <div className="flex items-center gap-2">
                                    <StatusDot
                                      status={bounty.status}
                                      className="h-2 w-2"
                                    />
                                    <span className="text-sm capitalize">
                                      {formatStatus(bounty.status)}
                                    </span>
                                  </div>
                                </TableCell>

                                <TableCell className="hidden md:table-cell">
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] font-bold uppercase tracking-tight"
                                  >
                                    {bounty.categoryId}
                                  </Badge>
                                </TableCell>

                                <TableCell className="hidden lg:table-cell">
                                  {bounty.assignees &&
                                  bounty.assignees.length > 0 ? (
                                    <button
                                      className="flex items-center gap-2 transition-opacity hover:opacity-75"
                                      onClick={() =>
                                        setAssigneeSectionBounty(bounty)
                                      }
                                    >
                                      <div className="flex items-center">
                                        {bounty.assignees
                                          .slice(0, 3)
                                          .map((a, i) => (
                                            <Avatar
                                              key={a.userId}
                                              className="h-6 w-6 border-2 border-background"
                                              style={{
                                                marginLeft:
                                                  i === 0 ? 0 : "-8px",
                                                zIndex: 3 - i,
                                              }}
                                            >
                                              <AvatarImage
                                                src={
                                                  a.user?.avatar ||
                                                  "/placeholder-user.jpg"
                                                }
                                              />
                                              <AvatarFallback className="text-[9px]">
                                                {displayName(a.user)[0]}
                                              </AvatarFallback>
                                            </Avatar>
                                          ))}
                                        {bounty.assignees.length > 3 && (
                                          <div
                                            className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-background bg-muted text-[9px] font-bold text-muted-foreground"
                                            style={{ marginLeft: "-8px" }}
                                          >
                                            +{bounty.assignees.length - 3}
                                          </div>
                                        )}
                                      </div>
                                      <span className="text-xs font-medium">
                                        {bounty.assignees.length === 1
                                          ? displayName(
                                              bounty.assignees[0].user,
                                            )
                                          : `${bounty.assignees.length} assignees`}
                                      </span>
                                    </button>
                                  ) : bounty.assignee && bounty.assigneeUser ? (
                                    <button
                                      className="flex items-center gap-2 transition-opacity hover:opacity-75"
                                      onClick={() =>
                                        setAssigneeSectionBounty(bounty)
                                      }
                                    >
                                      <Avatar className="h-6 w-6 border">
                                        <AvatarImage
                                          src={
                                            bounty.assigneeUser.avatar ||
                                            "/placeholder-user.jpg"
                                          }
                                        />
                                        <AvatarFallback>
                                          {displayName(bounty.assigneeUser)[0]}
                                        </AvatarFallback>
                                      </Avatar>
                                      <span className="text-xs font-medium">
                                        {displayName(bounty.assigneeUser)}
                                      </span>
                                    </button>
                                  ) : (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 gap-1 border border-dashed px-2 text-[10px]"
                                      onClick={() =>
                                        setAssigneeSectionBounty(bounty)
                                      }
                                    >
                                      <UserPlus className="h-3 w-3" /> Assign
                                    </Button>
                                  )}
                                </TableCell>

                                {/* Applications + submissions collapsed into one column */}
                                <TableCell className="hidden lg:table-cell">
                                  <div className="flex items-center gap-1.5">
                                    <CountPill
                                      count={appCount}
                                      pending={pendingApps}
                                      icon={Users}
                                      onClick={() => {
                                        setSelectedBounty(bounty.id);
                                        setIsManagingApplications(true);
                                        fetchBountyApplications(bounty.id);
                                      }}
                                    />
                                    <CountPill
                                      count={submissionCount}
                                      pending={pendingSubs}
                                      icon={Upload}
                                      onClick={() => {
                                        setSelectedBounty(bounty.id);
                                        setIsManagingSubmissions(true);
                                      }}
                                    />
                                  </div>
                                </TableCell>

                                <TableCell className="hidden text-right font-mono text-sm tabular-nums sm:table-cell">
                                  <ZecAmount
                                    amount={bounty.bountyAmount}
                                    className="h-4 w-4"
                                  />
                                </TableCell>

                                <TableCell className="pr-4 text-right sm:pr-6">
                                  <BountyActionsMenu
                                    bounty={bounty}
                                    pendingApps={pendingApps}
                                    pendingSubs={pendingSubs}
                                    onView={() => setViewingBounty(bounty)}
                                    onEdit={() => setEditingBounty(bounty)}
                                    onStatusChange={(status) =>
                                      handleStatusChange(bounty.id, status)
                                    }
                                    onApprovalChange={(approved) =>
                                      handleApprovalChange(bounty.id, approved)
                                    }
                                    onViewApplications={() => {
                                      setSelectedBounty(bounty.id);
                                      setIsManagingApplications(true);
                                      fetchBountyApplications(bounty.id);
                                    }}
                                    onViewSubmissions={() => {
                                      setSelectedBounty(bounty.id);
                                      setIsManagingSubmissions(true);
                                    }}
                                    onSubmitOnBehalf={() =>
                                      setProxyBounty(bounty)
                                    }
                                    onCancel={() =>
                                      handleStatusChange(bounty.id, "CANCELLED")
                                    }
                                  />
                                </TableCell>
                              </TableRow>
                            );
                          })
                        )}
                      </TableBody>
                    </Table>
                  </div>

                  {hasMoreBounties && (
                    <div
                      ref={loadMoreSentinelRef}
                      className="flex items-center justify-center gap-2 border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-6"
                    >
                      {bountiesLoading ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Loading more…
                        </>
                      ) : (
                        <span>Showing {filteredBounties.length} bounties</span>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          )}

          {activeTab === "payments" && (
            <div className="space-y-5">
              <div className="flex flex-col gap-3 imd:flex-row imd:items-end imd:justify-between">
                <div>
                  <h2 className="text-lg font-semibold tracking-tight">
                    Payments due
                  </h2>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {unpaidDoneCount} completed{" "}
                    {unpaidDoneCount === 1 ? "bounty" : "bounties"} awaiting
                    payout
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="w-fit gap-2"
                  onClick={() => setShowExportModal(true)}
                >
                  <Download className="h-3.5 w-3.5" />
                  Export Completed
                </Button>
              </div>
              <AuthorizePaymentPanel />
            </div>
          )}

          <ExportCompletedModal
            open={showExportModal}
            onOpenChange={setShowExportModal}
          />

          {activeTab === "txids" && (
            <div className="space-y-3">
              {/* Sub-tabs: now a standalone segmented control above the card */}
              <div className="-mx-3 overflow-x-auto px-3 sam:-mx-4 sam:px-4 imd:mx-0 imd:overflow-visible imd:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <div className="inline-flex w-max min-w-full items-center gap-1 rounded-lg border bg-muted/40 p-1 imd:w-auto">
                  <button
                    onClick={() => setTxSubTab("wallet")}
                    className={`relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors sam:gap-2 imd:text-sm ${
                      txSubTab === "wallet"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <RefreshCw className="h-4 w-4 shrink-0" />
                    <span>Wallet History</span>
                    <span className="ml-0.5 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] font-semibold text-muted-foreground">
                      {paymentIDs?.length || 0}
                    </span>
                  </button>
                  <button
                    onClick={() => setTxSubTab("payouts")}
                    className={`relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors sam:gap-2 imd:text-sm ${
                      txSubTab === "payouts"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <CreditCard className="h-4 w-4 shrink-0" />
                    <span>Bounty Payouts</span>
                    <span className="ml-0.5 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] font-semibold text-muted-foreground">
                      {paymentRecords.length}
                    </span>
                  </button>
                </div>
              </div>

              <Card className="overflow-hidden border-muted bg-card/50 gap-0 py-0 imd:py-6">
                <CardHeader className="flex flex-col imd:block gap-4 border-b p-3 sam:p-4 [.border-b]:pb-4 imd:p-5 imd:[.border-b]:pb-6">
                  <div className="flex w-full items-center justify-between gap-3 imd:items-start imd:gap-4">
                    <div className="min-w-0">
                      <CardTitle className="text-sm sam:text-base">
                        Transactions
                      </CardTitle>
                      <CardDescription className="text-xs imd:text-sm">
                        {txSubTab === "wallet"
                          ? "Everything seen by your default wallet"
                          : "The app's own ledger, linked to bounties"}
                      </CardDescription>
                    </div>

                    <Button
                      onClick={handleFetchTransactionHashes}
                      disabled={transactionsLoading}
                      size="sm"
                      variant="outline"
                      className="shrink-0 gap-2"
                    >
                      {transactionsLoading ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                      ) : (
                        <RefreshCw className="h-4 w-4 shrink-0" />
                      )}
                      {transactionsLoading ? "Fetching..." : "Refresh"}
                    </Button>
                  </div>
                </CardHeader>

                <CardContent className="p-0">
                  {txSubTab === "wallet" ? (
                    paymentIDs && paymentIDs.length > 0 ? (
                      <div className="w-full max-w-full px-3 pb-3 imd:overflow-x-auto imd:p-0">
                        <PaymentTxIdsTable
                          paymentIDs={paymentIDs}
                          chain={paymentChain}
                          serverUrl={paymentServerUrl}
                        />
                      </div>
                    ) : (
                      <div className="flex flex-col items-center px-4 py-12 text-center imd:py-16">
                        <RefreshCw className="mb-3 h-8 w-8 text-muted-foreground/40 imd:h-9 imd:w-9" />
                        <h3 className="text-sm font-medium">
                          No wallet history loaded
                        </h3>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Refresh to query the wallet.
                        </p>
                      </div>
                    )
                  ) : paymentRecords.length > 0 ? (
                    <div className="w-full max-w-full p-3 imd:overflow-x-auto imd:p-0">
                      <PaymentRecordsTable records={paymentRecords} />
                    </div>
                  ) : (
                    <div className="flex flex-col items-center px-4 py-12 text-center imd:py-16">
                      <CreditCard className="mb-3 h-8 w-8 text-muted-foreground/40 imd:h-9 imd:w-9" />
                      <h3 className="text-sm font-medium">
                        No payout records yet
                      </h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Completed bounty payouts will show up here.
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}
        </div>

        {/* Read-only detail view — still reachable via "View Details" in
            the actions menu, but no longer the default click target. */}

        <BountyDetailModal
          bounty={viewingBounty}
          open={!!viewingBounty}
          onOpenChange={(open) => {
            if (!open) setViewingBounty(null);
          }}
        />

        <EditBountyModal
          bounty={editingBounty}
          open={!!editingBounty}
          onOpenChange={(open) => {
            if (!open) setEditingBounty(null);
          }}
        />

        <EditBountyModal
          bounty={assigneeSectionBounty}
          open={!!assigneeSectionBounty}
          defaultSection="assignees"
          onOpenChange={(open) => {
            if (!open) setAssigneeSectionBounty(null);
          }}
        />

        <SelectWinnerModal
          bounty={winnerBounty}
          open={!!winnerBounty}
          onOpenChange={(open) => {
            if (!open) setWinnerBounty(null);
          }}
          onConfirm={handleWinnerConfirm}
        />

        <SubmitOnBehalfModal
          bounty={proxyBounty}
          open={!!proxyBounty}
          onOpenChange={(open) => {
            if (!open) setProxyBounty(null);
          }}
        />

        <SubmitOnBehalfModal
          bounty={
            bounties.find((b) => b.id === editingProxySub?.bountyId) ?? null
          }
          submission={editingProxySub}
          open={!!editingProxySub}
          onOpenChange={(open) => {
            if (!open) setEditingProxySub(null);
          }}
          onSaved={() => {
            loadWorkSubmissions();
            fetchAllSubmissions();
          }}
        />

        <AdminBountyModal
          open={showAdminBountyModal}
          onOpenChange={setShowAdminBountyModal}
        />

        <GlobalSettingsModal
          open={showGlobalSettings}
          onOpenChange={setShowGlobalSettings}
        />

        {/* ------------------------ Applications ------------------------ */}
        <Dialog
          open={isManagingApplications}
          onOpenChange={setIsManagingApplications}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto imd:max-w-180">
            <DialogHeader className="border-b border-border pb-3">
              <div className="flex items-start gap-3">
                <Users className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
                <div>
                  <DialogTitle className="text-base font-medium leading-tight">
                    Applications
                  </DialogTitle>
                  {selectedBounty && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {bounties.find((b) => b.id === selectedBounty)?.title}{" "}
                      &middot;{" "}
                      {getAllApplicationsForBounty(selectedBounty)?.length ?? 0}{" "}
                      applicant
                      {getAllApplicationsForBounty(selectedBounty)?.length !== 1
                        ? "s"
                        : ""}
                    </p>
                  )}
                </div>
              </div>
            </DialogHeader>

            <div className="flex flex-col gap-2 py-2 imd:max-w-2xl">
              {selectedBounty &&
              getAllApplicationsForBounty(selectedBounty)?.length > 0 ? (
                getAllApplicationsForBounty(selectedBounty).map(
                  (application) => (
                    <div
                      key={application.id}
                      className="rounded-lg border border-border px-3.5 py-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <Avatar className="h-8 w-8 flex-shrink-0 border">
                            <AvatarImage
                              src={
                                application.applicantUser?.avatar ||
                                "/placeholder-user.jpg"
                              }
                            />
                            <AvatarFallback className="text-[11px]">
                              {displayName(application.applicantUser)[0]}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium leading-tight">
                              {displayName(application.applicantUser)}
                            </p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              Applied{" "}
                              {format(
                                new Date(application.appliedAt),
                                "MMM d, yyyy",
                              )}
                            </p>
                          </div>
                        </div>

                        <Badge
                          variant="outline"
                          className={`flex-shrink-0 rounded-full px-2 py-0.5 text-[10px] ${
                            application.status === "accepted"
                              ? "border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-900/20 dark:text-green-400"
                              : application.status === "rejected"
                                ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400"
                                : "border-yellow-300 bg-yellow-50 text-yellow-700 dark:border-yellow-800 dark:bg-yellow-900/20 dark:text-yellow-400"
                          }`}
                        >
                          {application.status || "pending"}
                        </Badge>
                      </div>

                      <p className="ml-3.5 mt-2.5 border-l-2 border-border pl-10.5 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
                        {application.message}
                      </p>

                      {/* Actions moved to a full-width footer row: bigger targets */}
                      {application.status === "pending" && (
                        <div className="mt-3 flex gap-2 border-t border-border pt-3">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 flex-1 gap-1.5 border border-green-300 bg-green-50 text-xs text-green-700 hover:bg-green-100 dark:border-green-800 dark:bg-green-900/20 dark:text-green-400 dark:hover:bg-green-900/40"
                            onClick={() =>
                              handleApplicationAction(application.id, "accept")
                            }
                            disabled={isUpdating}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Accept
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 flex-1 gap-1.5 border border-red-300 bg-red-50 text-xs text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400 dark:hover:bg-red-900/40"
                            onClick={() =>
                              handleApplicationAction(application.id, "reject")
                            }
                            disabled={isUpdating}
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Decline
                          </Button>
                        </div>
                      )}
                    </div>
                  ),
                )
              ) : (
                <div className="flex flex-col items-center py-10 text-center">
                  <Users className="mb-3 h-9 w-9 text-muted-foreground/40" />
                  <p className="text-sm text-muted-foreground">
                    No applications yet.
                  </p>
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>

        {/* ------------------------ Submissions ------------------------ */}
        <Dialog
          open={isManagingSubmissions}
          onOpenChange={setIsManagingSubmissions}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto imd:max-w-180">
            <DialogHeader className="border-b border-border pb-3">
              <div className="flex items-start gap-3">
                <Upload className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
                <div>
                  <DialogTitle className="text-base font-medium leading-tight">
                    Submissions
                  </DialogTitle>
                  {selectedBounty && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {bounties.find((b) => b.id === selectedBounty)?.title}{" "}
                      &middot; {workSubmissions.length} submission
                      {workSubmissions.length !== 1 ? "s" : ""}
                    </p>
                  )}
                </div>
              </div>
            </DialogHeader>

            <div className="flex flex-col gap-2 py-2">
              {submissionsLoading ? (
                <div className="flex justify-center py-10">
                  <Clock className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              ) : workSubmissions && workSubmissions.length > 0 ? (
                workSubmissions.map((submission) => (
                  <div
                    key={submission.id}
                    className="space-y-3 rounded-lg border border-border px-3.5 py-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <Avatar className="h-8 w-8 flex-shrink-0 border">
                          <AvatarImage
                            src={
                              submission.submitterUser?.avatar ||
                              "/placeholder-user.jpg"
                            }
                          />
                          <AvatarFallback className="text-[11px]">
                            {displayName(submission.submitterUser)[0]}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium leading-tight">
                            {displayName(submission.submitterUser)}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {format(
                              new Date(submission.submittedAt),
                              "MMM d, yyyy",
                            )}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-shrink-0 items-center gap-1.5">
                        {submission.editedAt && (
                          <Badge
                            variant="outline"
                            className="rounded-full px-2 py-0.5 text-[10px] text-muted-foreground"
                            title={`Edited ${format(new Date(submission.editedAt), "MMM d, yyyy HH:mm")}`}
                          >
                            Edited
                          </Badge>
                        )}
                        <Badge
                          variant="outline"
                          className={`flex-shrink-0 rounded-full px-2 py-0.5 text-[10px] ${
                            submission.status === "approved"
                              ? "border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-900/20 dark:text-green-400"
                              : submission.status === "rejected"
                                ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400"
                                : submission.status === "needs_revision"
                                  ? "border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-900/20 dark:text-orange-400"
                                  : "border-yellow-300 bg-yellow-50 text-yellow-700 dark:border-yellow-800 dark:bg-yellow-900/20 dark:text-yellow-400"
                          }`}
                        >
                          {submission.status}
                        </Badge>
                      </div>
                    </div>

                    <p className="ml-[14px] overflow-wrap-anywhere whitespace-pre-wrap break-words border-l-2 border-border pl-[42px] text-xs leading-relaxed text-muted-foreground">
                      {submission.description}
                    </p>

                    {parseLinks(submission.deliverableUrl).map((link) => (
                      <a
                        key={link}
                        href={link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-[14px] flex items-center gap-1.5 break-all pl-[42px] text-xs text-blue-600 hover:underline dark:text-blue-400"
                      >
                        <ExternalLink className="h-3 w-3 flex-shrink-0" />
                        {link}
                      </a>
                    ))}

                    {submission.reviewNotes && (
                      <div className="ml-[14px] rounded border border-yellow-200 bg-yellow-50 p-2.5 pl-[42px] text-xs text-yellow-800 dark:border-yellow-800 dark:bg-yellow-900/20 dark:text-yellow-200">
                        <span className="font-medium">Note: </span>
                        {submission.reviewNotes}
                      </div>
                    )}

                    {canEditProxySubmission(submission) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full gap-1.5 text-xs"
                        onClick={() => setEditingProxySub(submission)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit submission
                      </Button>
                    )}

                    {submission.status === "pending" && (
                      <div className="space-y-2.5 border-t border-border pt-3">
                        <div className="space-y-1.5">
                          <Label
                            htmlFor={`review-notes-${submission.id}`}
                            className="text-xs"
                          >
                            Review Notes{" "}
                            <span className="font-normal text-muted-foreground">
                              (optional)
                            </span>
                          </Label>
                          <Textarea
                            id={`review-notes-${submission.id}`}
                            placeholder="Add feedback for the submitter..."
                            className="min-h-[64px] text-sm"
                            rows={2}
                          />
                        </div>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <Button
                            size="sm"
                            onClick={() => {
                              const textarea = document.getElementById(
                                `review-notes-${submission.id}`,
                              ) as HTMLTextAreaElement;
                              handleSubmissionReview(
                                submission.id,
                                "approved",
                                textarea?.value,
                              );
                            }}
                            disabled={isUpdating}
                            className="flex-1 bg-green-600 text-white hover:bg-green-700"
                          >
                            <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const textarea = document.getElementById(
                                `review-notes-${submission.id}`,
                              ) as HTMLTextAreaElement;
                              handleSubmissionReview(
                                submission.id,
                                "needs_revision",
                                textarea?.value,
                              );
                            }}
                            disabled={isUpdating}
                            className="flex-1"
                          >
                            <FileText className="mr-1.5 h-3.5 w-3.5" />
                            Revise
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => {
                              const textarea = document.getElementById(
                                `review-notes-${submission.id}`,
                              ) as HTMLTextAreaElement;
                              handleSubmissionReview(
                                submission.id,
                                "rejected",
                                textarea?.value,
                              );
                            }}
                            disabled={isUpdating}
                            className="flex-1"
                          >
                            <XCircle className="mr-1.5 h-3.5 w-3.5" />
                            Reject
                          </Button>
                        </div>
                      </div>
                    )}

                    {submission.status === "approved" && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 rounded-md border border-green-200 bg-green-50 px-3 py-2 dark:border-green-800 dark:bg-green-900/20">
                          <CheckCircle2 className="h-3.5 w-3.5 flex-shrink-0 text-green-600 dark:text-green-400" />
                          <p className="text-xs text-green-700 dark:text-green-300">
                            Approved
                          </p>
                        </div>

                        {workSubmissions.some(
                          (s) =>
                            s.id !== submission.id && s.status === "pending",
                        ) && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              if (
                                confirm(
                                  "Reject all other pending submissions for this bounty? This can't be undone.",
                                )
                              ) {
                                handleRejectOthers(submission.id);
                              }
                            }}
                            disabled={isUpdating}
                            className="w-full gap-1.5 text-xs text-destructive hover:bg-destructive/10"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Reject remaining pending submissions
                          </Button>
                        )}
                      </div>
                    )}

                    {submission.status === "rejected" && (
                      <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 dark:border-red-800 dark:bg-red-900/20">
                        <XCircle className="h-3.5 w-3.5 flex-shrink-0 text-red-600 dark:text-red-400" />
                        <p className="text-xs text-red-700 dark:text-red-300">
                          Rejected
                        </p>
                      </div>
                    )}

                    {submission.status === "needs_revision" && (
                      <div className="flex items-center gap-2 rounded-md border border-orange-200 bg-orange-50 px-3 py-2 dark:border-orange-800 dark:bg-orange-900/20">
                        <FileText className="h-3.5 w-3.5 flex-shrink-0 text-orange-600 dark:text-orange-400" />
                        <p className="text-xs text-orange-700 dark:text-orange-300">
                          Revision requested — bounty back to In Progress
                        </p>
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <div className="flex flex-col items-center py-10 text-center">
                  <Upload className="mb-3 h-9 w-9 text-muted-foreground/40" />
                  <p className="text-sm text-muted-foreground">
                    No submissions yet.
                  </p>
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>
      </main>
    </ProtectedRoute>
  );
}
