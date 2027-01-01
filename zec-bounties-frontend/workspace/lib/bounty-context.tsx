"use client";

import type React from "react";
import {
  createContext,
  useContext,
  useState,
  useEffect,
  useMemo,
  useRef,
} from "react";
import type {
  DuePayment,
  User,
  Bounty,
  BountyFormData,
  BountyApplication,
  WorkSubmission,
  ZcashParamsFormData,
  ZcashParams,
  Team,
  TeamMember,
  TeamWallet,
  RecoveryData,
  Balance,
  Community,
  TeamFavorite,
  TeamVerificationStatus,
  PaymentRecord,
  LeaderboardEntry,
  BountyActivity,
} from "./types";
import { backendUrl, backendWebSpocketUrl } from "./configENV";
import { displayName } from "./displayName";
import { bountyUpdatedAt, mergeBounty } from "./bounty-merge";
import { isSyncDone, SYNC_POLL_MS } from "./sync-progress";
import { confirmWithPasskey, signPayoutVote } from "./payout-passkeys";
import {
  PasskeyRequiredError,
  signAddressStepUp,
  signRecoveryStepUp,
} from "./wallet-recovery-passkeys";
import { signRecoveryApproval } from "./recovery-passkeys";

interface BountyCategory {
  id: number;
  name: string;
}

// interface ZcashParams {
//   id: number;
//   chain: string;
//   serverUrl: string;
//   accountName: string;
//   ownerId: string;
//   isDefault: boolean;
//   createdAt: string;
//   updatedAt: string;
//   owner?: {
//     id: string;
//     name: string;
//     email: string;
//   };
// }

interface ImportWalletData {
  accountName: string;
  seedPhrase: string;
  chain: string;
  serverUrl: string;
  birthdayHeight?: number;
}

// ── Sync status shape returned by the backend ────────────────────────────────
export interface SyncStatus {
  sync_id?: number;
  in_progress?: boolean;
  synced_blocks?: number;
  total_blocks?: number;
  last_synced_hash?: string;
  sync_percent?: number;

  percentage_session_blocks_scanned: number;
  percentage_session_outputs_scanned: number;
  percentage_total_blocks_scanned: number;
  percentage_total_outputs_scanned: number;
  scan_ranges: [];
  session_blocks_scanned: number;
  session_orchard_outputs_scanned: number;
  session_sapling_outputs_scanned: number;
  sync_start_height: number;
  total_blocks_scanned: number;
  total_orchard_outputs_scanned: number;
  total_sapling_outputs_scanned: number;
}

export interface PayoutRound {
  id: string;
  teamId: string | null;
  chain: "MAIN" | "TEST";
  bountyIds: string[];
  items: {
    bountyId: string;
    payeeId: string;
    recipient: string;
    amountZat: string;
  }[];
  totalZat: number;
  status: "OPEN" | "DECIDED" | "EXECUTED" | "CANCELLED" | "EXPIRED";
  threshold: number;
  executorId: string | null;
  executableAt: string | null;
  canVote: boolean;
  approverIds: string[];
  candidates: {
    id: string;
    name?: string;
    nickname?: string;
    avatar?: string;
  }[];
  expiresAt: string;
  createdById: string;
  tally: { candidateId: string; votes: number }[];
  myVote: string | null;
}

export interface RecoveryApproval {
  id: string;
  teamId: string;
  requesterId: string;
  status: "OPEN" | "APPROVED" | "CONSUMED" | "CANCELLED" | "EXPIRED";
  threshold: number;
  expiresAt: string;
  approvers: {
    id: string;
    name?: string;
    nickname?: string;
    avatar?: string;
  }[];
  signedIds: string[];
  /** Signatures that count toward the threshold (requester included). */
  signedCount?: number;
}

// Moves the caller's vote locally so the UI updates before the server answers.
function withMyVote(round: PayoutRound, candidateId: string): PayoutRound {
  const counts = new Map(round.tally.map((t) => [t.candidateId, t.votes]));
  if (round.myVote)
    counts.set(round.myVote, Math.max(0, (counts.get(round.myVote) ?? 1) - 1));
  counts.set(candidateId, (counts.get(candidateId) ?? 0) + 1);
  return {
    ...round,
    myVote: candidateId,
    tally: [...counts].map(([id, votes]) => ({ candidateId: id, votes })),
  };
}

interface BountyContextType {
  // Auth
  currentUser: User | null;
  isLoading: boolean;
  login: (
    email: string,
    password: string,
  ) => Promise<{ success: boolean; user?: any }>;
  logout: () => void;
  setCurrentUser: React.Dispatch<React.SetStateAction<User | null>>;
  requestRecoveryOtp: () => Promise<{ message: string; email: string }>;
  verifyRecoveryOtp: (
    otp: string,
    accountName: string,
  ) => Promise<RecoveryData>;
  requestTeamRecoveryOtp: (
    teamId: string,
    approvalId: string,
  ) => Promise<{ message: string; email: string }>;
  verifyTeamRecoveryOtp: (
    teamId: string,
    otp: string,
    approvalId: string,
  ) => Promise<RecoveryData>;
  recoveryApprovals: Record<string, RecoveryApproval | null>;
  fetchRecoveryApproval: (teamId: string) => Promise<void>;
  requestRecoveryApproval: (teamId: string) => Promise<void>;
  approveRecoveryApproval: (teamId: string) => Promise<void>;
  cancelRecoveryApproval: (teamId: string, approvalId: string) => Promise<void>;
  nicknameUpdate: (nickname: string) => Promise<boolean | undefined>;
  selectRole: (role: "HUNTER" | "TEAM") => Promise<boolean>;
  disconnectDiscord: () => Promise<boolean>;

  // Role switching (isRobin users only)
  switchRole: (role: "ADMIN" | "CLIENT" | "HUNTER" | "TEAM") => Promise<void>;
  isSwitchingRole: boolean;

  // Categories
  categories: BountyCategory[];
  categoriesLoading: boolean;
  fetchCategories: () => Promise<void>;
  createCategory: (name: string) => Promise<BountyCategory>;
  updateCategory: (id: number, name: string) => Promise<BountyCategory>;
  deleteCategory: (id: number) => Promise<void>;

  // Bounties
  bounties: Bounty[];
  bountiesLoading: boolean;
  createBounty: (data: BountyFormData) => Promise<void>;
  reviewBountySuggestion: (
    id: string,
    data: {
      action: "approve" | "edit" | "decline";
      reason: string;
      title?: string;
      description?: string;
      bountyAmount?: number;
      timeToComplete?: Date;
      difficulty?: Bounty["difficulty"];
    },
  ) => Promise<Bounty>;
  bountyQuota: {
    limit: number | null;
    used: number;
    remaining: number | null;
    resetsAt: string | null;
    postEligibility?: {
      allowed: boolean;
      completed: number;
      required: number | null;
      mode?: "closed" | "open" | "threshold";
    } | null;
  } | null;
  fetchBountyQuota: () => Promise<void>;
  updateBounty: (
    id: string,
    data: Partial<BountyFormData> & {
      userIds?: string[];
      notifyUsers?: boolean;
    },
  ) => Promise<void>;
  updateBountyStatus: (
    id: string,
    status: Bounty["status"],
    winnerId?: string,
  ) => Promise<void>;
  approveBounty: (id: string, approved: boolean) => Promise<void>;
  paymentIDs: string[] | undefined;
  paymentChain: string | undefined;
  paymentServerUrl: string | undefined;
  authorizeDuePayment: (
    bountyIds: string[],
    idempotencyKey?: string,
  ) => Promise<{
    success: boolean;
    paidCount: number;
    txids: string[];
    batchKey?: string;
    skipped: Array<{ id: string; title: string; reason: string }>;
  }>;
  paymentRecords: PaymentRecord[];
  fetchPaymentRecords: () => Promise<void>;
  resolvePaymentRecord: (
    recordId: string,
    outcome: "broadcast" | "failed",
    txid?: string,
  ) => Promise<void>;
  deleteBounty: (id: string) => Promise<void>;
  zAddressUpdate: (z_address: string) => Promise<boolean | undefined>;
  uaAddressUpdate: (UA_address: string) => Promise<boolean | undefined>;
  verifyZaddress: (z_address: string) => Promise<boolean | undefined>;
  verifyUaddress: (z_address: string) => Promise<boolean | undefined>;
  /** Platform bounties waiting to be paid, on both chains. Null until loaded. */
  duePayments: DuePayment[] | null;
  /** Resolves to false when the request failed. */
  fetchDuePayments: () => Promise<boolean>;
  fetchBounties: (
    reset?: boolean,
    opts?: {
      chain?: "MAIN" | "TEST" | "ALL";
      teamId?: string;
      user?: string;
      applicable?: boolean;
    },
  ) => Promise<void>;
  loadMoreBounties: () => Promise<void>;
  loadAllBounties: () => Promise<boolean>;
  hasMoreBounties: boolean;
  openBounties: Bounty[];
  openBountiesLoading: boolean;
  hasMoreOpenBounties: boolean;
  loadMoreOpenBounties: () => Promise<void>;
  bountiesPage: number;
  myBounties: Bounty[];
  myBountiesLoading: boolean;
  fetchMyBounties: () => Promise<void>;
  totalBountyAmount: number;
  totalBountyCount: number;
  totalActiveCount: number;
  statusCounts: Record<string, number>;
  unpaidDoneCount: number;
  fetchBountyById: (id: string) => Promise<Bounty | null>;
  fetchBountyActivity: (bountyId: string) => Promise<BountyActivity[]>;
  fetchTransactionHashes: () => Promise<void>;
  /** True while any wallet history request is running, automatic or manual. */
  transactionsLoading: boolean;
  applyToBounty: (bountyId: string, message: string) => Promise<void>;
  editBounty: (id: string, data: Partial<BountyFormData>) => void;

  // Zcash Params
  zcashParams: ZcashParams[];
  zcashParamsLoading: boolean;
  fetchZcashParams: () => Promise<void>;
  fetchAllZcashParams: () => Promise<void>; // Admin only
  getZcashParam: (accountName: string) => Promise<ZcashParams | null>;
  createZcashParams: (
    data: Omit<
      ZcashParams,
      "id" | "ownerId" | "createdAt" | "updatedAt" | "owner"
    >,
  ) => Promise<ZcashParams>;
  updateZcashParams: (
    accountName: string,
    data: Partial<
      Omit<ZcashParams, "id" | "ownerId" | "createdAt" | "updatedAt" | "owner">
    >,
  ) => Promise<ZcashParams>;
  deleteZcashParams: (accountName: string) => Promise<void>;
  upsertZcashParams: (
    data: Omit<
      ZcashParams,
      "id" | "ownerId" | "createdAt" | "updatedAt" | "owner"
    >,
  ) => Promise<ZcashParams>;
  testZcashConnection: (
    accountName: string,
  ) => Promise<{ success: boolean; message: string; data?: any }>;
  importWallet: (
    data: ImportWalletData,
  ) => Promise<{ success: boolean; message: string; data?: any }>;

  // Users
  users: User[];
  nonAdminUsers: User[];
  usersLoading: boolean;
  fetchUsers: () => Promise<void>;
  setUserTaskAccess: (userId: string, canCreateTasks: boolean) => Promise<void>;
  balance: Balance | undefined;
  fetchBalance: () => Promise<void>;
  address: string | undefined;
  addresses: string[];
  fetchAddresses: () => Promise<void>;
  fetchTeamWalletAddresses: (teamId: string) => Promise<string[]>;
  emailNotificationsUpdate: (enabled: boolean) => Promise<boolean | undefined>;

  // Sync status & rescan
  syncStatus: SyncStatus | null;
  syncStatusLoading: boolean;
  syncStatusError: string | null;
  rescanStatus: string | null;
  fetchSyncStatus: () => Promise<void>;
  rescanWallet: () => Promise<void>;
  rescanLoading: boolean;

  // Applications
  applications: BountyApplication[];
  allApplications: BountyApplication[];
  bountyApplications: Record<string, BountyApplication[]>;

  // Submissions
  submissions: WorkSubmission[];
  allSubmissions: WorkSubmission[];
  bountySubmissions: Record<string, WorkSubmission[]>;
  fetchUserSubmissions: () => Promise<void>;
  fetchBountySubmissions: (bountyId: string) => Promise<WorkSubmission[]>;
  getUserSubmissionForBounty: (bountyId: string) => WorkSubmission | null;
  getAllSubmissionsForBounty: (bountyId: string) => WorkSubmission[];
  editSubmission: (
    submissionId: string,
    data: { description: string; deliverableUrl?: string },
  ) => Promise<WorkSubmission>;
  rejectOtherSubmissions: (submissionId: string) => Promise<void>;

  // Fetch methods
  fetchUserApplications: () => Promise<void>;
  fetchAllUsersApplications: () => Promise<void>;
  fetchAllSubmissions: () => Promise<WorkSubmission[]>;
  fetchBountyApplications: (bountyId: string) => Promise<BountyApplication[]>;

  // Get methods
  getUserApplicationForBounty: (bountyId: string) => BountyApplication | null;
  getAllApplicationsForBounty: (bountyId: string) => BountyApplication[];
  getAllApplicationForBounty: (bountyId: string) => BountyApplication | null;

  // Action methods
  acceptApplication: (applicationId: string) => Promise<BountyApplication>;
  rejectApplication: (applicationId: string) => Promise<BountyApplication>;
  withdrawApplication: (applicationId: string) => Promise<void>;

  // Work submission
  submitWork: (
    bountyId: string,
    submissionData: {
      description: string;
      deliverableUrl?: string;
      onBehalfOf?: string;
    },
  ) => Promise<void>;

  // Fetch work submissions for a bounty (creator/admin only)
  fetchWorkSubmissions: (bountyId: string) => Promise<WorkSubmission[]>;

  // Review work submission (creator/admin only)
  reviewWorkSubmission: (
    submissionId: string,
    reviewData: {
      status: "approved" | "rejected" | "needs_revision";
      reviewNotes?: string;
    },
  ) => Promise<void>;

  setDefaultWallet: (accountName: string, teamId?: string) => Promise<void>;

  fetchExportPayments: (from?: string, to?: string) => Promise<any[]>;
  fetchExportAllBounties: (filters: Record<string, string>) => Promise<any[]>;
  fetchExportCompleted: () => Promise<any[]>;
  markBountiesExported: (
    bountyIds: string[],
  ) => Promise<{ exportedAt: string; acceptedIds: string[] }>;
  fetchTeamExportCompleted: (teamId: string) => Promise<any[]>;
  markTeamBountiesExported: (
    teamId: string,
    bountyIds: string[],
  ) => Promise<{ exportedAt: string; acceptedIds: string[] }>;
  updateUserOfac: (userId: string, ofacVerified: boolean) => Promise<void>;

  // Admin: move selected teamless bounties onto a chosen team
  unassignedBounties: {
    id: string;
    title: string;
    bountyAmount: number;
    dateCreated: string;
  }[];
  unassignedBountiesLoading: boolean;
  fetchUnassignedBounties: () => Promise<void>;
  assignUnassignedBountiesToTeam: (
    teamId: string,
    bountyIds: string[],
  ) => Promise<{ movedCount: number }>;

  // Teams
  teams: Team[];
  teamsLoading: boolean;
  fetchTeams: () => Promise<void>;
  createTeam: (data: {
    name: string;
    description?: string;
    twitterUrl: string;
    discordUrl: string;
    additionalLinks?: string[];
  }) => Promise<Team>;
  updateTeam: (
    id: string,
    data: {
      name?: string;
      description?: string;
      isPrivate?: boolean;
      payoutBy?: "ADMIN" | "TEAM";
      twitterUrl?: string;
      discordUrl?: string;
      additionalLinks?: string[];
    },
  ) => Promise<Team>;
  deleteTeam: (id: string) => Promise<void>;
  updateTeamMemberRole: (
    teamId: string,
    userId: string,
    role: string,
  ) => Promise<TeamMember>;
  removeTeamMember: (teamId: string, userId: string) => Promise<void>;
  // BountyContextType
  createTeamWallet: (
    teamId: string,
    data: {
      accountName: string;
      chain?: string;
      serverUrl?: string;
      replace?: boolean;
    },
  ) => Promise<TeamWallet>;
  teamBalances: Record<string, Balance | null>;
  resolveTeamPaymentRecord: (
    teamId: string,
    recordId: string,
    outcome: "broadcast" | "failed",
    txid?: string,
  ) => Promise<void>;
  importTeamWallet: (
    teamId: string,
    data: {
      accountName: string;
      seedPhrase: string;
      chain?: string;
      serverUrl?: string;
      birthdayHeight?: number;
      replace?: boolean;
    },
  ) => Promise<TeamWallet>;
  deleteTeamWallet: (teamId: string) => Promise<void>;
  currentTeam: Team | null;
  teamBounties: Record<string, Bounty[]>;
  teamBountiesLoading: Record<string, boolean>;
  teamBountiesHasMore: Record<string, boolean>;
  fetchTeamBounties: (
    teamId: string,
    opts?: { reset?: boolean; chain?: "MAIN" | "TEST" | "ALL" },
  ) => Promise<void>;
  loadMoreTeamBounties: (teamId: string) => Promise<void>;
  fetchTeamWalletBalance: (teamId: string) => Promise<any | null>;
  communities: Community[];
  communitiesLoading: boolean;
  fetchCommunities: () => Promise<void>;
  fetchTeamApplications: (teamId: string) => Promise<BountyApplication[]>;
  fetchTeamSubmissions: (teamId: string) => Promise<WorkSubmission[]>;
  fetchTeamCommunity: (teamId: string) => Promise<TeamFavorite[]>;
  fetchTeamDirectory: (teamId: string) => Promise<User[]>;
  uploadTeamLogo: (teamId: string, file: File) => Promise<Team>;
  removeTeamLogo: (teamId: string) => Promise<void>;
  fetchTeamTransactionHashes: (teamId: string) => Promise<void>;
  /** Wallet history requests running per team; 0 or missing means idle. */
  teamTransactionLoads: Record<string, number>;
  teamPaymentIDs: string[] | undefined;
  teamPaymentChain: string | undefined;
  teamPaymentServerUrl: string | undefined;
  rescanTeamWallet: (teamId: string) => Promise<void>;
  teamRescanLoading: boolean;
  teamRescanStatus: string | null;
  teamActivityVersion: number;
  uploadTeamBanner: (teamId: string, file: File) => Promise<Team>;
  removeTeamBanner: (teamId: string) => Promise<void>;
  teamVerifications: Record<string, TeamVerificationStatus>;
  fetchTeamVerification: (
    teamId: string,
  ) => Promise<TeamVerificationStatus | null>;
  verifyTeam: (teamId: string) => Promise<TeamVerificationStatus>;
  unverifyTeam: (teamId: string) => Promise<TeamVerificationStatus>;
  teamSyncStatus: Record<string, SyncStatus | null>;
  teamSyncStatusLoading: boolean;
  teamSyncStatusError: string | null;
  fetchTeamSyncStatus: (teamId: string) => Promise<void>;
  convertUserToHunter: (
    userId: string,
  ) => Promise<{ success: boolean; deletedTeamIds: string[] }>;

