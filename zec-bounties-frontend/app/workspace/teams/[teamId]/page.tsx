"use client";

import { useEffect, useState, useRef, useMemo } from "react";
import { useParams, useRouter } from "next/navigation";
import { useBounty } from "@/workspace/lib/bounty-context";
import type {
  Team,
  TeamMember,
  Bounty,
  BountyApplication,
  WorkSubmission,
  TeamFavorite,
  TeamVerificationStatus,
  SyncStatus,
  BountyStatus,
} from "@/workspace/lib/types";
import { getUserRole } from "../page";
import { TeamsNewBountyModal } from "@/workspace/components/teams/new-bounty-modal";
import { BountyDetailModal } from "@/workspace/components/bounty-detail-modal";
import { TeamNavbar } from "@/workspace/components/layout/teams/navbar";
import { Button } from "@/workspace/components/ui/button";
import { Badge } from "@/workspace/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/workspace/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/workspace/components/ui/dialog";
import {
  FilterPanel,
  FilterSection,
  FilterChip,
  FilterSelect,
  FilterSwitch,
} from "@/workspace/components/filter-panel";
import { Label } from "@/workspace/components/ui/label";
import { ArrowLeft, Loader2, Plus, UserPlus, X, Info } from "lucide-react";
import { confirmedTotal, fmt } from "@/workspace/lib/utils";
import { TeamBanner } from "@/workspace/components/teams/team-banner";
import { NymSendingBanner } from "@/workspace/components/nym-sending-indicator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/workspace/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/workspace/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/workspace/components/ui/tooltip";
import { Textarea } from "@/workspace/components/ui/textarea";
import {
  MoreHorizontal,
  CheckCircle2,
  XCircle,
  ExternalLink,
  Clock,
  Users,
  Upload,
  Pencil,
  FolderSync,
  FileText,
  Wallet,
  Eye,
  EyeOff,
  AlertTriangle,
  Activity,
  AlertCircle,
  XIcon,
  Download,
} from "lucide-react";
import { RxDiscordLogo } from "react-icons/rx";
import { FaXTwitter } from "react-icons/fa6";
import { formatStatus } from "@/workspace/lib/utils";
import { displayName } from "@/workspace/lib/displayName";
import { format } from "date-fns";
import { TeamsEditBountyModal } from "@/workspace/components/teams/edit-bounty-modal";
import { ReviewBountySuggestionModal } from "@/workspace/components/teams/review-bounty-suggestion-modal";
import { RefreshCw } from "lucide-react";
import { PaymentTxIdsTable } from "@/workspace/components/transactions/payment-tx-table";
import { Switch } from "@/workspace/components/ui/switch";
import { BountyCard } from "@/workspace/components/bounty-card";
import { Input } from "@/workspace/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/workspace/components/ui/select";
import { PaymentRecordsTable } from "@/workspace/components/transactions/payment-records-table";
import { TeamAuthorizePaymentPanel } from "@/workspace/components/payments/teams/authorize-payment-panel";
import { ExportCompletedModal } from "@/workspace/components/payments/export-completed-modal";
import {
  SyncStatusMenu,
  RescanButton,
  useRescanCooldown,
} from "@/workspace/components/layout/nav-parts";
import { toast } from "sonner";
import { SelectWinnerModal } from "@/workspace/components/admin/select-winner-modal";
import { ProfileLink } from "@/workspace/components/profile-link";
import { RecoveryPanel } from "@/workspace/components/recovery/recovery-panel";
import { TeamRecoveryGate as SharedTeamRecoveryGate } from "@/components/recovery/team-recovery-gate";
import { api } from "@/workspace/lib/payout-passkeys";
import { Pagination, usePagination } from "@/workspace/components/pagination";
import { ZecIcon } from "@/workspace/components/zec-icon";
import { ZecAmount } from "@/workspace/components/zec-amount";
import { parseLinks } from "@/workspace/lib/links";

type Tab =
  | "Overview"
  | "Bounty program"
  | "Community"
  | "Team Leaders"
  | "Treasury"
  | "Activity"
  | "Settings";
const TABS: Tab[] = [
  "Overview",
  "Bounty program",
  "Community",
  "Team Leaders",
  "Treasury",
  "Activity",
  "Settings",
];