  convertUserRole: (
    userId: string,
    toRole: "HUNTER" | "TEAM" | "ADMIN",
  ) => Promise<{
    success: boolean;
    fromRole: string;
    toRole: string;
    deletedTeamIds: string[];
  }>;

  teamPaymentRecords: PaymentRecord[];
  fetchTeamPaymentRecords: (teamId: string) => Promise<void>;
  authorizeTeamDuePayment: (
    teamId: string,
    bountyIds: string[],
    idempotencyKey?: string,
  ) => Promise<{
    success: boolean;
    paidCount: number;
    txids: string[];
    batchKey?: string;
    skipped: Array<{ id: string; title: string; reason: string }>;
  }>;
  payoutRounds: Record<string, PayoutRound>; // keyed by id
  fetchPayoutRounds: (bountyIds: string[]) => Promise<void>;
  openPayoutRound: (
    bountyIds: string[],
  ) => Promise<{ skipped: { id: string; title?: string; reason: string }[] }>;
  votePayoutRound: (roundId: string, candidateId: string) => Promise<void>;
  cancelPayoutRound: (roundId: string) => Promise<void>;

  // Favorites
  favoriteTeamIds: Set<string>;
  favoriteTeamsLoading: boolean;
  fetchFavoriteTeams: () => Promise<void>;
  toggleFavoriteTeam: (teamId: string) => Promise<void>;
  activeTeamId: string | null;
  setActiveTeamId: (id: string | null) => void;

  leaderboard: LeaderboardEntry[];
  leaderboardLoading: boolean;
  fetchLeaderboard: (params?: {
    timeRange?: "all" | "30d" | "90d";
    chain?: "MAIN" | "TEST" | "ALL";
    limit?: number;
  }) => Promise<void>;
}

const BountyContext = createContext<BountyContextType | undefined>(undefined);

export function BountyProvider({ children }: { children: React.ReactNode }) {
  const [bountyChain, setBountyChain] = useState<"MAIN" | "TEST" | "ALL">(
    "MAIN",
  );
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSwitchingRole, setIsSwitchingRole] = useState(false);
  const [bounties, setBounties] = useState<Bounty[]>([]);
  // True from the start: the first load begins as soon as the app mounts.
  const [bountiesLoading, setBountiesLoading] = useState(true);
  const [users, setUsers] = useState<User[]>([]);
  const [nonAdminUsers, setNonAdminUsers] = useState<User[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [applications, setApplications] = useState<BountyApplication[]>([]);
  const [allApplications, setAllApplications] = useState<BountyApplication[]>(
    [],
  );
  const [bountyApplications, setBountyApplications] = useState<
    Record<string, BountyApplication[]>
  >({});
  const [submissions, setSubmissions] = useState<WorkSubmission[]>([]);
  const [allSubmissions, setAllSubmissions] = useState<WorkSubmission[]>([]);
  const [bountySubmissions, setBountySubmissions] = useState<
    Record<string, WorkSubmission[]>
  >({});
  const [balance, setBalance] = useState<Balance | undefined>(undefined);
  const [address, setAddress] = useState<string | undefined>(undefined);
  const [addresses, setAddresses] = useState<string[]>([]);
  const [paymentIDs, setPaymentIDs] = useState<string[] | undefined>(undefined);
  // Counts, not booleans: an automatic load and another one can overlap, and
  // the first to finish must not report the list as loaded.
  const [transactionLoads, setTransactionLoads] = useState(0);
  const [teamTransactionLoads, setTeamTransactionLoads] = useState<
    Record<string, number>
  >({});
  const [paymentRecords, setPaymentRecords] = useState<PaymentRecord[]>([]);
  const [categories, setCategories] = useState<BountyCategory[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const BOUNTIES_PER_PAGE = 20;
  const [bountiesPage, setBountiesPage] = useState(1);
  const [hasMoreBounties, setHasMoreBounties] = useState(true);
  const [totalBountyAmount, setTotalBountyAmount] = useState(0);
  const [totalBountyCount, setTotalBountyCount] = useState(0);
  const [totalActiveCount, setTotalActiveCount] = useState(0);
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  const [unpaidDoneCount, setUnpaidDoneCount] = useState(0);
  const [duePayments, setDuePayments] = useState<DuePayment[] | null>(null);
  const [zcashParams, setZcashParams] = useState<ZcashParams[]>([]);
  const [zcashParamsLoading, setZcashParamsLoading] = useState(false);

  // ── Sync status state ──────────────────────────────────────────────────────
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncStatusLoading, setSyncStatusLoading] = useState(false);
  const [syncStatusError, setSyncStatusError] = useState<string | null>(null);
  const [rescanStatus, setRescanStatus] = useState<string | null>(null);
  const [rescanLoading, setRescanLoading] = useState(false);
  const [paymentChain, setPaymentChain] = useState<string | undefined>(
    undefined,
  );
  const [paymentServerUrl, setPaymentServerUrl] = useState<string | undefined>(
    undefined,
  );
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamsLoading, setTeamsLoading] = useState(false);
  const [teamBounties, setTeamBounties] = useState<Record<string, Bounty[]>>(
    {},
  );
  const [teamBountiesLoading, setTeamBountiesLoading] = useState<
    Record<string, boolean>
  >({});
  const [teamBountiesHasMore, setTeamBountiesHasMore] = useState<
    Record<string, boolean>
  >({});
  // Ref, not state — read inside the long-lived WS message handler below
  // without worrying about stale closures.
  const teamBountiesPageRef = useRef<Record<string, number>>({});

  const [myBounties, setMyBounties] = useState<Bounty[]>([]);
  const [myBountiesLoading, setMyBountiesLoading] = useState(false);
  const [recoveryApprovals, setRecoveryApprovals] = useState<
    Record<string, RecoveryApproval | null>
  >({});

  const fetchBountiesReqId = useRef(0);
  const fetchMyBountiesReqId = useRef(0);
  const fetchStatsReqId = useRef(0);
  const bountyUpdates = useRef(new Map<string, Bounty>());

  const mergeForViewer = (current: Bounty, update: Bounty) =>
    mergeBounty(current, update, {
      preservePayoutAddresses: currentUser?.role === "ADMIN",
    });

  const reconcileFetchedBounties = (
    incoming: Bounty[],
    updatesAtStart: Map<string, Bounty>,
  ) =>
    incoming.map((bounty) => {
      const update = bountyUpdates.current.get(bounty.id);
      // Only reconcile records returned by the authorized endpoint. An event
      // alone must never add a bounty to My Bounties or a filtered page.
      return update &&
        (update !== updatesAtStart.get(bounty.id) ||
          bountyUpdatedAt(update) > bountyUpdatedAt(bounty))
        ? mergeForViewer(bounty, update)
        : bounty;
    });

  const fetchDuePaymentsReqId = useRef(0);
  // Set once the Payments Due tab has asked, so other pages never fetch this.
  const duePaymentsWanted = useRef(false);
  const duePaymentsTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const fetchDuePayments = async () => {
    if (currentUser?.role !== "ADMIN") return false;
    duePaymentsWanted.current = true;
    const requestId = ++fetchDuePaymentsReqId.current;
    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/due-payments?chain=ALL`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to fetch due payments");
      const { data } = await res.json();
      if (requestId === fetchDuePaymentsReqId.current) setDuePayments(data);
      return true;
    } catch (error) {
      console.error("Failed to fetch due payments:", error);
      return false;
    }
  };

  // For live updates, which can arrive in bursts.
  const refreshDuePayments = () => {
    if (!duePaymentsWanted.current) return;
    clearTimeout(duePaymentsTimer.current);
    duePaymentsTimer.current = setTimeout(() => void fetchDuePayments(), 300);
  };

  const applyBountyUpdate = (update: Bounty) => {
    if (!update.updatedAt) return;
    const previous = bountyUpdates.current.get(update.id);
    const latest = mergeForViewer(previous ?? update, update);
    if (latest === previous) return;
    bountyUpdates.current.set(update.id, latest);
    const patch = (list: Bounty[]) =>
      list.map((bounty) =>
        bounty.id === latest.id ? mergeForViewer(bounty, latest) : bounty,
      );
    setBounties(patch);
    setMyBounties(patch);
    setOpenBounties(patch);
    patchTeamBounty(latest);
    refreshDuePayments();
    // Admin totals cover unloaded pages, so keep using the authoritative stats.
    void fetchTotalStats();
  };

  const [communities, setCommunities] = useState<Community[]>([]);
  const [communitiesLoading, setCommunitiesLoading] = useState(false);

  const [favoriteTeamIds, setFavoriteTeamIds] = useState<Set<string>>(
    new Set(),
  );
  const [favoriteTeamsLoading, setFavoriteTeamsLoading] = useState(false);
  const [activeTeamId, setActiveTeamId] = useState<string | null>(null);
  const [teamPaymentIDs, setTeamPaymentIDs] = useState<string[] | undefined>(
    undefined,
  );
  const [teamPaymentChain, setTeamPaymentChain] = useState<string | undefined>(
    undefined,
  );
  const [teamPaymentServerUrl, setTeamPaymentServerUrl] = useState<
    string | undefined
  >(undefined);
  const [teamRescanLoading, setTeamRescanLoading] = useState(false);
  const [teamRescanStatus, setTeamRescanStatus] = useState<string | null>(null);
  const [teamActivityVersion, setTeamActivityVersion] = useState(0);
  const [teamVerifications, setTeamVerifications] = useState<
    Record<string, TeamVerificationStatus>
  >({});
  const [teamSyncStatus, setTeamSyncStatus] = useState<
    Record<string, SyncStatus | null>
  >({});
  const [teamSyncStatusLoading, setTeamSyncStatusLoading] = useState(false);
  const [teamSyncStatusError, setTeamSyncStatusError] = useState<string | null>(
    null,
  );
  const [teamPaymentRecords, setTeamPaymentRecords] = useState<PaymentRecord[]>(
    [],
  );
  const [payoutRounds, setPayoutRounds] = useState<Record<string, PayoutRound>>(
    {},
  );
  const [teamBalances, setTeamBalances] = useState<
    Record<string, Balance | null>
  >({});
  const [bountyQuota, setBountyQuota] = useState<{
    limit: number;
    used: number;
    remaining: number;
    resetsAt: string;
    postEligibility?: {
      allowed: boolean;
      completed: number;
      required: number;
    } | null;
  } | null>(null);

  const [unassignedBounties, setUnassignedBounties] = useState<
    { id: string; title: string; bountyAmount: number; dateCreated: string }[]
  >([]);
  const [unassignedBountiesLoading, setUnassignedBountiesLoading] =
    useState(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);

  const [openBounties, setOpenBounties] = useState<Bounty[]>([]);
  const [openBountiesLoading, setOpenBountiesLoading] = useState(true);
  const [hasMoreOpenBounties, setHasMoreOpenBounties] = useState(true);
  const openPageRef = useRef(1);
  const openReqId = useRef(0);

  // Helper function to get auth headers
  const getAuthHeaders = () => {
    const token = localStorage.getItem("authToken");
    return {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    };
  };

  // Helper function to get public headers (no auth required)
  const getPublicHeaders = () => {
    return {
      "Content-Type": "application/json",
    };
  };

  // ==================== Role Switching ====================

  const switchRole = async (
    role: "ADMIN" | "CLIENT" | "HUNTER" | "TEAM",
  ): Promise<void> => {
    if (!currentUser || !currentUser.isRobin) return;
    if (role === currentUser.role) return;

    setIsSwitchingRole(true);
    try {
      const res = await fetch(`${backendUrl}/api/bounties/switch-role`, {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({ role }),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to switch role");
      }

      const data = await res.json();

      if (data.token) {
        localStorage.setItem("authToken", data.token);
      }
      setCurrentUser(data.user);
      localStorage.setItem("currentUser", JSON.stringify(data.user));
    } catch (error) {
      console.error("Failed to switch role:", error);
      throw error;
    } finally {
      setIsSwitchingRole(false);
    }
  };

  // ==================== Sync Status & Rescan ====================

  /**
   * Fetch the current wallet sync status from the backend.
   * Admin only — calls GET /api/transactions/sync-status
   */
  const fetchSyncStatus = async () => {
    if (!currentUser || currentUser.role !== "ADMIN") return;

    setSyncStatusLoading(true);
    setSyncStatusError(null);
    try {
      const res = await fetch(`${backendUrl}/api/transactions/sync-status`, {
        headers: getAuthHeaders(),
      });

      if (!res.ok) throw new Error("Failed to fetch sync status");

      const data = await res.json();
      setSyncStatus(data);
    } catch (error) {
      console.error("Failed to fetch sync status:", error);
      setSyncStatusError(
        error instanceof Error ? error.message : "Sync status unavailable",
      );
    } finally {
      setSyncStatusLoading(false);
    }
  };

  /**
   * Trigger a wallet rescan.
   * Admin only — calls GET /api/transactions/rescan
   * After triggering, refreshes sync status automatically.
   */
  const rescanWallet = async () => {
    if (!currentUser || currentUser.role !== "ADMIN") return;

    setRescanLoading(true);
    setSyncStatusError(null);
    try {
      const res = await fetch(`${backendUrl}/api/transactions/rescan`, {
        headers: getAuthHeaders(),
      });

      if (!res.ok) throw new Error("Import wallet again");
      setRescanStatus("Rescan Success");
    } catch (error) {
      console.error("Failed to rescan wallet:", error);
      setSyncStatusError(
        error instanceof Error ? error.message : "Rescan failed",
      );
    } finally {
      setRescanLoading(false);
    }
  };

  const fetchLeaderboard = async (params?: {
    timeRange?: "all" | "30d" | "90d";
    chain?: "MAIN" | "TEST" | "ALL";
    limit?: number;
  }) => {
    const requestId = ++leaderboardReqId.current;
    setLeaderboardLoading(true);
    try {
      const query = new URLSearchParams();
      if (params?.timeRange) query.set("timeRange", params.timeRange);
      if (params?.chain) query.set("chain", params.chain);
      if (params?.limit) query.set("limit", String(params.limit));

      const res = await fetch(
        `${backendUrl}/api/leaderboard?${query.toString()}`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to fetch leaderboard");

      const data: LeaderboardEntry[] = await res.json();
      if (requestId !== leaderboardReqId.current) return; // stale response
      setLeaderboard(data);
    } catch (error) {
      console.error("Failed to fetch leaderboard:", error);
      if (requestId === leaderboardReqId.current) setLeaderboard([]);
    } finally {
      if (requestId === leaderboardReqId.current) setLeaderboardLoading(false);
    }
  };

  // ==================== Zcash Params Functions ====================

  // Import wallet with seed phrase
  const importWallet = async (
    data: ImportWalletData,
  ): Promise<{ success: boolean; message: string; data?: any }> => {
    if (!currentUser) {
      return { success: false, message: "User not authenticated" };
    }

    try {
      const res = await fetch(`${backendUrl}/api/zcash/import-wallet`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify(data),
      });

      const response = await res.json();

      if (!res.ok) {
        return {
          success: false,
          message: response.message || "Failed to import wallet",
        };
      }

      // Add the new wallet config to local state
      if (response.data) {
        setZcashParams((prev) => [...prev, response.data]);
      }

      try {
        await setDefaultWallet(data.accountName);
      } catch (e) {
        console.warn("Wallet imported but failed to set as default:", e);
      }

      await fetchZcashParams();

      return {
        success: true,
        message: response.message || "Wallet imported successfully",
        data: response.data,
      };
    } catch (error) {
      console.error("Failed to import wallet:", error);
      return {
        success: false,
        message: error instanceof Error ? error.message : "Unknown error",
      };
    }
  };

  // Fetch all Zcash params for the current user
  const fetchZcashParams = async () => {
    if (!currentUser) return;

    setZcashParamsLoading(true);
    try {
      const res = await fetch(`${backendUrl}/api/zcash/params`, {
        headers: getAuthHeaders(),
      });

      if (!res.ok) throw new Error("Failed to fetch Zcash parameters");

      const response = await res.json();
      setZcashParams(response.data || []);
    } catch (error) {
      console.error("Failed to fetch Zcash parameters:", error);
      setZcashParams([]);
    } finally {
      setZcashParamsLoading(false);
    }
  };

  // Fetch all Zcash params for all users (admin only)
  const fetchAllZcashParams = async () => {
    if (!currentUser || currentUser.role !== "ADMIN") return;

    setZcashParamsLoading(true);
    try {
      const res = await fetch(`${backendUrl}/api/zcash/params/all`, {
        headers: getAuthHeaders(),
      });

      if (!res.ok) throw new Error("Failed to fetch all Zcash parameters");

      const response = await res.json();
      setZcashParams(response.data || []);
    } catch (error) {
      console.error("Failed to fetch all Zcash parameters:", error);
      setZcashParams([]);
    } finally {
      setZcashParamsLoading(false);
    }
  };

  // Get a specific Zcash param by account name
  const getZcashParam = async (
    accountName: string,
  ): Promise<ZcashParams | null> => {
    if (!currentUser) return null;

    try {
      const res = await fetch(`${backendUrl}/api/zcash/params/${accountName}`, {
        headers: getAuthHeaders(),
      });

      if (!res.ok) {
        if (res.status === 404) return null;
        throw new Error("Failed to fetch Zcash parameter");
      }

      const response = await res.json();
      return response.data;
    } catch (error) {
      console.error("Failed to fetch Zcash parameter:", error);
      return null;
    }
  };

  // Create new Zcash params
  const createZcashParams = async (
    data: Omit<
      ZcashParams,
      "id" | "ownerId" | "createdAt" | "updatedAt" | "owner"
    >,
  ): Promise<ZcashParams> => {
    if (!currentUser) throw new Error("User not authenticated");

    try {
      const res = await fetch(`${backendUrl}/api/zcash/params`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify(data),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(
          errorData.message || "Failed to create Zcash parameters",
        );
      }

      const response = await res.json();
      const newParam = response.data;

      // Update local state
      setZcashParams((prev) => [...prev, newParam]);

      return newParam;
    } catch (error) {
      console.error("Failed to create Zcash parameters:", error);
      throw error;
    }
  };

  // Update existing Zcash params
  const updateZcashParams = async (
    accountName: string,
    data: Partial<
      Omit<ZcashParams, "id" | "ownerId" | "createdAt" | "updatedAt" | "owner">
    >,
  ): Promise<ZcashParams> => {
    if (!currentUser) throw new Error("User not authenticated");

    try {
      const res = await fetch(`${backendUrl}/api/zcash/params/${accountName}`, {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify(data),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(
          errorData.message || "Failed to update Zcash parameters",
        );
      }

      const response = await res.json();
      const updatedParam = response.data;

      // Update local state
      setZcashParams((prev) =>
        prev.map((param) =>
          param.accountName === accountName ? updatedParam : param,
        ),
      );

      return updatedParam;
    } catch (error) {
      console.error("Failed to update Zcash parameters:", error);
      throw error;
    }
  };

  // Delete Zcash params
  const deleteZcashParams = async (accountName: string): Promise<void> => {
    if (!currentUser) throw new Error("User not authenticated");

    try {
      const res = await fetch(`${backendUrl}/api/zcash/params/${accountName}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(
          errorData.message || "Failed to delete Zcash parameters",
        );
      }

      // Update local state
      setZcashParams((prev) =>
        prev.filter((param) => param.accountName !== accountName),
      );
    } catch (error) {
      console.error("Failed to delete Zcash parameters:", error);
      throw error;
    }
  };

  const setDefaultWallet = async (
    accountName: string,
    teamId?: string,
  ): Promise<void> => {
    if (!currentUser || currentUser.role !== "ADMIN") {
      throw new Error("Only admins can set a default wallet");
    }

    const res = await fetch(
      `${backendUrl}/api/zcash/params/${accountName}/set-default`,
      {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({ teamId: teamId ?? null }),
      },
    );

    if (!res.ok) {
      const errorData = await res.json();
      throw new Error(errorData.error || "Failed to set default wallet");
    }

    setZcashParams((prev) =>
      prev.map((param) => ({
        ...param,

        isDefault:
          param.accountName === accountName &&
          (param.teamId ?? null) === (teamId ?? null),
      })),
    );
  };

  // Upsert Zcash params (create or update)
  const upsertZcashParams = async (
    data: Omit<
      ZcashParams,
      "id" | "ownerId" | "createdAt" | "updatedAt" | "owner"
    >,
  ): Promise<ZcashParams> => {
    if (!currentUser) throw new Error("User not authenticated");

    try {
      const res = await fetch(`${backendUrl}/api/zcash/params/upsert`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify(data),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.message || "Failed to save Zcash parameters");
      }

      const response = await res.json();
      const savedParam = response.data;

      // Update local state
      setZcashParams((prev) => {
        const existingIndex = prev.findIndex(
          (param) => param.accountName === data.accountName,
        );
        if (existingIndex >= 0) {
          return prev.map((param, idx) =>
            idx === existingIndex ? savedParam : param,
          );
        } else {
          return [...prev, savedParam];
        }
      });

      return savedParam;
    } catch (error) {
      console.error("Failed to upsert Zcash parameters:", error);
      throw error;
    }
  };

  // Test connection to Zcash server
  const testZcashConnection = async (
    accountName: string,
  ): Promise<{ success: boolean; message: string; data?: any }> => {
    if (!currentUser) {
      return { success: false, message: "User not authenticated" };
    }

    try {
      const res = await fetch(
        `${backendUrl}/api/zcash/test-connection/${accountName}`,
        {
          method: "POST",
          headers: getAuthHeaders(),
        },
      );

      const response = await res.json();

      if (!res.ok) {
        return {
          success: false,
          message: response.message || "Failed to test connection",
        };
      }

      return {
        success: true,
        message: response.message || "Connection successful",
        data: response,
      };
    } catch (error) {
      console.error("Failed to test Zcash connection:", error);
      return {
        success: false,
        message: error instanceof Error ? error.message : "Unknown error",
      };
    }
  };

  // ==================== Existing Functions (unchanged) ====================

  const authorizeDuePayment = async (
    bountyIds: string[],
    idempotencyKey?: string,
  ) => {
    if (!currentUser || currentUser.role !== "ADMIN") {
      return { success: false, paidCount: 0, txids: [], skipped: [] };
    }

    // The caller supplies a key that is stable across retries of one payout so
    // the backend replay guard can actually fire on a double submit. Fall back
    // to a per-call key for callers that don't (single-bounty modal), where the
    // disabled button already prevents a double submit.
    const key =
      idempotencyKey ||
      (typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

    try {
      const res = await fetch(
        `${backendUrl}/api/transactions/authorize-payment`,
        {
          method: "POST",
          headers: getAuthHeaders(),
          body: JSON.stringify({ bountyIds, idempotencyKey: key }),
        },
      );

      const data = await res.json();

      if (!res.ok) {
        // Refresh regardless: on an unknown outcome (502) the bounties are
        // now locked server-side and should drop out of the payable list.
        await Promise.all([
          fetchDuePayments(),
          fetchBounties(),
          fetchPaymentRecords(),
        ]);
        const message = data.details
          ? `${data.error}: ${data.details}`
          : data.error || "Failed to authorize payment";
        throw new Error(message);
      }

      await Promise.all([
        fetchDuePayments(),
        fetchBounties(),
        fetchPaymentRecords(),
      ]);

      return {
        success: true,
        paidCount: data.paidCount,
        txids: data.txids || [],
        batchKey: data.batchKey,
        skipped: data.skipped || [],
      };
    } catch (error) {
      console.error("Failed to authorize payment:", error);
      throw error;
    }
  };

  const fetchTransactionHashes = async () => {
    setTransactionLoads((n) => n + 1);
    try {
      const response = await fetch(`${backendUrl}/api/transactions/`, {
        headers: getAuthHeaders(),
      });

      if (response.ok) {
        const data = await response.json();
        // Backend now returns { transactions, chain, serverUrl }
        setPaymentIDs(data.transactions);
        setPaymentChain(data.chain);
        setPaymentServerUrl(data.serverUrl);
      }
    } catch (error) {
      console.error("Failed to fetch transaction hashes:", error);
    } finally {
      setTransactionLoads((n) => n - 1);
    }
  };

  // Durable payout records from the DB — bounty-linked, unlike the raw wallet
  // history in fetchTransactionHashes.
  const fetchPaymentRecords = async () => {
    if (!currentUser || currentUser.role !== "ADMIN") return;

    try {
      const res = await fetch(`${backendUrl}/api/transactions/records`, {
        headers: getAuthHeaders(),
      });

      if (res.ok) {
        const data = await res.json();
        setPaymentRecords(data.records || []);
      }
    } catch (error) {
      console.error("Failed to fetch payment records:", error);
    }
  };

  // For UNKNOWN/PENDING records: the admin checked the wallet history and is
  // telling the backend what actually happened to the send.
  const resolvePaymentRecord = async (
    recordId: string,
    outcome: "broadcast" | "failed",
    txid?: string,
  ) => {
    const res = await fetch(
      `${backendUrl}/api/transactions/records/${recordId}/resolve`,
      {
        method: "POST",
        headers: getAuthHeaders(),
        // "failed" re-opens the bounty for payment, so the backend demands an
        // explicit confirmation flag on that path.
        body: JSON.stringify({
          outcome,
          txid,
          ...(outcome === "failed" && { confirm: true }),
        }),
      },
    );

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Failed to resolve payment record");
    }

    refreshDuePayments();
    await Promise.all([fetchBounties(), fetchPaymentRecords()]);
  };

  const fetchTeamTransactionHashes = async (teamId: string) => {
    if (!currentUser) return;
    const addLoad = (delta: number) =>
      setTeamTransactionLoads((prev) => ({
        ...prev,
        [teamId]: (prev[teamId] ?? 0) + delta,
      }));
    addLoad(1);
    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/wallet/transactions`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to fetch team transactions");
      const data = await res.json();
      setTeamPaymentIDs(data.transactions);
      setTeamPaymentChain(data.chain);
      setTeamPaymentServerUrl(data.serverUrl);
    } catch (error) {
      console.error("Failed to fetch team transaction hashes:", error);
    } finally {
      addLoad(-1);
    }
  };

  const fetchTeamPaymentRecords = async (teamId: string) => {
    if (!currentUser) return;
    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/wallet/payment-records`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to fetch team payment records");
      const data = await res.json();
      setTeamPaymentRecords(data.records || []);
    } catch (error) {
      console.error("Failed to fetch team payment records:", error);
    }
  };

  const authorizeTeamDuePayment = async (
    teamId: string,
    bountyIds: string[],
    idempotencyKey?: string,
  ) => {
    if (!currentUser) {
      return { success: false, paidCount: 0, txids: [], skipped: [] };
    }

    const key =
      idempotencyKey ||
      (typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/wallet/authorize-payment`,
        {
          method: "POST",
          headers: getAuthHeaders(),
          body: JSON.stringify({ bountyIds, idempotencyKey: key }),
        },
      );

      const data = await res.json();

      if (!res.ok) {
        // Same as the admin flow: refresh regardless, since an unknown outcome
        // (502) may have already locked the bounties server-side.
        await Promise.all([fetchBounties(), fetchTeamPaymentRecords(teamId)]);
        const message = data.details
          ? `${data.error}: ${data.details}`
          : data.error || "Failed to authorize payment";
        throw new Error(message);
      }

      await Promise.all([fetchBounties(), fetchTeamPaymentRecords(teamId)]);

      return {
        success: true,
        paidCount: data.paidCount,
        txids: data.txids || [],
        batchKey: data.batchKey,
        skipped: data.skipped || [],
      };
    } catch (error) {
      console.error("Failed to authorize team payment:", error);
      throw error;
    }
  };

  const fetchPayoutRounds = async (bountyIds: string[]) => {
    if (!currentUser || bountyIds.length === 0) return;
    try {
      const res = await fetch(
        `${backendUrl}/api/payout-proposals?bountyIds=${bountyIds.join(",")}`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to fetch payout rounds");
      const rounds: PayoutRound[] = await res.json();
      setPayoutRounds((prev) => {
        const asked = new Set(bountyIds);
        const next: Record<string, PayoutRound> = {};
        // keep rounds unrelated to this fetch; cancelled/expired ones drop out
        for (const r of Object.values(prev))
          if (!r.bountyIds.some((id) => asked.has(id))) next[r.id] = r;
        rounds.forEach((r) => (next[r.id] = r));
        return next;
      });
    } catch (error) {
      console.error("Failed to fetch payout rounds:", error);
    }
  };

  const openPayoutRound = async (bountyIds: string[]) => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(`${backendUrl}/api/payout-proposals`, {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify({ bountyIds }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok)
      throw Object.assign(
        new Error(json.error || "Failed to open payout round"),
        {
          skipped: json.skipped,
        },
      );
    await fetchPayoutRounds(bountyIds);
    return { skipped: json.skipped ?? [] };
  };

  const votePayoutRound = async (roundId: string, candidateId: string) => {
    const prev = payoutRounds[roundId];
    if (!currentUser || !prev) throw new Error("No open payout round");
    if (prev.myVote === candidateId) return;

    const executor = prev.candidates.find((c) => c.id === candidateId);
    const { challengeId, assertion } = await signPayoutVote(
      prev.id,
      candidateId,
      (m) => {
        const lines = m.items
          .slice(0, 8)
          .map(
            (i) =>
              `• ${(Number(i.amountZat) / 1e8).toFixed(4)} ZEC → ${i.recipient}`,
          )
          .join("\n");
        return window.confirm(
          `Approve ${executor ? displayName(executor as any) : "this approver"} to process a batch payout ` +
            `of ${m.items.length} bount${m.items.length === 1 ? "y" : "ies"} totalling ` +
            `${(Number(m.totalZat) / 1e8).toFixed(4)} ZEC (${m.chain}):\n\n${lines}` +
            `${m.items.length > 8 ? `\n…and ${m.items.length - 8} more` : ""}\n\nYour passkey will sign the full list.`,
        );
      },
    );

    setPayoutRounds((p) => ({
      ...p,
      [roundId]: withMyVote(prev, candidateId),
    }));
    try {
      const res = await fetch(
        `${backendUrl}/api/payout-proposals/${roundId}/vote`,
        {
          method: "POST",
          headers: getAuthHeaders(),
          body: JSON.stringify({ challengeId, assertion }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Failed to vote");
      setPayoutRounds((p) => ({
        ...p,
        [roundId]: {
          ...(p[roundId] ?? prev),
          status: json.status,
          tally: json.tally,
          myVote: candidateId,
        },
      }));
      if (json.status !== "OPEN") await fetchPayoutRounds(prev.bountyIds);
    } catch (error) {
      setPayoutRounds((p) => ({ ...p, [roundId]: prev })); // rollback
      throw error;
    }
  };

  const cancelPayoutRound = async (roundId: string) => {
    const round = payoutRounds[roundId];
    if (!currentUser || !round) throw new Error("No payout round");
    const res = await fetch(
      `${backendUrl}/api/payout-proposals/${roundId}/cancel`,
      {
        method: "POST",
        headers: getAuthHeaders(),
      },
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "Failed to cancel round");
    await fetchPayoutRounds(round.bountyIds);
  };

  // Fetch all categories (PUBLIC - no auth required)
  const fetchCategories = async () => {
    setCategoriesLoading(true);
    try {
      const res = await fetch(`${backendUrl}/api/bounties/categories`, {
        headers: getPublicHeaders(),
      });

      if (!res.ok) throw new Error("Failed to fetch categories");

      const data = await res.json();
      setCategories(data);
    } catch (error) {
      console.error("Failed to fetch categories:", error);
    } finally {
      setCategoriesLoading(false);
    }
  };

  const createCategory = async (name: string): Promise<BountyCategory> => {
    if (!currentUser || currentUser.role !== "ADMIN") {
      throw new Error("Unauthorized");
    }

    try {
      const res = await fetch(`${backendUrl}/api/bounties/categories`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ name }),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to create category");
      }

      const newCategory = await res.json();
      setCategories((prev) => [...prev, newCategory]);
      return newCategory;
    } catch (error) {
      console.error("Failed to create category:", error);
      throw error;
    }
  };

  const updateCategory = async (
    id: number,
    name: string,
  ): Promise<BountyCategory> => {
    if (!currentUser || currentUser.role !== "ADMIN") {
      throw new Error("Unauthorized");
    }

    try {
      const res = await fetch(`${backendUrl}/api/bounties/categories/${id}`, {
        method: "PUT",
        headers: getAuthHeaders(),
        body: JSON.stringify({ name }),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to update category");
      }

      const updatedCategory = await res.json();
      setCategories((prev) =>
        prev.map((cat) => (cat.id === id ? updatedCategory : cat)),
      );
      return updatedCategory;
    } catch (error) {
      console.error("Failed to update category:", error);
      throw error;
    }
  };

  const deleteCategory = async (id: number): Promise<void> => {
    if (!currentUser || currentUser.role !== "ADMIN") {
      throw new Error("Unauthorized");
    }

    try {
      const res = await fetch(`${backendUrl}/api/bounties/categories/${id}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to delete category");
      }

      setCategories((prev) => prev.filter((cat) => cat.id !== id));
    } catch (error) {
      console.error("Failed to delete category:", error);
      throw error;
    }
  };

  // Fetch all users (PUBLIC)
  const fetchUsers = async () => {
    setUsersLoading(true);
    try {
      const endpoint =
        currentUser?.role === "ADMIN"
          ? `${backendUrl}/api/bounties/users/full`
          : `${backendUrl}/api/bounties/users`;
      const res = await fetch(endpoint, { headers: getAuthHeaders() });
      if (!res.ok) throw new Error("Failed to fetch users");
      const data = await res.json();
      const nonAdminUsersData = data.filter(
        (user: User) => user.role !== "ADMIN",
      );
      setUsers(data);
      setNonAdminUsers(nonAdminUsersData);
    } catch (error) {
      console.error("Failed to fetch users:", error);
    } finally {
      setUsersLoading(false);
    }
  };

  const fetchBountyApplications = async (bountyId: string) => {
    if (!currentUser) return [];

    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/${bountyId}/applications`,
        {
          headers: getAuthHeaders(),
        },
      );

      if (!res.ok) throw new Error("Failed to fetch bounty applications");

      const data = await res.json();

      setBountyApplications((prev) => ({
        ...prev,
        [bountyId]: data,
      }));

      return data;
    } catch (error) {
      console.error("Failed to fetch bounty applications:", error);
      return [];
    }
  };

  const fetchUserApplications = async () => {
    if (!currentUser) return;

    try {
      const res = await fetch(`${backendUrl}/api/bounties/my-applications`, {
        headers: getAuthHeaders(),
      });

      if (!res.ok) throw new Error("Failed to fetch applications");

      const data = await res.json();
      setApplications(data);
    } catch (error) {
      console.error("Failed to fetch applications:", error);
    }
  };

  const fetchAllUsersApplications = async () => {
    if (!currentUser || currentUser.role !== "ADMIN") return;

    try {
      const res = await fetch(`${backendUrl}/api/bounties/all-applications`, {
        headers: getAuthHeaders(),
      });

      if (!res.ok) throw new Error("Failed to fetch applications");

      const data = await res.json();
      setAllApplications(data);
    } catch (error) {
      console.error("Failed to fetch applications:", error);
    }
  };

  const fetchUserSubmissions = async () => {
    if (!currentUser) return;
    try {
      const res = await fetch(`${backendUrl}/api/bounties/my-submissions`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to fetch submissions");
      const data = await res.json();
      setSubmissions(data);
    } catch (error) {
      console.error("Failed to fetch submissions:", error);
    }
  };

  const fetchAllSubmissions = async (): Promise<WorkSubmission[]> => {
    if (!currentUser || currentUser.role !== "ADMIN") return [];
    try {
      const res = await fetch(`${backendUrl}/api/bounties/submissions/all`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to fetch all submissions");
      const data = await res.json();
      setAllSubmissions(data);
      return data;
    } catch (error) {
      console.error("Failed to fetch all submissions:", error);
      return [];
    }
  };

  const fetchBountySubmissions = async (bountyId: string) => {
    if (!currentUser) return [];
    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/${bountyId}/submissions`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to fetch bounty submissions");
      const data = await res.json();
      setBountySubmissions((prev) => ({ ...prev, [bountyId]: data }));
      return data;
    } catch (error) {
      console.error("Failed to fetch bounty submissions:", error);
      return [];
    }
  };

  const getUserApplicationForBounty = (
    bountyId: string,
  ): BountyApplication | null => {
    return applications.find((app) => app.bountyId === bountyId) || null;
  };

  const getAllApplicationsForBounty = (
    bountyId: string,
  ): BountyApplication[] => {
    if (bountyApplications[bountyId]) {
      return bountyApplications[bountyId];
    }

    // Called while rendering every row, so it must never start a request.
    // Opening a bounty's applications fetches them in full.
    return allApplications.filter((app) => app.bountyId === bountyId);
  };

  const fetchTeamBounties = async (
    teamId: string,
    opts?: { reset?: boolean; chain?: "MAIN" | "TEST" | "ALL" },
  ) => {
    const reset = opts?.reset ?? true;

    setTeamBountiesLoading((prev) => ({ ...prev, [teamId]: true }));
    try {
      const page = reset ? 1 : (teamBountiesPageRef.current[teamId] ?? 1);
      const resolvedChain =
        opts?.chain ?? (currentUser?.role === "ADMIN" ? "ALL" : "MAIN");

      const params = new URLSearchParams({
        page: String(page),
        limit: "50", // backend's hard cap — see note on hasMore below
        chain: resolvedChain,
      });

      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/bounties?${params}`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to fetch team bounties");

      const data = await res.json();
      const incoming: Bounty[] = data.data ?? [];
      const total: number = data.total ?? incoming.length;

      setTeamBounties((prev) => {
        const existing = reset ? [] : (prev[teamId] ?? []);
        const existingIds = new Set(existing.map((b) => b.id));
        const fresh = incoming.filter((b) => !existingIds.has(b.id));
        const merged = [...existing, ...fresh];

        setTeamBountiesHasMore((hprev) => ({
          ...hprev,
          [teamId]: incoming.length > 0 && merged.length < total,
        }));

        return { ...prev, [teamId]: merged };
      });

      teamBountiesPageRef.current[teamId] = page + 1;
    } catch (error) {
      console.error("Failed to fetch team bounties:", error);
    } finally {
      setTeamBountiesLoading((prev) => ({ ...prev, [teamId]: false }));
    }
  };

  const loadMoreTeamBounties = async (teamId: string) => {
    if (teamBountiesLoading[teamId] || !teamBountiesHasMore[teamId]) return;
    await fetchTeamBounties(teamId, { reset: false });
  };

  // Used by the WS handlers below to keep a loaded team's cache in sync
  // without needing a full refetch on every event.
  const patchTeamBounty = (bounty: Bounty) => {
    if (!bounty.teamId) return;
    setTeamBounties((prev) => {
      const list = prev[bounty.teamId!];
      if (!list) return prev; // this team's page hasn't been loaded — skip
      return {
        ...prev,
        [bounty.teamId!]: list.map((b) =>
          b.id === bounty.id ? mergeForViewer(b, bounty) : b,
        ),
      };
    });
  };

  const addTeamBounty = (bounty: Bounty) => {
    if (!bounty.teamId) return;
    setTeamBounties((prev) => {
      const list = prev[bounty.teamId!];
      if (!list) return prev;
      if (list.some((b) => b.id === bounty.id)) return prev;
      return { ...prev, [bounty.teamId!]: [bounty, ...list] };
    });
  };

  const fetchTeamApplications = async (teamId: string) => {
    if (!currentUser) return [];
    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/applications`,
        {
          headers: getAuthHeaders(),
        },
      );
      if (!res.ok) throw new Error("Failed to fetch team applications");
      const data = await res.json();
      return data.applications ?? [];
    } catch (error) {
      console.error("Failed to fetch team applications:", error);
      return [];
    }
  };

  const fetchTeamSubmissions = async (teamId: string) => {
    if (!currentUser) return [];
    try {
      const res = await fetch(`${backendUrl}/api/teams/${teamId}/submissions`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to fetch team submissions");
      const data = await res.json();
      return data.submissions ?? [];
    } catch (error) {
      console.error("Failed to fetch team submissions:", error);
      return [];
    }
  };

  const uploadTeamLogo = async (teamId: string, file: File): Promise<Team> => {
    if (!currentUser) throw new Error("Unauthorized");

    const formData = new FormData();
    formData.append("logo", file);

    const token = localStorage.getItem("authToken");
    const res = await fetch(`${backendUrl}/api/teams/${teamId}/logo`, {
      method: "POST",
      headers: { ...(token && { Authorization: `Bearer ${token}` }) },
      body: formData,
    });

    const json = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(json?.error || `Failed to upload logo (${res.status})`);
    }

    setTeams((prev) => prev.map((t) => (t.id === teamId ? json.team : t)));
    return json.team;
  };

  const removeTeamLogo = async (teamId: string): Promise<void> => {
    if (!currentUser) throw new Error("Unauthorized");

    const res = await fetch(`${backendUrl}/api/teams/${teamId}/logo`, {
      method: "DELETE",
      headers: getAuthHeaders(),
    });

    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to remove logo");

    setTeams((prev) => prev.map((t) => (t.id === teamId ? json.team : t)));
  };

  const rescanTeamWallet = async (teamId: string): Promise<void> => {
    if (!currentUser) return;
    setTeamRescanLoading(true);
    setTeamRescanStatus(null);
    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/wallet/rescan`,
        { method: "POST", headers: getAuthHeaders() },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Rescan failed");
      setTeamRescanStatus("Rescan started");
    } catch (error) {
      console.error("Failed to rescan team wallet:", error);
      setTeamRescanStatus(
        error instanceof Error ? error.message : "Rescan failed",
      );
    } finally {
      setTeamRescanLoading(false);
    }
  };

  const getUserSubmissionForBounty = (
    bountyId: string,
  ): WorkSubmission | null =>
    submissions.find((s) => s.bountyId === bountyId) ?? null;

  const getAllSubmissionsForBounty = (bountyId: string): WorkSubmission[] => {
    if (bountySubmissions[bountyId]) return bountySubmissions[bountyId];
    if (allSubmissions.length > 0)
      return allSubmissions.filter((s) => s.bountyId === bountyId);
    fetchBountySubmissions(bountyId);
    return [];
  };

  const editSubmission = async (
    submissionId: string,
    data: { description: string; deliverableUrl?: string },
  ) => {
    if (!currentUser) throw new Error("User not authenticated");

    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/submissions/${submissionId}`,
        {
          method: "PATCH",
          headers: getAuthHeaders(),
          body: JSON.stringify(data),
        },
      );

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to edit submission");
      }

      const result = await res.json();
      const updated: WorkSubmission = result.workSubmission;
      if (result.bounty) applyBountyUpdate(result.bounty);

      setSubmissions((prev) =>
        prev.map((s) => (s.id === updated.id ? updated : s)),
      );
      setAllSubmissions((prev) =>
        prev.map((s) => (s.id === updated.id ? updated : s)),
      );
      setBountySubmissions((prev) => ({
        ...prev,
        [updated.bountyId]: (prev[updated.bountyId] || []).map((s) =>
          s.id === updated.id ? updated : s,
        ),
      }));

      return updated;
    } catch (error) {
      console.error("Failed to edit submission:", error);
      throw error;
    }
  };

  const rejectOtherSubmissions = async (submissionId: string) => {
    if (!currentUser) throw new Error("User not authenticated");

    const bountyId_ =
      allSubmissions.find((s) => s.id === submissionId)?.bountyId ??
      Object.values(bountySubmissions)
        .flat()
        .find((s) => s.id === submissionId)?.bountyId;
    if (!bountyId_) throw new Error("Submission not found locally");

    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/submissions/${submissionId}/reject-others`,
        {
          method: "PATCH",
          headers: getAuthHeaders(),
        },
      );

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(
          errorData.error || "Failed to reject other submissions",
        );
      }

      const flip = (s: WorkSubmission) =>
        s.bountyId === bountyId_ &&
        s.id !== submissionId &&
        s.status === "pending"
          ? { ...s, status: "rejected" as const }
          : s;
      setAllSubmissions((p) => p.map(flip));
      setBountySubmissions((p) => ({
        ...p,
        [bountyId_]: (p[bountyId_] || []).map(flip),
      }));
      await patchOneBounty(bountyId_);
    } catch (error) {
      console.error("Failed to reject other submissions:", error);
      throw error;
    }
  };
  const patchOneBounty = async (bountyId: string) => {
    const fresh = await fetchBountyById(bountyId);
    if (!fresh) return;
    applyBountyUpdate(fresh);
  };

  const acceptApplication = async (applicationId: string) => {
    if (!currentUser) throw new Error("User not authenticated");

    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/applications/${applicationId}`,
        {
          method: "PUT",
          headers: {
            ...getAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ status: "accepted" }),
        },
      );

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to accept application");
      }

      const updatedApplication = await res.json();
      const bountyId = updatedApplication.bountyId;

      await fetchBountyApplications(bountyId);
      await patchOneBounty(bountyId);

      return updatedApplication;
    } catch (error) {
      console.error("Failed to accept application:", error);
      throw error;
    }
  };

  const rejectApplication = async (applicationId: string) => {
    if (!currentUser) throw new Error("User not authenticated");

    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/applications/${applicationId}`,
        {
          method: "PUT",
          headers: {
            ...getAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ status: "rejected" }),
        },
      );

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to accept application");
      }

      const updatedApplication = await res.json();
      const bountyId = updatedApplication.bountyId;

      await fetchBountyApplications(bountyId);
      await patchOneBounty(bountyId);

      return updatedApplication;
    } catch (error) {
      console.error("Failed to reject application:", error);
      throw error;
    }
  };

  const withdrawApplication = async (applicationId: string) => {
    if (!currentUser) throw new Error("User not authenticated");

    // The endpoint answers with a message only, so the bounty has to be
    // resolved from the applications already held in state.
    const target =
      applications.find((app) => app.id === applicationId) ||
      allApplications.find((app) => app.id === applicationId) ||
      null;
    const bountyId = target?.bountyId;

    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/applications/${applicationId}`,
        {
          method: "DELETE",
          headers: getAuthHeaders(),
        },
      );

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to withdraw application");
      }

      // The withdrawing user is excluded from the `application_deleted`
      // broadcast, so the local lists are updated here.
      setApplications((prev) => prev.filter((app) => app.id !== applicationId));
      setAllApplications((prev) =>
        prev.filter((app) => app.id !== applicationId),
      );
      setBountyApplications((prev) => {
        if (!bountyId || !prev[bountyId]) return prev;
        return {
          ...prev,
          [bountyId]: prev[bountyId].filter((app) => app.id !== applicationId),
        };
      });

      if (bountyId) await patchOneBounty(bountyId);
    } catch (error) {
      console.error("Failed to withdraw application:", error);
      // A review may have landed first; resync so the panel shows the real state.
      await fetchUserApplications();
      throw error;
    }
  };

  const submitWork = async (
    bountyId: string,
    submissionData: {
      description: string;
      deliverableUrl?: string;
      onBehalfOf?: string;
    },
  ) => {
    if (!currentUser) throw new Error("User not authenticated");

    try {
      const res = await fetch(`${backendUrl}/api/bounties/${bountyId}/submit`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify(submissionData),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to submit work");
      }

      const result = await res.json();
      applyBountyUpdate(result.bounty);

      if (currentUser.role === "ADMIN") {
        const created: WorkSubmission = result.workSubmission;
        setAllSubmissions((prev) =>
          prev.some((s) => s.id === created.id) ? prev : [created, ...prev],
        );
        setBountySubmissions((prev) => ({
          ...prev,
          [bountyId]: (prev[bountyId] || []).some((s) => s.id === created.id)
            ? prev[bountyId]
            : [created, ...(prev[bountyId] || [])],
        }));
      }
    } catch (error) {
      console.error("Failed to submit work:", error);
      throw error;
    }
  };

  const fetchWorkSubmissions = async (bountyId: string) => {
    if (!currentUser) throw new Error("User not authenticated");

    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/${bountyId}/submissions`,
        {
          headers: getAuthHeaders(),
        },
      );

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to fetch work submissions");
      }

      return await res.json();
    } catch (error) {
      console.error("Failed to fetch work submissions:", error);
      throw error;
    }
  };

  // Fetch balance
  const fetchBalance = async () => {
    if (!currentUser || currentUser.role !== "ADMIN") return;

    try {
      const res = await fetch(`${backendUrl}/api/transactions/balance`, {
        headers: getAuthHeaders(),
      });

      if (res.ok) {
        const data = await res.json();
        setBalance(data);
      }
    } catch (error) {
      console.error("Failed to fetch balance:", error);
    }
  };

  // Fetch addresses
  const fetchAddresses = async () => {
    if (!currentUser || currentUser.role !== "ADMIN") return;

    try {
      const res = await fetch(`${backendUrl}/api/transactions/addresses`, {
        headers: getAuthHeaders(),
      });

      if (res.ok) {
        const data = await res.json();
        const list = data.map((a: any) => a.encoded_address).filter(Boolean);
        setAddresses(list);
        setAddress(list[0]); // keep single address in sync for anything that uses it
      }
    } catch (error) {
      console.error("Failed to fetch addresses:", error);
    }
  };

  const fetchTeamWalletAddresses = async (
    teamId: string,
  ): Promise<string[]> => {
    if (!currentUser) return [];
    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/wallet/addresses`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) return [];
      const data = await res.json();
      return (data.addresses ?? [])
        .map((a: any) => a.encoded_address)
        .filter(Boolean);
    } catch (error) {
      console.error("Failed to fetch team wallet addresses:", error);
      return [];
    }
  };

  const emailNotificationsUpdate = async (enabled: boolean) => {
    if (!currentUser) return;
    try {
      const res = await fetch(`${backendUrl}/auth/update-email-notifications`, {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({ emailNotifications: enabled }),
      });
      if (!res.ok) throw new Error("Failed to update preference");
      const data = await res.json();
      setCurrentUser(data.user);
      localStorage.setItem("currentUser", JSON.stringify(data.user));
      return true;
    } catch (error) {
      console.error("Failed to update email notifications:", error);
      return false;
    }
  };

  const reviewWorkSubmission = async (
    submissionId: string,
    reviewData: {
      status: "approved" | "rejected" | "needs_revision";
      reviewNotes?: string;
    },
  ) => {
    if (!currentUser) throw new Error("User not authenticated");

    // optimistic: flip the submission status immediately
    const setStatus = (s: WorkSubmission) =>
      s.id === submissionId ? { ...s, status: reviewData.status } : s;
    const prevSubs = submissions;
    const prevAll = allSubmissions;
    const prevByBounty = bountySubmissions;
    setSubmissions((p) => p.map(setStatus));
    setAllSubmissions((p) => p.map(setStatus));
    setBountySubmissions((p) =>
      Object.fromEntries(
        Object.entries(p).map(([k, v]) => [k, v.map(setStatus)]),
      ),
    );

    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/submissions/${submissionId}/review`,
        {
          method: "PATCH",
          headers: getAuthHeaders(),
          body: JSON.stringify(reviewData),
        },
      );

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to review submission");
      }

      const result = await res.json();
      applyBountyUpdate(result.bounty);
      return result;
    } catch (error) {
      setSubmissions(prevSubs);
      setAllSubmissions(prevAll);
      setBountySubmissions(prevByBounty);
      console.error("Failed to review submission:", error);
      throw error;
    }
  };

  const getAllApplicationForBounty = (
    bountyId: string,
  ): BountyApplication | null => {
    return allApplications.find((app) => app.bountyId === bountyId) || null;
  };

  const fetchTeams = async () => {
    if (!currentUser) return;
    setTeamsLoading(true);
    try {
      const res = await fetch(`${backendUrl}/api/teams`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to fetch teams");
      const data = await res.json();
      setTeams(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error("Failed to fetch teams:", error);
      setTeams([]);
    } finally {
      setTeamsLoading(false);
    }
  };

  const createTeam = async (data: {
    name: string;
    description?: string;
    twitterUrl: string;
    discordUrl: string;
    additionalLinks?: string[];
  }): Promise<Team> => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(`${backendUrl}/api/teams`, {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to create team");
    setTeams((prev) => [json, ...prev]);
    return json;
  };

  const updateTeam = async (
    id: string,
    data: {
      name?: string;
      description?: string;
      isPrivate?: boolean;
      payoutBy?: "ADMIN" | "TEAM";
      twitterUrl?: string;
      discordUrl?: string;
      additionalLinks?: string[];
    },
  ): Promise<Team> => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(`${backendUrl}/api/teams/${id}`, {
      method: "PATCH",
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to update team");
    setTeams((prev) => prev.map((t) => (t.id === id ? json : t)));
    return json;
  };

  const deleteTeam = async (id: string): Promise<void> => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(`${backendUrl}/api/teams/${id}`, {
      method: "DELETE",
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      const json = await res.json();
      throw new Error(json.error || "Failed to delete team");
    }
    setTeams((prev) => prev.filter((t) => t.id !== id));
  };

  const updateTeamMemberRole = async (
    teamId: string,
    userId: string,
    role: string,
  ): Promise<TeamMember> => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(
      `${backendUrl}/api/teams/${teamId}/members/${userId}`,
      {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({ role }),
      },
    );
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to update role");
    setTeams((prev) =>
      prev.map((t) => {
        if (t.id !== teamId) return t;
        return {
          ...t,
          members: t.members.map((m) =>
            m.userId === userId
              ? { ...m, role: role as TeamMember["role"] }
              : m,
          ),
        };
      }),
    );
    return json;
  };

  const removeTeamMember = async (
    teamId: string,
    userId: string,
  ): Promise<void> => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(
      `${backendUrl}/api/teams/${teamId}/members/${userId}`,
      {
        method: "DELETE",
        headers: getAuthHeaders(),
      },
    );
    if (!res.ok) {
      const json = await res.json();
      throw new Error(json.error || "Failed to remove member");
    }
    setTeams((prev) =>
      prev.map((t) =>
        t.id !== teamId
          ? t
          : { ...t, members: t.members.filter((m) => m.userId !== userId) },
      ),
    );
  };

  const createTeamWallet = async (
    teamId: string,
    data: {
      accountName: string;
      chain?: string;
      serverUrl?: string;
      replace?: boolean;
    },
  ): Promise<TeamWallet> => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(`${backendUrl}/api/teams/${teamId}/wallet`, {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to create wallet");
    setTeams((prev) =>
      prev.map((t) => (t.id !== teamId ? t : { ...t, wallet: json.wallet })),
    );
    return json.wallet;
  };

  const importTeamWallet = async (
    teamId: string,
    data: {
      accountName: string;
      seedPhrase: string;
      chain?: string;
      serverUrl?: string;
      birthdayHeight?: number;
      replace?: boolean;
    },
  ): Promise<TeamWallet> => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(`${backendUrl}/api/teams/${teamId}/wallet/import`, {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to import wallet");
    setTeams((prev) =>
      prev.map((t) => (t.id !== teamId ? t : { ...t, wallet: json.wallet })),
    );
    return json.wallet;
  };

  const deleteTeamWallet = async (teamId: string): Promise<void> => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(`${backendUrl}/api/teams/${teamId}/wallet`, {
      method: "DELETE",
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      const json = await res.json();
      throw new Error(json.error || "Failed to delete wallet");
    }
    setTeamBalances((prev) => ({ ...prev, [teamId]: null }));
    setTeamSyncStatus((prev) => ({ ...prev, [teamId]: null }));
    setTeams((prev) =>
      prev.map((t) => (t.id !== teamId ? t : { ...t, wallet: null })),
    );
  };

  const activeWallet =
    zcashParams.find((p) => p.isDefault) ??
    (zcashParams.length > 0 ? zcashParams[zcashParams.length - 1] : null);

  const currentTeam: Team | null =
    activeWallet?.isTeam && activeWallet.teamId
      ? (teams.find((t) => t.id === activeWallet.teamId) ?? null)
      : null;

  const fetchTeamWalletBalance = async (teamId: string) => {
    if (!currentUser) return null;
    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/wallet/balance`,
        {
          headers: getAuthHeaders(),
        },
      );
      if (!res.ok) return null;
      const data = await res.json();
      const bal = data.balance ?? null;
      setTeamBalances((prev) => ({ ...prev, [teamId]: bal }));
      return bal;
    } catch (error) {
      console.error("Failed to fetch team wallet balance:", error);
      return null;
    }
  };

  // Initialize auth and fetch PUBLIC data
  useEffect(() => {
    const initializeAuth = async () => {
      const savedToken = localStorage.getItem("authToken");

      // Not awaited: auth must not wait on the bounty lists
      void Promise.all([fetchBounties(), fetchCategories(), fetchTotalStats()]);

      if (savedToken) {
        try {
          const res = await fetch(`${backendUrl}/auth/me`, {
            headers: { Authorization: `Bearer ${savedToken}` },
          });

          if (res.status === 401 || res.status === 404) {
            localStorage.removeItem("authToken");
            localStorage.removeItem("currentUser");
            throw new Error("Token invalid");
          }
          if (!res.ok) throw new Error(`Sign-in check failed: ${res.status}`);

          const data = await res.json();
          setCurrentUser(data.user);
          localStorage.setItem("currentUser", JSON.stringify(data.user));
        } catch (error) {
          console.error("Token validation failed:", error);
          // A busy or restarting backend is not a sign-out: keep the session
          // unless the token itself was refused (cleared above).
          let saved: User | null = null;
          try {
            saved = JSON.parse(localStorage.getItem("currentUser") ?? "null");
          } catch {}
          setCurrentUser(saved);
        }
      }

      setIsLoading(false);
    };

    initializeAuth();
  }, []);

  useEffect(() => {
    bountyUpdates.current.clear();
    // Discard responses belonging to a previous signed-in user.
    fetchMyBountiesReqId.current += 1;
    fetchStatsReqId.current += 1;
  }, [currentUser?.id]);

  // The Open feed depends on the viewer (joined private communities, the
  // admin chain), so load it on mount and again on login, logout or a role
  // change. Not awaited: auth must not wait on the bounty lists.
  useEffect(() => {
    void fetchOpenBounties();
  }, [currentUser?.id, currentUser?.role]);

  useEffect(() => {
    if (currentUser?.role === "ADMIN") {
      fetchTotalStats();
    }
  }, [currentUser?.id, currentUser?.role]);

  // Fetch user-specific data when currentUser changes
  useEffect(() => {
    if (currentUser) {
      fetchUserApplications();
      fetchAllUsersApplications();
      fetchUserSubmissions();
      fetchZcashParams();
      fetchMyBounties();
      fetchUsers();
      fetchTeams();
      fetchFavoriteTeams();
      fetchBountyQuota();
      if (currentUser.role === "ADMIN") {
        fetchAllSubmissions().then(setAllSubmissions);
      }
    } else {
      setApplications([]);
      setAllApplications([]);
      setSubmissions([]);
      setAllSubmissions([]);
      setAllSubmissions([]);
      setZcashParams([]);
      setTeams([]);
      setMyBounties([]);
      setFavoriteTeamIds(new Set());
      setSyncStatus(null);
      setSyncStatusError(null);
      setBountyQuota(null);
      setPayoutRounds({});
    }
  }, [currentUser]);

  // Keep an unfinished wallet sync on screen up to date until it completes.
  useEffect(() => {
    if (!syncStatus || isSyncDone(syncStatus)) return;
    const timer = setTimeout(fetchSyncStatus, SYNC_POLL_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncStatus, syncStatusError]);

  useEffect(() => {
    const pending = Object.keys(teamSyncStatus).filter(
      (id) => teamSyncStatus[id] && !isSyncDone(teamSyncStatus[id]),
    );
    if (pending.length === 0) return;
    const timer = setTimeout(
      () => pending.forEach((id) => fetchTeamSyncStatus(id)),
      SYNC_POLL_MS,
    );
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamSyncStatus, teamSyncStatusError]);

  // WebSocket connection
  useEffect(() => {
    if (!currentUser) return;

    let ws: WebSocket;
    let retryDelay = 1000;
    let retryTimeout: ReturnType<typeof setTimeout>;
    let destroyed = false;

    const userId = currentUser.id;
    const userName = displayName(currentUser);

    function connect() {
      const token = localStorage.getItem("authToken");

      // No token, no socket. Don't attempt to connect anonymously — the
      // backend will reject it anyway, and doing this client-side avoids a
      // pointless connect/401/retry loop for logged-out users.
      if (!token) return;

      // Carry the session token in the WebSocket subprotocol, never the query
      // string, so the 7-day bearer does not land in server access logs on
      // every reconnect. Browsers can't set custom headers on a WS handshake,
      // so the subprotocol field is the one place the token can ride.
      ws = new WebSocket(backendWebSpocketUrl, [token]);

      ws.onopen = () => {
        retryDelay = 1000; // reset backoff on successful connect
        refreshDuePayments(); // catch up on events missed while offline
        // No "join" message needed — the server already knows who you are
        // from the verified token used during the handshake.
      };

      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);

        switch (msg.type) {
          case "bounty_chat_message":
            window.dispatchEvent(
              new CustomEvent("bounty-chat-message", { detail: msg.payload }),
            );
            break;

          case "bounty_chat_cleared":
            window.dispatchEvent(
              new CustomEvent("bounty-chat-cleared", { detail: msg.payload }),
            );
            window.dispatchEvent(new Event("bounty-notification"));
            break;

          case "notification_new":
            window.dispatchEvent(new Event("bounty-notification"));
            break;

          case "bounty_activity":
            window.dispatchEvent(
              new CustomEvent("bounty-activity", { detail: msg.payload }),
            );
            break;

          case "new_bounties":
            if (msg.payload.status === "TO_DO")
              setOpenBounties((prev) =>
                prev.some((b) => b.id === msg.payload.id)
                  ? prev
                  : [msg.payload, ...prev],
              );
            if (!listApplicableRef.current)
              setBounties((prev) =>
                prev.some((b) => b.id === msg.payload.id)
                  ? prev // already have it (e.g. creator's own optimistic add)
                  : [msg.payload, ...prev],
              );
            addTeamBounty(msg.payload);
            fetchTotalStats();
            break;

          case "bounty_updated":
          case "bounty_status_changed":
          case "bounty_approved":
            applyBountyUpdate(msg.payload);
            break;

          case "application_created":
            if (msg.payload.applicantId === currentUser?.id) {
              setApplications((prev) => [...prev, msg.payload]);
            }
            setAllApplications((prev) => [...prev, msg.payload]);
            setBountyApplications((prev) => ({
              ...prev,
              [msg.payload.bountyId]: [
                ...(prev[msg.payload.bountyId] || []),
                msg.payload,
              ],
            }));
            setTeamActivityVersion((v) => v + 1);
            break;

          case "application_updated":
            setApplications((prev) =>
              prev.map((app) =>
                app.id === msg.payload.id ? msg.payload : app,
              ),
            );
            setAllApplications((prev) =>
              prev.map((app) =>
                app.id === msg.payload.id ? msg.payload : app,
              ),
            );
            setBountyApplications((prev) => ({
              ...prev,
              [msg.payload.bountyId]: (prev[msg.payload.bountyId] || []).map(
                (app) => (app.id === msg.payload.id ? msg.payload : app),
              ),
            }));
            setTeamActivityVersion((v) => v + 1);
            break;

          case "application_deleted":
            setApplications((prev) =>
              prev.filter((app) => app.id !== msg.payload.id),
            );
            setAllApplications((prev) =>
              prev.filter((app) => app.id !== msg.payload.id),
            );
            setBountyApplications((prev) => ({
              ...prev,
              [msg.payload.bountyId]: (prev[msg.payload.bountyId] || []).filter(
                (app) => app.id !== msg.payload.id,
              ),
            }));
            setTeamActivityVersion((v) => v + 1);
            break;

          case "payment_authorized":
            refreshDuePayments();
            // Two payload shapes share this event: the per-bounty authorize
            // (a full bounty object, has .id) and the bulk payout (bountyIds
            // + txids, no .id). The old handler only knew the first shape, so
            // after a bulk payout every other admin's panel kept offering the
            // just-paid bounties.
            if (msg.payload.id) {
              setBounties((prev) =>
                prev.map((bounty) =>
                  bounty.id === msg.payload.id ? msg.payload : bounty,
                ),
              );
              patchTeamBounty(msg.payload);
            } else {
              // Bulk payout (bountyIds + txids) or a team payout ({ teamId }).
              fetchBounties();
              fetchPaymentRecords();
              fetchBalance();
              // A team payout must also refresh that team's payment records.
              if (msg.payload.teamId) {
                fetchTeamPaymentRecords(msg.payload.teamId);
                fetchTeamBounties(msg.payload.teamId);
                fetchTeamWalletBalance(msg.payload.teamId);
              }
            }
            break;

          case "balance_updated":
            setBalance(msg.payload.balance);
            break;

          case "work_submitted":
            // The accompanying bounty_updated event carries the new status.
            // Mirror application_created pattern
            if (msg.payload.submittedBy === currentUser?.id) {
              setSubmissions((prev) => [...prev, msg.payload]);
            }
            setAllSubmissions((prev) => {
              const exists = prev.some((s) => s.id === msg.payload.id);
              return exists ? prev : [msg.payload, ...prev];
            });
            setBountySubmissions((prev) => ({
              ...prev,
              [msg.payload.bountyId]: [
                ...(prev[msg.payload.bountyId] || []),
                msg.payload,
              ],
            }));
            setTeamActivityVersion((v) => v + 1);
            break;

          case "submission_reviewed":
            // Mirror application_updated pattern
            setSubmissions((prev) =>
              prev.map((s) => (s.id === msg.payload.id ? msg.payload : s)),
            );
            setAllSubmissions((prev) =>
              prev.map((s) => (s.id === msg.payload.id ? msg.payload : s)),
            );
            setBountySubmissions((prev) => ({
              ...prev,
              [msg.payload.bountyId]: (prev[msg.payload.bountyId] || []).map(
                (s) => (s.id === msg.payload.id ? msg.payload : s),
              ),
            }));
            setTeamActivityVersion((v) => v + 1);
            break;

          case "category_created":
            setCategories((prev) => [...prev, msg.payload]);
            break;

          case "category_updated":
            setCategories((prev) =>
              prev.map((cat) =>
                cat.id === msg.payload.id ? msg.payload : cat,
              ),
            );
            break;

          case "category_deleted":
            setCategories((prev) =>
              prev.filter((cat) => cat.id !== msg.payload.id),
            );
            break;

          case "transactions_fetched":
            setPaymentIDs(msg.payload.transactions);
            break;

          case "balance_fetched":
            setBalance(msg.payload.balance);
            break;

          case "sync_status":
            setSyncStatus(msg.payload.data);
            setSyncStatusError(null);
            break;

          case "account_created":
            fetchZcashParams();
            break;

          case "addresses_fetched":
            setAddress(msg.payload.addresses?.encoded_address);
            break;

          case "bounties_exported":
            fetchTotalStats();
            refreshDuePayments();
            fetchMyBounties();
            if (msg.payload?.teamId) fetchTeamBounties(msg.payload.teamId);
            break;

          case "bounty_assignees_updated":
            refreshDuePayments();
            if (!msg.payload.assignees && !msg.payload.removedUserId) {
              patchOneBounty(msg.payload.bountyId);
            }
            break;

          case "team_created":
            setTeams((prev) => [msg.payload, ...prev]);
            break;

          case "team_updated": {
            setTeams((prev) =>
              prev.map((t) => (t.id === msg.payload.id ? msg.payload : t)),
            );
            fetchTotalStats();

            // Bounties embed a lightweight { id, name, logo } snapshot of
            // their team — keep it in sync so cards/modals update live
            // without needing a bounty refetch.
            const withTeam = (list: Bounty[]) =>
              list.map((b) =>
                b.teamId === msg.payload.id
                  ? {
                      ...b,
                      team: {
                        id: msg.payload.id,
                        name: msg.payload.name,
                        logo: msg.payload.logo,
                      },
                    }
                  : b,
              );
            setBounties(withTeam);
            setOpenBounties(withTeam);

            // Same snapshot lives in the public communities list (Explore
            // page / favorites sidebar)
            setCommunities((prev) =>
              prev.map((c) =>
                c.id === msg.payload.id
                  ? { ...c, name: msg.payload.name, logo: msg.payload.logo }
                  : c,
              ),
            );
            break;
          }

          case "team_deleted":
            setTeams((prev) => prev.filter((t) => t.id !== msg.payload.id));
            fetchZcashParams();
            fetchTeams();
            break;

          case "team_members_updated":
            setTeams((prev) =>
              prev.map((t) => {
                if (t.id !== msg.payload.teamId) return t;
                // Broadcasts carry public profile fields only, so keep any
                // details (e.g. email) we already had for existing members.
                const merged = [
                  ...t.members.filter(
                    (m) =>
                      !msg.payload.members.find(
                        (nm: TeamMember) => nm.userId === m.userId,
                      ),
                  ),
                  ...msg.payload.members.map((nm: TeamMember) => {
                    const existing = t.members.find(
                      (m) => m.userId === nm.userId,
                    );
                    return existing
                      ? {
                          ...existing,
                          ...nm,
                          user: {
                            ...(existing as any).user,
                            ...(nm as any).user,
                          },
                        }
                      : nm;
                  }),
                ];
                return { ...t, members: merged };
              }),
            );
            // Reload so new members' details come from the authenticated API.
            fetchTeams();
            // Re-fetch params in case team wallet was auto-assigned to new members
            fetchZcashParams();
            break;

          case "team_member_removed":
            setTeams((prev) =>
              prev.map((t) =>
                t.id !== msg.payload.teamId
                  ? t
                  : {
                      ...t,
                      members: t.members.filter(
                        (m) => m.userId !== msg.payload.userId,
                      ),
                    },
              ),
            );
            break;

          case "team_wallet_created":
          case "team_wallet_imported":
            setTeams((prev) =>
              prev.map((t) =>
                t.id !== msg.payload.teamId
                  ? t
                  : { ...t, wallet: msg.payload.wallet },
              ),
            );
            fetchZcashParams();
            fetchTeams();
            break;

          case "team_wallet_deleted":
            setTeams((prev) =>
              prev.map((t) =>
                t.id !== msg.payload.teamId ? t : { ...t, wallet: null },
              ),
            );
            fetchZcashParams();
            break;

          case "team_balance_updated":
            setTeamBalances((prev) => ({
              ...prev,
              [msg.payload.teamId]: msg.payload.balance,
            }));
            break;

          case "team_sync_status":
            setTeamSyncStatus((prev) => ({
              ...prev,
              [msg.payload.teamId]: msg.payload.data,
            }));
            setTeamSyncStatusError(null);
            break;

          case "payout_proposal_updated": {
            const { id, bountyIds, status, tally } = msg.payload;
            if (status === "OPEN" && tally) {
              // Someone else voted: patch counts in place, keep my own vote
              setPayoutRounds((prev) =>
                prev[id] ? { ...prev, [id]: { ...prev[id], tally } } : prev,
              );
            } else {
              // Opened, decided, cancelled or expired: need the full round
              fetchPayoutRounds(bountyIds);
            }
            break;
          }

          case "user_task_access_changed":
            if (msg.payload.userId === currentUser?.id) {
              setCurrentUser((prev) =>
                prev
                  ? { ...prev, canCreateTasks: msg.payload.canCreateTasks }
                  : prev,
              );
            }
            break;

          case "user_updated":
            if (msg.payload.id === currentUser?.id) {
              setCurrentUser((prev) =>
                prev ? { ...prev, ...msg.payload } : prev,
              );
              localStorage.setItem(
                "currentUser",
                JSON.stringify({
                  ...currentUser,
                  ...msg.payload,
                }),
              );
            }
            fetchBounties();
            fetchUsers();
            refreshDuePayments(); // names and payout addresses
            break;

          case "submission_edited":
            setSubmissions((prev) =>
              prev.map((s) => (s.id === msg.payload.id ? msg.payload : s)),
            );
            setAllSubmissions((prev) =>
              prev.map((s) => (s.id === msg.payload.id ? msg.payload : s)),
            );
            setBountySubmissions((prev) => ({
              ...prev,
              [msg.payload.bountyId]: (prev[msg.payload.bountyId] || []).map(
                (s) => (s.id === msg.payload.id ? msg.payload : s),
              ),
            }));
            setTeamActivityVersion((v) => v + 1);
            break;

          case "submissions_rejected_others":
            setAllSubmissions((prev) =>
              prev.map((s) =>
                s.bountyId === msg.payload.bountyId &&
                s.id !== msg.payload.keptSubmissionId &&
                s.status === "pending"
                  ? { ...s, status: "rejected" }
                  : s,
              ),
            );
            setBountySubmissions((prev) => ({
              ...prev,
              [msg.payload.bountyId]: (prev[msg.payload.bountyId] || []).map(
                (s) =>
                  s.id !== msg.payload.keptSubmissionId &&
                  s.status === "pending"
                    ? { ...s, status: "rejected" }
                    : s,
              ),
            }));
            setTeamActivityVersion((v) => v + 1);
            break;
          case "team_favorited":
            setFavoriteTeamIds((prev) => new Set(prev).add(msg.payload.teamId));
            fetchBounties();
            fetchOpenBounties();
            break;

          case "team_unfavorited":
            setFavoriteTeamIds((prev) => {
              const next = new Set(prev);
              next.delete(msg.payload.teamId);
              return next;
            });
            setActiveTeamId((cur) => (cur === msg.payload.teamId ? null : cur));
            setTeamBounties((prev) => {
              const { [msg.payload.teamId]: _drop, ...rest } = prev;
              return rest;
            });

            fetchBounties();
            fetchOpenBounties();
            break;

          case "team_transactions_fetched":
            setTeamPaymentIDs(msg.payload.transactions);
            break;

          case "team_bounties_privacy_changed":
            fetchBounties();
            fetchOpenBounties();
            if (teamBountiesPageRef.current[msg.payload.teamId]) {
              fetchTeamBounties(msg.payload.teamId);
            }
            break;

          case "team_verification_updated":
            setTeams((prev) =>
              prev.map((t) =>
                t.id === msg.payload.teamId
                  ? { ...t, isVerified: msg.payload.isVerified }
                  : t,
              ),
            );
            setTeamVerifications((prev) => ({
              ...prev,
              [msg.payload.teamId]: {
                verificationCount: msg.payload.verificationCount,
                requiredVerifications: msg.payload.requiredVerifications,
                isVerified: msg.payload.isVerified,
                verifiedByMe: prev[msg.payload.teamId]?.verifiedByMe ?? false,
                verifiers: prev[msg.payload.teamId]?.verifiers ?? [],
              },
            }));
            setTeamActivityVersion((v) => v + 1);
            break;

          case "recovery_approval_updated":
            setRecoveryApprovals((prev) => ({
              ...prev,
              [msg.payload.teamId]: ["OPEN", "APPROVED"].includes(
                msg.payload.status,
              )
                ? msg.payload
                : null,
            }));
            break;
        }
      };

      ws.onerror = (error) => {
        console.error("WebSocket error:", error);
      };

      ws.onclose = (event) => {
        if (destroyed) return; // don't reconnect if the component unmounted
        if (event.code === 4001) return;
        retryTimeout = setTimeout(() => {
          retryDelay = Math.min(retryDelay * 2, 30000); // cap at 30s
          connect();
        }, retryDelay);
      };
    }

    connect();

    return () => {
      destroyed = true;
      clearTimeout(retryTimeout);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    };
  }, [currentUser?.id]);

  // Fetch bounties. Backend uses optionalAuthenticate — sending the auth
  // token (when present) is required so logged-in users get their team's
  // private bounties back via the visibility filter. Never use
  // getPublicHeaders() here.
  const listUserRef = useRef("");

  const leaderboardReqId = useRef(0);

  // Sticky like listUserRef: loadMore/loadAll and background refetches must
  // stay on the same list, or later pages come from the unfiltered endpoint.
  const listApplicableRef = useRef(false);
  const bountiesListUrl = () =>
    `/api/bounties${listApplicableRef.current ? "/applicable" : ""}`;

  // The bounty lists only answer 403 when this page believes in a role the
  // backend no longer agrees with (switched in another tab, or changed by an
  // admin). Ask who we are now; the route guards then do the rest.
  const refreshSession = async () => {
    try {
      const res = await fetch(`${backendUrl}/auth/me`, {
        headers: getAuthHeaders(),
      });
      if (res.status === 401 || res.status === 404) {
        localStorage.removeItem("authToken");
        localStorage.removeItem("currentUser");
        setCurrentUser(null);
        duePaymentsWanted.current = false;
        fetchDuePaymentsReqId.current++; // drop a reply still on its way
        setDuePayments(null);
        return;
      }
      if (!res.ok) return;
      const { user } = await res.json();
      if (user.role === currentUser?.role) return;
      setCurrentUser(user);
      localStorage.setItem("currentUser", JSON.stringify(user));
    } catch (error) {
      console.error("Failed to refresh session:", error);
    }
  };

  const fetchBounties = async (
    reset = true,
    opts?: {
      chain?: "MAIN" | "TEST" | "ALL";
      teamId?: string;
      user?: string;
      applicable?: boolean;
    },
  ) => {
    if (opts && "user" in opts) {
      listUserRef.current = String(opts.user || "").trim();
    }
    if (opts && "applicable" in opts) {
      listApplicableRef.current = !!opts.applicable;
    }
    const requestId = ++fetchBountiesReqId.current;
    const updatesAtStart = new Map(bountyUpdates.current);
    setBountiesLoading(true);
    let failed = false;
    try {
      const page = reset ? 1 : bountiesPage;

      // Explicit chain wins; otherwise admins default to ALL so the
      // Test/Main toggle still works, everyone else is pinned to MAIN.
      const resolvedChain =
        opts?.chain ?? (currentUser?.role === "ADMIN" ? "ALL" : "MAIN");

      const params = new URLSearchParams({
        page: String(page),
        limit: String(BOUNTIES_PER_PAGE),
        chain: resolvedChain,
      });
      if (opts?.teamId) params.set("teamId", opts.teamId);
      if (listUserRef.current) params.set("user", listUserRef.current);

      const res = await fetch(`${bountiesListUrl()}?${params}`, {
        headers: getAuthHeaders(),
      });

      if (res.status === 403) void refreshSession();
      if (!res.ok) throw new Error("Failed to fetch bounties");

      const data = await res.json();
      if (requestId !== fetchBountiesReqId.current) return;
      const incoming = reconcileFetchedBounties(
        Array.isArray(data) ? data : (data.data ?? []),
        updatesAtStart,
      );
      const total: number = data.total ?? incoming.length;

      if (reset) {
        setBounties(incoming);
        setBountiesPage(2);
      } else {
        setBounties((prev) => {
          const existingIds = new Set(prev.map((b) => b.id));
          const fresh = incoming.filter((b) => !existingIds.has(b.id));
          return [...prev, ...fresh];
        });
        setBountiesPage((p) => p + 1);
      }

      // Follow API offsets, not the old list length: resets replace the list,
      // and live insertions/deduplication can change its size between pages.
      setHasMoreBounties(
        incoming.length === BOUNTIES_PER_PAGE &&
          page * BOUNTIES_PER_PAGE < total,
      );
    } catch (error) {
      failed = true;
      console.error("Failed to fetch bounties:", error);
    } finally {
      // Infinite scroll asks again as soon as loading ends, so after a failure
      // wait a little instead of hammering a backend that is struggling.
      const finish = () => {
        if (requestId === fetchBountiesReqId.current) setBountiesLoading(false);
      };
      if (failed) setTimeout(finish, 5000);
      else finish();
    }
  };

  /** Appends the next page of bounties to the existing list */
  const loadMoreBounties = async () => {
    if (!hasMoreBounties || bountiesLoading) return;
    await fetchBounties(false);
  };

  /** Fetches every page (limit 50, backend cap) and replaces the list. */
  const loadAllBounties = async () => {
    if (bountiesLoading) return false;
    const requestId = ++fetchBountiesReqId.current;
    const updatesAtStart = new Map(bountyUpdates.current);
    setBountiesLoading(true);
    let failed = false;
    try {
      const resolvedChain = currentUser?.role === "ADMIN" ? "ALL" : "MAIN";
      const limit = 50;
      const collected: Bounty[] = [];
      const seen = new Set<string>();
      let page = 1;

      while (true) {
        const params = new URLSearchParams({
          page: String(page),
          limit: String(limit),
          chain: resolvedChain,
        });
        if (listUserRef.current) params.set("user", listUserRef.current);
        const res = await fetch(`/api/bounties?${params}`, {
          headers: getAuthHeaders(),
        });
        if (res.status === 403) void refreshSession();
        if (!res.ok) throw new Error("Failed to fetch bounties");

        const data = await res.json();
        if (requestId !== fetchBountiesReqId.current) return false;
        const incoming: Bounty[] = Array.isArray(data)
          ? data
          : (data.data ?? []);
        const total: number = data.total ?? incoming.length;
        for (const bounty of incoming) {
          if (seen.has(bounty.id)) continue;
          seen.add(bounty.id);
          collected.push(bounty);
        }

        if (
          incoming.length === 0 ||
          collected.length >= total ||
          incoming.length < limit
        ) {
          break;
        }
        page += 1;
      }

      setBounties(reconcileFetchedBounties(collected, updatesAtStart));
      setBountiesPage(page + 1);
      setHasMoreBounties(false);
      return true;
    } catch (error) {
      failed = true;
      console.error("Failed to fetch all bounties:", error);
      return false;
    } finally {
      const finish = () => {
        if (requestId === fetchBountiesReqId.current) setBountiesLoading(false);
      };
      if (failed) setTimeout(finish, 5000);
      else finish();
    }
  };

  const fetchOpenBounties = async (reset = true) => {
    const requestId = ++openReqId.current;
    const updatesAtStart = new Map(bountyUpdates.current);
    setOpenBountiesLoading(true);
    try {
      const page = reset ? 1 : openPageRef.current;
      const params = new URLSearchParams({
        page: String(page),
        limit: String(BOUNTIES_PER_PAGE),
        chain: currentUser?.role === "ADMIN" ? "ALL" : "MAIN",
      });
      const res = await fetch(`/api/bounties/open?${params}`, {
        headers: getAuthHeaders(),
      });
      if (res.status === 403) void refreshSession();
      if (!res.ok) throw new Error("Failed to fetch open bounties");

      const data = await res.json();
      if (requestId !== openReqId.current) return;
      const incoming = reconcileFetchedBounties(
        data.data ?? [],
        updatesAtStart,
      );
      const total: number = data.total ?? incoming.length;

      setOpenBounties((prev) => {
        if (reset) return incoming;
        const seen = new Set(prev.map((b) => b.id));
        return [...prev, ...incoming.filter((b) => !seen.has(b.id))];
      });
      openPageRef.current = page + 1;
      setHasMoreOpenBounties(
        incoming.length === BOUNTIES_PER_PAGE &&
          page * BOUNTIES_PER_PAGE < total,
      );
    } catch (error) {
      console.error("Failed to fetch open bounties:", error);
    } finally {
      if (requestId === openReqId.current) setOpenBountiesLoading(false);
    }
  };

  const loadMoreOpenBounties = async () => {
    if (!hasMoreOpenBounties || openBountiesLoading) return;
    await fetchOpenBounties(false);
  };

  const fetchMyBounties = async () => {
    if (!currentUser) return;
    const requestId = ++fetchMyBountiesReqId.current;
    const updatesAtStart = new Map(bountyUpdates.current);
    setMyBountiesLoading(true);
    try {
      const res = await fetch(`${backendUrl}/api/bounties/mine`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to fetch your bounties");
      const data = await res.json();
      if (requestId !== fetchMyBountiesReqId.current) return;
      setMyBounties(reconcileFetchedBounties(data.data ?? [], updatesAtStart));
    } catch (error) {
      console.error("Failed to fetch my bounties:", error);
    } finally {
      if (requestId === fetchMyBountiesReqId.current)
        setMyBountiesLoading(false);
    }
  };

  const fetchTotalStats = async () => {
    if (!currentUser || currentUser.role !== "ADMIN") return;
    const requestId = ++fetchStatsReqId.current;
    try {
      const res = await fetch(`${backendUrl}/api/bounties/stats/totals`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (requestId !== fetchStatsReqId.current) return;
      setTotalBountyAmount(data.totalBountyAmount ?? 0);
      setTotalBountyCount(data.totalBountyCount ?? 0);
      setTotalActiveCount(
        (data.statusCounts?.IN_PROGRESS ?? 0) +
          (data.statusCounts?.IN_REVIEW ?? 0),
      );
      setStatusCounts(data.statusCounts ?? {});
      setUnpaidDoneCount(data.unpaidDoneCount ?? 0);
    } catch (error) {
      console.error("Failed to fetch bounty stats:", error);
    }
  };

  const fetchBountyById = async (id: string): Promise<Bounty | null> => {
    const updatesAtStart = new Map(bountyUpdates.current);
    try {
      const res = await fetch(`${backendUrl}/api/bounties/${id}`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) return null;
      return reconcileFetchedBounties([await res.json()], updatesAtStart)[0];
    } catch (error) {
      console.error("Failed to fetch bounty:", error);
      return null;
    }
  };

  const fetchBountyActivity = async (
    bountyId: string,
  ): Promise<BountyActivity[]> => {
    if (!currentUser) return [];
    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/${bountyId}/activity`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to fetch activity");
      return await res.json();
    } catch (error) {
      console.error("Failed to fetch bounty activity:", error);
      return [];
    }
  };

  const fetchCommunities = async (): Promise<void> => {
    setCommunitiesLoading(true);
    try {
      const res = await fetch(`${backendUrl}/api/teams/public`, {
        headers: getPublicHeaders(),
      });
      if (!res.ok) throw new Error("Failed to fetch communities");
      const data: Community[] = await res.json();
      setCommunities(data);
    } catch (error) {
      console.error("Failed to fetch communities:", error);
      setCommunities([]);
    } finally {
      setCommunitiesLoading(false);
    }
  };

  const fetchFavoriteTeams = async (): Promise<void> => {
    if (!currentUser) return;
    setFavoriteTeamsLoading(true);
    try {
      const res = await fetch(`${backendUrl}/api/teams/favorites`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to fetch favorite teams");
      const data = await res.json();
      setFavoriteTeamIds(new Set(data.favorites ?? []));
    } catch (error) {
      console.error("Failed to fetch favorite teams:", error);
    } finally {
      setFavoriteTeamsLoading(false);
    }
  };

  const toggleFavoriteTeam = async (teamId: string): Promise<void> => {
    if (!currentUser) return;

    const wasFavorited = favoriteTeamIds.has(teamId);

    // Optimistic update
    setFavoriteTeamIds((prev) => {
      const next = new Set(prev);
      wasFavorited ? next.delete(teamId) : next.add(teamId);
      return next;
    });

    try {
      const res = await fetch(`${backendUrl}/api/teams/${teamId}/favorite`, {
        method: wasFavorited ? "DELETE" : "POST",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to update favorite");
    } catch (error) {
      console.error("Failed to toggle favorite team:", error);
      // Roll back on failure
      setFavoriteTeamIds((prev) => {
        const next = new Set(prev);
        wasFavorited ? next.add(teamId) : next.delete(teamId);
        return next;
      });
    }
  };

  const fetchTeamCommunity = async (
    teamId: string,
  ): Promise<TeamFavorite[]> => {
    const res = await fetch(`${backendUrl}/api/teams/${teamId}/community`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return data.community ?? [];
  };

  const fetchTeamDirectory = async (teamId: string): Promise<User[]> => {
    if (!currentUser) return [];
    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/community/directory`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) return [];
      const data = await res.json();
      return (data.members ?? []) as User[];
    } catch (error) {
      console.error("Failed to fetch team directory:", error);
      return [];
    }
  };

  const fetchBountyQuota = async () => {
    if (!currentUser) return;
    if (currentUser.role === "ADMIN") {
      setBountyQuota(null);
      return;
    }

    try {
      const res = await fetch(`${backendUrl}/api/bounties/mine/quota`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to fetch bounty quota");
      setBountyQuota(await res.json());
    } catch (error) {
      console.error("Failed to fetch bounty quota:", error);
    }
  };

  const createBounty = async (data: BountyFormData & { teamId?: string }) => {
    if (!currentUser) return;

    try {
      const hunterSuggestion =
        currentUser.role === "HUNTER" && Boolean(data.teamId);
      const useTeamRoute = Boolean(data.teamId) && !hunterSuggestion;
      const url = useTeamRoute
        ? `${backendUrl}/api/teams/${data.teamId}/bounties`
        : `${backendUrl}/api/bounties`;

      const res = await fetch(url, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          title: data.title,
          description: data.description,
          bountyAmount: data.bountyAmount,
          timeToComplete: data.timeToComplete,
          assignee:
            data.assignee === "none"
              ? currentUser.role === "ADMIN" ||
                (data.teamId && !hunterSuggestion)
                ? null
                : currentUser.id
              : data.assignee,
          categoryId: data.category,
          difficulty: data.difficulty,
          chain: data.chain,
          targetRepo: data.targetRepo || null,
          ...(!useTeamRoute && { teamId: data.teamId ?? null }),
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to create bounty");
      }

      const created = await res.json();
      setBounties((prev) => [created, ...prev]);

      if (created.status === "TO_DO")
        setOpenBounties((prev) => [created, ...prev]);

      // A team bounty won't be in the global public feed for non-admins
      // (private teams, or just not yet cached there) — make sure it shows
      // up in the team page immediately too, same as the WS handler would.
      if (data.teamId && teamBountiesPageRef.current[data.teamId]) {
        setTeamBounties((prev) => {
          const list = prev[data.teamId!] ?? [];
          if (list.some((b) => b.id === created.id)) return prev;
          return { ...prev, [data.teamId!]: [created, ...list] };
        });
      }

      fetchBountyQuota();
    } catch (error) {
      console.error("Failed to create bounty:", error);
      throw error;
    }
  };

  const reviewBountySuggestion = async (
    id: string,
    data: {
      action: "approve" | "edit" | "decline";
      reason: string;
      title?: string;
      description?: string;
      bountyAmount?: number;
      timeToComplete?: Date;
      difficulty?: Bounty["difficulty"];
    },
  ): Promise<Bounty> => {
    const res = await fetch(
      `${backendUrl}/api/bounties/${id}/suggestion-review`,
      {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify(data),
      },
    );
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to review suggestion");

    setBounties((prev) =>
      prev.map((bounty) => (bounty.id === id ? json : bounty)),
    );
    patchTeamBounty(json);
    return json;
  };

  const updateBounty = async (
    id: string,
    data: Partial<BountyFormData> & {
      userIds?: string[];
      notifyUsers?: boolean;
    },
  ) => {
    if (!currentUser) return;

    try {
      const res = await fetch(`${backendUrl}/api/bounties/${id}`, {
        method: "PUT",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          ...(data.title && { title: data.title }),
          ...(data.description && { description: data.description }),
          ...(data.bountyAmount && { bountyAmount: data.bountyAmount }),
          ...(data.timeToComplete && { timeToComplete: data.timeToComplete }),
          ...(data.difficulty !== undefined && {
            difficulty: data.difficulty,
          }),
          ...(data.chain && { chain: data.chain }),
          ...(data.targetRepo !== undefined && {
            targetRepo: data.targetRepo || null,
          }),
          notifyUsers: data.notifyUsers ?? false,
        }),
      });

      if (!res.ok) throw new Error("Failed to update bounty");

      if (data.userIds !== undefined) {
        const assignRes = await fetch(
          `${backendUrl}/api/bounties/${id}/assignees`,
          {
            method: "POST",
            headers: getAuthHeaders(),
            body: JSON.stringify({
              userIds: data.userIds,
              notifyUsers: data.notifyUsers ?? false,
            }),
          },
        );
        if (!assignRes.ok) {
          const errData = await assignRes.json();
          throw new Error(errData.error || "Failed to update assignees");
        }
      }

      const fresh = await fetchBountyById(id);
      if (fresh) {
        applyBountyUpdate(fresh);
      }
    } catch (error) {
      console.error("Failed to update bounty:", error);
      throw error;
    }
  };

  const updateBountyStatus = async (
    id: string,
    status: Bounty["status"],
    winnerId?: string,
  ) => {
    // The team page offers status changes to team OWNER/ADMIN members, and
    // PATCH /:id/status authorises them (canAdministerBounty). A client-side
    // global-admin check turned those clicks into silent no-ops, so let the
    // backend decide.
    if (!currentUser) return;

    try {
      const res = await fetch(`${backendUrl}/api/bounties/${id}/status`, {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          status,
          ...(winnerId && { winnerId }),
        }),
      });

      if (!res.ok) {
        const errorData = await res.json();
        // Surface the requiresWinner signal so the UI can react
        if (errorData.requiresWinner) {
          throw Object.assign(new Error("Winner selection required"), {
            requiresWinner: true,
            assignees: errorData.assignees,
          });
        }
        throw new Error(errorData.error || "Failed to update bounty status");
      }

      const updated = await res.json();
      applyBountyUpdate(updated);
    } catch (error) {
      console.error("Failed to update bounty status:", error);
      throw error;
    }
  };

  const approveBounty = async (id: string, approved: boolean) => {
    if (!currentUser || currentUser.role !== "ADMIN") return;

    try {
      const res = await fetch(`${backendUrl}/api/bounties/${id}`, {
        method: "PUT",
        headers: getAuthHeaders(),
        body: JSON.stringify({ isApproved: approved }),
      });

      if (!res.ok) throw new Error("Failed to approve bounty");

      const updated = await res.json();

      applyBountyUpdate(updated); // PUT already returns assignees + team
    } catch (error) {
      console.error("Failed to approve bounty:", error);
      throw error;
    }
  };

  const deleteBounty = async (id: string) => {
    if (!currentUser || currentUser.role !== "ADMIN") return;

    try {
      const res = await fetch(`${backendUrl}/api/bounties/${id}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
      });

      if (!res.ok) throw new Error("Failed to delete bounty");

      setBounties((prev) => prev.filter((bounty) => bounty.id !== id));
      setOpenBounties((prev) => prev.filter((bounty) => bounty.id !== id));
      refreshDuePayments();
      setTeamBounties((prev) =>
        Object.fromEntries(
          Object.entries(prev).map(([k, v]) => [
            k,
            v.filter((b) => b.id !== id),
          ]),
        ),
      );
    } catch (error) {
      console.error("Failed to delete bounty:", error);
      throw error;
    }
  };

  const login = async (
    email: string,
    password: string,
  ): Promise<{ success: boolean; user?: any }> => {
    try {
      const res = await fetch(`${backendUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      if (!res.ok) {
        return { success: false };
      }

      const data = await res.json();

      localStorage.setItem("authToken", data.token);
      localStorage.setItem("currentUser", JSON.stringify(data.user));

      setCurrentUser(data.user);

      await Promise.all([
        fetchBounties(),
        fetchUsers(),
        fetchCategories(),
        fetchTotalStats(),
      ]);

      return { success: true, user: data.user };
    } catch (err) {
      console.error("Login failed:", err);
      return { success: false };
    }
  };

  const logout = () => {
    localStorage.removeItem("authToken");
    localStorage.removeItem("currentUser");
    setCurrentUser(null);
    duePaymentsWanted.current = false;
    fetchDuePaymentsReqId.current++; // drop a reply still on its way
    setDuePayments(null);
    setApplications([]);
    setAllApplications([]);
    setZcashParams([]);
    setSyncStatus(null);
    setSyncStatusError(null);
    listApplicableRef.current = false;
    fetchBounties();
    fetchCategories();
    fetchUsers();
  };

  const applyToBounty = async (bountyId: string, message: string) => {
    if (!currentUser) return;

    try {
      const res = await fetch(`${backendUrl}/api/bounties/apply`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          bountyId,
          applicantId: currentUser.id,
          message,
        }),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to apply");
      }

      const newApplication = await res.json();
      setApplications((prev) => [...prev, newApplication]);
      setAllApplications((prev) => [...prev, newApplication]);

      await patchOneBounty(bountyId);
    } catch (error) {
      console.error("Failed to apply to bounty:", error);
      throw error;
    }
  };

  const editBounty = (id: string, data: Partial<BountyFormData>) => {
    updateBounty(id, data);
  };

  const verifyZaddress = async (z_address: string) => {
    if (!currentUser) return;

    try {
      const res = await fetch(`${backendUrl}/auth/verify-zaddress`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ z_address }),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to verify zaddress");
      }

      const data = await res.json();
      return data.isVerified as boolean;
    } catch (error) {
      console.error("Failed to verify zaddress:", error);
      return false;
    }
  };

  const verifyUaddress = async (z_address: string) => {
    if (!currentUser) return;

    try {
      const res = await fetch(`${backendUrl}/auth/verify-uaddress`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ z_address }),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to verify zaddress");
      }

      const data = await res.json();
      return data.isVerified as boolean;
    } catch (error) {
      console.error("Failed to verify zaddress:", error);
      return false;
    }
  };

  const zAddressUpdate = async (z_address: string) => {
    if (!currentUser) return;

    try {
      const stepUp = await signAddressStepUp("z_address", z_address);
      const res = await fetch(`${backendUrl}/auth/update-zaddress`, {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({ z_address, stepUp }),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to add zaddress");
      }

      return true;
    } catch (error) {
      console.error("Failed to add zaddress:", error);
      return false;
    }
  };

  const nicknameUpdate = async (nickname: string) => {
    if (!currentUser) return;
    try {
      const res = await fetch(`${backendUrl}/auth/update-nickname`, {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({ nickname }),
      });
      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to update nickname");
      }
      const data = await res.json();
      setCurrentUser(data.user);
      localStorage.setItem("currentUser", JSON.stringify(data.user));
      return true;
    } catch (error) {
      console.error("Failed to update nickname:", error);
      return false;
    }
  };

  const selectRole = async (role: "HUNTER" | "TEAM") => {
    if (!currentUser) return false;
    try {
      const res = await fetch(`${backendUrl}/auth/select-role`, {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({ role }),
      });
      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to update role");
      }
      const data = await res.json();
      localStorage.setItem("authToken", data.token);
      setCurrentUser(data.user);
      localStorage.setItem("currentUser", JSON.stringify(data.user));
      return true;
    } catch (error) {
      console.error("Failed to select role:", error);
      return false;
    }
  };

  const disconnectDiscord = async () => {
    if (!currentUser) return false;
    try {
      const res = await fetch(`${backendUrl}/auth/discord`, {
        method: "DELETE",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to disconnect Discord");
      const data = await res.json();
      setCurrentUser(data.user);
      localStorage.setItem("currentUser", JSON.stringify(data.user));
      return true;
    } catch (error) {
      console.error("Failed to disconnect Discord:", error);
      return false;
    }
  };

  const uaAddressUpdate = async (UA_address: string) => {
    if (!currentUser) return;
    try {
      const stepUp = await signAddressStepUp("UA_address", UA_address);
      const res = await fetch(`${backendUrl}/auth/update-ua-address`, {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({ UA_address, stepUp }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to update UA address");
      }
      return true;
    } catch (error) {
      console.error("Failed to update UA address:", error);
      return false;
    }
  };

  const fetchExportPayments = async (
    from?: string,
    to?: string,
  ): Promise<any[]> => {
    if (!currentUser || currentUser.role !== "ADMIN") return [];
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/export-payments?${params.toString()}`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to fetch export data");
      const data = await res.json();
      return data.data || [];
    } catch (error) {
      console.error("Failed to fetch export payments:", error);
      return [];
    }
  };

  const fetchExportAllBounties = async (
    filters: Record<string, string>,
  ): Promise<any[]> => {
    if (!currentUser || currentUser.role !== "ADMIN") return [];
    const params = new URLSearchParams(
      Object.entries(filters).filter(([, v]) => v !== ""),
    );
    const res = await fetch(
      `${backendUrl}/api/bounties/export-all?${params.toString()}`,
      { headers: getAuthHeaders() },
    );
    if (!res.ok) throw new Error("Failed to export bounties");
    const data = await res.json();
    return data.data || [];
  };

  const fetchExportCompleted = async (): Promise<any[]> => {
    if (!currentUser || currentUser.role !== "ADMIN") return [];
    try {
      const res = await fetch(`${backendUrl}/api/bounties/export-completed`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to fetch completed bounties");
      const data = await res.json();
      return data.data || [];
    } catch (error) {
      console.error("Failed to fetch completed bounties:", error);
      return [];
    }
  };

  const markBountiesExported = async (
    bountyIds: string[],
  ): Promise<{ exportedAt: string; acceptedIds: string[] }> => {
    if (!currentUser || currentUser.role !== "ADMIN") {
      throw new Error("Unauthorized");
    }
    const res = await fetch(
      `${backendUrl}/api/bounties/export-completed/mark-exported`,
      {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({ bountyIds }),
      },
    );
    const json = await res.json();
    if (!res.ok) {
      throw new Error(json.error || "Failed to mark bounties exported");
    }
    refreshDuePayments();
    await fetchTotalStats();
    return {
      exportedAt: json.exportedAt,
      acceptedIds: Array.isArray(json.acceptedIds) ? json.acceptedIds : [],
    };
  };

  // Team-scoped twins of the admin export. Role is enforced by the backend
  // (team OWNER/ADMIN or platform ADMIN), same as the other /api/teams/:id
  // wallet routes, so no client-side role gate here.
  const fetchTeamExportCompleted = async (teamId: string): Promise<any[]> => {
    if (!currentUser) return [];
    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/export-completed`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to fetch completed team bounties");
      const data = await res.json();
      return data.data || [];
    } catch (error) {
      console.error("Failed to fetch completed team bounties:", error);
      return [];
    }
  };

  const markTeamBountiesExported = async (
    teamId: string,
    bountyIds: string[],
  ): Promise<{ exportedAt: string; acceptedIds: string[] }> => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(
      `${backendUrl}/api/teams/${teamId}/export-completed/mark-exported`,
      {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({ bountyIds }),
      },
    );
    const json = await res.json();
    if (!res.ok) {
      throw new Error(json.error || "Failed to mark bounties exported");
    }
    // Exported bounties must drop out of the team's payable list.
    await fetchTeamBounties(teamId);
    return {
      exportedAt: json.exportedAt,
      acceptedIds: Array.isArray(json.acceptedIds) ? json.acceptedIds : [],
    };
  };

  const updateUserOfac = async (
    userId: string,
    ofacVerified: boolean,
  ): Promise<void> => {
    if (!currentUser || currentUser.role !== "ADMIN") return;
    const res = await fetch(`${backendUrl}/auth/users/${userId}/ofac`, {
      method: "PATCH",
      headers: getAuthHeaders(),
      body: JSON.stringify({ ofacVerified }),
    });
    if (!res.ok) throw new Error("Failed to update OFAC status");
    // Refresh users list so the toggle reflects in other parts of the app
    await fetchUsers();
  };

  const setUserTaskAccess = async (
    userId: string,
    canCreateTasks: boolean,
  ): Promise<void> => {
    if (!currentUser || currentUser.role !== "ADMIN") {
      throw new Error("Unauthorized");
    }

    const prev = users.find((u) => u.id === userId)?.canCreateTasks ?? true;
    const patch = (value: boolean) => {
      const apply = (list: User[]) =>
        list.map((u) =>
          u.id === userId ? { ...u, canCreateTasks: value } : u,
        );
      setUsers(apply);
      setNonAdminUsers(apply);
    };

    patch(canCreateTasks); // optimistic
    try {
      const res = await fetch(
        `${backendUrl}/api/bounties/users/${userId}/task-access`,
        {
          method: "PATCH",
          headers: getAuthHeaders(),
          body: JSON.stringify({ canCreateTasks }),
        },
      );
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error || "Failed to update task access");
      }
    } catch (error) {
      patch(prev); // rollback
      throw error;
    }
  };

  const fetchUnassignedBounties = async () => {
    if (!currentUser || currentUser.role !== "ADMIN") return;
    setUnassignedBountiesLoading(true);
    try {
      const res = await fetch(`${backendUrl}/api/bounties/unassigned`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to fetch unassigned bounties");
      const data = await res.json();
      setUnassignedBounties(data.bounties ?? []);
    } catch (error) {
      console.error("Failed to fetch unassigned bounties:", error);
    } finally {
      setUnassignedBountiesLoading(false);
    }
  };

  const assignUnassignedBountiesToTeam = async (
    teamId: string,
    bountyIds: string[],
  ): Promise<{ movedCount: number }> => {
    if (!currentUser || currentUser.role !== "ADMIN") {
      throw new Error("Unauthorized");
    }
    if (bountyIds.length === 0) return { movedCount: 0 };

    const res = await fetch(
      `${backendUrl}/api/bounties/unassigned/assign-team`,
      {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({ teamId, bountyIds }),
      },
    );

    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to move bounties");

    // Optimistic: drop the moved ones from local state rather than
    // re-fetching the whole unassigned list.
    setUnassignedBounties((prev) =>
      prev.filter((b) => !bountyIds.includes(b.id)),
    );
    await fetchBounties();

    return { movedCount: json.movedCount ?? bountyIds.length };
  };

  // Populate user data in bounties
  const populatedBounties = useMemo(
    () =>
      bounties.map((bounty) => ({
        ...bounty,
        userApplication: applications.find((app) => app.bountyId === bounty.id),
      })),
    [bounties, applications],
  );

  const populatedOpenBounties = useMemo(
    () =>
      openBounties.map((bounty) => ({
        ...bounty,
        userApplication: applications.find((app) => app.bountyId === bounty.id),
      })),
    [openBounties, applications],
  );

  const requestRecoveryOtp = async (): Promise<{
    message: string;
    email: string;
  }> => {
    // The passkey must sign BEFORE a code is emailed.
    const stepUp = await signRecoveryStepUp({ purpose: "request" });
    const res = await fetch(`${backendUrl}/auth/recovery/request-otp`, {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify({
        challengeId: stepUp.challengeId,
        assertion: stepUp.assertion,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      if (err.code === "PASSKEY_REQUIRED")
        throw new PasskeyRequiredError(err.error, err.pendingActivatesAt);
      throw new Error(err.error || "Failed to send OTP");
    }
    return res.json();
  };

  const verifyRecoveryOtp = async (
    otp: string,
    accountName: string,
  ): Promise<RecoveryData> => {
    // The server wants a fresh passkey signature for this wallet as well as the code.
    const stepUp = await signRecoveryStepUp({
      purpose: "recover",
      accountName,
    });
    const res = await fetch(`${backendUrl}/auth/recovery/verify-otp`, {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify({
        otp,
        accountName,
        challengeId: stepUp.challengeId,
        assertion: stepUp.assertion,
      }),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Verification failed");
    }
    const { data } = await res.json();
    return data;
  };

  const requestTeamRecoveryOtp = async (
    teamId: string,
    approvalId: string,
  ): Promise<{ message: string; email: string }> => {
    const res = await fetch(
      `${backendUrl}/api/teams/${teamId}/wallet/recovery/request-otp`,
      {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ approvalId }),
      },
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to send OTP");
    }
    return res.json();
  };

  const verifyTeamRecoveryOtp = async (
    teamId: string,
    otp: string,
    approvalId: string,
  ): Promise<RecoveryData> => {
    const res = await fetch(
      `${backendUrl}/api/teams/${teamId}/wallet/recovery/verify-otp`,
      {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ otp, approvalId }),
      },
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Verification failed");
    }
    const { data } = await res.json();
    return data;
  };

  const fetchRecoveryApproval = async (teamId: string) => {
    if (!currentUser) return;
    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/wallet/recovery/requests/current`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to fetch recovery approval");
      const data = await res.json();
      setRecoveryApprovals((p) => ({ ...p, [teamId]: data.approval ?? null }));
    } catch (error) {
      console.error("Failed to fetch recovery approval:", error);
    }
  };

  const requestRecoveryApproval = async (teamId: string) => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(
      `${backendUrl}/api/teams/${teamId}/wallet/recovery/requests`,
      { method: "POST", headers: getAuthHeaders() },
    );
    const json = await res.json().catch(() => ({}));
    if (json.approval) {
      setRecoveryApprovals((p) => ({ ...p, [teamId]: json.approval }));
    }
    if (!res.ok && !json.approval) {
      throw new Error(json.error || "Failed to request approval");
    }
  };

  /** Who is asking, by name. The payload lists every approver, requester included. */
  const requesterName = (round: RecoveryApproval, id: string) => {
    const person =
      round.approvers.find((a) => a.id === id) ??
      users.find((u) => u.id === id);
    const name = person?.nickname || person?.name;
    return name || `an unrecognised account (${id})`;
  };

  const approveRecoveryApproval = async (teamId: string) => {
    const prev = recoveryApprovals[teamId];
    if (!currentUser || !prev) throw new Error("No open approval round");
    if (prev.signedIds.includes(currentUser.id)) return;

    const { challengeId, assertion } = await signRecoveryApproval(
      teamId,
      prev.id,
      (m) =>
        window.confirm(
          `Approve ${requesterName(prev, m.requester)} to view this team wallet's seed phrase?\n\n` +
            `This needs ${m.threshold} passkey approval${m.threshold === 1 ? "" : "s"}, including the person asking. ` +
            `Only approve if you expected this request.`,
        ),
    );

    setRecoveryApprovals((p) => ({
      ...p,
      [teamId]: {
        ...prev,
        signedIds: [...prev.signedIds, currentUser.id],
        signedCount: (prev.signedCount ?? prev.signedIds.length) + 1,
      },
    }));
    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/wallet/recovery/requests/${prev.id}/approve`,
        {
          method: "POST",
          headers: getAuthHeaders(),
          body: JSON.stringify({ challengeId, assertion }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Failed to approve");
      setRecoveryApprovals((p) => ({ ...p, [teamId]: json.approval }));
    } catch (error) {
      setRecoveryApprovals((p) => ({ ...p, [teamId]: prev })); // rollback
      throw error;
    }
  };

  const cancelRecoveryApproval = async (teamId: string, approvalId: string) => {
    const res = await fetch(
      `${backendUrl}/api/teams/${teamId}/wallet/recovery/requests/${approvalId}/cancel`,
      { method: "POST", headers: getAuthHeaders() },
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "Failed to cancel");
    setRecoveryApprovals((p) => ({ ...p, [teamId]: null }));
  };

  const uploadTeamBanner = async (
    teamId: string,
    file: File,
  ): Promise<Team> => {
    if (!currentUser) throw new Error("Unauthorized");

    const formData = new FormData();
    formData.append("banner", file);

    const token = localStorage.getItem("authToken");
    const res = await fetch(`${backendUrl}/api/teams/${teamId}/banner`, {
      method: "POST",
      headers: { ...(token && { Authorization: `Bearer ${token}` }) },
      body: formData,
    });

    const json = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(json?.error || `Failed to upload banner (${res.status})`);
    }

    setTeams((prev) => prev.map((t) => (t.id === teamId ? json.team : t)));
    return json.team;
  };

  const removeTeamBanner = async (teamId: string): Promise<void> => {
    if (!currentUser) throw new Error("Unauthorized");

    const res = await fetch(`${backendUrl}/api/teams/${teamId}/banner`, {
      method: "DELETE",
      headers: getAuthHeaders(),
    });

    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to remove banner");

    setTeams((prev) => prev.map((t) => (t.id === teamId ? json.team : t)));
  };

  const fetchTeamVerification = async (
    teamId: string,
  ): Promise<TeamVerificationStatus | null> => {
    if (!currentUser) return null;
    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/verification`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) return null;
      const data = await res.json();
      const status = data as TeamVerificationStatus;
      setTeamVerifications((prev) => ({ ...prev, [teamId]: status }));
      return status;
    } catch (error) {
      console.error("Failed to fetch team verification:", error);
      return null;
    }
  };

  const verifyTeam = async (
    teamId: string,
  ): Promise<TeamVerificationStatus> => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(`${backendUrl}/api/teams/${teamId}/verify`, {
      method: "POST",
      headers: getAuthHeaders(),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to verify team");
    setTeams((prev) =>
      prev.map((t) =>
        t.id === teamId ? { ...t, isVerified: json.isVerified } : t,
      ),
    );
    setTeamVerifications((prev) => ({
      ...prev,
      [teamId]: {
        verificationCount: json.verificationCount,
        requiredVerifications: json.requiredVerifications,
        isVerified: json.isVerified,
        verifiedByMe: true,
        verifiers: prev[teamId]?.verifiers ?? [],
      },
    }));

    return json;
  };

  const unverifyTeam = async (
    teamId: string,
  ): Promise<TeamVerificationStatus> => {
    if (!currentUser) throw new Error("Unauthorized");
    const res = await fetch(`${backendUrl}/api/teams/${teamId}/verify`, {
      method: "DELETE",
      headers: getAuthHeaders(),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to remove verification");
    setTeams((prev) =>
      prev.map((t) =>
        t.id === teamId ? { ...t, isVerified: json.isVerified } : t,
      ),
    );
    setTeamVerifications((prev) => ({
      ...prev,
      [teamId]: {
        verificationCount: json.verificationCount,
        requiredVerifications: json.requiredVerifications,
        isVerified: json.isVerified,
        verifiedByMe: false,
        verifiers: prev[teamId]?.verifiers ?? [],
      },
    }));

    return json;
  };

  const fetchTeamSyncStatus = async (teamId: string) => {
    if (!currentUser) return; // backend enforces team membership
    setTeamSyncStatusLoading(true);
    setTeamSyncStatusError(null);
    try {
      const res = await fetch(
        `${backendUrl}/api/teams/${teamId}/wallet/sync-status`,
        { headers: getAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to fetch sync status");
      const data = await res.json();
      setTeamSyncStatus((prev) => ({ ...prev, [teamId]: data }));
    } catch (error) {
      console.error("Failed to fetch team sync status:", error);
      setTeamSyncStatusError(
        error instanceof Error ? error.message : "Sync status unavailable",
      );
    } finally {
      setTeamSyncStatusLoading(false);
    }
  };

  const convertUserRole = async (
    userId: string,
    toRole: "HUNTER" | "TEAM" | "ADMIN",
  ): Promise<{
    success: boolean;
    fromRole: string;
    toRole: string;
    deletedTeamIds: string[];
  }> => {
    if (!currentUser || currentUser.role !== "ADMIN") {
      throw new Error("Unauthorized");
    }

    // Admins can approve payouts, so making one is confirmed with a passkey
    const stepUp =
      toRole === "ADMIN"
        ? await confirmWithPasskey({ action: "promote", userId })
        : undefined;
    const res = await fetch(`${backendUrl}/api/teams/convert-role/${userId}`, {
      method: "PATCH",
      headers: getAuthHeaders(),
      body: JSON.stringify({ toRole, stepUp }),
    });

    const json = await res.json();
    if (!res.ok) {
      throw new Error(json.error || "Failed to convert user role");
    }

    const deletedTeamIds: string[] = json.deletedTeamIds ?? [];
    if (deletedTeamIds.length > 0) {
      setTeams((prev) => prev.filter((t) => !deletedTeamIds.includes(t.id)));
    }

    // Patch the users list in place rather than a full refetch — mirrors how
    // "user_updated" WS events are handled elsewhere in this file.
    setUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, role: toRole } : u)),
    );
    setNonAdminUsers((prev) =>
      toRole === "ADMIN"
        ? prev.filter((u) => u.id !== userId)
        : prev.some((u) => u.id === userId)
          ? prev.map((u) => (u.id === userId ? { ...u, role: toRole } : u))
          : [...prev, { ...json.user }],
    );

    return {
      success: true,
      fromRole: json.fromRole,
      toRole: json.toRole,
      deletedTeamIds,
    };
  };

  const convertUserToHunter = async (
    userId: string,
  ): Promise<{ success: boolean; deletedTeamIds: string[] }> => {
    if (!currentUser || currentUser.role !== "ADMIN") {
      throw new Error("Unauthorized");
    }

    const res = await fetch(
      `${backendUrl}/api/teams/convert-to-hunter/${userId}`,
      {
        method: "PATCH",
        headers: getAuthHeaders(),
      },
    );

    const json = await res.json();
    if (!res.ok) {
      throw new Error(json.error || "Failed to convert user to hunter");
    }

    setTeams((prev) => prev.filter((t) => !json.deletedTeamIds.includes(t.id)));
    await fetchUsers();

    return { success: true, deletedTeamIds: json.deletedTeamIds ?? [] };
  };

  const resolveTeamPaymentRecord = async (
    teamId: string,
    recordId: string,
    outcome: "broadcast" | "failed",
    txid?: string,
  ) => {
    const res = await fetch(
      `${backendUrl}/api/teams/${teamId}/wallet/payment-records/${recordId}/resolve`,
      {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          outcome,
          txid,
          ...(outcome === "failed" && { confirm: true }),
        }),
      },
    );
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Failed to resolve payment record");
    }
    await Promise.all([
      fetchTeamBounties(teamId),
      fetchTeamPaymentRecords(teamId),
    ]);
  };

  return (
    <BountyContext.Provider
      value={{
        currentUser,
        isLoading,
        login,
        logout,
        setCurrentUser,
        switchRole,
        isSwitchingRole,
        requestRecoveryOtp,
        verifyRecoveryOtp,
        requestTeamRecoveryOtp,
        verifyTeamRecoveryOtp,
        approveRecoveryApproval,
        cancelRecoveryApproval,
        fetchRecoveryApproval,
        recoveryApprovals,
        requestRecoveryApproval,
        nicknameUpdate,
        selectRole,
        disconnectDiscord,
        categories,
        categoriesLoading,
        fetchCategories,
        createCategory,
        updateCategory,
        deleteCategory,
        bounties: populatedBounties,
        bountiesLoading,
        createBounty,
        reviewBountySuggestion,
        bountyQuota,
        fetchBountyQuota,
        updateBounty,
        updateBountyStatus,
        approveBounty,
        paymentIDs,
        paymentChain,
        paymentServerUrl,
        submissions,
        bountySubmissions,
        fetchUserSubmissions,
        fetchBountySubmissions,
        getUserSubmissionForBounty,
        getAllSubmissionsForBounty,
        fetchTransactionHashes,
        transactionsLoading: transactionLoads > 0,
        authorizeDuePayment,
        paymentRecords,
        fetchPaymentRecords,
        resolvePaymentRecord,
        deleteBounty,
        duePayments,
        fetchDuePayments,
        fetchBounties,
        loadMoreBounties,
        loadAllBounties,
        hasMoreBounties,
        openBounties: populatedOpenBounties,
        openBountiesLoading,
        hasMoreOpenBounties,
        loadMoreOpenBounties,
        bountiesPage,
        totalBountyAmount,
        totalBountyCount,
        totalActiveCount,
        statusCounts,
        unpaidDoneCount,
        fetchBountyById,
        fetchBountyActivity,
        applyToBounty,
        editBounty,
        users,
        nonAdminUsers,
        usersLoading,
        fetchUsers,
        applications,
        fetchUserApplications,
        fetchAllUsersApplications,
        allSubmissions,
        fetchAllSubmissions,
        getAllApplicationForBounty,
        fetchBountyApplications,
        getUserApplicationForBounty,
        getAllApplicationsForBounty,
        acceptApplication,
        rejectApplication,
        withdrawApplication,
        allApplications,
        bountyApplications,
        submitWork,
        fetchWorkSubmissions,
        reviewWorkSubmission,
        zAddressUpdate,
        uaAddressUpdate,
        verifyZaddress,
        verifyUaddress,
        balance,
        fetchBalance,
        address,
        addresses,
        fetchAddresses,
        fetchTeamWalletAddresses,
        emailNotificationsUpdate,
        syncStatus,
        syncStatusLoading,
        syncStatusError,
        rescanStatus,
        fetchSyncStatus,
        rescanWallet,
        rescanLoading,
        zcashParams,
        zcashParamsLoading,
        fetchZcashParams,
        fetchAllZcashParams,
        getZcashParam,
        createZcashParams,
        updateZcashParams,
        deleteZcashParams,
        upsertZcashParams,
        testZcashConnection,
        importWallet,
        setDefaultWallet,
        fetchExportPayments,
        fetchExportAllBounties,
        fetchExportCompleted,
        markBountiesExported,
        fetchTeamExportCompleted,
        markTeamBountiesExported,
        updateUserOfac,
        unassignedBounties,
        unassignedBountiesLoading,
        fetchUnassignedBounties,
        assignUnassignedBountiesToTeam,
        teams,
        teamsLoading,
        fetchTeams,
        createTeam,
        updateTeam,
        deleteTeam,
        updateTeamMemberRole,
        removeTeamMember,
        createTeamWallet,
        resolveTeamPaymentRecord,
        teamBalances,
        importTeamWallet,
        deleteTeamWallet,
        currentTeam,
        teamBounties,
        teamBountiesLoading,
        teamBountiesHasMore,
        fetchTeamBounties,
        loadMoreTeamBounties,
        editSubmission,
        rejectOtherSubmissions,
        fetchMyBounties,
        myBounties,
        myBountiesLoading,
        fetchTeamWalletBalance,
        communities,
        communitiesLoading,
        fetchCommunities,
        fetchTeamApplications,
        fetchTeamSubmissions,
        fetchTeamCommunity,
        fetchTeamDirectory,
        favoriteTeamIds,
        favoriteTeamsLoading,
        fetchFavoriteTeams,
        toggleFavoriteTeam,
        activeTeamId,
        setActiveTeamId,
        removeTeamLogo,
        uploadTeamLogo,
        fetchTeamTransactionHashes,
        teamTransactionLoads,
        teamPaymentChain,
        teamPaymentIDs,
        teamPaymentServerUrl,
        rescanTeamWallet,
        teamRescanLoading,
        teamRescanStatus,
        teamActivityVersion,
        removeTeamBanner,
        uploadTeamBanner,
        teamVerifications,
        fetchTeamVerification,
        unverifyTeam,
        verifyTeam,
        teamSyncStatus,
        teamSyncStatusLoading,
        teamSyncStatusError,
        fetchTeamSyncStatus,
        convertUserToHunter,
        convertUserRole,
        authorizeTeamDuePayment,
        payoutRounds,
        fetchPayoutRounds,
        openPayoutRound,
        votePayoutRound,
        cancelPayoutRound,
        fetchTeamPaymentRecords,
        teamPaymentRecords,
        leaderboard,
        leaderboardLoading,
        fetchLeaderboard,
        setUserTaskAccess,
      }}
    >
      {children}
    </BountyContext.Provider>
  );
}

export function useBounty() {
  const context = useContext(BountyContext);
  if (context === undefined) {
    throw new Error("useBounty must be used within a BountyProvider");
  }
  return context;
}