function initials(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function statusMeta(status: Bounty["status"]) {
  switch (status) {
    case "DONE":
      return {
        label: "Done",
        className: "text-green-600 border-green-500/30 bg-green-500/10",
      };
    case "IN_PROGRESS":
      return {
        label: "In progress",
        className: "text-blue-600 border-blue-500/30 bg-blue-500/10",
      };
    case "IN_REVIEW":
      return {
        label: "In review",
        className: "text-yellow-600 border-yellow-500/30 bg-yellow-500/10",
      };
    case "CANCELLED":
      return {
        label: "Cancelled",
        className: "text-red-600 border-red-500/30 bg-red-500/10",
      };
    default:
      return {
        label: "To do",
        className: "text-muted-foreground border-border bg-muted/30",
      };
  }
}

function roleBadgeClass(role: string) {
  if (role === "OWNER") return "text-primary border-primary/30 bg-primary/10";
  if (role === "ADMIN") return "text-foreground border-border bg-muted/40";
  return "text-muted-foreground border-border bg-transparent";
}

function applicationStatusClass(status?: string) {
  switch (status) {
    case "accepted":
      return "text-green-600 border-green-500/30 bg-green-500/10";
    case "rejected":
      return "text-red-600 border-red-500/30 bg-red-500/10";
    default:
      return "text-muted-foreground border-border bg-muted/30";
  }
}

function submissionStatusClass(status?: string) {
  switch (status) {
    case "approved":
      return "text-green-600 border-green-500/30 bg-green-500/10";
    case "rejected":
      return "text-red-600 border-red-500/30 bg-red-500/10";
    case "needs_revision":
      return "text-yellow-600 border-yellow-500/30 bg-yellow-500/10";
    default:
      return "text-muted-foreground border-border bg-muted/30";
  }
}

function VerificationStatusBanner({ teamId }: { teamId: string }) {
  const { teamVerifications, fetchTeamVerification } = useBounty();
  const status = teamVerifications[teamId] ?? null;

  useEffect(() => {
    if (!status) fetchTeamVerification(teamId);
  }, [teamId]);

  if (!status || status.isVerified) return null;

  return (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
      This team is awaiting verification —{" "}
      <strong>
        {status.verificationCount}/{status.requiredVerifications}
      </strong>{" "}
      admins have signed off. Bounties can't be posted until verification is
      complete.
    </div>
  );
}

export default function TeamConsolePage() {
  const params = useParams<{ teamId: string }>();
  const router = useRouter();

  const {
    currentUser,
    teams,
    teamsLoading,
    fetchTeams,
    teamBounties: teamBountiesMap,
    teamBountiesLoading,
    fetchTeamBounties,
  } = useBounty();
  const [activeTab, setActiveTab] = useState<Tab>("Overview");
  const [searchQuery, setSearchQuery] = useState("");
  const [showNewBounty, setShowNewBounty] = useState(false);

  useEffect(() => {
    if (currentUser && teams.length === 0) fetchTeams();
  }, [currentUser?.id]);

  // Team-scoped bounties (private-team-aware) — separate from the public
  // global feed now that the backend splits the two.
  useEffect(() => {
    if (currentUser && params.teamId) fetchTeamBounties(params.teamId);
  }, [currentUser?.id, params.teamId]);

  const team = teams.find((t) => t.id === params.teamId) ?? null;
  const teamBounties = teamBountiesMap[params.teamId] ?? [];
  const teamBountiesAreLoading =
    teamBountiesLoading[params.teamId] && teamBounties.length === 0;

  if (!currentUser) {
    return (
      <main className="min-h-screen bg-background text-foreground">
        <TeamNavbar
          isTeam
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />
        <div className="xl:container xl:mx-auto px-4 py-16 text-center">
          <p className="text-muted-foreground">Log in to view this team.</p>
        </div>
      </main>
    );
  }

  if (teamsLoading && !team) {
    return (
      <main className="min-h-screen bg-background text-foreground">
        <TeamNavbar
          isTeam
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />
        <div className="xl:container xl:mx-auto px-4 py-20 flex flex-col items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary mb-4" />
          <p className="text-muted-foreground">Loading team...</p>
        </div>
      </main>
    );
  }

  if (!team) {
    return (
      <main className="min-h-screen bg-background text-foreground">
        <TeamNavbar
          isTeam
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />
        <div className="xl:container xl:mx-auto px-4 py-16 text-center">
          <p className="mb-4 text-muted-foreground">
            Team not found, or you don't have access to it.
          </p>
          <Button variant="outline" onClick={() => router.push("/teams")}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to all teams
          </Button>
        </div>
      </main>
    );
  }

  const role = getUserRole(team, currentUser.id, currentUser.role === "ADMIN");
  const canManage = role === "OWNER" || role === "ADMIN";

  // Passkey features are for this team's own leaders, not platform admins.
  const isTeamLeader = team.members.some(
    (m) =>
      m.userId === currentUser.id && (m.role === "OWNER" || m.role === "ADMIN"),
  );

  return (
    <main className="min-h-screen bg-background text-foreground">
      <TeamNavbar
        isTeam
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
      />

      <div className="xl:container xl:mx-auto px-4 py-8">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => router.push("/teams")}
          className="mb-6 -ml-2 text-muted-foreground hover:text-primary"
        >
          <ArrowLeft className="mr-1.5 h-3.5 w-3.5" /> All teams
        </Button>

        <div className="mb-4 flex justify-center empty:hidden">
          <NymSendingBanner />
        </div>

        <TeamBanner
          teamId={team.id}
          bannerUrl={team.banner}
          canManage={canManage}
        />

        <div className="mb-8 flex flex-col gap-4 imd:flex-row imd:items-start imd:justify-between">
          <div className="flex items-start gap-4">
            <Avatar className="h-14 w-14 border shrink-0">
              {team.logo && (
                <AvatarImage src={team.logo} alt={`${team.name} logo`} />
              )}
              <AvatarFallback className="text-lg font-semibold">
                {initials(team.name)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h1 className="text-3xl font-extrabold tracking-tight">
                  {team.name}
                </h1>
                <div className="flex items-center gap-1.5">
                  <Badge variant="outline" className={roleBadgeClass(role)}>
                    {role}
                  </Badge>
                  <Badge
                    variant="outline"
                    className={
                      team.isVerified
                        ? "text-green-600 border-green-500/30 bg-green-500/10"
                        : "text-amber-600 border-amber-500/30 bg-amber-500/10"
                    }
                  >
                    {team.isVerified ? "Verified" : "Pending verification"}
                  </Badge>
                </div>
              </div>
              <p className="mt-1 text-muted-foreground">
                {team.description || "No description yet."}
              </p>
            </div>
          </div>

          {canManage &&
            (team.isVerified ? (
              <Button
                size="sm"
                className="rounded-full shrink-0"
                onClick={() => setShowNewBounty(true)}
              >
                <Plus className="mr-1.5 h-4 w-4" /> New bounty
              </Button>
            ) : (
              <Badge
                variant="outline"
                className="w-fit shrink-0 text-amber-600 border-amber-500/30 bg-amber-500/10"
              >
                Verification required to post bounties
              </Badge>
            ))}
        </div>

        <div
          className="mb-8 flex gap-1 overflow-x-auto border-b"
          style={{
            scrollbarWidth: "none",
            msOverflowStyle: "none",
          }}
        >
          {TABS.filter((t) => t !== "Activity" || isTeamLeader).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium transition ${
                activeTab === tab
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        {activeTab === "Overview" && (
          <OverviewTab
            team={team}
            teamBounties={teamBounties}
            teamBountiesLoading={teamBountiesAreLoading}
            canManage={canManage}
          />
        )}
        {activeTab === "Bounty program" && (
          <BountyProgramTab
            team={team}
            teamBounties={teamBounties}
            teamBountiesLoading={teamBountiesAreLoading}
            canManage={canManage}
          />
        )}
        {activeTab === "Team Leaders" && (
          <LeadersTab team={team} canManage={canManage} />
        )}
        {activeTab === "Community" && <CommunityTab team={team} />}
        {activeTab === "Treasury" && (
          <TreasuryTab
            team={team}
            teamBounties={teamBounties}
            canManage={canManage}
            isOwner={role === "OWNER"}
            isTeamLeader={isTeamLeader}
          />
        )}
        {activeTab === "Activity" && isTeamLeader && (
          <PasskeyActivityTab team={team} />
        )}
        {activeTab === "Settings" && (
          <SettingsTab
            team={team}
            currentUserId={currentUser.id}
            canManage={canManage}
            isOwner={role === "OWNER"}
          />
        )}
      </div>

      <TeamsNewBountyModal
        open={showNewBounty}
        onOpenChange={setShowNewBounty}
        onSuccess={() => setShowNewBounty(false)}
        onCancel={() => setShowNewBounty(false)}
        defaultTeamId={team.id}
        defaultTeamName={team.name}
      />
    </main>
  );
}

function StatCard({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-bold">{value}</div>
    </div>
  );
}

const STATUS_FILTERS: {
  status: BountyStatus | "ALL";
  label: string;
  dotColor?: string;
}[] = [
  { status: "ALL", label: "All" },
  { status: "TO_DO", label: "Todo", dotColor: statusDotColor("TO_DO") },
  {
    status: "IN_PROGRESS",
    label: "In Progress",
    dotColor: statusDotColor("IN_PROGRESS"),
  },
  {
    status: "IN_REVIEW",
    label: "In Review",
    dotColor: statusDotColor("IN_REVIEW"),
  },
  { status: "DONE", label: "Done", dotColor: statusDotColor("DONE") },
  {
    status: "CANCELLED",
    label: "Cancelled",
    dotColor: statusDotColor("CANCELLED"),
  },
];

function statusDotColor(status: Bounty["status"]) {
  switch (status) {
    case "TO_DO":
      return "bg-slate-400";
    case "IN_PROGRESS":
      return "bg-blue-500";
    case "IN_REVIEW":
      return "bg-yellow-500";
    case "DONE":
      return "bg-green-500";
    default:
      return "bg-red-500";
  }
}

// ---------------------------------------------------------------------------
// Overview tab — small local presentational helpers kept here so the table
// and both dialogs render pending/approved/rejected state the same way
// everywhere. Uses formatStatus/displayName/statusDotColor/formatZec/icons
// already imported and defined above in this file.
// ---------------------------------------------------------------------------

function StatusPill({ status }: { status: Bounty["status"] }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <span className={`h-2 w-2 rounded-full ${statusDotColor(status)}`} />
      {formatStatus(status)}
    </span>
  );
}

function CountPill({
  count,
  pending,
  icon: Icon,
  emptyLabel,
  onClick,
}: {
  count: number;
  pending: number;
  icon: React.ElementType;
  emptyLabel: string;
  onClick: () => void;
}) {
  const tone =
    pending > 0
      ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
      : count > 0
        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
        : "border-dashed text-muted-foreground";

  return (
    <button
      onClick={onClick}
      className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors hover:opacity-80 ${tone}`}
    >
      <Icon className="h-3.5 w-3.5" />
      {count > 0 ? (
        <>
          {count}
          {pending > 0 && (
            <span className="rounded-full bg-amber-500/20 px-1 text-[10px] leading-4">
              {pending} pending
            </span>
          )}
        </>
      ) : (
        emptyLabel
      )}
    </button>
  );
}

function TeamBountyActionsMenu({
  bounty,
  pendingApps,
  pendingSubs,
  showApproval,
  onView,
  onEdit,
  onReviewSuggestion,
  onStatusChange,
  onApprovalChange,
  onViewApplications,
  onViewSubmissions,
  onCancel,
}: {
  bounty: Bounty;
  pendingApps: number;
  pendingSubs: number;
  showApproval: boolean;
  onView: () => void;
  onEdit: () => void;
  onReviewSuggestion: () => void;
  onStatusChange: (status: BountyStatus) => void;
  onApprovalChange: (approved: boolean) => void;
  onViewApplications: () => void;
  onViewSubmissions: () => void;
  onCancel: () => void;
}) {
  const statusItems: { status: BountyStatus; label: string }[] = [
    { status: "TO_DO", label: "Set To Do" },
    { status: "IN_PROGRESS", label: "Set In Progress" },
    { status: "IN_REVIEW", label: "Set In Review" },
    { status: "DONE", label: "Mark as Done" },
  ];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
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
        <DropdownMenuItem onClick={onEdit}>
          <Pencil className="mr-2 h-4 w-4" />
          Edit Bounty
        </DropdownMenuItem>
        {bounty.suggestionReviewStatus === "PENDING" && (
          <DropdownMenuItem onClick={onReviewSuggestion}>
            <CheckCircle2 className="mr-2 h-4 w-4" />
            Review Suggestion
          </DropdownMenuItem>
        )}

        <DropdownMenuSeparator />
        <DropdownMenuLabel>Change Status</DropdownMenuLabel>
        {statusItems.map(({ status, label }) => (
          <DropdownMenuItem key={status} onClick={() => onStatusChange(status)}>
            <span
              className={`mr-2 h-2 w-2 rounded-full ${statusDotColor(status)}`}
            />
            {label}
          </DropdownMenuItem>
        ))}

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

        {showApproval && (
          <>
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
          </>
        )}

        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onCancel} className="text-destructive">
          <XCircle className="mr-2 h-4 w-4" />
          Cancel Bounty
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ReviewStatusNote({
  status,
}: {
  status: "approved" | "rejected" | "needs_revision";
}) {
  const config = {
    approved: {
      icon: CheckCircle2,
      text: "Approved",
      classes:
        "border-green-200 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-900/20 dark:text-green-300",
    },
    rejected: {
      icon: XCircle,
      text: "Rejected",
      classes:
        "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300",
    },
    needs_revision: {
      icon: FileText,
      text: "Revision requested — bounty back to In Progress",
      classes:
        "border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-900/20 dark:text-orange-300",
    },
  }[status];

  const Icon = config.icon;
  return (
    <div
      className={`flex items-center gap-2 rounded-md border px-3 py-2 ${config.classes}`}
    >
      <Icon className="h-3.5 w-3.5 flex-shrink-0" />
      <p className="text-xs">{config.text}</p>
    </div>
  );
}

export function DuePaymentsView({
  team,
  teamBounties,
  paidBountyIds,
  onPaid,
  onExport,
  bountiesLoading,
}: {
  team: Team;
  teamBounties: Bounty[];
  paidBountyIds: Set<string>;
  onPaid: (bountyIds: string[]) => void;
  onExport: () => void;
  bountiesLoading?: boolean;
}) {
  const teamPays = team.payoutBy === "TEAM";

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Payments due</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Completed bounties waiting to be paid out.
          </p>
        </div>
        {teamPays && (
          <Button
            size="sm"
            variant="outline"
            className="w-fit gap-2"
            onClick={onExport}
          >
            <Download className="h-3.5 w-3.5" />
            Export completed
          </Button>
        )}
      </div>

      {!teamPays && (
        <div className="flex items-start gap-2.5 rounded-lg border bg-muted/30 px-3.5 py-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Platform admins handle payouts for this team. You can switch this
            under Settings → Payouts.
          </p>
        </div>
      )}

      <TeamAuthorizePaymentPanel
        team={team}
        teamBounties={teamBounties.filter((b) => !paidBountyIds.has(b.id))}
        onPaid={onPaid}
        bountiesLoading={bountiesLoading}
      />
    </div>
  );
}

function OverviewTab({
  team,
  teamBounties,
  teamBountiesLoading,
  canManage,
}: {
  team: Team;
  teamBounties: Bounty[];
  teamBountiesLoading: boolean;
  canManage: boolean;
}) {
  const {
    currentUser,
    categories,
    fetchTeamApplications,
    fetchTeamSubmissions,
    acceptApplication,
    rejectApplication,
    reviewWorkSubmission,
    rejectOtherSubmissions,
    teamActivityVersion,
    updateBountyStatus,
    updateBounty,
    approveBounty,
  } = useBounty();

  const [applications, setApplications] = useState<BountyApplication[]>([]);
  const [submissions, setSubmissions] = useState<WorkSubmission[]>([]);
  const [managingBountyId, setManagingBountyId] = useState<string | null>(null);
  const [isManagingApplications, setIsManagingApplications] = useState(false);
  const [isManagingSubmissions, setIsManagingSubmissions] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [editingBounty, setEditingBounty] = useState<Bounty | null>(null);
  const [reviewingSuggestion, setReviewingSuggestion] = useState<Bounty | null>(
    null,
  );
  const [viewingBounty, setViewingBounty] = useState<Bounty | null>(null);
  const [winnerBounty, setWinnerBounty] = useState<Bounty | null>(null);
  const [assigneeSectionBounty, setAssigneeSectionBounty] =
    useState<Bounty | null>(null);

  const [statusFilter, setStatusFilter] = useState<BountyStatus | "ALL">("ALL");
  const [categoryFilter, setCategoryFilter] = useState<string | "ALL">("ALL");
  const [showCancelled, setShowCancelled] = useState(false);
  const [suggestionOnly, setSuggestionOnly] = useState(false);

  const pendingSuggestionCount = teamBounties.filter(
    (b) => b.suggestionReviewStatus === "PENDING",
  ).length;

  const filteredBounties = useMemo(() => {
    let result =
      statusFilter === "ALL"
        ? teamBounties
        : teamBounties.filter((b) => b.status === statusFilter);

    if (statusFilter === "ALL" && !showCancelled) {
      result = result.filter((b) => b.status !== "CANCELLED");
    }
    if (categoryFilter !== "ALL") {
      result = result.filter((b) => b.categoryId === categoryFilter);
    }
    if (suggestionOnly) {
      result = result.filter((b) => b.suggestionReviewStatus === "PENDING");
    }
    return result;
  }, [
    teamBounties,
    statusFilter,
    categoryFilter,
    showCancelled,
    suggestionOnly,
  ]);

  const activeFilterCount =
    (statusFilter !== "ALL" ? 1 : 0) +
    (categoryFilter !== "ALL" ? 1 : 0) +
    (showCancelled ? 1 : 0) +
    (suggestionOnly ? 1 : 0);

  const statusCountFor = (status: BountyStatus | "ALL") =>
    status === "ALL"
      ? teamBounties.length
      : teamBounties.filter((b) => b.status === status).length;

  const resetFilters = () => {
    setStatusFilter("ALL");
    setCategoryFilter("ALL");
    setShowCancelled(false);
    setSuggestionOnly(false);
  };

  const loadActivity = async () => {
    const [apps, subs] = await Promise.all([
      fetchTeamApplications(team.id),
      fetchTeamSubmissions(team.id),
    ]);
    setApplications(apps);
    setSubmissions(subs);
  };

  useEffect(() => {
    loadActivity();
  }, [team.id, teamActivityVersion]);

  const totalPaid = teamBounties
    .filter((b) => b.status === "DONE")
    .reduce((sum, b) => sum + b.bountyAmount, 0);
  const active = teamBounties.filter(
    (b) => b.status === "IN_PROGRESS" || b.status === "IN_REVIEW",
  ).length;

  const pendingApplicationsTotal = applications.filter(
    (a) => a.status === "pending",
  ).length;
  const pendingSubmissionsTotal = submissions.filter(
    (s) => s.status === "pending",
  ).length;

  const managingBounty = teamBounties.find((b) => b.id === managingBountyId);
  const managingApplications = applications.filter(
    (a) => a.bountyId === managingBountyId,
  );
  const managingSubmissions = submissions.filter(
    (s) => s.bountyId === managingBountyId,
  );

  const openApplications = (bountyId: string) => {
    setManagingBountyId(bountyId);
    setIsManagingApplications(true);
  };

  const openSubmissions = (bountyId: string) => {
    setManagingBountyId(bountyId);
    setIsManagingSubmissions(true);
  };

  // Jump straight to the first bounty that actually needs a decision.
  const goToFirstPending = () => {
    const bountyWithPendingApp = teamBounties.find((b) =>
      applications.some((a) => a.bountyId === b.id && a.status === "pending"),
    );
    if (bountyWithPendingApp) {
      openApplications(bountyWithPendingApp.id);
      return;
    }
    const bountyWithPendingSub = teamBounties.find((b) =>
      submissions.some((s) => s.bountyId === b.id && s.status === "pending"),
    );
    if (bountyWithPendingSub) openSubmissions(bountyWithPendingSub.id);
  };

  const handleApplicationAction = async (
    applicationId: string,
    action: "accept" | "reject",
  ) => {
    setIsUpdating(true);
    try {
      if (action === "accept") await acceptApplication(applicationId);
      else await rejectApplication(applicationId);
      await loadActivity();
    } finally {
      setIsUpdating(false);
    }
  };

  const handleSubmissionReview = async (
    submissionId: string,
    action: "approved" | "rejected" | "needs_revision",
    reviewNotes?: string,
  ) => {
    setIsUpdating(true);
    try {
      await reviewWorkSubmission(submissionId, { status: action, reviewNotes });
      await loadActivity();
    } finally {
      setIsUpdating(false);
    }
  };

  const handleRejectOthers = async (submissionId: string) => {
    setIsUpdating(true);
    try {
      await rejectOtherSubmissions(submissionId);
      await loadActivity();
    } finally {
      setIsUpdating(false);
    }
  };

  const handleStatusChange = async (
    bountyId: string,
    newStatus: BountyStatus,
  ) => {
    if (newStatus !== "DONE") {
      updateBountyStatus(bountyId, newStatus);
      return;
    }

    const bounty = teamBounties.find((b) => b.id === bountyId);
    if (!bounty) return;

    const assigneeCount = bounty.assignees?.length ?? 0;

    if (assigneeCount === 0) {
      const hasLegacyAssignee = !!bounty.assigneeUser;
      const createdByHunter = bounty.createdByUser?.role === "HUNTER";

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

  const handleApprovalChange = (bountyId: string, approved: boolean) => {
    approveBounty(bountyId, approved);
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 imd:grid-cols-4">
        <StatCard label="Team leaders" value={String(team.members.length)} />
        <StatCard label="Active bounties" value={String(active)} />
        <StatCard
          label="Paid out"
          value={<ZecAmount amount={totalPaid} className="h-5 w-5" />}
        />
        <StatCard
          label="Treasury"
          value={team.wallet ? "See Treasury tab" : "—"}
        />
      </div>

      {!team.isVerified && <VerificationStatusBanner teamId={team.id} />}

      {/* {canManage &&
        (pendingApplicationsTotal > 0 || pendingSubmissionsTotal > 0) && (
          <button
            onClick={goToFirstPending}
            className="flex w-full items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-left text-sm transition-colors hover:bg-amber-500/10"
          >
            <AlertCircle className="h-4 w-4 flex-shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="text-amber-900 dark:text-amber-200">
              {pendingApplicationsTotal > 0 &&
                `${pendingApplicationsTotal} application${pendingApplicationsTotal !== 1 ? "s" : ""} waiting on you`}
              {pendingApplicationsTotal > 0 &&
                pendingSubmissionsTotal > 0 &&
                " · "}
              {pendingSubmissionsTotal > 0 &&
                `${pendingSubmissionsTotal} submission${pendingSubmissionsTotal !== 1 ? "s" : ""} to review`}
            </span>
          </button>
        )} */}

      <div className="rounded-xl border bg-card overflow-hidden">
        <div className="flex items-center justify-between border-b px-4 py-3 sm:px-6">
          <div>
            <h2 className="text-sm font-semibold">Team bounties</h2>
            <p className="text-xs text-muted-foreground">
              {filteredBounties.length} of {teamBounties.length} posted under{" "}
              {team.name}
            </p>
          </div>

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
                    active={statusFilter === f.status}
                    onClick={() => setStatusFilter(f.status)}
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
                ...categories.map((c) => ({ value: c.name, label: c.name })),
              ]}
              onChange={(v) => setCategoryFilter(v === "" ? "ALL" : v)}
            />

            <div className="space-y-2">
              <FilterSwitch
                id="team-show-cancelled"
                label="Show cancelled"
                checked={showCancelled}
                onCheckedChange={setShowCancelled}
              />
              {(pendingSuggestionCount > 0 || suggestionOnly) && (
                <FilterSwitch
                  id="team-suggestion-only"
                  label="Suggestion review only"
                  hint={`${pendingSuggestionCount} pending`}
                  checked={suggestionOnly}
                  onCheckedChange={setSuggestionOnly}
                />
              )}
            </div>
          </FilterPanel>
        </div>

        <Table>
          <TableHeader className="bg-muted/50">
            <TableRow>
              <TableHead className="py-3 pl-4 sm:pl-6">Bounty</TableHead>
              <TableHead className="hidden md:table-cell">Category</TableHead>
              <TableHead className="hidden sm:table-cell">Status</TableHead>
              <TableHead className="hidden lg:table-cell">Assignee</TableHead>
              <TableHead className="hidden lg:table-cell">
                Applications
              </TableHead>
              <TableHead className="hidden lg:table-cell">
                Submissions
              </TableHead>
              <TableHead className="hidden sm:table-cell text-right">
                Reward
              </TableHead>
              {canManage && (
                <TableHead className="text-right pr-4 sm:pr-6">
                  Actions
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {teamBountiesLoading ? (
              <TableRow>
                <TableCell
                  colSpan={canManage ? 8 : 7}
                  className="text-center py-12 text-muted-foreground"
                >
                  <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                </TableCell>
              </TableRow>
            ) : teamBounties.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={canManage ? 8 : 7}
                  className="text-center py-12"
                >
                  <p className="text-sm font-medium">No bounties yet</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Bounties posted under {team.name} will show up here.
                  </p>
                </TableCell>
              </TableRow>
            ) : filteredBounties.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={canManage ? 8 : 7}
                  className="text-center py-12"
                >
                  <p className="text-sm text-muted-foreground">
                    No bounties match these filters.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={resetFilters}
                  >
                    Clear filters
                  </Button>
                </TableCell>
              </TableRow>
            ) : (
              filteredBounties.map((bounty) => {
                const bountyApps = applications.filter(
                  (a) => a.bountyId === bounty.id,
                );
                const pendingApps = bountyApps.filter(
                  (a) => a.status === "pending",
                ).length;
                const bountySubs = submissions.filter(
                  (s) => s.bountyId === bounty.id,
                );
                const pendingSubs = bountySubs.filter(
                  (s) => s.status === "pending",
                ).length;

                return (
                  <TableRow
                    key={bounty.id}
                    className="hover:bg-muted/30 transition-colors"
                  >
                    <TableCell className="font-medium py-3 pl-4 sm:pl-6 max-w-[180px] sm:max-w-[240px]">
                      <div className="flex items-center gap-3 min-w-0">
                        <TooltipProvider>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Avatar className="h-7 w-7 border flex-shrink-0">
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
                            </TooltipTrigger>
                            <TooltipContent>
                              {displayName(bounty.createdByUser)}
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                        <div className="min-w-0 flex-1">
                          <button
                            className="block w-full truncate text-left hover:underline hover:text-primary transition-colors text-sm font-medium"
                            onClick={() => setEditingBounty(bounty)}
                          >
                            {bounty.title}
                          </button>
                          {bounty.suggestionReviewStatus === "PENDING" && (
                            <Badge
                              variant="outline"
                              className="mt-1 border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-300"
                            >
                              Suggestion pending review
                            </Badge>
                          )}
                          <div className="flex items-center gap-2 mt-1 sm:hidden flex-wrap">
                            <StatusPill status={bounty.status} />
                            <span className="text-[11px] text-muted-foreground">
                              ·
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              <ZecAmount
                                amount={bounty.bountyAmount}
                                className="h-3 w-3"
                              />
                            </span>
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <Badge variant="outline" className="text-xs font-medium">
                        {bounty.categoryId ?? "Uncategorized"}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <StatusPill status={bounty.status} />
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      {bounty.assignees && bounty.assignees.length > 0 ? (
                        <button
                          className="flex items-center gap-2 hover:opacity-75 transition-opacity"
                          onClick={() => setAssigneeSectionBounty(bounty)}
                        >
                          <div className="flex items-center">
                            {bounty.assignees.slice(0, 3).map((a, i) => (
                              <Avatar
                                key={a.userId}
                                className="h-6 w-6 border-2 border-background"
                                style={{
                                  marginLeft: i === 0 ? 0 : "-8px",
                                  zIndex: 3 - i,
                                }}
                              >
                                <AvatarImage
                                  src={
                                    a.user?.avatar || "/placeholder-user.jpg"
                                  }
                                />
                                <AvatarFallback className="text-[9px]">
                                  {displayName(a.user)[0]}
                                </AvatarFallback>
                              </Avatar>
                            ))}
                            {bounty.assignees.length > 3 && (
                              <div
                                className="h-6 w-6 rounded-full bg-muted border-2 border-background flex items-center justify-center text-[9px] font-bold text-muted-foreground"
                                style={{ marginLeft: "-8px" }}
                              >
                                +{bounty.assignees.length - 3}
                              </div>
                            )}
                          </div>
                          <span className="text-xs font-medium">
                            {bounty.assignees.length === 1
                              ? displayName(bounty.assignees[0].user)
                              : `${bounty.assignees.length} assignees`}
                          </span>
                        </button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs gap-1 px-2 border border-dashed"
                          onClick={() => setAssigneeSectionBounty(bounty)}
                        >
                          <UserPlus className="h-3 w-3" /> Assign
                        </Button>
                      )}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <CountPill
                        count={bountyApps.length}
                        pending={pendingApps}
                        icon={Users}
                        emptyLabel="None"
                        onClick={() => openApplications(bounty.id)}
                      />
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <CountPill
                        count={bountySubs.length}
                        pending={pendingSubs}
                        icon={Upload}
                        emptyLabel="None"
                        onClick={() => openSubmissions(bounty.id)}
                      />
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-right tabular-nums text-sm">
                      <ZecAmount
                        amount={bounty.bountyAmount}
                        className="h-4 w-4"
                      />
                    </TableCell>
                    {canManage && (
                      <TableCell className="text-right pr-4 sm:pr-6">
                        <TeamBountyActionsMenu
                          bounty={bounty}
                          pendingApps={pendingApps}
                          pendingSubs={pendingSubs}
                          showApproval={currentUser?.role === "ADMIN"}
                          onView={() => setViewingBounty(bounty)}
                          onEdit={() => setEditingBounty(bounty)}
                          onReviewSuggestion={() =>
                            setReviewingSuggestion(bounty)
                          }
                          onStatusChange={(status) =>
                            handleStatusChange(bounty.id, status)
                          }
                          onApprovalChange={(approved) =>
                            handleApprovalChange(bounty.id, approved)
                          }
                          onViewApplications={() => openApplications(bounty.id)}
                          onViewSubmissions={() => openSubmissions(bounty.id)}
                          onCancel={() =>
                            handleStatusChange(bounty.id, "CANCELLED")
                          }
                        />
                      </TableCell>
                    )}
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <TeamsEditBountyModal
        bounty={editingBounty}
        open={!!editingBounty}
        onOpenChange={(open) => {
          if (!open) setEditingBounty(null);
        }}
      />

      <TeamsEditBountyModal
        bounty={assigneeSectionBounty}
        open={!!assigneeSectionBounty}
        defaultSection="assignees"
        onOpenChange={(open) => {
          if (!open) setAssigneeSectionBounty(null);
        }}
      />

      <ReviewBountySuggestionModal
        bounty={reviewingSuggestion}
        teamId={team.id}
        open={!!reviewingSuggestion}
        onOpenChange={(open) => {
          if (!open) setReviewingSuggestion(null);
        }}
      />

      <BountyDetailModal
        bounty={viewingBounty}
        open={!!viewingBounty}
        onOpenChange={(open) => {
          if (!open) setViewingBounty(null);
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

      {/* ── Applications dialog ── */}
      <Dialog
        open={isManagingApplications}
        onOpenChange={setIsManagingApplications}
      >
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader className="pb-3 border-b">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <Users className="w-4 h-4 mt-0.5 text-muted-foreground flex-shrink-0" />
                <div>
                  <DialogTitle className="text-base font-medium leading-tight">
                    Applications
                  </DialogTitle>
                  {managingBounty && (
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {managingBounty.title} · {managingApplications.length}{" "}
                      applicant{managingApplications.length !== 1 ? "s" : ""}
                    </p>
                  )}
                </div>
              </div>
              {managingBounty && (
                <span className="text-xs text-muted-foreground flex-shrink-0">
                  <ZecAmount
                    amount={managingBounty.bountyAmount}
                    className="h-3 w-3"
                  />
                </span>
              )}
            </div>
          </DialogHeader>

          <div className="flex flex-col gap-2 py-2">
            {managingApplications.length > 0 ? (
              managingApplications.map((application) => (
                <div
                  key={application.id}
                  className="border rounded-lg px-3.5 py-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <ProfileLink
                        user={application.applicantUser}
                        className="inline-flex flex-shrink-0"
                        newTab
                      >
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
                      </ProfileLink>
                      <div className="min-w-0">
                        <ProfileLink
                          user={application.applicantUser}
                          className="block min-w-0 hover:underline"
                          newTab
                        >
                          <p className="truncate text-sm font-medium leading-tight">
                            {displayName(application.applicantUser)}
                          </p>
                        </ProfileLink>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Applied{" "}
                          {format(
                            new Date(application.appliedAt),
                            "MMM d, yyyy",
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <Badge
                        variant="outline"
                        className={`text-[10px] px-2 py-0.5 rounded-full ${
                          application.status === "accepted"
                            ? "text-green-700 dark:text-green-400 border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-900/20"
                            : application.status === "rejected"
                              ? "text-red-700 dark:text-red-400 border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-900/20"
                              : "text-yellow-700 dark:text-yellow-400 border-yellow-300 dark:border-yellow-800 bg-yellow-50 dark:bg-yellow-900/20"
                        }`}
                      >
                        {application.status || "pending"}
                      </Badge>
                      {application.status === "pending" && (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-[11px] gap-1 border border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400"
                            onClick={() =>
                              handleApplicationAction(application.id, "accept")
                            }
                            disabled={isUpdating}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Accept
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-[11px] gap-1 border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400"
                            onClick={() =>
                              handleApplicationAction(application.id, "reject")
                            }
                            disabled={isUpdating}
                          >
                            <XCircle className="w-3 h-3" />
                            Decline
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  <p className="mt-2.5 text-xs text-muted-foreground leading-relaxed pl-[42px] ml-3.5 border-l-2 wrap-anywhere">
                    {application.message}
                  </p>
                </div>
              ))
            ) : (
              <div className="flex flex-col items-center py-10 text-center">
                <Users className="w-9 h-9 text-muted-foreground/40 mb-3" />
                <p className="text-sm font-medium">No applications yet</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  You'll see people here once they apply for this bounty.
                </p>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Submissions dialog ── */}
      <Dialog
        open={isManagingSubmissions}
        onOpenChange={setIsManagingSubmissions}
      >
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader className="pb-3 border-b">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <Upload className="w-4 h-4 mt-0.5 text-muted-foreground flex-shrink-0" />
                <div>
                  <DialogTitle className="text-base font-medium leading-tight">
                    Submissions
                  </DialogTitle>
                  {managingBounty && (
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {managingBounty.title} · {managingSubmissions.length}{" "}
                      submission{managingSubmissions.length !== 1 ? "s" : ""}
                    </p>
                  )}
                </div>
              </div>
              {managingBounty && (
                <span className="text-xs text-muted-foreground flex-shrink-0">
                  <ZecAmount
                    amount={managingBounty.bountyAmount}
                    className="h-3 w-3"
                  />
                </span>
              )}
            </div>
          </DialogHeader>

          <div className="flex flex-col gap-2 py-2">
            {managingSubmissions.length > 0 ? (
              managingSubmissions.map((submission) => (
                <div
                  key={submission.id}
                  className="border rounded-lg px-3.5 py-3 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <ProfileLink
                        user={submission.submitterUser}
                        className="inline-flex flex-shrink-0"
                        newTab
                      >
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
                      </ProfileLink>
                      <div className="min-w-0">
                        <ProfileLink
                          user={submission.submitterUser}
                          className="block min-w-0 hover:underline"
                          newTab
                        >
                          <p className="truncate text-sm font-medium leading-tight">
                            {displayName(submission.submitterUser)}
                          </p>
                        </ProfileLink>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {format(
                            new Date(submission.submittedAt),
                            "MMM d, yyyy",
                          )}
                        </p>
                      </div>
                    </div>
                    <Badge
                      variant="outline"
                      className={`text-[10px] px-2 py-0.5 rounded-full flex-shrink-0 ${
                        submission.status === "approved"
                          ? "text-green-700 dark:text-green-400 border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-900/20"
                          : submission.status === "rejected"
                            ? "text-red-700 dark:text-red-400 border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-900/20"
                            : submission.status === "needs_revision"
                              ? "text-orange-700 dark:text-orange-400 border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-900/20"
                              : "text-yellow-700 dark:text-yellow-400 border-yellow-300 dark:border-yellow-800 bg-yellow-50 dark:bg-yellow-900/20"
                      }`}
                    >
                      {submission.status}
                    </Badge>
                  </div>

                  <p className="text-xs text-muted-foreground leading-relaxed break-words whitespace-pre-wrap pl-[42px] ml-[14px] border-l-2">
                    {submission.description}
                  </p>

                  {parseLinks(submission.deliverableUrl).map((link) => (
                    <a
                      key={link}
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="..."
                    >
                      <ExternalLink className="w-3 h-3 flex-shrink-0" />
                      {link}
                    </a>
                  ))}

                  {submission.status === "pending" && (
                    <div className="border-t pt-3 space-y-2.5">
                      <Textarea
                        id={`team-review-notes-${submission.id}`}
                        placeholder="Add feedback for the submitter..."
                        className="text-sm min-h-[64px]"
                        rows={2}
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={() => {
                            const textarea = document.getElementById(
                              `team-review-notes-${submission.id}`,
                            ) as HTMLTextAreaElement;
                            handleSubmissionReview(
                              submission.id,
                              "approved",
                              textarea?.value,
                            );
                          }}
                          disabled={isUpdating}
                          className="flex-1 bg-green-600 hover:bg-green-700 text-white"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const textarea = document.getElementById(
                              `team-review-notes-${submission.id}`,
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
                          <FileText className="w-3.5 h-3.5 mr-1.5" />
                          Revise
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => {
                            const textarea = document.getElementById(
                              `team-review-notes-${submission.id}`,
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
                          <XCircle className="w-3.5 h-3.5 mr-1.5" />
                          Reject
                        </Button>
                      </div>
                    </div>
                  )}

                  {submission.status === "approved" && (
                    <div className="space-y-2">
                      <ReviewStatusNote status="approved" />

                      {submissions.some(
                        (s) =>
                          s.bountyId === submission.bountyId &&
                          s.id !== submission.id &&
                          s.status === "pending",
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
                    <ReviewStatusNote status="rejected" />
                  )}

                  {submission.status === "needs_revision" && (
                    <ReviewStatusNote status="needs_revision" />
                  )}
                </div>
              ))
            ) : (
              <div className="flex flex-col items-center py-10 text-center">
                <Upload className="w-9 h-9 text-muted-foreground/40 mb-3" />
                <p className="text-sm font-medium">No submissions yet</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Work submitted against this bounty will show up here.
                </p>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BountyProgramTab({
  team,
  teamBounties,
  teamBountiesLoading,
  canManage,
}: {
  team: Team;
  teamBounties: Bounty[];
  teamBountiesLoading: boolean;
  canManage: boolean;
}) {
  const { teamBountiesHasMore } = useBounty();
  const [selectedBounty, setSelectedBounty] = useState<Bounty | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const {
    pageItems: pagedBounties,
    page,
    totalPages,
    setPage,
  } = usePagination(teamBounties, 12);

  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
      <div className="min-w-0 flex-1">
        <h2 className="mb-4 text-sm font-semibold text-muted-foreground">
          {teamBounties.length}{" "}
          {teamBounties.length === 1 ? "bounty" : "bounties"}
        </h2>

        {teamBountiesLoading ? (
          <div className="flex justify-center rounded-xl border border-dashed px-4 py-10 bg-muted/20">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : teamBounties.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground bg-muted/20">
            No bounties posted for this team yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 imd:grid-cols-3">
            {pagedBounties.map((bounty) => (
              <BountyCard
                key={bounty.id}
                bounty={bounty}
                viewMode="grid"
                onClick={() => {
                  setSelectedBounty(bounty);
                  setIsDetailModalOpen(true);
                }}
              />
            ))}
          </div>
        )}

        <Pagination
          page={page}
          totalPages={totalPages}
          onPageChange={setPage}
          hasMore={!!teamBountiesHasMore[team.id]}
          className="pt-4"
        />
      </div>

      <div className="w-full shrink-0 lg:sticky lg:top-6 lg:w-[300px] xl:w-[340px]">
        <TeamActivityFeed teamId={team.id} canManage={canManage} />
      </div>

      <BountyDetailModal
        bounty={selectedBounty}
        open={isDetailModalOpen}
        onOpenChange={setIsDetailModalOpen}
      />
    </div>
  );
}

const RECENT_LIMIT = 5;

function newest<T>(
  items: T[],
  getDate: (item: T) => string | Date,
  limit = RECENT_LIMIT,
) {
  return [...items]
    .sort(
      (a, b) => new Date(getDate(b)).getTime() - new Date(getDate(a)).getTime(),
    )
    .slice(0, limit);
}

function TeamActivityFeed({
  teamId,
  canManage,
}: {
  teamId: string;
  canManage: boolean;
}) {
  const {
    fetchTeamApplications,
    fetchTeamSubmissions,
    acceptApplication,
    rejectApplication,
    reviewWorkSubmission,
    teamActivityVersion,
  } = useBounty();
  const [applications, setApplications] = useState<BountyApplication[]>([]);
  const [submissions, setSubmissions] = useState<WorkSubmission[]>([]);
  const [loading, setLoading] = useState(false);
  const [actioningId, setActioningId] = useState<string | null>(null);

  const loadActivity = async () => {
    setLoading(true);
    try {
      const [apps, subs] = await Promise.all([
        fetchTeamApplications(teamId),
        fetchTeamSubmissions(teamId),
      ]);
      setApplications(apps);
      setSubmissions(subs);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadActivity();
  }, [teamId, teamActivityVersion]);

  const pendingApplications = applications.filter(
    (a) => a.status === "pending",
  );
  const pendingSubmissions = submissions.filter((s) => s.status === "pending");

  const recentApplications = useMemo(
    () => newest(applications, (a) => a.appliedAt),
    [applications],
  );
  const recentSubmissions = useMemo(
    () => newest(submissions, (s) => s.submittedAt),
    [submissions],
  );

  const handleAccept = async (id: string) => {
    setActioningId(id);
    try {
      await acceptApplication(id);
      await loadActivity();
    } finally {
      setActioningId(null);
    }
  };

  const handleReject = async (id: string) => {
    setActioningId(id);
    try {
      await rejectApplication(id);
      await loadActivity();
    } finally {
      setActioningId(null);
    }
  };

  const handleReview = async (
    id: string,
    status: "approved" | "rejected" | "needs_revision",
  ) => {
    setActioningId(id);
    try {
      await reviewWorkSubmission(id, { status });
      await loadActivity();
    } finally {
      setActioningId(null);
    }
  };

  if (loading) {
    return (
      <div className="mb-6 flex items-center gap-2 rounded-xl border bg-card px-4 py-3 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Loading team activity...
      </div>
    );
  }

  if (applications.length === 0 && submissions.length === 0) return null;

  return (
    <div className="mb-6 space-y-5 rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Team activity
        </h3>
        <span className="text-[11px] text-muted-foreground">
          {pendingApplications.length + pendingSubmissions.length} pending
        </span>
      </div>

      {applications.length > 0 && (
        <div>
          <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
            Applications ({recentApplications.length} of {applications.length})
          </h4>
          <div className="space-y-2">
            {recentApplications.map((app) => (
              <div key={app.id} className="rounded-lg border bg-muted/20 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">
                      {app.applicantUser?.nickname ||
                        app.applicantUser?.name ||
                        "Unknown"}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      on {app.bounty?.title ?? "Unknown bounty"}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {app.message}
                    </p>
                  </div>
                  <Badge
                    variant="outline"
                    className={`shrink-0 text-[11px] ${applicationStatusClass(app.status)}`}
                  >
                    {app.status}
                  </Badge>
                </div>
                {canManage && app.status === "pending" && (
                  <div className="mt-2.5 flex gap-2">
                    <Button
                      size="sm"
                      className="h-7 rounded-md text-[11px]"
                      onClick={() => handleAccept(app.id)}
                      disabled={actioningId === app.id}
                    >
                      Accept
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      className="h-7 rounded-md text-[11px]"
                      onClick={() => handleReject(app.id)}
                      disabled={actioningId === app.id}
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {submissions.length > 0 && (
        <div>
          <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
            Submissions ({recentSubmissions.length} of {submissions.length})
          </h4>
          <div className="space-y-2">
            {recentSubmissions.map((sub) => (
              <div key={sub.id} className="rounded-lg border bg-muted/20 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">
                      {sub.submitterUser?.nickname ||
                        sub.submitterUser?.name ||
                        "Unknown"}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      on {sub.bounty?.title ?? "Unknown bounty"}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {sub.description}
                    </p>
                    {parseLinks(sub.deliverableUrl).map((link) => (
                      <a
                        key={link}
                        href={link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 block break-all text-[11px] text-primary hover:underline"
                      >
                        {link}
                      </a>
                    ))}
                  </div>
                  <Badge
                    variant="outline"
                    className={`shrink-0 text-[11px] ${submissionStatusClass(sub.status)}`}
                  >
                    {sub.status}
                  </Badge>
                </div>
                {canManage && sub.status === "pending" && (
                  <div className="mt-2.5 flex gap-2">
                    <Button
                      size="sm"
                      className="h-7 rounded-md text-[11px]"
                      onClick={() => handleReview(sub.id, "approved")}
                      disabled={actioningId === sub.id}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 rounded-md text-[11px]"
                      onClick={() => handleReview(sub.id, "needs_revision")}
                      disabled={actioningId === sub.id}
                    >
                      Needs revision
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      className="h-7 rounded-md text-[11px]"
                      onClick={() => handleReview(sub.id, "rejected")}
                      disabled={actioningId === sub.id}
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function TeamRecoveryGate({ team, isOwner }: { team: Team; isOwner: boolean }) {
  const {
    currentUser,
    recoveryApprovals,
    fetchRecoveryApproval,
    requestRecoveryApproval,
    approveRecoveryApproval,
    cancelRecoveryApproval,
    requestTeamRecoveryOtp,
    verifyTeamRecoveryOtp,
  } = useBounty();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approval = recoveryApprovals[team.id] ?? null;

  useEffect(() => {
    fetchRecoveryApproval(team.id);
  }, [team.id]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      setError(e?.message ?? "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const wrap = (children: React.ReactNode) => (
    <div className="space-y-3 rounded-xl border bg-card p-5">
      <h3 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
        Recovery information
      </h3>
      {children}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );

  if (!approval) {
    if (!isOwner) {
      return wrap(
        <p className="text-xs text-muted-foreground">
          The owner can request access to the seed phrase. You'll be asked to
          approve with your passkey.
        </p>,
      );
    }
    const eligible = team.members.filter(
      (m) => m.role === "OWNER" || m.role === "ADMIN",
    ).length;
    const needed = Math.min(3, eligible);
    return wrap(
      <>
        <p className="text-xs text-muted-foreground">
          Viewing the seed phrase needs passkey approval from {needed} of{" "}
          {eligible} owners/admins
          {eligible < 3
            ? " (all of them, since the team has fewer than 3)"
            : ""}
          .
        </p>
        <Button
          size="sm"
          disabled={busy}
          onClick={() => run(() => requestRecoveryApproval(team.id))}
        >
          {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          Request approval
        </Button>
      </>,
    );
  }

  const isRequester = approval.requesterId === currentUser?.id;
  const iSigned = !!currentUser && approval.signedIds.includes(currentUser.id);
  const canSign =
    !!currentUser && approval.approvers.some((a) => a.id === currentUser.id);

  if (approval.status === "APPROVED" && isRequester) {
    return wrap(
      <>
        <p className="text-xs text-muted-foreground">
          Approved. Verify by email to reveal. This expires shortly and works
          once.
        </p>
        <RecoveryPanel
          key={approval.id}
          requestOtp={() => requestTeamRecoveryOtp(team.id, approval.id)}
          verifyOtp={(otp) => verifyTeamRecoveryOtp(team.id, otp, approval.id)}
        />
      </>,
    );
  }

  return wrap(
    <>
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">
          {approval.status === "APPROVED"
            ? "Approved, waiting for the requester"
            : `${Math.min(approval.signedCount ?? approval.signedIds.length, approval.threshold)} / ${approval.threshold} signed`}
        </span>
        <span className="text-[11px] text-muted-foreground">
          Expires {format(new Date(approval.expiresAt), "HH:mm")}
        </span>
      </div>
      <div className="divide-y rounded-lg border">
        {approval.approvers.map((a) => (
          <div
            key={a.id}
            className="flex items-center justify-between px-3 py-2"
          >
            <span className="text-sm">{displayName(a as any)}</span>
            {approval.signedIds.includes(a.id) ? (
              <CheckCircle2 className="h-4 w-4 text-green-600" />
            ) : (
              <Clock className="h-4 w-4 text-muted-foreground" />
            )}
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        {approval.status === "OPEN" && canSign && !iSigned && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() => run(() => approveRecoveryApproval(team.id))}
          >
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Approve with passkey
          </Button>
        )}
        {isRequester && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              run(() => cancelRecoveryApproval(team.id, approval.id))
            }
          >
            Cancel request
          </Button>
        )}
      </div>
    </>,
  );
}

type ActivityEvent = {
  id: number;
  at: string;
  event: string;
  actorId: string | null;
  data: {
    candidateId?: string;
    executorId?: string;
    revealerId?: string;
    totalZat?: number;
    itemCount?: number;
    wasStatus?: string;
  };
};

function PasskeyActivityTab({ team }: { team: Team }) {
  const [view, setView] = useState<"payout" | "recovery">("payout");

  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [users, setUsers] = useState<Record<string, any>>({});
  const [cursor, setCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async (next?: number | null, kind = view) => {
    setLoading(true);
    setError(null);
    try {
      const q = `?kind=${kind}${next ? `&cursor=${next}` : ""}`;
      const json = await api(`/teams/${team.id}/passkey-activity${q}`);
      setEvents((prev) => (next ? [...prev, ...json.events] : json.events));
      setUsers((prev) => ({ ...prev, ...json.users }));
      setCursor(json.nextCursor);
    } catch (e: any) {
      setError(e?.message ?? "Failed to load activity");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setEvents([]);
    setCursor(null);
    load();
  }, [team.id, view]);

  const name = (id?: string | null) =>
    id && users[id] ? displayName(users[id]) : "Someone";

  const kind = (e: string) =>
    e.startsWith("recovery.")
      ? "Recovery"
      : e.startsWith("key.")
        ? "Passkey"
        : "Payout";

  const describeEvent = (e: ActivityEvent) => {
    const d = e.data;
    const zec =
      d.totalZat !== undefined ? ` · ${(d.totalZat / 1e8).toFixed(4)} ZEC` : "";
    switch (e.event) {
      case "round.opened":
        return `opened a payout round (${d.itemCount ?? "?"} bounties${zec})`;
      case "vote.cast":
        return `voted for ${name(d.candidateId)} to process a payout`;
      case "round.decided":
        return `cast the deciding vote: ${name(d.executorId)} will process the payout`;
      case "round.cancelled":
        return `cancelled a payout round${d.wasStatus ? ` (was ${d.wasStatus})` : ""}`;
      case "round.executed":
        return `executed a payout (${d.itemCount ?? "?"} bounties)`;
      case "recovery.requested":
        return "opened a seed phrase access request";
      case "recovery.vote":
        return `approved ${name(d.revealerId)} viewing the seed phrase`;
      case "recovery.approved":
        return `gave the final approval: ${name(d.revealerId)} may view the seed phrase`;
      case "recovery.cancelled":
        return "cancelled a seed phrase access request";
      case "recovery.otp_sent":
        return "requested the email code to view the seed phrase";
      case "recovery.revealed":
        return "viewed the seed phrase";
      case "key.enrolled":
        return "enrolled a payout passkey";
      case "key.revoked":
        return "revoked a payout passkey";
      default:
        return e.event.replace(/[._]/g, " ");
    }
  };

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold">Passkey activity</h2>
          <p className="text-xs text-muted-foreground">
            Payout votes and seed phrase access, from the tamper-evident audit
            log.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={() => load()}
        >
          {loading ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="mr-1.5 h-4 w-4" />
          )}
          Refresh
        </Button>
      </div>

      <div className="mb-4 flex w-fit items-center gap-1 rounded-lg border bg-muted/40 p-1">
        {(
          [
            ["payout", "Payout activity"],
            ["recovery", "Recovery activity"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setView(key)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${
              view === key
                ? "bg-background shadow-sm text-foreground"
                : "text-muted-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <p className="mb-3 text-xs text-destructive">{error}</p>}

      {events.length === 0 && !loading ? (
        <p className="rounded-xl border border-dashed bg-muted/20 px-4 py-10 text-center text-sm text-muted-foreground">
          No {view} activity yet.
        </p>
      ) : (
        <div className="divide-y rounded-xl border bg-card">
          {events.map((e) => (
            <div key={e.id} className="flex items-start gap-3 px-4 py-3">
              <Avatar className="h-8 w-8 shrink-0 border">
                <AvatarImage
                  src={(e.actorId && users[e.actorId]?.avatar) || undefined}
                />
                <AvatarFallback className="text-[10px]">
                  {initials(name(e.actorId))}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="text-sm">
                  <span className="font-medium">{name(e.actorId)}</span>{" "}
                  {describeEvent(e)}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {format(new Date(e.at), "MMM d, yyyy 'at' HH:mm")}
                </p>
              </div>
              <Badge variant="outline" className="shrink-0 text-[10px]">
                {kind(e.event)}
              </Badge>
            </div>
          ))}
        </div>
      )}

      {cursor && (
        <div className="mt-3 flex justify-center">
          <Button
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => load(cursor)}
          >
            Load more
          </Button>
        </div>
      )}
    </div>
  );
}

function LeadersTab({ team, canManage }: { team: Team; canManage: boolean }) {
  const { addTeamMembers, removeTeamMember, users, fetchUsers } = useBounty();
  const [showInvite, setShowInvite] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [inviteRole, setInviteRole] = useState<"ADMIN" | "MEMBER">("MEMBER");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetchUsers();
  }, []);

  const memberIds = new Set(team.members.map((m) => m.userId));
  const candidates = users.filter(
    (u) => (u.role === "TEAM" || u.role === "ADMIN") && !memberIds.has(u.id),
  );

  const handleInvite = async () => {
    if (!selectedUserId) return;
    setSubmitting(true);
    try {
      await addTeamMembers(team.id, [selectedUserId], inviteRole);
      setShowInvite(false);
      setSelectedUserId("");
    } catch (err) {
      console.error(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-muted-foreground">
          {team.members.length}{" "}
          {team.members.length === 1 ? "leader" : "leaders"}
        </h2>
        {canManage && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowInvite(true)}
          >
            <UserPlus className="mr-1.5 h-4 w-4" /> Invite leader
          </Button>
        )}
      </div>

      <div className="divide-y rounded-xl border bg-card">
        {team.members.map((member: TeamMember) => (
          <div
            key={member.userId}
            className="flex items-center justify-between gap-4 px-4 py-3"
          >
            <div className="flex items-center gap-3">
              <Avatar className="h-9 w-9 border">
                <AvatarImage src={(member as any).user?.avatar || undefined} />
                <AvatarFallback className="text-xs">
                  {initials(
                    (member as any).user?.name ||
                      (member as any).user?.email ||
                      "?",
                  )}
                </AvatarFallback>
              </Avatar>
              <div>
                <div className="text-sm font-medium">
                  {(member as any).user?.name || "Unnamed"}
                </div>
                <div className="text-xs text-muted-foreground">
                  {(member as any).user?.email}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge
                variant="outline"
                className={`shrink-0 text-[11px] ${roleBadgeClass(member.role)}`}
              >
                {member.role}
              </Badge>
              {canManage && member.role !== "OWNER" && (
                <button
                  type="button"
                  onClick={() => removeTeamMember(team.id, member.userId)}
                  className="text-xs text-red-500 hover:text-red-600"
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <Dialog open={showInvite} onOpenChange={setShowInvite}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Invite member</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="invite-user" className="text-xs">
                User
              </Label>
              <select
                id="invite-user"
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="h-10 w-full rounded-md border bg-background px-3 text-sm outline-none focus:border-primary"
              >
                <option value="">Select a user...</option>
                {candidates.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name || u.email}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invite-role" className="text-xs">
                Role
              </Label>
              <select
                id="invite-role"
                value={inviteRole}
                onChange={(e) =>
                  setInviteRole(e.target.value as "ADMIN" | "MEMBER")
                }
                className="h-10 w-full rounded-md border bg-background px-3 text-sm outline-none focus:border-primary"
              >
                <option value="MEMBER">Member</option>
                <option value="ADMIN">Admin</option>
              </select>
            </div>
          </div>

          <div className="mt-2 flex justify-end gap-3">
            <Button variant="outline" onClick={() => setShowInvite(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleInvite}
              disabled={!selectedUserId || submitting}
            >
              {submitting ? "Inviting..." : "Invite"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CommunityTab({ team }: { team: Team }) {
  const { fetchTeamCommunity } = useBounty();
  const [community, setCommunity] = useState<TeamFavorite[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetchTeamCommunity(team.id)
      .then(setCommunity)
      .finally(() => setLoading(false));
  }, [team.id]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-muted-foreground">
          {community.length} {community.length === 1 ? "member" : "members"}
        </h2>
      </div>

      {community.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground bg-muted/20">
          No one has joined {team.name}'s community yet. Favoriting this team
          adds someone here.
        </p>
      ) : (
        <div className="divide-y rounded-xl border bg-card">
          {community.map((fav) => (
            <div
              key={fav.id}
              className="flex items-center justify-between gap-4 px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <Avatar className="h-9 w-9 border">
                  <AvatarImage src={fav.user?.avatar || undefined} />
                  <AvatarFallback className="text-xs">
                    {initials(displayName(fav.user))}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <div className="text-sm font-medium">
                    {displayName(fav.user)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {fav.user?.email}
                  </div>
                </div>
              </div>
              <span className="text-[11px] text-muted-foreground">
                Joined {format(new Date(fav.createdAt), "MMM d, yyyy")}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TeamWalletModal({
  open,
  onOpenChange,
  team,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  team: Team;
}) {
  const { createTeamWallet, importTeamWallet, deleteTeamWallet, fetchTeams } =
    useBounty();
  const [tab, setTab] = useState<"new" | "import">("new");
  const [accountName, setAccountName] = useState("");
  const [chain, setChain] = useState("mainnet");
  const [serverUrl, setServerUrl] = useState("https://zec.rocks:443");
  const [seedPhrase, setSeedPhrase] = useState("");
  const [birthdayHeight, setBirthdayHeight] = useState("");
  const [loading, setLoading] = useState(false);
  const [showSeed, setShowSeed] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setTab("new");
      setAccountName("");
      setChain("mainnet");
      setServerUrl("https://zec.rocks:443");
      setSeedPhrase("");
      setBirthdayHeight("");
      setShowSeed(false);
      setConfirmReplace(false);
      setError(null);
    }
  }, [open]);

  const doSubmit = async () => {
    setLoading(true);
    setError(null);
    const replace = !!team.wallet;

    try {
      if (tab === "import") {
        await importTeamWallet(team.id, {
          accountName: accountName.trim(),
          seedPhrase: seedPhrase.trim(),
          chain,
          serverUrl,
          replace,
          ...(birthdayHeight && {
            birthdayHeight: parseInt(birthdayHeight, 10),
          }),
        });
      } else {
        await createTeamWallet(team.id, {
          accountName: accountName.trim(),
          chain,
          serverUrl,
          replace,
        });
      }
      onOpenChange(false);
      try {
        localStorage.setItem(`walletImportedAt:${team.id}`, String(Date.now()));
      } catch {}
      window.location.reload();
    } catch (err: any) {
      setError(err?.message || "Something went wrong");
    } finally {
      // Re-sync with the server either way, so the UI shows whether the old
      // wallet is still there after a failed replace.
      await fetchTeams().catch(() => {});
      setLoading(false);
      setConfirmReplace(false);
    }
  };

  const handleSubmit = () => {
    setError(null);
    if (!accountName.trim()) return setError("Account name is required");

    if (tab === "import") {
      const words = seedPhrase.trim().split(/\s+/).filter(Boolean);
      if (words.length !== 24) return setError("Seed phrase must be 24 words");

      if (birthdayHeight && !/^\d+$/.test(birthdayHeight.trim())) {
        return setError("Birthday height must be a whole number");
      }
    }

    if (team.wallet && !confirmReplace) {
      setConfirmReplace(true);
      return;
    }

    doSubmit();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-lg rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wallet className="h-5 w-5" />
            {team.wallet ? "Replace" : "Add"} Team Wallet for {team.name}
          </DialogTitle>
        </DialogHeader>

        {team.wallet && confirmReplace ? (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
              <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
              <p className="text-sm text-destructive">
                This will permanently delete the current wallet (
                <strong>{team.wallet.accountName}</strong>) and its transaction
                data, then {tab === "import" ? "import" : "create"} the new one.
                Make sure you have the old wallet's seed phrase backed up. This
                can't be undone.
              </p>
            </div>
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
        ) : (
          <div className="space-y-4 py-2">
            <div className="flex gap-1 p-1 bg-muted rounded-lg">
              {(["new", "import"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    tab === t
                      ? "bg-background shadow-sm text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t === "new" ? "New Wallet" : "Import Seed"}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>Account Name *</Label>
                <Input
                  placeholder="e.g. Team Main"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Chain</Label>
                  <Select
                    value={chain}
                    onValueChange={(v) => {
                      setChain(v);
                      setServerUrl(
                        v === "mainnet"
                          ? "https://zec.rocks:443"
                          : "https://testnet.zec.rocks:443",
                      );
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="mainnet">Mainnet</SelectItem>
                      <SelectItem value="testnet">Testnet</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Server URL</Label>
                  <Input
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder="https://zec.rocks:443"
                  />
                </div>
              </div>

              {tab === "import" && (
                <>
                  <div className="space-y-1.5">
                    <Label>Seed Phrase (24 words) *</Label>
                    <div className="relative">
                      {!showSeed && seedPhrase && (
                        <div className="absolute inset-0 z-10 flex items-center px-3 py-2 pointer-events-none">
                          <span className="text-sm tracking-[0.3em] text-foreground select-none break-all leading-relaxed">
                            {"•".repeat(
                              seedPhrase.trim().split(/\s+/).filter(Boolean)
                                .length * 4,
                            )}
                          </span>
                        </div>
                      )}
                      <Textarea
                        rows={3}
                        placeholder={
                          showSeed ? "Enter your 24-word seed phrase..." : ""
                        }
                        value={seedPhrase}
                        onChange={(e) => setSeedPhrase(e.target.value)}
                        className={`font-mono text-sm resize-none pr-10 ${
                          !showSeed && seedPhrase
                            ? "text-transparent caret-foreground"
                            : ""
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowSeed((v) => !v)}
                        className="absolute top-2 right-2 p-1 rounded text-muted-foreground hover:text-foreground transition-colors z-20"
                      >
                        {showSeed ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Your seed phrase is never stored.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Birthday Height (optional)</Label>
                    <Input
                      type="number"
                      placeholder="e.g. 1500000"
                      value={birthdayHeight}
                      onChange={(e) => setBirthdayHeight(e.target.value)}
                    />
                  </div>
                </>
              )}
              {error && <p className="text-xs text-destructive">{error}</p>}
            </div>
          </div>
        )}

        <div className="mt-2 flex justify-end gap-2">
          <Button
            variant="outline"
            onClick={() =>
              confirmReplace ? setConfirmReplace(false) : onOpenChange(false)
            }
            disabled={loading}
          >
            {confirmReplace ? "Back" : "Cancel"}
          </Button>
          <Button
            variant={confirmReplace ? "destructive" : "default"}
            onClick={handleSubmit}
            disabled={loading}
          >
            {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {confirmReplace
              ? "Delete & Replace"
              : tab === "import"
                ? "Import Wallet"
                : "Create Wallet"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TreasuryTab({
  team,
  teamBounties,
  canManage,
  isOwner,
  isTeamLeader,
}: {
  team: Team;
  teamBounties: Bounty[];
  canManage: boolean;
  isOwner: boolean;
  isTeamLeader: boolean;
}) {
  const {
    deleteTeamWallet,
    fetchTeamBounties,
    fetchTeamTransactionHashes,
    teamPaymentIDs,
    teamPaymentChain,
    teamPaymentServerUrl,
    teamPaymentRecords,
    fetchTeamPaymentRecords,
    rescanTeamWallet,
    teamRescanLoading,
    teamRescanStatus,
    teamSyncStatus,
    teamSyncStatusLoading,
    teamSyncStatusError,
    fetchTeamSyncStatus,
    requestTeamRecoveryOtp,
    verifyTeamRecoveryOtp,
    currentUser,
    recoveryApprovals,
    fetchRecoveryApproval,
    requestRecoveryApproval,
    approveRecoveryApproval,
    cancelRecoveryApproval,
  } = useBounty();
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [deletingWallet, setDeletingWallet] = useState(false);
  const [isFetchingTxHashes, setIsFetchingTxHashes] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [txSubTab, setTxSubTab] = useState<"payouts" | "wallet">("wallet");
  const [treasuryView, setTreasuryView] = useState<
    "due" | "transactions" | "wallet"
  >("due");
  // Optimistically hide bounties that were just paid, until the refetch lands.
  const [paidBountyIds, setPaidBountyIds] = useState<Set<string>>(new Set());

  // No wallet → only the Wallet view makes sense (it holds the setup prompt).
  // Non-managers can't authorize payments, so they only get Transactions.
  const activeView = !team.wallet
    ? "wallet"
    : canManage
      ? treasuryView
      : "transactions";

  const syncStatus = teamSyncStatus[team.id] ?? null;
  const rescanHidden = useRescanCooldown(`walletImportedAt:${team.id}`);

  useEffect(() => {
    if (!team.wallet || activeView !== "transactions") return;
    fetchTeamTransactionHashes(team.id);
    fetchTeamPaymentRecords(team.id);
  }, [team.id, team.wallet, activeView]);

  const handlePaid = (bountyIds: string[]) => {
    setPaidBountyIds((prev) => new Set([...prev, ...bountyIds]));
    setTxSubTab("wallet");
    setTreasuryView("transactions");
    // Transactions/payment records refetch via the activeView effect.
    fetchTeamBounties(team.id).catch(() => {});
  };
  const handleFetchTransactions = async () => {
    setIsFetchingTxHashes(true);
    try {
      await fetchTeamTransactionHashes(team.id);
    } catch (error) {
      console.error("Failed to fetch team transaction hashes:", error);
    } finally {
      setIsFetchingTxHashes(false);
    }
  };

  const handleSyncStatus = async () => {
    setIsSyncing(true);
    try {
      await fetchTeamSyncStatus(team.id);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDeleteWallet = async () => {
    if (
      !confirm(
        `Remove the wallet for ${team.name}? This permanently deletes its data and can't be undone.`,
      )
    )
      return;
    setDeletingWallet(true);
    try {
      await deleteTeamWallet(team.id);
      window.location.reload();
    } finally {
      setDeletingWallet(false);
    }
  };

  return (
    <div className="space-y-6">
      {canManage && (
        <div className="flex items-center gap-1 rounded-lg border bg-muted/40 p-1 w-fit">
          {(
            [
              ["due", "Due payments"],
              ["transactions", "Transactions"],
              ["wallet", "Wallet"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTreasuryView(key)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                activeView === key
                  ? "bg-background shadow-sm text-foreground"
                  : "text-muted-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {activeView === "due" && (
        <DuePaymentsView
          team={team}
          teamBounties={teamBounties}
          paidBountyIds={paidBountyIds}
          onPaid={handlePaid}
          onExport={() => setShowExportModal(true)}
        />
      )}

      {activeView === "transactions" && (
        <div>
          <div className="mb-3 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1 rounded-lg border bg-muted/40 p-1 w-fit">
              <button
                onClick={() => setTxSubTab("wallet")}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  txSubTab === "wallet"
                    ? "bg-background shadow-sm text-foreground"
                    : "text-muted-foreground"
                }`}
              >
                Wallet history ({teamPaymentIDs?.length || 0})
              </button>
              <button
                onClick={() => setTxSubTab("payouts")}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  txSubTab === "payouts"
                    ? "bg-background shadow-sm text-foreground"
                    : "text-muted-foreground"
                }`}
              >
                Bounty payouts ({teamPaymentRecords.length})
              </button>
            </div>

            {txSubTab === "payouts" && (
              <Button
                size="sm"
                variant="outline"
                className="gap-2"
                disabled={isFetchingTxHashes}
                onClick={async () => {
                  setIsFetchingTxHashes(true);
                  try {
                    await Promise.all([
                      fetchTeamTransactionHashes(team.id),
                      fetchTeamPaymentRecords(team.id),
                    ]);
                  } finally {
                    setIsFetchingTxHashes(false);
                  }
                }}
              >
                {isFetchingTxHashes ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                Refresh
              </Button>
            )}
          </div>

          {txSubTab === "wallet" ? (
            teamPaymentIDs && teamPaymentIDs.length > 0 ? (
              <PaymentTxIdsTable
                paymentIDs={teamPaymentIDs}
                chain={teamPaymentChain}
                serverUrl={teamPaymentServerUrl}
              />
            ) : (
              <div className="rounded-xl border border-dashed bg-muted/20 py-12 text-center">
                <RefreshCw className="mx-auto mb-3 h-8 w-8 text-muted-foreground/40" />
                <p className="text-sm text-muted-foreground">
                  No transactions found for this wallet yet.
                </p>
              </div>
            )
          ) : teamPaymentRecords.length > 0 ? (
            <PaymentRecordsTable
              records={teamPaymentRecords}
              teamId={team.id}
            />
          ) : (
            <div className="rounded-xl border border-dashed bg-muted/20 py-12 text-center text-sm text-muted-foreground">
              No payout records yet.
            </div>
          )}
        </div>
      )}

      {activeView === "wallet" &&
        (team.wallet ? (
          <div className="space-y-5 rounded-xl border bg-card p-5">
            <h3 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
              Wallet details
            </h3>
            {isTeamLeader && (
              <SharedTeamRecoveryGate
                team={team}
                isOwner={isOwner}
                currentUserId={currentUser?.id}
                approval={recoveryApprovals[team.id] ?? null}
                fetchApproval={() => fetchRecoveryApproval(team.id)}
                requestApproval={() => requestRecoveryApproval(team.id)}
                approveWithPasskey={() => approveRecoveryApproval(team.id)}
                cancelApproval={(approvalId) =>
                  cancelRecoveryApproval(team.id, approvalId)
                }
                requestOtp={(approvalId) =>
                  requestTeamRecoveryOtp(team.id, approvalId)
                }
                verifyOtp={(otp, approvalId) =>
                  verifyTeamRecoveryOtp(team.id, otp, approvalId)
                }
                approverName={(a) => displayName(a as any)}
              />
            )}
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">Account name</dt>
                <dd className="mt-0.5 text-sm font-medium">
                  {team.wallet.accountName}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Chain</dt>
                <dd className="mt-0.5 text-sm font-medium capitalize">
                  {team.wallet.chain || "—"}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted-foreground">Server URL</dt>
                <dd className="mt-0.5 break-all font-mono text-sm">
                  {team.wallet.serverUrl || "—"}
                </dd>
              </div>
            </dl>
            <div className="flex justify-end border-t pt-4">
              <Button
                variant="outline"
                size="sm"
                onClick={handleDeleteWallet}
                disabled={deletingWallet}
                className="text-red-500 border-red-500/30 hover:bg-red-500/10 hover:text-red-600"
              >
                {deletingWallet && (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                )}
                Delete wallet
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed bg-muted/20 px-8 py-14 text-center">
            <span className="text-sm font-medium text-muted-foreground">
              No wallet set up
            </span>
            <p className="max-w-sm text-sm text-muted-foreground">
              Set up a shared wallet so bounty payouts for this team can be
              authorized on completion.
            </p>
            {canManage && (
              <Button className="mt-1" onClick={() => setWalletModalOpen(true)}>
                Import or create wallet
              </Button>
            )}
          </div>
        ))}

      {team.payoutBy === "TEAM" && (
        <ExportCompletedModal
          open={showExportModal}
          onOpenChange={setShowExportModal}
          teamId={team.id}
        />
      )}

      <TeamWalletModal
        open={walletModalOpen}
        onOpenChange={setWalletModalOpen}
        team={team}
      />
    </div>
  );
}

function SettingsTab({
  team,
  currentUserId,
  canManage,
  isOwner,
}: {
  team: Team;
  currentUserId: string;
  canManage: boolean;
  isOwner: boolean;
}) {
  const {
    updateTeam,
    deleteTeam,
    removeTeamMember,
    uploadTeamLogo,
    removeTeamLogo,
  } = useBounty();
  const router = useRouter();
  const [name, setName] = useState(team.name);
  const [description, setDescription] = useState(team.description || "");
  const [isPrivate, setIsPrivate] = useState(team.isPrivate);
  const [payoutBy, setPayoutBy] = useState<"ADMIN" | "TEAM">(
    team.payoutBy ?? "ADMIN",
  );
  const [payoutError, setPayoutError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  type SaveState = "idle" | "saving" | "success" | "error";

  // ── Twitter link ──────────────────────────────────────────────────────
  const [twitterUrl, setTwitterUrl] = useState(team.twitterUrl || "");
  const [twitterSaveState, setTwitterSaveState] = useState<SaveState>("idle");
  const [twitterError, setTwitterError] = useState<string | null>(null);
  const twitterDirty = twitterUrl !== (team.twitterUrl || "");
  const isValidTwitter =
    !twitterUrl.trim() || /^https?:\/\/.+/.test(twitterUrl.trim());

  const handleSaveTwitter = async () => {
    if (!isValidTwitter) return;
    setTwitterSaveState("saving");
    setTwitterError(null);
    try {
      await updateTeam(team.id, { twitterUrl: twitterUrl.trim() });
      setTwitterSaveState("success");
      setTimeout(() => setTwitterSaveState("idle"), 3000);
    } catch (err: any) {
      setTwitterSaveState("error");
      setTwitterError(err.message ?? "Failed to save link");
    }
  };

  // ── Discord link ──────────────────────────────────────────────────────
  const [discordUrl, setDiscordUrl] = useState(team.discordUrl || "");
  const [discordSaveState, setDiscordSaveState] = useState<SaveState>("idle");
  const [discordError, setDiscordError] = useState<string | null>(null);
  const discordDirty = discordUrl !== (team.discordUrl || "");
  const isValidDiscord =
    !discordUrl.trim() || /^https?:\/\/.+/.test(discordUrl.trim());

  const handleSaveDiscord = async () => {
    if (!isValidDiscord) return;
    setDiscordSaveState("saving");
    setDiscordError(null);
    try {
      await updateTeam(team.id, { discordUrl: discordUrl.trim() });
      setDiscordSaveState("success");
      setTimeout(() => setDiscordSaveState("idle"), 3000);
    } catch (err: any) {
      setDiscordSaveState("error");
      setDiscordError(err.message ?? "Failed to save link");
    }
  };

  // ── Additional links ─────────────────────────────────────────────────
  const [additionalLinks, setAdditionalLinks] = useState<string[]>(
    team.additionalLinks?.length ? team.additionalLinks : [""],
  );
  const [linksSaveState, setLinksSaveState] = useState<SaveState>("idle");
  const [linksError, setLinksError] = useState<string | null>(null);

  const savedLinks = team.additionalLinks?.length ? team.additionalLinks : [""];
  const linksDirty =
    JSON.stringify(additionalLinks.map((l) => l.trim()).filter(Boolean)) !==
    JSON.stringify(savedLinks.map((l) => l.trim()).filter(Boolean));
  const linksAllValid = additionalLinks.every(
    (l) => !l.trim() || /^https?:\/\/.+/.test(l.trim()),
  );
  const filledLinksCount = additionalLinks
    .map((l) => l.trim())
    .filter(Boolean).length;

  const handleAdditionalLinkChange = (index: number, value: string) => {
    setAdditionalLinks((prev) => prev.map((l, i) => (i === index ? value : l)));
    setLinksSaveState("idle");
    setLinksError(null);
  };

  const handleAddLinkField = () => {
    if (additionalLinks.length >= 10) return;
    setAdditionalLinks((prev) => [...prev, ""]);
  };

  const handleRemoveLinkField = (index: number) => {
    setAdditionalLinks((prev) =>
      prev.length === 1 ? [""] : prev.filter((_, i) => i !== index),
    );
    setLinksSaveState("idle");
  };

  const handleSaveAdditionalLinks = async () => {
    if (!linksAllValid) return;
    setLinksSaveState("saving");
    setLinksError(null);
    try {
      const cleaned = additionalLinks.map((l) => l.trim()).filter(Boolean);
      await updateTeam(team.id, { additionalLinks: cleaned });
      setAdditionalLinks(cleaned.length ? cleaned : [""]);
      setLinksSaveState("success");
      setTimeout(() => setLinksSaveState("idle"), 3000);
    } catch (err: any) {
      setLinksSaveState("error");
      setLinksError(err.message ?? "Failed to save links");
    }
  };

  const handleLogoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoUploading(true);
    try {
      await uploadTeamLogo(team.id, file);
    } catch (err) {
      console.error(err);
    } finally {
      setLogoUploading(false);
      e.target.value = "";
    }
  };

  const handleLogoRemove = async () => {
    setLogoUploading(true);
    try {
      await removeTeamLogo(team.id);
    } catch (err) {
      console.error(err);
    } finally {
      setLogoUploading(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await updateTeam(team.id, { name, description, isPrivate });
    } catch (err) {
      console.error(err);
    } finally {
      setSaving(false);
    }
  };

  const handleDangerAction = async () => {
    if (isOwner) {
      if (!confirm(`Delete ${team.name}? This can't be undone.`)) return;
      await deleteTeam(team.id);
      router.push("/teams");
    } else {
      if (!confirm(`Leave ${team.name}?`)) return;
      await removeTeamMember(team.id, currentUserId);
      router.push("/teams");
    }
  };

  const handlePayoutChange = async (next: "ADMIN" | "TEAM") => {
    if (next === payoutBy) return;
    const prev = payoutBy;
    setPayoutBy(next);
    setPayoutError(null);
    try {
      await updateTeam(team.id, { payoutBy: next });
    } catch (err: any) {
      setPayoutBy(prev);
      setPayoutError(err.message ?? "Failed to update payout setting");
    }
  };

  // Small helper for the inline status row under a link field
  const LinkStatus = ({
    error,
    saved,
  }: {
    error: string | null;
    saved: boolean;
  }) =>
    error ? (
      <p className="text-xs text-destructive flex items-center gap-1">
        <XCircle className="h-3.5 w-3.5" />
        {error}
      </p>
    ) : saved ? (
      <p className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Link saved
      </p>
    ) : null;

  return (
    <div className="max-w-2xl space-y-6 m-auto">
      <div>
        <h2 className="text-base font-semibold">Team settings</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Manage how {team.name} appears and who can act on its behalf.
        </p>
      </div>

      {/* ── Identity ── */}
      <section className="rounded-xl border bg-card p-5 space-y-5">
        <h3 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
          Identity
        </h3>

        {canManage && team.wallet && (
          <div className="flex items-center gap-4">
            <Avatar className="h-16 w-16 border rounded-lg">
              {team.logo && (
                <AvatarImage
                  src={team.logo}
                  alt={`${team.name} logo`}
                  className="object-cover"
                />
              )}
              <AvatarFallback className="rounded-lg text-lg font-semibold">
                {initials(team.name)}
              </AvatarFallback>
            </Avatar>
            <div className="flex-1">
              <div className="flex gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  onChange={handleLogoSelect}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={logoUploading}
                >
                  {logoUploading
                    ? "Uploading..."
                    : team.logo
                      ? "Replace logo"
                      : "Upload logo"}
                </Button>
                {team.logo && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleLogoRemove}
                    disabled={logoUploading}
                    className="text-red-500 border-red-500/30 hover:bg-red-500/10 hover:text-red-600"
                  >
                    <FaXTwitter className="mr-1 h-3.5 w-3.5" /> Remove
                  </Button>
                )}
              </div>
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                PNG, JPEG, WEBP, or SVG. Max 5MB.
              </p>
            </div>
          </div>
        )}

        <div>
          <Label className="mb-1.5 block text-xs text-muted-foreground">
            Team name
          </Label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={!canManage}
            className="h-10 w-full rounded-md border bg-background px-3 text-sm outline-none focus:border-primary disabled:opacity-50"
          />
        </div>
        <div>
          <Label className="mb-1.5 block text-xs text-muted-foreground">
            Description
          </Label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={!canManage}
            rows={3}
            className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:border-primary disabled:opacity-50"
          />
        </div>

        {canManage ? (
          <div className="flex justify-end">
            <Button onClick={handleSave} disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {saving ? "Saving..." : "Save changes"}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Only owners and admins can edit team settings.
          </p>
        )}
      </section>

      {/* ── Social links ── */}
      {canManage && (
        <section className="rounded-xl border bg-card p-5 space-y-5">
          <h3 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
            Social links
          </h3>

          {/* X / Twitter */}
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border bg-foreground/5">
                <FaXTwitter className="h-3.5 w-3.5" />
              </div>
              <div>
                <Label className="text-sm font-medium">X (Twitter)</Label>
                <p className="text-[11px] text-muted-foreground">
                  Shown on the team's public profile.
                </p>
              </div>
            </div>
            <Input
              value={twitterUrl}
              onChange={(e) => {
                setTwitterUrl(e.target.value);
                setTwitterSaveState("idle");
                setTwitterError(null);
              }}
              placeholder="https://x.com/yourteam"
              className={
                twitterSaveState === "success"
                  ? "border-green-500 focus-visible:ring-green-500"
                  : twitterSaveState === "error" ||
                      (twitterUrl && !isValidTwitter)
                    ? "border-destructive focus-visible:ring-destructive"
                    : ""
              }
            />
            {twitterUrl && !isValidTwitter && (
              <p className="text-xs text-destructive flex items-center gap-1">
                <XCircle className="h-3.5 w-3.5" />
                Must be a valid URL starting with http(s)://
              </p>
            )}
            <LinkStatus
              error={twitterError}
              saved={twitterSaveState === "success"}
            />
            {twitterDirty && (
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setTwitterUrl(team.twitterUrl || "");
                    setTwitterSaveState("idle");
                    setTwitterError(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={twitterSaveState === "saving" || !isValidTwitter}
                  onClick={handleSaveTwitter}
                >
                  {twitterSaveState === "saving" && (
                    <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                  )}
                  Save
                </Button>
              </div>
            )}
          </div>

          <div className="border-t" />

          {/* Discord */}
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#5865F2]/30 bg-[#5865F2]/10 text-[#5865F2]">
                <RxDiscordLogo className="h-4 w-4" />
              </div>
              <div>
                <Label className="text-sm font-medium">Discord</Label>
                <p className="text-[11px] text-muted-foreground">
                  Invite link shown on the team's public profile.
                </p>
              </div>
            </div>
            <Input
              value={discordUrl}
              onChange={(e) => {
                setDiscordUrl(e.target.value);
                setDiscordSaveState("idle");
                setDiscordError(null);
              }}
              placeholder="https://discord.gg/yourteam"
              className={
                discordSaveState === "success"
                  ? "border-green-500 focus-visible:ring-green-500"
                  : discordSaveState === "error" ||
                      (discordUrl && !isValidDiscord)
                    ? "border-destructive focus-visible:ring-destructive"
                    : ""
              }
            />
            {discordUrl && !isValidDiscord && (
              <p className="text-xs text-destructive flex items-center gap-1">
                <XCircle className="h-3.5 w-3.5" />
                Must be a valid URL starting with http(s)://
              </p>
            )}
            <LinkStatus
              error={discordError}
              saved={discordSaveState === "success"}
            />
            {discordDirty && (
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDiscordUrl(team.discordUrl || "");
                    setDiscordSaveState("idle");
                    setDiscordError(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={discordSaveState === "saving" || !isValidDiscord}
                  onClick={handleSaveDiscord}
                >
                  {discordSaveState === "saving" && (
                    <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                  )}
                  Save
                </Button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* ── Additional links ── */}
      {canManage && (
        <section className="rounded-xl border bg-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                Additional links
              </h3>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Website, GitHub, or anything else.
              </p>
            </div>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {filledLinksCount}/10
            </span>
          </div>

          <div className="space-y-2">
            {additionalLinks.map((link, i) => (
              <div key={i} className="flex gap-2">
                <Input
                  value={link}
                  onChange={(e) =>
                    handleAdditionalLinkChange(i, e.target.value)
                  }
                  placeholder="https://example.com"
                  className={
                    link && !/^https?:\/\/.+/.test(link.trim())
                      ? "border-destructive focus-visible:ring-destructive"
                      : ""
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={() => handleRemoveLinkField(i)}
                >
                  <XIcon className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>

          {additionalLinks.length < 10 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleAddLinkField}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add link
            </Button>
          )}

          {!linksAllValid && (
            <p className="text-xs text-destructive flex items-center gap-1">
              <XCircle className="h-3.5 w-3.5" />
              Each link must be a valid URL starting with http(s)://
            </p>
          )}
          <LinkStatus error={linksError} saved={linksSaveState === "success"} />
          {linksDirty && (
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setAdditionalLinks(savedLinks);
                  setLinksSaveState("idle");
                  setLinksError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={linksSaveState === "saving" || !linksAllValid}
                onClick={handleSaveAdditionalLinks}
              >
                {linksSaveState === "saving" && (
                  <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                )}
                Save
              </Button>
            </div>
          )}
        </section>
      )}

      {canManage && (
        <section className="rounded-xl border bg-card p-5 space-y-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
            Payouts
          </h3>
          <p className="text-xs text-muted-foreground">
            Choose who pays out completed bounties for {team.name}.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {(
              [
                [
                  "ADMIN",
                  "Paid by admin",
                  "Platform admins export and pay completed bounties.",
                ],
                [
                  "TEAM",
                  "Paid by our team",
                  "Your team exports completed bounties and pays them itself.",
                ],
              ] as const
            ).map(([value, title, desc]) => (
              <button
                key={value}
                type="button"
                onClick={() => handlePayoutChange(value)}
                className={`rounded-lg border p-3 text-left transition-colors ${
                  payoutBy === value
                    ? "border-primary bg-primary/5"
                    : "hover:bg-muted/40"
                }`}
              >
                <div className="text-sm font-medium">{title}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {desc}
                </div>
              </button>
            ))}
          </div>
          {payoutError && (
            <p className="text-xs text-destructive flex items-center gap-1">
              <XCircle className="h-3.5 w-3.5" />
              {payoutError}
            </p>
          )}
        </section>
      )}

      {/* ── Visibility ── */}
      <section className="rounded-xl border bg-card p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="pr-4">
            <Label className="text-sm">Private team</Label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              When private, only {team.name}'s members can see and apply to its
              bounties. Flipping this updates every existing bounty under this
              team.
            </p>
          </div>
          <Switch
            checked={isPrivate}
            onCheckedChange={setIsPrivate}
            disabled={!canManage}
          />
        </div>
      </section>

      {/* ── Danger zone ── */}
      <section className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
        <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-widest text-destructive">
          Danger zone
        </h3>
        <p className="mb-3 text-xs text-muted-foreground">
          {isOwner
            ? `Permanently delete ${team.name} and all of its data.`
            : `Leave ${team.name}. You can be re-invited later.`}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={handleDangerAction}
          className="text-red-500 border-red-500/30 hover:bg-red-500/10 hover:text-red-600"
        >
          {isOwner ? "Delete team" : "Leave team"}
        </Button>
      </section>
    </div>
  );
}
