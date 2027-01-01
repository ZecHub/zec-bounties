const express = require("express");
const prisma = require("../prisma/client");
const { getSuggestionSettings } = require("../utils/suggestionSettings");
const { escapeHtml, formatEmailText } = require("../helpers/email");
const router = express.Router();
const {
  authenticate,
  isAdmin,
  optionalAuthenticate,
  signSessionToken,
} = require("../middleware/auth");
const { sendRealtimeUpdate, sendToUser } = require("../middleware/websocket");
const {
  getCache,
  setCache,
  delCache,
  deleteCacheByPattern,
  getVersion,
  bumpVersion,
  invalidateUserDirectory,
  TTL,
} = require("../utils/cache");
const sendMail = require("../utils/sendMail");
const notifyUser = require("../utils/notifyUser");
const { notifyNewBounty } = require("../utils/discord/discordNotify");
// Bot notices for In-progress bounties and bounty state changes
const {
  notifyAssignment,
  notifyBountyAssignees,
  notifyBountyState,
} = require("../utils/discord/discordAssignWebhook");
const { REQUIRED_TEAM_VERIFICATIONS } = require("../utils/constants");
const {
  validateBountyCreate,
  validateBountyUpdate,
  validateCategory,
} = require("../helpers/validateBounty");
const {
  buildSuggestionReviewUpdate,
} = require("../utils/bountySuggestionReview");
const {
  USER_SELECT,
  USER_SELECT_PUBLIC,
  USER_SELECT_FULL,
  USER_SELECT_WITH_ROLE,
  bountyUserSelects,
  isSuggestedTask,
  postsSuggestion,
  canJoinCommunity,
  USER_SELECT_BASIC,
  USER_SELECT_MINIMAL,
  USER_SELECT_EXPORT,
} = require("../utils/userSelects");
const {
  sendMailIfEnabled,
  sendPushToOptedIn,
  getBroadcastRecipients,
  getApplicationRecipients,
  getSubmissionRecipients,
  withoutSubmissionBodies,
  broadcastBountyEvent,
  invalidateBounty,
  ONBOARDED_ROLES,
  requireOnboarded,
  getWeeklyBountyQuota,
  hasWeeklyQuota,
  createBountyWithQuota,
  WeeklyBountyQuotaError,
  requireTaskCreation,
  validateBountyChain,
  notifyAdmins,
} = require("../utils/bountyHelpers");
const {
  userIdentityWhere,
  bountyInvolvesUserWhere,
} = require("../utils/userIdentity");
const { logActivity, publishActivity } = require("../utils/bountyActivity");
const { redactPublicUser } = require("../utils/privacy");
const {
  ADMIN_EXPORTABLE_BOUNTY,
  ADMIN_PAYOUT_SCOPE,
} = require("../utils/exportableBounty");
const { normalizeDeliverableLinks } = require("../utils/urls");

// ─── Email settings ───────────────────────────────────────────────────────────
const ENABLE_EMAILS_IN_DEV = false; // Set to true when you want to test emails

const shouldSendEmails =
  process.env.NODE_ENV === "production" || ENABLE_EMAILS_IN_DEV;

const ASSIGNEE_INCLUDE = {
  assignees: {
    include: { user: { select: USER_SELECT } },
  },
};

const TARGET_REPOS = new Set([
  "namada",
  "zechub",
  "zechub-wiki",
  "zec-bounties",
]);

function resolveTargetRepo(value) {
  if (value == null || value === "") return null;
  if (!TARGET_REPOS.has(value)) return undefined;
  return value;
}

// Invalidates now, then invalidates again shortly after — this closes the
// race window where a concurrent GET reads stale DB data and writes it to
// cache *after* our invalidation already ran, silently re-poisoning it.
const invalidateWithRetry = async (keys, delayMs = 500) => {
  const wipe = () =>
    Promise.all(
      keys.map((k) =>
        k.includes("*") ? deleteCacheByPattern(k) : delCache(k),
      ),
    );

  await wipe();
  setTimeout(() => {
    wipe().catch((err) =>
      console.error("Delayed cache invalidation failed:", err),
    );
  }, delayMs);
};

// const invalidateBounty = async (bountyId) => {
//   await Promise.all([
//     delCache(`assignees:${bountyId}`),
//     delCache("stats:totals"),
//     bumpVersion("bounties"),
//   ]);
// };

const invalidateApplications = async (applicantId, bountyId) => {
  await invalidateWithRetry([
    `applications:user:${applicantId}`,
    "applications:all",
    ...(bountyId ? [`applications:bounty:${bountyId}`] : []),
  ]);
};

const invalidateSubmissions = async (bountyId, submittedBy) => {
  await invalidateWithRetry([
    `submissions:${bountyId}`,
    "submissions:all",
    ...(submittedBy ? [`submissions:user:${submittedBy}`] : []),
  ]);
};

const HUNTER_EDIT_WINDOW_MS = 15 * 60 * 1000;

async function canManageBounty(bounty, user) {
  if (user.role === "ADMIN") return true;
  // A team bounty belongs to the team, so a team account that posted one loses
  // control of it on leaving. Only a hunter's own suggestion stays theirs.
  if (
    bounty.createdBy === user.id &&
    (!bounty.teamId || user.role === "HUNTER")
  ) {
    return true;
  }
  if (bounty.teamId) {
    const member = await prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId: bounty.teamId, userId: user.id } },
    });
    if (member && ["OWNER", "ADMIN"].includes(member.role)) return true;
  }
  return false;
}

const LEADER_PAYEE_ERROR =
  "Team leaders can't be paid for their own team's bounties";

// Leaders of a team may not earn on that team's bounties. The payout decisions
// check this too, because an assignee can join the team after being assigned.
async function isLeaderOfBountyTeam(bounty, userId, db = prisma) {
  if (!bounty.teamId) return false;
  const m = await db.teamMember.findUnique({
    where: { teamId_userId: { teamId: bounty.teamId, userId } },
    select: { userId: true },
  });
  return !!m;
}

// Stricter than canManageBounty: excludes plain bounty ownership. A HUNTER
// who created their own bounty can manage its applications/submissions
// (that's normal ownership), but must NOT get admin-tier control — direct
// status transitions or free assignee-roster edits bypass the apply →
// accept → submit → review pipeline entirely. Only global admins and the
// bounty's own team OWNER/ADMIN get that.
async function canAdministerBounty(bounty, user, db = prisma) {
  if (user.role === "ADMIN") return true;
  if (bounty.teamId) {
    const member = await db.teamMember.findUnique({
      where: { teamId_userId: { teamId: bounty.teamId, userId: user.id } },
    });
    if (member && ["OWNER", "ADMIN"].includes(member.role)) return true;
  }
  return false;
}

async function canViewPrivateBounty(bounty, user) {
  if (!bounty.isPrivate) return true;
  if (!user) return false;
  if (user.role === "ADMIN") return true;
  if (bounty.createdBy === user.id) return true;

  // An assignee can always see a bounty they are assigned to, whether it is
  // individually private or owned by a private team they are not a member of.
  // Covers the legacy single `assignee` field and the `bountyAssignee` roster.
  if (bounty.assignee === user.id) return true;
  const assignment = await prisma.bountyAssignee.findUnique({
    where: { bountyId_userId: { bountyId: bounty.id, userId: user.id } },
    select: { userId: true },
  });
  if (assignment) return true;

  if (!bounty.teamId) return false;

  const teamMember = await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId: bounty.teamId, userId: user.id } },
  });
  if (teamMember) return true;

  // Community membership = favorited the team
  if (canJoinCommunity(user.role)) {
    const fav = await prisma.teamFavorite.findUnique({
      where: { userId_teamId: { userId: user.id, teamId: bounty.teamId } },
      select: { userId: true },
    });
    return !!fav;
  }
  return false;
}

// ─── Weekly bounty-creation quota ───────────────────────────────────────────

// Tier breakpoints match the admin "Star Override" list in the KPIs dashboard
// (avatar:1 / avatar:5 / avatar:10 / avatar:15 / avatar:25 / avatar:50).
// Gold star = 15+ completed tasks.
const GOLD_STAR_THRESHOLD = 15;

const WEEKLY_BOUNTY_LIMIT_GOLD =
  process.env.NODE_ENV === "production"
    ? 2
    : Number(process.env.WEEKLY_BOUNTY_LIMIT_GOLD ?? 2);

const WEEKLY_BOUNTY_LIMIT_STANDARD =
  process.env.NODE_ENV === "production"
    ? 1
    : Number(process.env.WEEKLY_BOUNTY_LIMIT_STANDARD ?? 1);

// Mirrors the "avatar:N" override the admin badge modal writes via
// PATCH /api/kpis/users/:id/badges. An explicit override always wins over
// the live completed-count calculation — same contract BadgeIcons follows.
function getAvatarOverrideTier(badges) {
  if (!Array.isArray(badges)) return null;
  for (const b of badges) {
    const match = typeof b === "string" && b.match(/^avatar:(\d+)$/);
    if (match) return parseInt(match[1], 10);
  }
  return null;
}

// Specialty badges that grant suggestion eligibility in threshold mode.
// Keep in sync with frontend SPECIALTY / ASSIGNABLE_BADGES (+ miner).
const SPECIALTY_BADGE_KEYS = new Set([
  "admin",
  "dao-member",
  "node-runner",
  "researcher",
  "designer",
  "developer",
  "translator",
  "writer",
  "hackathon-participant",
  "hackathon-winner",
  "miner",
]);

function hasSpecialtyBadge(badges) {
  if (!Array.isArray(badges)) return false;
  return badges.some(
    (b) => typeof b === "string" && SPECIALTY_BADGE_KEYS.has(b),
  );
}

async function isGoldStarOrAbove(userId) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { badges: true },
  });

  const overrideTier = getAvatarOverrideTier(user?.badges);
  if (overrideTier !== null) return overrideTier >= GOLD_STAR_THRESHOLD;

  const completed = await prisma.bounty.count({
    where: { assignee: userId, status: "DONE" },
  });

  return completed >= GOLD_STAR_THRESHOLD;
}

// Same contract as isGoldStarOrAbove: an explicit avatar:N admin override
// wins over the live DONE count when the platform is in threshold mode.
async function hasCompletedEnoughToPost(userId) {
  const { mode, threshold } = await getSuggestionSettings();

  if (mode === "closed") {
    return { allowed: false, completed: 0, required: null, mode };
  }
  if (mode === "open") {
    return { allowed: true, completed: 0, required: null, mode };
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { badges: true },
  });

  // Any specialty badge grants eligibility (in addition to star override / real count).
  if (hasSpecialtyBadge(user?.badges)) {
    return {
      allowed: true,
      completed: threshold, // treat as met for UI progress
      required: threshold,
      mode,
    };
  }

  const overrideTier = getAvatarOverrideTier(user?.badges);
  if (overrideTier !== null) {
    return {
      allowed: overrideTier >= threshold,
      completed: overrideTier,
      required: threshold,
      mode,
    };
  }

  const completed = await prisma.bounty.count({
    where: { assignee: userId, status: "DONE" },
  });
  return {
    allowed: completed >= threshold,
    completed,
    required: threshold,
    mode,
  };
}

// Fixed calendar week, Monday 00:00 UTC through the following Monday 00:00 UTC.
function getCalendarWeekBounds(date = new Date()) {
  const d = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const day = d.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const start = new Date(d);
  start.setUTCDate(d.getUTCDate() + diffToMonday);
  start.setUTCHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setUTCDate(start.getUTCDate() + 7);
  return { start, end };
}

// Emails everyone matching `where` who has email notifications on. Runs after
// the response is sent, so it reports its own errors and never throws.
async function emailUsers(where, { bountyId, subject, lines }) {
  try {
    const users = await prisma.user.findMany({
      where: { ...where, emailNotifications: true },
      select: { email: true, name: true, nickname: true },
    });
    const url =
      process.env.FRONTEND_URL &&
      `${process.env.FRONTEND_URL}/bounty/${bountyId}`;
    const body = lines.filter(Boolean);
    await Promise.all(
      users
        .filter((u) => u.email)
        .map((u) => {
          const greeting = `Hi ${u.nickname || u.name},`;
          return sendMailIfEnabled({
            to: u.email,
            subject,
            text: [greeting, ...body, url].filter(Boolean).join("\n\n"),
            html:
              [greeting, ...body]
                .map((line) => `<p>${formatEmailText(line)}</p>`)
                .join("") +
              (url ? `<p><a href="${escapeHtml(url)}">View the bounty</a></p>` : ""),
          });
        }),
    );
  } catch (err) {
    console.error("Bounty email failed:", err);
  }
}

// Of these user ids, the ones who have email notifications on. If that can't
// be checked, nobody is emailed.
async function idsWithEmailOn(userIds) {
  if (!userIds.length) return new Set();
  try {
    const users = await prisma.user.findMany({
      where: { id: { in: userIds }, emailNotifications: true },
      select: { id: true },
    });
    return new Set(users.map((u) => u.id));
  } catch (err) {
    console.error("Email settings lookup failed:", err);
    return new Set();
  }
}

// Tells admins someone suggested a task. Nobody else hears about it until it
// is approved.
const emailAdminsAboutSuggestion = (bounty) =>
  emailUsers(
    { role: "ADMIN" },
    {
      bountyId: bounty.id,
      subject: `New task suggestion: ${bounty.title}`,
      lines: [
        `${bounty.createdByUser?.nickname || bounty.createdByUser?.name || "Someone"} suggested a task that needs review.`,
        `${bounty.title} (${bounty.bountyAmount} ZEC)`,
        bounty.description,
      ],
    },
  );

const STATUS_LABELS = {
  TO_DO: "To do",
  IN_PROGRESS: "In progress",
  IN_REVIEW: "In review",
  DONE: "Done",
  CANCELLED: "Cancelled",
};

// Tells a bounty's assignees that its status changed. `before` is the row as it
// was; `updated` needs assignees and createdByUser. A finished bounty goes only
// to its winner, whoever made the change is left out, and a hunter whose
// suggestion is declined is not emailed.
function emailStatusChange(before, updated, actorId, reason) {
  if (before.status === updated.status) return;
  const ids =
    updated.status === "DONE" && updated.assignee
      ? [updated.assignee]
      : (updated.assignees ?? []).map((a) => a.userId);
  const recipients = ids.filter((id) => id !== actorId);
  if (!recipients.length) return;

  // A hunter's own suggestion being decided on for the first time
  const suggestion =
    before.status === "TO_DO" &&
    !before.isApproved &&
    recipients.includes(updated.createdBy);
  if (suggestion && updated.status === "CANCELLED") return;
  let subject = `Bounty update: ${updated.title}`;
  let line = `"${updated.title}" moved from ${STATUS_LABELS[before.status]} to ${STATUS_LABELS[updated.status]}.`;
  if (suggestion && updated.status === "IN_PROGRESS") {
    subject = `Your task was approved: ${updated.title}`;
    line = `Your suggested task "${updated.title}" was approved and is now in progress. You can start working on it.`;
  }
  return emailUsers(
    { id: { in: recipients } },
    {
      bountyId: updated.id,
      subject,
      lines: [line, reason && `Note from the reviewer: ${reason}`],
    },
  );
}

// Emails and pushes a new bounty to its audience.
// Called only once the bounty is approved: before that, nobody has reviewed the text that goes out.
async function announceNewBounty(bounty, creatorId, recipients) {
  try {
    const creatorDisplayName =
      bounty.createdByUser?.nickname || bounty.createdByUser?.name || "Unknown";

    const cachedUsers = await getCache("users:all");

    const users =
      cachedUsers ??
      (await prisma.user.findMany({
        select: {
          id: true,
          email: true,
          emailNotifications: true,
          pushNotifications: true,
        },
      }));

    const audience = recipients && new Set(recipients);

    const otherUsers = users.filter(
      (u) => u.id !== creatorId && (!audience || audience.has(u.id)),
    );

    const emailRecipients = otherUsers
      .filter((u) => u.emailNotifications !== false)
      .map((u) => u.email)
      .filter(Boolean);

    const pushCandidateIds = otherUsers
      .filter((u) => u.pushNotifications)
      .map((u) => u.id);

    await Promise.all([
      sendPushToOptedIn(pushCandidateIds, {
        title: "New Bounty Available",
        body: `${bounty.title} — ${bounty.bountyAmount} ZEC`,
        url: `/bounty/${bounty.id}`,
      }),

      Promise.all(
        emailRecipients.map((recipient) =>
          sendMailIfEnabled({
            to: recipient,
            subject: `New Bounty Created: ${bounty.title}`,
            text: `A new bounty has been created.\n\nCreated by: ${creatorDisplayName}\n\nTitle: ${bounty.title}\nAmount: ${bounty.bountyAmount}`,
            html: `
              <h2>New Bounty Created</h2>
              <p><strong>Created by:</strong> ${escapeHtml(creatorDisplayName)}</p>
              <p><strong>Title:</strong> ${escapeHtml(bounty.title)}</p>
              <p><strong>Description:</strong><br/>
                ${formatEmailText(bounty.description)}
              </p>
              <p><strong>Amount:</strong> ${bounty.bountyAmount} ZEC</p>
              <p><strong>Time to complete:</strong> ${escapeHtml(bounty.timeToComplete)}</p>
            `,
          }),
        ),
      ),
    ]);
  } catch (notificationErr) {
    console.error("Bounty notification failed:", notificationErr);
  }
}

// ─── Create bounty ────────────────────────────────────────────────────────────
router.post("/", authenticate, requireTaskCreation, async (req, res) => {
  try {
    if (!requireOnboarded(req, res)) return;

    // Suggestions are gated by the platform suggestion setting.
    const isSuggestion = postsSuggestion(req.user.role, req.body.teamId);
    if (isSuggestion) {
      const elig = await hasCompletedEnoughToPost(req.user.id);
      if (!elig.allowed) {
        const msg =
          elig.mode === "closed"
            ? "Bounty suggestions are currently closed."
            : `Complete at least ${elig.required} bounties before posting your own (${elig.completed}/${elig.required} done)`;
        return res.status(403).json({
          error: msg,
          completed: elig.completed,
          required: elig.required,
          mode: elig.mode,
        });
      }
    }

    const {
      title,
      description,
      bountyAmount,
      timeToComplete,
      assignee,
      categoryId,
      difficulty,
      chain,
      teamId,
      targetRepo,
    } = req.body;

    const validation = validateBountyCreate(req.body);
    if (!validation.valid)
      return res.status(400).json({ error: validation.error });

    const categoryValidation = await validateCategory(prisma, categoryId);
    if (!categoryValidation.valid) {
      return res.status(400).json({ error: categoryValidation.error });
    }

    const resolvedTargetRepo = resolveTargetRepo(targetRepo);
    if (resolvedTargetRepo === undefined) {
      return res.status(400).json({ error: "Invalid targetRepo" });
    }

    const chainError = validateBountyChain(chain);
    if (chainError) {
      return res
        .status(chain === "TEST" ? 403 : 400)
        .json({ error: chainError });
    }

    let team = null;

    if (teamId) {
      team = await prisma.team.findUnique({ where: { id: teamId } });

      if (!team) {
        return res.status(404).json({ error: "Team not found" });
      }

      if (!team.isVerified) {
        return res.status(403).json({
          error: `${team.name} must be verified by ${REQUIRED_TEAM_VERIFICATIONS} admins before it can post bounties`,
        });
      }

      // Team bounties are posted from the team's own page, whose route checks
      // the assignee. Here a team account only posts for itself. A leader may
      // not suggest to their own team either: the suggestion is assigned to its
      // author, so they could approve and pay themselves.
      if (
        req.user.role === "TEAM" ||
        (req.user.role !== "ADMIN" &&
          (await isLeaderOfBountyTeam({ teamId }, req.user.id)))
      ) {
        return res.status(403).json({
          error: "Post your team's bounties from the team page",
        });
      }

      if (
        req.user.role === "ADMIN" &&
        assignee &&
        assignee !== "none" &&
        (await isLeaderOfBountyTeam({ teamId }, assignee))
      ) {
        return res.status(400).json({
          error: "Team leaders can't be assigned to their own team's bounties",
        });
      }
    }


    const resolvedAssignee = isSuggestion
      ? req.user.id
      : req.user.role === "ADMIN" && assignee !== "none"
        ? assignee
        : null;

    const resolvedIsApproved =
      req.user.role === "ADMIN";

    const created = await createBountyWithQuota(
      req.user,
      {
        data: {
          title,
          description,
          bountyAmount: parseFloat(bountyAmount),
          timeToComplete: new Date(timeToComplete),
          createdBy: req.user.id,
          assignee: resolvedAssignee,
          isApproved: resolvedIsApproved,
          difficulty: difficulty || "EASY",
          ...(isSuggestion &&
            teamId && {
              suggestionReviewStatus: "PENDING",
            }),
          categoryId: categoryId || null,
          ...(chain && { chain }),
          ...(teamId && { teamId }),
          ...(resolvedTargetRepo && { targetRepo: resolvedTargetRepo }),
          isPrivate: team ? team.isPrivate : resolvedAssignee === req.user.id,
          ...(resolvedAssignee && {
            assignees: {
              create: { userId: resolvedAssignee },
            },
          }),
        },
        include: {
          createdByUser: { select: USER_SELECT },
          assignees: {
            include: { user: { select: USER_SELECT } },
          },
          assigneeUser: { select: USER_SELECT },
          team: {
            select: { id: true, name: true, logo: true },
          },
        },
      },
      {
        enforce: hasWeeklyQuota(req.user.role) || isSuggestion,
      },
    );

    // Same flag the list routes send, so new cards filter without a refetch.
    const bounty = { ...created, isSuggestedTask: isSuggestion };

    const recipients = await getBroadcastRecipients(bounty);

    logActivity(null, {
      bountyId: bounty.id,
      actorId: req.user.id,
      type: "CREATED",
    }).catch(console.error);

    await broadcastBountyEvent("new_bounties", bounty, bounty.id, req.user.id);

    await bumpVersion("bounties");

    res.status(201).json(bounty);

    // Announce only if the bounty is already approved (admin/team create).
    // Unapproved hunter suggestions wait for the approve endpoint.
    if (bounty.isApproved) {
      if (!bounty.isPrivate) notifyNewBounty(bounty);
      announceNewBounty(bounty, req.user.id, recipients);
    } else if (isSuggestion) {
      emailAdminsAboutSuggestion(bounty);
    }
  } catch (err) {
    if (err instanceof WeeklyBountyQuotaError) {
      return res.status(429).json({
        error: err.message,
        ...err.quota,
      });
    }

    console.error(err);

    res.status(500).json({ error: "Failed to create bounty" });
  }
});

function buildBountyListInclude({ isAuthed, isAdmin }) {
  const { user: assigneeSelect, createdByUser: createdBySelect } =
    bountyUserSelects({ isAuthed, isAdmin });
  const publicUserSelect = { ...assigneeSelect, profileVisibility: true };
  const publicCreatedBySelect = { ...createdBySelect, profileVisibility: true };

  return {
    assignees: { include: { user: { select: publicUserSelect } } },
    assigneeUser: { select: publicUserSelect },
    createdByUser: { select: publicCreatedBySelect },
    team: { select: { id: true, name: true, logo: true } },
  };
}

function redactBountyListRows(bounties, { isAdmin }) {
  const redactUser = (u) => redactPublicUser(u, { forceFull: isAdmin });
  return bounties.map((b) => ({
    ...b,
    assigneeUser: redactUser(b.assigneeUser),
    createdByUser: redactUser(b.createdByUser),
    assignees: Array.isArray(b.assignees)
      ? b.assignees.map((a) => ({ ...a, user: redactUser(a.user) }))
      : b.assignees,
  }));
}

const OPEN_ALL_CAP = 1000;

// A hunter's suggestion is saved private until it is approved, and approval
// moves it straight to IN_PROGRESS. So everyone may see it while it is still
// TO_DO, or it would never appear among open bounties. Suggestions to private
// teams stay hidden.
const OPEN_SUGGESTION_WHERE = {
  status: "TO_DO",
  OR: [
    {
      createdByUser: { role: "HUNTER" },
      OR: [{ teamId: null }, { team: { isPrivate: false } }],
    },
    // A team account posting for itself, not for a team
    { createdByUser: { role: "TEAM" }, teamId: null, isApproved: false },
  ],
};

// A reviewer's note on a pending suggestion is for its creator and reviewers.
const hidePendingReviewReason = (bounty) =>
  bounty.suggestionReviewStatus === "PENDING"
    ? { ...bounty, suggestionReviewReason: null }
    : bounty;

// Shared by GET / (all statuses) and GET /open (TO_DO only), so both go
// through the same chain, visibility and audience filters.
const listBounties =
  (forcedStatus = null, { all = false } = {}) =>
  async (req, res) => {
    try {
      const page = all ? 1 : Math.max(1, parseInt(req.query.page) || 1);
      const limit = all
        ? OPEN_ALL_CAP
        : Math.min(Math.max(1, parseInt(req.query.limit) || 10), 50);

      const isAuthed = Boolean(req.user);
      const isDev = process.env.NODE_ENV !== "production";
      const isAdmin = req.user?.role === "ADMIN";
      const userId = req.user?.id;

      // ------------------------------------------------------------
      // Chain filter
      // ------------------------------------------------------------
      const chainParam = String(req.query.chain || "MAIN").toUpperCase();
      let chainFilter;

      if (isDev) {
        chainFilter = {};
      } else if (chainParam === "ALL") {
        if (!isAdmin) {
          return res.status(403).json({ error: "ALL chains requires admin" });
        }
        chainFilter = {};
      } else if (chainParam === "TEST") {
        if (!isAdmin) {
          return res.status(403).json({ error: "TEST chain requires admin" });
        }
        chainFilter = { chain: "TEST" };
      } else if (chainParam === "MAIN") {
        chainFilter = { chain: "MAIN" };
      } else {
        return res.status(400).json({ error: "Invalid chain value" });
      }

      // ------------------------------------------------------------
      // Visibility
      //
      // A bounty is publicly visible only when:
      // - Bounty.isPrivate is false, AND
      // - It has no team or its team is not private.
      //
      // Admins see all bounties.
      // Creators and authorized team members retain access to
      // private bounties under the existing access rules.
      //
      // Filtering happens in the database before pagination.
      // ------------------------------------------------------------
      const visibilityFilter = isAdmin
        ? {}
        : {
            OR: [
              // Public bounties not owned by private teams.
              {
                isPrivate: false,
                OR: [{ teamId: null }, { team: { isPrivate: false } }],
              },

              // Suggestions still waiting for approval.
              OPEN_SUGGESTION_WHERE,

              // Creators can see their own individually private bounties.
              ...(userId
                ? [
                    {
                      isPrivate: true,
                      createdBy: userId,
                    },

                    // Assignees can see any private bounty they are assigned to,
                    // whether individually private or owned by a private team
                    // they do not belong to. Covers the legacy `assignee` field
                    // and the `bountyAssignee` roster.
                    {
                      isPrivate: true,
                      assignee: userId,
                    },
                    {
                      isPrivate: true,
                      assignees: { some: { userId } },
                    },

                    // Members can see bounties owned by their private team.
                    {
                      team: {
                        isPrivate: true,
                        members: { some: { userId } },
                      },
                    },

                    // Community members can see bounties of teams they follow.
                    ...(canJoinCommunity(req.user?.role)
                      ? [
                          {
                            team: {
                              isPrivate: true,
                              favoritedBy: { some: { userId } },
                            },
                          },
                        ]
                      : []),
                  ]
                : []),
            ],
          };

      // ------------------------------------------------------------
      // Optional user filter (admin only)
      // ------------------------------------------------------------
      const userTerm = String(req.query.user || "").trim();
      let userFilter = {};

      if (userTerm) {
        if (!isAdmin) {
          return res.status(403).json({ error: "user filter is admin-only" });
        }

        const identity = userIdentityWhere(userTerm);
        const involves = bountyInvolvesUserWhere(identity);

        if (involves) userFilter = involves;
      }

      // ------------------------------------------------------------
      // Audience
      //
      // Team bounties belong to hunters (home feed) and the team
      // console. The admin console lists platform bounties (no team)
      // plus pending hunter suggestions awaiting review. Filtered in
      // SQL so `take` returns a full page and `total` matches what
      // is displayed.
      // ------------------------------------------------------------
      // The admin-console scope only applies to the unfiltered list.
      const adminScope = isAdmin && !forcedStatus;
      const audienceFilter = adminScope
        ? { OR: [{ teamId: null }, { suggestionReviewStatus: "PENDING" }] }
        : {
            OR: [
              { suggestionReviewStatus: null },
              { suggestionReviewStatus: { not: "PENDING" } },
              ...(userId ? [{ createdBy: userId }] : []),
              OPEN_SUGGESTION_WHERE,
            ],
          };

      // ------------------------------------------------------------
      // Combined query filters
      //
      // Filters that carry their own OR go in AND, so spreading never
      // lets one OR overwrite another.
      // ------------------------------------------------------------
      const where = {
        ...chainFilter,
        ...(forcedStatus && { status: forcedStatus }),
        AND: [visibilityFilter, userFilter, audienceFilter],
      };

      // ------------------------------------------------------------
      // Cache — scoped by version, privacy version, viewer and scope.
      // `scope` also retires old admin entries that still contain
      // team bounties.
      // ------------------------------------------------------------
      const [version, privacyVersion] = await Promise.all([
        getVersion("bounties"),
        getVersion("privacy"),
      ]);

      const cacheKey = `bounties:v${version}:p${privacyVersion}:${JSON.stringify(
        {
          page,
          limit,
          chain: chainParam,
          status: forcedStatus ?? "",
          viewer: isAdmin ? "admin" : (userId ?? "anon"),
          user: userTerm || "",
          scope: adminScope ? "platform" : "feed+suggestions",
        },
      )}`;

      const cached = await getCache(cacheKey);
      if (cached) return res.json(cached);

      const { user: assigneeUserSelect, createdByUser: createdByUserSelect } =
        bountyUserSelects({ isAuthed, isAdmin });

      // Include profileVisibility so private profile fields can be
      // redacted before returning or caching the response.
      const publicUserSelect = {
        ...assigneeUserSelect,
        profileVisibility: true,
      };

      // role only feeds isSuggestedTask below; redactUser strips it.
      const publicCreatedBySelect = {
        ...createdByUserSelect,
        role: true,
        profileVisibility: true,
      };

      // ------------------------------------------------------------
      // Fetch the requested page and matching total in parallel
      // ------------------------------------------------------------
      const [bounties, total] = await Promise.all([
        prisma.bounty.findMany({
          where,
          skip: (page - 1) * limit,
          take: limit,
          orderBy: { dateCreated: "desc" },
          include: {
            assignees: {
              include: {
                user: { select: publicUserSelect },
              },
            },
            assigneeUser: {
              select: publicUserSelect,
            },
            createdByUser: {
              select: publicCreatedBySelect,
            },
            team: {
              select: {
                id: true,
                name: true,
                logo: true,
              },
            },
          },
        }),

        prisma.bounty.count({ where }),
      ]);

      // ------------------------------------------------------------
      // Redact user profiles
      // ------------------------------------------------------------
      const redactUser = (u) => redactPublicUser(u, { forceFull: isAdmin });

      const data = bounties.map((b) => ({
        ...(isAdmin || b.createdBy === userId ? b : hidePendingReviewReason(b)),
        isSuggestedTask: isSuggestedTask(b),
        assigneeUser: redactUser(b.assigneeUser),
        createdByUser: redactUser(b.createdByUser),
        assignees: Array.isArray(b.assignees)
          ? b.assignees.map((a) => ({
              ...a,
              user: redactUser(a.user),
            }))
          : b.assignees,
      }));

      const result = { data, total, page, limit };

      res.json(result);
      setCache(cacheKey, result, TTL.BOUNTY_LIST).catch((err) =>
        console.error("List cache write failed:", err),
      );
      return;
    } catch (error) {
      console.error("Failed to fetch bounties:", error);
      return res.status(500).json({ error: "Failed to fetch bounties" });
    }
  };

router.get("/", optionalAuthenticate, listBounties());

router.get("/open", optionalAuthenticate, listBounties("TO_DO", { all: true }));

// ─── Platform bounties waiting to be paid (Admin) ────────────────────────────
// Everything the admin Payments Due tab shows, in one unpaginated response.
// ?chain=MAIN or ?chain=TEST narrows it; without it both chains come back and
// each row says which one it is on. Eligibility matches what
// POST /api/transactions/authorize-payment accepts, plus in-flight payments,
// which the tab lists as awaiting settlement. Not cached: this decides payouts.
router.get("/due-payments", authenticate, isAdmin, async (req, res) => {
  try {
    const chain = String(req.query.chain || "ALL").toUpperCase();
    if (!["MAIN", "TEST", "ALL"].includes(chain)) {
      return res.status(400).json({ error: "Invalid chain value" });
    }

    const data = await prisma.bounty.findMany({
      where: {
        ...(chain !== "ALL" && { chain }),
        teamId: null,
        status: "DONE",
        isPaid: false,
        OR: [
          { paymentInFlight: true },
          { isApproved: true, exportedAt: null },
        ],
      },
      orderBy: [
        { completedAt: { sort: "desc", nulls: "last" } },
        { dateCreated: "desc" },
      ],
      select: {
        id: true,
        title: true,
        bountyAmount: true,
        chain: true,
        paymentInFlight: true,
        completedAt: true,
        assigneeUser: {
          select: {
            id: true,
            name: true,
            nickname: true,
            UA_address: true,
            z_address: true,
          },
        },
      },
    });

    res.json({ data, total: data.length });
  } catch (error) {
    console.error("Failed to fetch due payments:", error);
    res.status(500).json({ error: "Failed to fetch due payments" });
  }
});

router.get("/applicable", authenticate, async (req, res) => {
  try {
    const user = req.user;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const chain =
      user.role === "ADMIN" ? String(req.query.chain ?? "ALL") : "MAIN";

    const [memberships, favorites] = await Promise.all([
      prisma.teamMember.findMany({
        where: { userId: user.id },
        select: { teamId: true },
      }),
      canJoinCommunity(user.role)
        ? prisma.teamFavorite.findMany({
            where: { userId: user.id },
            select: { teamId: true },
          })
        : Promise.resolve([]),
    ]);
    const myTeamIds = memberships.map((m) => m.teamId);
    const favoriteIds = favorites.map((f) => f.teamId);

    const and = [
      // can't apply to your own team's bounties
      { OR: [{ teamId: null }, { teamId: { notIn: myTeamIds } }] },
    ];
    if (user.role !== "ADMIN") {
      // private bounties only for communities the user has joined
      and.push({
        OR: [{ isPrivate: false }, { teamId: { in: favoriteIds } }],
      });
    }
    // TODO: AND in whatever GET / does for ?user= so the search box behaves the same

    const isAdmin = user.role === "ADMIN";

    const where = {
      ...(chain !== "ALL" && { chain }),
      status: { notIn: ["DONE", "CANCELLED"] },
      NOT: [
        { createdBy: user.id },
        { createdByUser: { role: "HUNTER" } },
        // A team account posting for itself, not for a team
        {
          createdByUser: { role: "TEAM" },
          teamId: null,
          assignee: { not: null },
          isApproved: false,
        },
      ],
      AND: and,
    };

    const [bounties, total] = await Promise.all([
      prisma.bounty.findMany({
        where,
        orderBy: { dateCreated: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        include: buildBountyListInclude({ isAuthed: true, isAdmin }),
      }),
      prisma.bounty.count({ where }),
    ]);

    res.json({
      data: redactBountyListRows(bounties, { isAdmin }),
      total,
      page,
      limit,
    });
  } catch (err) {
    console.error("GET /bounties/applicable failed:", err);
    res.status(500).json({ error: "Failed to fetch bounties" });
  }
});

// GET /api/bounties/unassigned
// Admin only. Full list of bounties with no team, plus the team list so
// the frontend can render the picker without a second call.
router.get("/unassigned", authenticate, isAdmin, async (req, res) => {
  if (!req.user || req.user.role !== "ADMIN") {
    return res.status(403).json({ error: "Admin access required" });
  }

  try {
    const [teams, bounties] = await Promise.all([
      prisma.team.findMany({
        select: { id: true, name: true, logo: true },
        orderBy: { name: "asc" },
      }),
      prisma.bounty.findMany({
        where: { teamId: null, createdByUser: { role: "ADMIN" } },
        select: {
          id: true,
          title: true,
          bountyAmount: true,
          dateCreated: true,
        },
        orderBy: { dateCreated: "desc" },
      }),
    ]);

    res.json({ teams, bounties });
  } catch (err) {
    console.error("Failed to load unassigned bounties:", err);
    res.status(500).json({ error: "Failed to load unassigned bounties" });
  }
});

// PATCH /api/bounties/unassigned/assign-team
// Admin only. Body: { teamId, bountyIds }. Moves only the given bounties
// onto the team — still constrained to teamId: null so a bounty that got
// assigned elsewhere between page-load and click can't be double-moved.
// Syncs isPrivate to match the team, same rule used for team-created bounties.
router.patch(
  "/unassigned/assign-team",
  authenticate,
  isAdmin,
  async (req, res) => {
    if (!req.user || req.user.role !== "ADMIN") {
      return res.status(403).json({ error: "Admin access required" });
    }

    const { teamId, bountyIds } = req.body;
    if (!teamId) {
      return res.status(400).json({ error: "teamId is required" });
    }
    if (!Array.isArray(bountyIds) || bountyIds.length === 0) {
      return res
        .status(400)
        .json({ error: "bountyIds must be a non-empty array" });
    }

    try {
      const team = await prisma.team.findUnique({
        where: { id: teamId },
        select: { id: true, isPrivate: true },
      });
      if (!team) {
        return res.status(400).json({ error: "Team not found" });
      }

      const result = await prisma.bounty.updateMany({
        where: {
          id: { in: bountyIds },
          teamId: null,
          createdByUser: { role: "ADMIN" },
        },
        data: { teamId: team.id, isPrivate: team.isPrivate },
      });

      if (result.count > 0) await bumpVersion("bounties");

      res.json({ movedCount: result.count });
    } catch (err) {
      console.error("Failed to assign bounties to team:", err);
      res.status(500).json({ error: "Failed to move bounties" });
    }
  },
);

// ─── Add / replace assignees (Admin only) ─────────────────────────────────────
// FIX: Replaced N individual prisma.bountyAssignee.create calls with a single
//      createMany, cutting round-trips from O(n) → O(1).
router.post("/:id/assignees", authenticate, async (req, res) => {
  try {
    const { id: bountyId } = req.params;
    const { userIds, notifyUsers = false } = req.body;

    if (!Array.isArray(userIds)) {
      return res.status(400).json({ error: "userIds must be an array" });
    }

    const bounty = await prisma.bounty.findUnique({
      where: { id: bountyId },
      select: {
        id: true,
        status: true,
        title: true,
        teamId: true,
        createdBy: true,
        assignees: { select: { userId: true } },
      },
    });
    if (!bounty) return res.status(404).json({ error: "Bounty not found" });

    if (!(await canAdministerBounty(bounty, req.user))) {
      return res.status(403).json({
        error: "You do not have permission to manage this bounty's assignees",
      });
    }

    // Check only the people being added. Someone already on the roster (an
    // accepted applicant, or a member who has since left the community) can
    // stay; otherwise the roster can't be edited or trimmed to the winner.
    const currentIds = new Set(bounty.assignees.map((a) => a.userId));
    const addedIds = [...new Set(userIds)].filter((id) => !currentIds.has(id));
    if (addedIds.length > 0) {
      if (bounty.teamId) {
        const leaders = await prisma.teamMember.findMany({
          where: { teamId: bounty.teamId, userId: { in: addedIds } },
          select: { userId: true },
        });
        if (leaders.length > 0) {
          return res.status(400).json({
            error:
              "Team leaders can't be assigned to their own team's bounties",
          });
        }
      }

      const where = {
        id: { in: addedIds },
        role: { not: "ADMIN" },
        ...(bounty.teamId && {
          favoriteTeams: { some: { teamId: bounty.teamId } },
        }),
      };
      const found = await prisma.user.findMany({
        where,
        select: { id: true, z_address: true, UA_address: true },
      });
      if (found.length !== addedIds.length) {
        return res.status(400).json({
          error: "Assignees must belong to this team or its community",
        });
      }
    }

    const [freshBounty, assignees, existingAssignees] =
      await prisma.$transaction(async (tx) => {
        // Lock the stable parent before replacing children, including an empty roster.
        await tx.$queryRaw`
        SELECT "id" FROM "Bounty" WHERE "id" = ${bountyId} FOR UPDATE
      `;
        const currentBounty = await tx.bounty.findUniqueOrThrow({
          where: { id: bountyId },
          select: { status: true },
        });
        const previousAssignees = await tx.bountyAssignee.findMany({
          where: { bountyId },
          include: { user: { select: USER_SELECT_FULL } },
        });
        await tx.bountyAssignee.deleteMany({ where: { bountyId } });

        if (userIds.length === 0) {
          await tx.bounty.update({
            where: { id: bountyId },
            data: { status: "CANCELLED", assignee: null },
          });
        } else {
          await tx.bountyAssignee.createMany({
            data: userIds.map((userId) => ({ bountyId, userId })),
          });
          // Other routes still read the legacy single `assignee` field, so clear
          // it if the new list drops that user. On a DONE bounty it is the
          // payee, so leave it alone there.
          await tx.bounty.updateMany({
            where: {
              id: bountyId,
              status: { not: "DONE" },
              assignee: { notIn: userIds },
            },
            data: { assignee: null },
          });
          if (["TO_DO", "CANCELLED"].includes(currentBounty.status)) {
            await tx.bounty.update({
              where: { id: bountyId },
              data: { status: "IN_PROGRESS", isApproved: true },
            });
          }
        }

        const created = await tx.bountyAssignee.findMany({
          where: { bountyId },
          include: { user: { select: USER_SELECT_FULL } },
        });
        const bountyRow = await tx.bounty.findUnique({
          where: { id: bountyId },
          include: {
            ...ASSIGNEE_INCLUDE,
            assigneeUser: { select: USER_SELECT_FULL },
            createdByUser: { select: USER_SELECT_WITH_ROLE },
          },
        });
        return [bountyRow, created, previousAssignees];
      });
    const existingAssigneeIds = new Set(existingAssignees.map((a) => a.userId));
    const newAssigneeIds = new Set(userIds);

    await broadcastBountyEvent(
      "bounty_assignees_updated",
      { bountyId, assignees },
      bountyId,
      req.user.id,
    );
    await broadcastBountyEvent(
      "bounty_updated",
      freshBounty,
      bountyId,
      req.user.id,
    );
    {
      const nm = (a) => a.user?.nickname || a.user?.name || a.userId;
      const added = assignees
        .filter((a) => !existingAssigneeIds.has(a.userId))
        .map(nm);
      const removed = existingAssignees
        .filter((a) => !newAssigneeIds.has(a.userId))
        .map(nm);
      if (added.length || removed.length)
        logActivity(null, {
          bountyId,
          actorId: req.user.id,
          type: "ASSIGNEES_UPDATED",
          meta: { added, removed },
        }).catch(console.error);
    }
    await invalidateBounty(bountyId);
    res.status(200).json({ assignees });

    // Fire-and-forget Discord state update; an empty roster cancels the bounty
    notifyBountyState(prisma, bountyId);

    // Discord assignment webhook — fire-and-forget, only for newly added assignees
    (async () => {
      try {
        const newlyAdded = assignees.filter(
          (a) => !existingAssigneeIds.has(a.userId),
        );
        if (newlyAdded.length === 0) return;

        const users = await prisma.user.findMany({
          where: { id: { in: newlyAdded.map((a) => a.userId) } },
          select: { id: true, discordUsername: true },
        });
        const discordByUser = new Map(
          users.map((u) => [u.id, u.discordUsername]),
        );

        await Promise.all(
          newlyAdded.map((a) =>
            notifyAssignment({
              discordUsername: discordByUser.get(a.userId),
              bountyId,
              bountyTitle: bounty.title,
            }),
          ),
        );
      } catch (err) {
        console.error("Discord assign webhook batch failed:", err);
      }
    })();

    try {
      console.log("[assignee notify] notifyUsers:", notifyUsers);

      if (notifyUsers === true) {
        const emailOn = await idsWithEmailOn([
          ...existingAssigneeIds,
          ...newAssigneeIds,
        ]);

        // Added: in the new list, weren't in the old list
        const added = assignees.filter(
          (a) =>
            !existingAssigneeIds.has(a.userId) &&
            a.user?.email &&
            emailOn.has(a.userId),
        );

        // Removed: were in the old list, aren't in the new list
        const removed = existingAssignees.filter(
          (a) =>
            !newAssigneeIds.has(a.userId) &&
            a.user?.email &&
            emailOn.has(a.userId),
        );

        console.log(
          "[assignee notify] added:",
          added.map((a) => a.user.email),
          "removed:",
          removed.map((a) => a.user.email),
        );

        const emailJobs = [];

        for (const a of added) {
          emailJobs.push(
            sendMailIfEnabled({
              to: a.user.email,
              subject: `🎉 You've been assigned: ${bounty.title}`,
              text: `Hi ${a.user.nickname || a.user.name},\n\nCongratulations! You've been assigned to "${bounty.title}". You can start working on it now.`,
              html: `
                <h2>🎉 Congratulations, you were assigned!</h2>
                <p>Hi ${escapeHtml(a.user.nickname || a.user.name)},</p>
                <p>You've been assigned to:</p>
                <p><strong>${escapeHtml(bounty.title)}</strong></p>
                <p>You can start working on it now.</p>
              `,
            }),
          );
        }

        for (const a of removed) {
          emailJobs.push(
            sendMailIfEnabled({
              to: a.user.email,
              subject: `Removed from bounty: ${bounty.title}`,
              text: `Hi ${a.user.nickname || a.user.name},\n\nYou've been removed from "${bounty.title}". Reach out to the bounty creator if you have questions.`,
              html: `
                <h2>You've been removed from a bounty</h2>
                <p>Hi ${escapeHtml(a.user.nickname || a.user.name)},</p>
                <p>You've been removed from:</p>
                <p><strong>${escapeHtml(bounty.title)}</strong></p>
                <p>Reach out to the bounty creator if you have questions.</p>
              `,
            }),
          );
        }

        if (emailJobs.length > 0) {
          await Promise.all(emailJobs);
        }
      }
    } catch (mailErr) {
      console.error("Assignee notification email failed:", mailErr);
    }
  } catch (error) {
    console.error("Error updating assignees:", error);
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to update assignees" });
    }
  }
});

// ─── Remove one assignee (Admin only) ────────────────────────────────────────
router.delete("/:id/assignees/:userId", authenticate, async (req, res) => {
  try {
    const { id: bountyId, userId } = req.params;

    const bounty = await prisma.bounty.findUnique({
      where: { id: bountyId },
      select: { id: true, teamId: true, createdBy: true },
    });
    if (!bounty) return res.status(404).json({ error: "Bounty not found" });

    if (!(await canAdministerBounty(bounty, req.user))) {
      return res.status(403).json({
        error: "You do not have permission to manage this bounty's assignees",
      });
    }

    const [removedRow] = await prisma.$transaction([
      prisma.bountyAssignee.delete({
        where: { bountyId_userId: { bountyId, userId } },
        include: { user: { select: USER_SELECT_MINIMAL } },
      }),
      // Also clear the legacy single `assignee` field if it pointed to this
      // user, except on a DONE bounty, where it is the payee
      prisma.bounty.updateMany({
        where: { id: bountyId, status: { not: "DONE" }, assignee: userId },
        data: { assignee: null },
      }),
    ]);
    logActivity(null, {
      bountyId,
      actorId: req.user.id,
      type: "ASSIGNEES_UPDATED",
      meta: {
        added: [],
        removed: [removedRow.user?.nickname || removedRow.user?.name || userId],
      },
    }).catch(console.error);

    const freshBounty = await prisma.bounty.findUnique({
      where: { id: bountyId },
      include: {
        ...ASSIGNEE_INCLUDE,
        assigneeUser: { select: USER_SELECT_FULL },
        createdByUser: { select: USER_SELECT_WITH_ROLE },
      },
    });

    await broadcastBountyEvent(
      "bounty_assignees_updated",
      { bountyId, removedUserId: userId },
      bountyId,
      req.user.id,
    );
    await broadcastBountyEvent(
      "bounty_updated",
      freshBounty,
      bountyId,
      req.user.id,
    );
    await invalidateBounty(bountyId);
    res.json({ message: "Assignee removed successfully" });

    // The removed assignee's Discord channel can now be closed
    notifyBountyState(prisma, bountyId);
  } catch (error) {
    console.error("Error removing assignee:", error);
    res.status(500).json({ error: "Failed to remove assignee" });
  }
});

// ─── Get assignees for a bounty ───────────────────────────────────────────────
router.get("/:id/assignees", authenticate, async (req, res) => {
  try {
    const bounty = await prisma.bounty.findUnique({
      where: { id: req.params.id },
      select: { id: true, isPrivate: true, createdBy: true, teamId: true },
    });
    if (!bounty) return res.status(404).json({ error: "Bounty not found" });
    if (!(await canViewPrivateBounty(bounty, req.user))) {
      return res.status(404).json({ error: "Bounty not found" });
    }
    // Email and payout addresses are admin-only, same as the bounty read routes.
    // Cache key is scoped by viewer so an admin payload cannot be served to a hunter.
    const viewerIsAdmin = req.user?.role === "ADMIN";
    const userSelect = viewerIsAdmin
      ? USER_SELECT_FULL
      : { ...USER_SELECT_PUBLIC, profileVisibility: true };
    const cacheKey = `assignees:${viewerIsAdmin ? "admin" : "user"}:${req.params.id}`;
    const cached = await getCache(cacheKey);
    if (cached) return res.json(cached);
    const rows = await prisma.bountyAssignee.findMany({
      where: { bountyId: req.params.id },
      include: { user: { select: userSelect } },
      orderBy: { assignedAt: "asc" },
    });
    const assignees = viewerIsAdmin
      ? rows
      : rows.map((row) => ({ ...row, user: redactPublicUser(row.user) }));
    await setCache(cacheKey, assignees, TTL.ASSIGNEES);
    res.json(assignees);
  } catch (error) {
    console.error("Error fetching assignees:", error);
    res.status(500).json({ error: "Failed to fetch assignees" });
  }
});

// ─── Approve bounty (Admin) ───────────────────────────────────────────────────
// FIX: id was cast to Number() but schema uses cuid strings — removed the cast.
router.patch("/:id/approve", authenticate, isAdmin, async (req, res) => {
  try {
    const bountyId = req.params.id;
    const bounty = await prisma.bounty.findUnique({
      where: { id: req.params.id },
      select: { createdBy: true, assignee: true },
    });
    if (!bounty) return res.status(404).json({ error: "Bounty not found" });

    // Approving is what turns a personal bounty into a public one, so it also
    // undoes the two markers that kept it personal: its privacy, and the
    // self-assignment that would otherwise stop anyone else from applying. An
    // assignment an admin made deliberately is left alone.
    const releaseSelfAssignment = bounty.assignee === bounty.createdBy;

    const updated = await prisma.$transaction(async (tx) => {
      if (releaseSelfAssignment) {
        // Creation writes the self-assignment to both the scalar column and
        // the join table; clearing only the scalar would leave the creator as
        // the sole assignee, and PATCH /:id/status pays the sole assignee.
        await tx.bountyAssignee.deleteMany({
          where: { bountyId: req.params.id, userId: bounty.createdBy },
        });
      }
      return tx.bounty.update({
        where: { id: req.params.id },
        data: {
          isApproved: true,
          isPrivate: false,
          ...(releaseSelfAssignment && { assignee: null }),
        },
      });
    });
    await broadcastBountyEvent(
      "bounty_approved",
      updated,
      bountyId,
      req.user.id,
    );
    logActivity(null, {
      bountyId,
      actorId: req.user.id,
      type: "APPROVED",
    }).catch(console.error);

    await invalidateBounty(req.params.id);
    res.json(updated);

    // A bounty created unapproved was not announced, so announce it now.
    // Use the updated row from the transaction (it already includes createdByUser
    // when the caller supplied an include). Re-fetch only if it is missing.
    if (!bounty.isApproved) {
      let full = updated;
      if (!full.createdByUser) {
        full = await prisma.bounty.findUnique({
          where: { id: req.params.id },
          include: { createdByUser: { select: USER_SELECT } },
        });
      }
      if (full && !full.isPrivate) {
        notifyNewBounty(full);
        getBroadcastRecipients(full)
          .then((recipients) =>
            announceNewBounty(full, bounty.createdBy, recipients),
          )
          .catch(console.error);
      }
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Failed to approve bounty" });
  }
});

router.patch("/:id/suggestion-review", authenticate, async (req, res) => {
  try {
    const bounty = await prisma.bounty.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        teamId: true,
        status: true,
        isApproved: true,
        createdBy: true,
        suggestionReviewStatus: true,
      },
    });
    if (!bounty) return res.status(404).json({ error: "Bounty not found" });
    if (!bounty.teamId) {
      return res
        .status(400)
        .json({ error: "Only team bounty suggestions can be reviewed" });
    }
    if (!(await canAdministerBounty(bounty, req.user))) {
      return res.status(403).json({ error: "Team admin access required" });
    }
    if (bounty.createdBy === req.user.id && req.user.role !== "ADMIN") {
      return res
        .status(403)
        .json({ error: "You can't review your own suggestion" });
    }
    if (bounty.suggestionReviewStatus !== "PENDING") {
      return res.status(409).json({ error: "Suggestion is no longer pending" });
    }

    let reviewUpdate;
    try {
      reviewUpdate = buildSuggestionReviewUpdate(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const data = { ...reviewUpdate };
    if (req.body.action === "edit") {
      const changes = {};
      for (const field of [
        "title",
        "description",
        "bountyAmount",
        "timeToComplete",
        "difficulty",
      ]) {
        if (req.body[field] !== undefined) changes[field] = req.body[field];
      }
      if (!Object.keys(changes).length) {
        return res
          .status(400)
          .json({ error: "Provide at least one bounty field to edit" });
      }

      const validation = validateBountyUpdate(changes);
      if (!validation.valid) {
        return res.status(400).json({ error: validation.error });
      }
      if (changes.bountyAmount !== undefined) {
        changes.bountyAmount = Number(changes.bountyAmount);
      }
      if (changes.timeToComplete !== undefined) {
        changes.timeToComplete = new Date(changes.timeToComplete);
      }
      Object.assign(data, changes);
    }

    const updateResult = await prisma.bounty.updateMany({
      where: { id: bounty.id, suggestionReviewStatus: "PENDING" },
      data,
    });
    if (updateResult.count === 0) {
      return res.status(409).json({ error: "Suggestion is no longer pending" });
    }

    const updated = await prisma.bounty.findUnique({
      where: { id: bounty.id },
      include: {
        createdByUser: { select: USER_SELECT },
        assignees: { include: { user: { select: USER_SELECT } } },
        assigneeUser: { select: USER_SELECT },
        team: { select: { id: true, name: true, logo: true } },
      },
    });

    await invalidateBounty(bounty.id);
    await broadcastBountyEvent(
      "bounty_updated",
      updated,
      bounty.id,
      req.user.id,
    );
    // Approved suggestions reach IN_PROGRESS without the assignee routes, so notify the bot here
    if (req.body.action === "approve") {
      notifyBountyAssignees(prisma, bounty.id).catch((err) =>
        console.error("Discord in-progress notify failed:", err.message),
      );
    }
    emailStatusChange(
      bounty,
      updated,
      req.user.id,
      updated.suggestionReviewReason,
    );
    return res.json(updated);
  } catch (error) {
    console.error("Failed to review bounty suggestion:", error);
    return res
      .status(500)
      .json({ error: "Failed to review bounty suggestion" });
  }
});

// ─── Change status (Admin) ────────────────────────────────────────────────────
// FIX: Collapsed the fetch + update into a single transaction so the DB isn't
//      hit twice serially for every status change.
router.patch("/:id/status", authenticate, async (req, res) => {
  try {
    const { status, winnerId } = req.body;
    const bountyId = req.params.id;

    const bounty = await prisma.bounty.findUnique({
      where: { id: bountyId },
      select: {
        id: true,
        status: true,
        isApproved: true,
        assignee: true,
        createdBy: true,
        teamId: true,
        assignees: { select: { userId: true } },
      },
    });

    if (!bounty) return res.status(404).json({ error: "Bounty not found" });

    if (!(await canAdministerBounty(bounty, req.user))) {
      return res.status(403).json({
        error: "You do not have permission to change this bounty's status",
      });
    }

    const isApproved = !["CANCELLED", "TO_DO"].includes(status);
    let paymentAssigneeId = bounty.assignee;

    if (status === "DONE") {
      const count = bounty.assignees.length;
      if (count === 1) {
        paymentAssigneeId = bounty.assignees[0].userId;
      } else if (count > 1) {
        if (!winnerId) {
          return res.status(400).json({
            error: "Winner selection required",
            requiresWinner: true,
            assignees: bounty.assignees,
          });
        }
        if (!bounty.assignees.some((a) => a.userId === winnerId)) {
          return res
            .status(400)
            .json({ error: "Selected winner is not an assignee" });
        }
        paymentAssigneeId = winnerId;
      }

      if (paymentAssigneeId === req.user.id && req.user.role !== "ADMIN") {
        return res
          .status(403)
          .json({ error: "You can't mark your own work as done" });
      }
      if (
        req.user.role !== "ADMIN" &&
        paymentAssigneeId &&
        (await isLeaderOfBountyTeam(bounty, paymentAssigneeId))
      ) {
        return res.status(403).json({ error: LEADER_PAYEE_ERROR });
      }
    }

    const { updated, activityRow } = await prisma.$transaction(async (tx) => {
      const updated = await tx.bounty.update({
        where: { id: bountyId },
        data: {
          status,
          isApproved,
          ...(status === "DONE" && {
            assignee: paymentAssigneeId,
            completedAt: new Date(),
          }),
          ...(status !== "DONE" &&
            bounty.status === "DONE" && { completedAt: null }),
        },
        include: {
          ...ASSIGNEE_INCLUDE,
          assigneeUser: { select: USER_SELECT },
          createdByUser: {
            select: { ...USER_SELECT, role: true },
          },
          team: { select: { id: true, name: true, logo: true } },
        },
      });

      const activityRow = await logActivity(tx, {
        bountyId,
        actorId: req.user.id,
        type: "STATUS_CHANGED",
        meta: {
          from: bounty.status,
          to: status,
          ...(winnerId && { winnerId }),
        },
      });

      return { updated, activityRow };
    });

    await invalidateBounty(bountyId);
    await broadcastBountyEvent(
      "bounty_status_changed",
      updated,
      bountyId,
      req.user.id,
    );
    res.json(updated);
    // Fire-and-forget Discord notices: assignees on IN_PROGRESS, then the new bounty state
    if (status === "IN_PROGRESS" && bounty.status !== "IN_PROGRESS") {
      notifyBountyAssignees(prisma, bountyId).catch((err) =>
        console.error("Discord in-progress notify failed:", err.message),
      );
    }
    notifyBountyState(prisma, bountyId);
    emailStatusChange(bounty, updated, req.user.id);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Failed to update bounty status" });
  }
});

// ─── Submit work ──────────────────────────────────────────────────────────────
router.post("/:id/submit", authenticate, async (req, res) => {
  try {
    if (!requireOnboarded(req, res)) return;

    const { id: bountyId } = req.params;
    const { description, deliverableUrl, onBehalfOf } = req.body;

    // Only global admins may file work for someone else. The target must still
    // pass the isAssigned check inside the transaction below.
    if (onBehalfOf != null && typeof onBehalfOf !== "string") {
      return res.status(400).json({ error: "onBehalfOf must be a user id" });
    }
    if (onBehalfOf && onBehalfOf !== req.user.id && req.user.role !== "ADMIN") {
      return res
        .status(403)
        .json({ error: "Only admins can submit work on behalf of others" });
    }
    const isProxy = !!onBehalfOf && onBehalfOf !== req.user.id;
    const userId = isProxy ? onBehalfOf : req.user.id; // the submitter of record

    if (typeof description !== "string" || !description.trim()) {
      return res.status(400).json({ error: "Work description is required" });
    }
    const deliverableLinks = normalizeDeliverableLinks(deliverableUrl);
    if (!deliverableLinks.ok) {
      return res.status(400).json({ error: deliverableLinks.error });
    }
    if (deliverableUrl != null && typeof deliverableUrl !== "string") {
      return res
        .status(400)
        .json({ error: "Deliverable URL must be a string" });
    }

    // Retry serialization conflicts with a fresh eligibility snapshot. Retrying
    // only the writes would preserve a stale duplicate/status decision.
    let result;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        result = await prisma.$transaction(
          async (tx) => {
            const bounty = await tx.bounty.findUnique({
              where: { id: bountyId },
              select: {
                id: true,
                isApproved: true,
                status: true,
                assignee: true,
                workSubmissions: {
                  where: {
                    submittedBy: userId,
                    status: { in: ["pending", "approved"] },
                  },
                  select: { id: true },
                },
              },
            });

            if (!bounty) return { statusCode: 404, error: "Bounty not found" };

            const isAssigned =
              bounty.assignee === userId ||
              !!(await tx.bountyAssignee.findUnique({
                where: { bountyId_userId: { bountyId, userId } },
                select: { userId: true },
              }));
            if (!isAssigned)
              return {
                statusCode: 403,
                error: "You are not assigned to this bounty",
              };
            if (!bounty.isApproved)
              return {
                statusCode: 400,
                error: "Bounty must be approved before submitting work",
              };
            if (
              !["TO_DO", "IN_PROGRESS", "IN_REVIEW"].includes(bounty.status)
            ) {
              return {
                statusCode: 400,
                error: "Work cannot be submitted for bounties in this status",
              };
            }
            if (bounty.workSubmissions.length > 0) {
              return {
                statusCode: 400,
                error: "You have already submitted work for this bounty",
              };
            }
            // Both writes belong to the same transaction as the eligibility checks.
            const workSubmission = await tx.workSubmission.create({
              data: {
                bountyId,
                submittedBy: userId,
                filedBy: isProxy ? req.user.id : null,
                description: description.trim(),
                deliverableUrl: deliverableLinks.value,
                status: "pending",
              },
              include: {
                submitterUser: {
                  select: USER_SELECT,
                },
              },
            });
            const updatedBounty = await tx.bounty.update({
              where: { id: bountyId },
              data: { status: "IN_REVIEW" },
              include: {
                ...ASSIGNEE_INCLUDE,
                createdByUser: {
                  select: { ...USER_SELECT, role: true },
                },
                assigneeUser: {
                  select: USER_SELECT,
                },
                workSubmissions: {
                  include: {
                    submitterUser: {
                      select: USER_SELECT,
                    },
                  },
                },
              },
            });
            const activityRow = await tx.bountyActivity.create({
              data: {
                bountyId,
                actorId: req.user.id,
                type: "WORK_SUBMITTED",
                ...(isProxy && { meta: { submittedFor: userId } }),
              },

              include: { actor: { select: USER_SELECT } },
            });
            return { workSubmission, updatedBounty, activityRow };
          },
          { isolationLevel: "Serializable" },
        );
        break;
      } catch (error) {
        if (error.code !== "P2034" || attempt === 2) throw error;
      }
    }
    if (result.error) {
      return res.status(result.statusCode).json({ error: result.error });
    }
    const { workSubmission, updatedBounty, activityRow } = result;

    // A receiving client may read immediately after any event.
    await invalidateBounty(bountyId);
    await invalidateSubmissions(bountyId, userId);
    publishActivity(activityRow);
    await broadcastBountyEvent(
      "work_submitted",
      workSubmission,
      bountyId,
      req.user.id,
      await getSubmissionRecipients(bountyId, userId),
    );
    await broadcastBountyEvent(
      "bounty_updated",
      withoutSubmissionBodies(updatedBounty),
      bountyId,
      req.user.id,
    );

    res.json({
      message: "Work submitted successfully",
      workSubmission,
      bounty: updatedBounty,
    });
  } catch (error) {
    console.error("Error submitting work:", error);
    res
      .status(500)
      .json({ error: "Failed to submit work" });
  }
});

router.get("/my-submissions", authenticate, async (req, res) => {
  try {
    const cacheKey = `submissions:user:${req.user.id}`;
    const cached = await getCache(cacheKey);
    if (cached) return res.json(cached);

    const submissions = await prisma.workSubmission.findMany({
      where: { submittedBy: req.user.id },
      include: {
        bounty: {
          select: {
            id: true,
            title: true,
            bountyAmount: true,
            status: true,
            timeToComplete: true,
          },
        },
      },
      orderBy: { submittedAt: "desc" },
    });

    await setCache(cacheKey, submissions, TTL.SUBMISSIONS);
    res.json(submissions);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.status ? err.message : "Internal server error" });
  }
});

// ─── Get submissions (creator / admin / team admin / assignee) ───────────────
router.get("/:id/submissions", authenticate, async (req, res) => {
  try {
    const { id: bountyId } = req.params;
    const userId = req.user.id;

    const bounty = await prisma.bounty.findUnique({
      where: { id: bountyId },
      select: { id: true, createdBy: true, assignee: true, teamId: true },
    });
    if (!bounty) return res.status(404).json({ error: "Bounty not found" });

    const isCreatorOrAdmin = await canManageBounty(bounty, req.user);

    let isAssignee = false;
    if (!isCreatorOrAdmin) {
      isAssignee =
        bounty.assignee === userId ||
        !!(await prisma.bountyAssignee.findUnique({
          where: { bountyId_userId: { bountyId, userId } },
          select: { userId: true },
        }));
    }

    if (!isCreatorOrAdmin && !isAssignee) {
      return res
        .status(403)
        .json({ error: "You do not have permission to view submissions" });
    }

    // Only cache admin/creator view — assignee view is filtered per-user
    // so sharing a cache key would leak data or serve wrong results
    const cacheKey = isCreatorOrAdmin ? `submissions:${bountyId}` : null;

    if (cacheKey) {
      const cached = await getCache(cacheKey);
      if (cached) {
        console.log("Cache sub Hit");
        return res.json(cached);
      }
      console.log("Cache sub Miss");
    }

    const submissions = await prisma.workSubmission.findMany({
      where: {
        bountyId,
        ...(!isCreatorOrAdmin && { submittedBy: userId }),
      },
      include: {
        submitterUser: {
          select: USER_SELECT_BASIC,
        },
      },
      orderBy: { submittedAt: "desc" },
    });

    const result = submissions.map((s) => ({
      ...s,
      attachments: s.attachments ? JSON.parse(s.attachments) : [],
    }));

    if (cacheKey) {
      await setCache(cacheKey, result, TTL.SUBMISSIONS);
    }

    res.json(result);
  } catch (error) {
    console.error("Error fetching submissions:", error);
    res.status(500).json({ error: "Failed to fetch submissions" });
  }
});

router.get("/submissions/all", authenticate, isAdmin, async (req, res) => {
  try {
    const cacheKey = "submissions:all";
    const cached = await getCache(cacheKey);
    if (cached) return res.json(cached);

    const submissions = await prisma.workSubmission.findMany({
      include: {
        submitterUser: {
          select: USER_SELECT_BASIC,
        },
      },
      orderBy: { submittedAt: "desc" },
    });

    const result = submissions.map((s) => ({
      ...s,
      attachments: s.attachments ? JSON.parse(s.attachments) : [],
    }));

    await setCache(cacheKey, result, TTL.SUBMISSIONS);
    res.json(result);
  } catch (error) {
    console.error("Error fetching all submissions:", error);
    res.status(500).json({ error: "Failed to fetch submissions" });
  }
});

// ─── Review submission ────────────────────────────────────────────────────────
router.patch(
  "/submissions/:submissionId/review",
  authenticate,
  async (req, res) => {
    try {
      const { submissionId } = req.params;
      const { status, reviewNotes } = req.body;
      const userId = req.user.id;

      if (!["approved", "rejected", "needs_revision"].includes(status)) {
        return res.status(400).json({ error: "Invalid review status" });
      }

      // Reviews of different submissions share the parent bounty state. Keep
      // every decision read in the transaction and retry its complete snapshot
      // on conflict; retrying only the writes would preserve stale decisions.
      let result;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          result = await prisma.$transaction(
            async (tx) => {
              const submission = await tx.workSubmission.findUnique({
                where: { id: submissionId },
                include: {
                  bounty: {
                    select: {
                      id: true,
                      createdBy: true,
                      teamId: true,
                      status: true,
                      assignee: true,
                      isPaid: true,
                      paymentInFlight: true,
                      exportedAt: true,
                    },
                  },
                  submitterUser: { select: USER_SELECT_MINIMAL },
                },
              });
              if (!submission)
                return { statusCode: 404, error: "Submission not found" };

              if (
                !(await canAdministerBounty(submission.bounty, req.user, tx))
              ) {
                return {
                  statusCode: 403,
                  error: "You do not have permission to review this submission",
                };
              }

              if (
                submission.submittedBy === userId &&
                req.user.role !== "ADMIN"
              ) {
                return {
                  statusCode: 403,
                  error: "You can't review your own submission",
                };
              }

              let newBountyStatus = submission.bounty.status;
              let unassignSubmitter = status === "rejected";

              if (
                status === "approved" &&
                req.user.role !== "ADMIN" &&
                (await isLeaderOfBountyTeam(
                  submission.bounty,
                  submission.submittedBy,
                  tx,
                ))
              ) {
                return { statusCode: 403, error: LEADER_PAYEE_ERROR };
              }

              if (status === "approved") {
                // Approval makes the submitter the bounty's payee, so they must
                // still be on the roster. A submission from someone since
                // removed must not be approvable — that would reinstate them as
                // the paid assignee.
                const submitterAssigned =
                  submission.bounty.assignee === submission.submittedBy ||
                  !!(await tx.bountyAssignee.findUnique({
                    where: {
                      bountyId_userId: {
                        bountyId: submission.bounty.id,
                        userId: submission.submittedBy,
                      },
                    },
                    select: { userId: true },
                  }));
                if (!submitterAssigned) {
                  return {
                    statusCode: 400,
                    error:
                      "Cannot approve: the submitter is no longer assigned to this bounty",
                  };
                }
                if (submission.bounty.status !== "DONE") {
                  newBountyStatus = "DONE";
                }
              } else if (["rejected", "needs_revision"].includes(status)) {
                const approvedExists = await tx.workSubmission.findFirst({
                  where: {
                    bountyId: submission.bounty.id,
                    status: "approved",
                    id: { not: submissionId },
                  },
                  select: { id: true, submittedBy: true },
                });
                // On a DONE bounty `assignee` is the winner. Turning down a
                // leftover submission, someone else's or an older one of the
                // winner's own, must not undo the win.
                const { bounty } = submission;
                const winner = bounty.status === "DONE" ? bounty.assignee : null;
                const byWinner = winner === submission.submittedBy;
                if (!approvedExists && (!winner || byWinner)) {
                  newBountyStatus = "IN_PROGRESS";
                }
                if (byWinner && approvedExists?.submittedBy === winner) {
                  unassignSubmitter = false;
                }

                const undoesWin =
                  bounty.status === "DONE" &&
                  (newBountyStatus !== "DONE" ||
                    (byWinner && unassignSubmitter));
                if (
                  undoesWin &&
                  (bounty.isPaid || bounty.paymentInFlight || bounty.exportedAt)
                ) {
                  return {
                    statusCode: 409,
                    error:
                      "This bounty can't be reopened once payment is in progress, done, or exported",
                  };
                }
              }

              const updSub = await tx.workSubmission.update({
                where: { id: submissionId },
                data: {
                  status,
                  reviewNotes: reviewNotes?.trim() || null,
                  reviewedBy: userId,
                  reviewedAt: new Date(),
                },
                include: {
                  submitterUser: { select: USER_SELECT },
                  reviewerUser: { select: USER_SELECT },
                },
              });

              if (unassignSubmitter) {
                await tx.bountyAssignee.deleteMany({
                  where: {
                    bountyId: submission.bounty.id,
                    userId: submission.submittedBy,
                  },
                });
              }

              const updBounty = await tx.bounty.update({
                where: { id: submission.bounty.id },
                data: {
                  status: newBountyStatus,
                  ...(status === "approved" &&
                    submission.bounty.status !== "DONE" && {
                      assignee: submission.submittedBy,
                      completedAt: new Date(),
                    }),
                  ...(status !== "approved" &&
                    submission.bounty.status === "DONE" &&
                    newBountyStatus !== "DONE" && { completedAt: null }),
                  ...(unassignSubmitter &&
                    submission.bounty.assignee === submission.submittedBy && {
                      assignee: null,
                    }),
                },
                include: {
                  ...ASSIGNEE_INCLUDE,
                  createdByUser: { select: { ...USER_SELECT, role: true } },
                  assigneeUser: { select: USER_SELECT },
                  team: { select: { id: true, name: true, logo: true } },
                },
              });
              await logActivity(tx, {
                bountyId: updBounty.id,
                actorId: userId,
                type: `SUBMISSION_${status.toUpperCase()}`,
                meta: {
                  submitter:
                    updSub.submitterUser?.nickname ||
                    updSub.submitterUser?.name,
                  ...(reviewNotes?.trim() && { notes: reviewNotes.trim() }),
                },
              });
              return { updatedSubmission: updSub, updatedBounty: updBounty };
            },
            { isolationLevel: "Serializable" },
          );
          break;
        } catch (error) {
          if (error.code !== "P2034" || attempt === 2) throw error;
        }
      }
      if (result.error) {
        return res.status(result.statusCode).json({ error: result.error });
      }
      const { updatedSubmission, updatedBounty } = result;

      await invalidateSubmissions(
        updatedBounty.id,
        updatedSubmission.submittedBy,
      );
      await invalidateBounty(updatedBounty.id);
      await broadcastBountyEvent(
        "submission_reviewed",
        updatedSubmission,
        updatedBounty.id,
        req.user.id,
        await getSubmissionRecipients(
          updatedBounty.id,
          updatedSubmission.submittedBy,
        ),
      );
      await broadcastBountyEvent(
        "bounty_updated",
        withoutSubmissionBodies(updatedBounty),
        updatedBounty.id,
        req.user.id,
      );

      res.json({
        message: "Submission reviewed successfully",
        submission: updatedSubmission,
        bounty: updatedBounty,
      });

      // Approving completes the bounty and rejecting drops the author; both change the bot's view
      notifyBountyState(prisma, updatedBounty.id);

      if (updatedSubmission.submittedBy !== req.user.id) {
        const outcome = {
          approved: "approved. The bounty is now done",
          rejected: "not accepted, and you are no longer assigned",
          needs_revision: "sent back for changes",
        }[updatedSubmission.status];
        emailUsers(
          { id: updatedSubmission.submittedBy },
          {
            bountyId: updatedBounty.id,
            subject: `Submission reviewed: ${updatedBounty.title}`,
            lines: [
              `Your work on "${updatedBounty.title}" was ${outcome}.`,
              updatedSubmission.reviewNotes &&
                `Note from the reviewer: ${updatedSubmission.reviewNotes}`,
            ],
          },
        );
      }
    } catch (error) {
      console.error("Error reviewing submission:", error);
      res.status(500).json({ error: "Failed to review submission" });
    }
  },
);

// ─── Edit submission (submitter only, within 15 min of submission) ────────────
// ─── Edit submission (submitter only) ─────────────────────────────────────
// "pending" submissions: 15-min self-correction window from original submit.
// "needs_revision" submissions: editable any time (admin explicitly reopened
// it) — saving resubmits it as "pending" and restarts the 15-min window from
// that save, so it now behaves like a normal fresh submission again.
router.patch("/submissions/:submissionId", authenticate, async (req, res) => {
  const editConflict = new Error("submission-edit-conflict");
  try {
    const { submissionId } = req.params;
    const { description, deliverableUrl } = req.body;
    const userId = req.user.id;

    if (typeof description !== "string" || !description.trim()) {
      return res.status(400).json({ error: "Work description is required" });
    }
    const deliverableLinks = normalizeDeliverableLinks(deliverableUrl);
    if (!deliverableLinks.ok) {
      return res.status(400).json({ error: deliverableLinks.error });
    }
    if (deliverableUrl != null && typeof deliverableUrl !== "string") {
      return res
        .status(400)
        .json({ error: "Deliverable URL must be a string" });
    }

    const submission = await prisma.workSubmission.findUnique({
      where: { id: submissionId },
      select: {
        id: true,
        submittedBy: true,
        filedBy: true,
        submittedAt: true,
        reviewedAt: true,
        bountyId: true,
        status: true,
      },
    });
    if (!submission)
      return res.status(404).json({ error: "Submission not found" });

    const isFiler = req.user.role === "ADMIN" && submission.filedBy === userId;
    if (submission.submittedBy !== userId && !isFiler) {
      return res
        .status(403)
        .json({ error: "You can only edit submissions you filed" });
    }

    // The editor must still be assigned to the bounty (admins exempt). A
    // "needs_revision" edit resubmits the work and re-opens the bounty with the
    // submitter as the implicit payee, so a removed assignee editing their old
    // submission would otherwise climb back onto the bounty and be paid on a
    // later approval.
    if (req.user.role !== "ADMIN") {
      const [rosterRow, bountyRow] = await Promise.all([
        prisma.bountyAssignee.findUnique({
          where: {
            bountyId_userId: { bountyId: submission.bountyId, userId },
          },
          select: { userId: true },
        }),
        prisma.bounty.findUnique({
          where: { id: submission.bountyId },
          select: { assignee: true },
        }),
      ]);
      if (!rosterRow && bountyRow?.assignee !== userId) {
        return res
          .status(403)
          .json({ error: "You are no longer assigned to this bounty" });
      }
    }

    if (submission.status === "pending") {
      const EDIT_WINDOW_MS = 15 * 60 * 1000;
      const elapsed = Date.now() - new Date(submission.submittedAt).getTime();
      if (elapsed > EDIT_WINDOW_MS) {
        return res.status(400).json({ error: "Edit window has expired" });
      }
    } else if (submission.status !== "needs_revision") {
      return res
        .status(400)
        .json({ error: "Submission has already been reviewed" });
    }

    const wasRevision = submission.status === "needs_revision";

    const [updated, updatedBounty] = await prisma.$transaction(async (tx) => {
      // Recheck eligibility in the write itself: a review may have committed
      // since the initial read, even while an edit was waiting for this row.
      const edited = await tx.workSubmission.updateMany({
        where: {
          id: submissionId,
          submittedBy: submission.submittedBy,
          status: submission.status,
          submittedAt: submission.submittedAt,
          reviewedAt: submission.reviewedAt,
        },
        data: {
          description: description.trim(),
          deliverableUrl: deliverableLinks.value,
          editedAt: new Date(),
          ...(wasRevision && {
            status: "pending",
            submittedAt: new Date(),
            reviewedBy: null,
            reviewedAt: null,
            reviewNotes: null,
          }),
        },
      });
      if (edited.count !== 1) throw editConflict;
      const updSub = await tx.workSubmission.findUnique({
        where: { id: submissionId },
        include: { submitterUser: { select: USER_SELECT } },
      });

      let updBounty = null;
      if (wasRevision) {
        // Another submission's approval or a cancellation must not be undone.
        // Throwing also rolls back the submission edit and cleared review fields.
        const reopened = await tx.bounty.updateMany({
          where: {
            id: submission.bountyId,
            status: { in: ["TO_DO", "IN_PROGRESS", "IN_REVIEW"] },
          },
          data: { status: "IN_REVIEW" },
        });
        if (reopened.count !== 1) throw editConflict;
        updBounty = await tx.bounty.findUnique({
          where: { id: submission.bountyId },
          include: {
            ...ASSIGNEE_INCLUDE,
            team: { select: { id: true, name: true, logo: true } },
            createdByUser: { select: { ...USER_SELECT, role: true } },
            assigneeUser: { select: USER_SELECT },
          },
        });
      }

      return [updSub, updBounty];
    });

    await invalidateSubmissions(submission.bountyId, submission.submittedBy);
    if (wasRevision) await invalidateBounty(submission.bountyId);
    await broadcastBountyEvent(
      "submission_edited",
      updated,
      submission.bountyId,
      userId,
      await getSubmissionRecipients(
        submission.bountyId,
        submission.submittedBy,
      ),
    );
    if (updatedBounty)
      await broadcastBountyEvent(
        "bounty_updated",
        withoutSubmissionBodies(updatedBounty),
        submission.bountyId,
        userId,
      );

    res.json({
      message: "Submission updated successfully",
      workSubmission: updated,
      ...(updatedBounty && { bounty: updatedBounty }),
    });
  } catch (error) {
    if (error === editConflict) {
      return res.status(409).json({
        error:
          "Submission or bounty changed while editing. Refresh and try again.",
      });
    }
    console.error("Error editing submission:", error);
    res.status(500).json({ error: "Failed to edit submission" });
  }
});

// ─── Reject all other pending submissions once one is approved ──────────────
router.patch(
  "/submissions/:submissionId/reject-others",
  authenticate,
  async (req, res) => {
    try {
      const { submissionId } = req.params;
      const userId = req.user.id;

      const keptSubmission = await prisma.workSubmission.findUnique({
        where: { id: submissionId },
        select: {
          id: true,
          bountyId: true,
          submittedBy: true,
          status: true,
          bounty: {
            select: {
              id: true,
              createdBy: true,
              assignee: true,
              teamId: true,
            },
          },
        },
      });
      if (!keptSubmission)
        return res.status(404).json({ error: "Submission not found" });

      if (!(await canAdministerBounty(keptSubmission.bounty, req.user))) {
        return res.status(403).json({
          error:
            "You do not have permission to manage this bounty's submissions",
        });
      }

      if (keptSubmission.status !== "approved") {
        return res.status(400).json({
          error: "Can only reject other submissions once one has been approved",
        });
      }

      const othersPending = await prisma.workSubmission.findMany({
        where: {
          bountyId: keptSubmission.bountyId,
          id: { not: submissionId },
          status: "pending",
        },
        select: { id: true, submittedBy: true },
      });

      if (othersPending.length === 0) {
        return res.json({
          message: "No other pending submissions",
          rejectedCount: 0,
        });
      }

      const rejectedUserIds = [
        ...new Set(othersPending.map((s) => s.submittedBy)),
      ];

      await prisma.$transaction(async (tx) => {
        await tx.workSubmission.updateMany({
          where: { id: { in: othersPending.map((s) => s.id) } },
          data: {
            status: "rejected",
            reviewedBy: userId,
            reviewedAt: new Date(),
          },
        });

        // Unassign the rejected submitters
        await tx.bountyAssignee.deleteMany({
          where: {
            bountyId: keptSubmission.bountyId,
            userId: { in: rejectedUserIds },
          },
        });

        // Clean up the legacy single `assignee` field if it pointed to a loser
        if (rejectedUserIds.includes(keptSubmission.bounty.assignee)) {
          await tx.bounty.update({
            where: { id: keptSubmission.bountyId },
            data: { assignee: keptSubmission.submittedBy },
          });
        }
      });

      await invalidateSubmissions(keptSubmission.bountyId);
      await invalidateBounty(keptSubmission.bountyId);

      // Same REST audience as a submission body, plus the people who were
      // rejected so they learn they lost. Not every viewer of a public bounty.
      const rejectAudience = [
        ...new Set([
          ...(await getSubmissionRecipients(
            keptSubmission.bountyId,
            keptSubmission.submittedBy,
          )),
          ...rejectedUserIds,
        ]),
      ];
      await broadcastBountyEvent(
        "submissions_rejected_others",
        {
          bountyId: keptSubmission.bountyId,
          keptSubmissionId: submissionId,
          rejectedSubmissionIds: othersPending.map((s) => s.id),
          rejectedUserIds,
        },
        keptSubmission.bountyId,
        req.user.id,
        rejectAudience,
      );
      await broadcastBountyEvent(
        "bounty_assignees_updated",
        { bountyId: keptSubmission.bountyId },
        keptSubmission.bountyId,
        req.user.id,
      );

      res.json({
        message: "Other submissions rejected",
        rejectedCount: othersPending.length,
      });
    } catch (error) {
      console.error("Error rejecting other submissions:", error);
      res.status(500).json({ error: "Failed to reject other submissions" });
    }
  },
);

// ─── Fetch all users ──────────────────────────────────────────────────────────
router.get("/users", authenticate, async (req, res) => {
  const cacheKey = "users:public";
  const cached = await getCache(cacheKey);
  if (cached) return res.json(cached);
  const users = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      nickname: true,
      avatar: true,
      role: true,
      profileVisibility: true,
    },
  });
  const result = users.map((u) => ({ ...redactPublicUser(u), role: u.role }));
  await setCache(cacheKey, result, TTL.USERS);
  res.json(result);
});

// ─── Fetch all users ──────────────────────────────────────────────────────────
router.get("/users/full", authenticate, isAdmin, async (req, res) => {
  try {
    const cacheKey = "users:all";
    const cached = await getCache(cacheKey);
    if (cached) return res.json(cached);

    const users = await prisma.user.findMany({
      select: {
        id: true,
        name: true,
        nickname: true,
        email: true,
        role: true,
        z_address: true,
        UA_address: true,
        avatar: true,
        emailNotifications: true,
        pushNotifications: true,
        isRobin: true,
        canCreateTasks: true,
      },
    });
    await setCache(cacheKey, users, TTL.USERS);
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.status ? err.message : "Internal server error" });
  }
});

router.patch(
  "/users/:id/task-access",
  authenticate,
  isAdmin,
  async (req, res) => {
    try {
      const { canCreateTasks } = req.body;
      if (typeof canCreateTasks !== "boolean") {
        return res
          .status(400)
          .json({ error: "canCreateTasks must be boolean" });
      }
      const user = await prisma.user.update({
        where: { id: req.params.id },
        data: { canCreateTasks, blockedAt: canCreateTasks ? null : new Date() },
        select: { id: true, canCreateTasks: true },
      });
      await delCache("users:all");
      sendToUser(user.id, "user_task_access_changed", {
        userId: user.id,
        canCreateTasks: user.canCreateTasks,
      });
      res.json(user);
    } catch (err) {
      if (err.code === "P2025") {
        return res.status(404).json({ error: "User not found" });
      }
      console.error("Failed to update task access:", err);
      res.status(500).json({ error: "Failed to update task access" });
    }
  },
);

// ─── Switch role ──────────────────────────────────────────────────────────────
router.patch("/switch-role", authenticate, async (req, res) => {
  try {
    const { role } = req.body;
    if (!["ADMIN", "CLIENT", "HUNTER", "TEAM"].includes(role)) {
      return res.status(400).json({ error: "Invalid role" });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { id: true, isRobin: true },
    });
    if (!user) return res.status(404).json({ error: "User not found" });
    if (!user.isRobin)
      return res.status(403).json({ error: "Role switching not permitted" });

    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: { role },
      select: {
        id: true,
        name: true,
        nickname: true,
        email: true,
        role: true,
        avatar: true,
        isRobin: true,
        isManOfSteel: true,
        z_address: true,
        UA_address: true,
        tokenVersion: true,
      },
    });
    await invalidateUserDirectory();
    // The new token must carry the user's current tokenVersion; it is not
    // part of the user the client sees.
    const token = signSessionToken(updated);
    delete updated.tokenVersion;
    res.json({ user: updated, token });
  } catch (error) {
    console.error("Failed to switch role:", error);
    res.status(500).json({ error: "Failed to switch role" });
  }
});

// ─── My applications ──────────────────────────────────────────────────────────
router.get("/my-applications", authenticate, async (req, res) => {
  try {
    const cacheKey = `applications:user:${req.user.id}`;
    const cached = await getCache(cacheKey);
    if (cached) return res.json(cached);
    const applications = await prisma.bountyApplication.findMany({
      where: { applicantId: req.user.id },
      include: {
        bounty: {
          select: {
            id: true,
            title: true,
            bountyAmount: true,
            status: true,
            timeToComplete: true,
          },
        },
      },
      orderBy: { appliedAt: "desc" },
    });
    await setCache(cacheKey, applications, TTL.APPLICATIONS);
    res.json(applications);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.status ? err.message : "Internal server error" });
  }
});

// ─── All applications (Admin) ─────────────────────────────────────────────────
router.get("/all-applications", authenticate, isAdmin, async (req, res) => {
  try {
    const cacheKey = "applications:all";
    const cached = await getCache(cacheKey);
    if (cached) return res.json(cached);
    const applications = await prisma.bountyApplication.findMany({
      include: {
        bounty: {
          select: {
            id: true,
            title: true,
            bountyAmount: true,
            status: true,
            timeToComplete: true,
          },
        },
      },
      orderBy: { appliedAt: "desc" },
    });
    await setCache(cacheKey, applications, TTL.APPLICATIONS);
    res.json(applications);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.status ? err.message : "Internal server error" });
  }
});

// ─── Categories ───────────────────────────────────────────────────────────────
router.get("/categories", async (req, res) => {
  try {
    const cacheKey = "categories:all";
    const cached = await getCache(cacheKey);
    if (cached) return res.json(cached);

    const categories = await prisma.bountyCategory.findMany({
      orderBy: { name: "asc" },
    });
    await setCache(cacheKey, categories, TTL.CATEGORIES);
    res.json(categories);
  } catch (error) {
    console.error("Error fetching categories:", error);
    res.status(500).json({ error: "Failed to fetch categories" });
  }
});

router.post("/categories", authenticate, isAdmin, async (req, res) => {
  try {
    const { name } = req.body;
    if (!name?.trim())
      return res.status(400).json({ error: "Category name is required" });

    const existing = await prisma.bountyCategory.findUnique({
      where: { name: name.trim() },
    });
    if (existing)
      return res.status(400).json({ error: "Category already exists" });

    const category = await prisma.bountyCategory.create({
      data: { name: name.trim() },
    });
    await delCache("categories:all");
    sendRealtimeUpdate("category_created", category, req.user.id);
    res.status(201).json(category);
  } catch (error) {
    console.error("Error creating category:", error);
    res.status(500).json({ error: "Failed to create category" });
  }
});

router.put(
  "/categories/:categoriesId",
  authenticate,
  isAdmin,
  async (req, res) => {
    try {
      const { categoriesId } = req.params;
      const { name } = req.body;
      if (!name?.trim())
        return res.status(400).json({ error: "Category name is required" });

      const existing = await prisma.bountyCategory.findFirst({
        where: { name: name.trim(), id: { not: parseInt(categoriesId) } },
      });
      if (existing)
        return res.status(400).json({ error: "Category name already exists" });

      const category = await prisma.bountyCategory.update({
        where: { id: parseInt(categoriesId) },
        data: { name: name.trim() },
      });
      await delCache("categories:all");
      sendRealtimeUpdate("category_updated", category, req.user.id);
      res.json(category);
    } catch (error) {
      console.error("Error updating category:", error);
      res.status(500).json({ error: "Failed to update category" });
    }
  },
);

router.delete(
  "/categories/:categoriesId",
  authenticate,
  isAdmin,
  async (req, res) => {
    try {
      const id = parseInt(req.params.categoriesId);

      const category = await prisma.bountyCategory.findUnique({
        where: { id },
        include: { bounties: { select: { id: true } } },
      });
      if (!category)
        return res.status(404).json({ error: "Category not found" });
      if (category.bounties.length > 0) {
        return res.status(400).json({
          error: "Cannot delete category with existing bounties",
          bountyCount: category.bounties.length,
        });
      }

      await prisma.bountyCategory.delete({ where: { id } });
      await delCache("categories:all");
      sendRealtimeUpdate("category_deleted", { id }, req.user.id);
      res.json({ message: "Category deleted successfully" });
    } catch (error) {
      console.error("Error deleting category:", error);
      res.status(500).json({ error: "Failed to delete category" });
    }
  },
);

// ─── Applications for a bounty (admin / creator / team admin) ────────────────
router.get("/:bountyId/applications", authenticate, async (req, res) => {
  try {
    const { bountyId } = req.params;
    const bounty = await prisma.bounty.findUnique({
      where: { id: bountyId },
      select: { id: true, createdBy: true, teamId: true },
    });
    if (!bounty) return res.status(404).json({ error: "Bounty not found" });
    if (!(await canManageBounty(bounty, req.user))) {
      return res.status(403).json({ error: "Access denied" });
    }

    const cacheKey = `applications:bounty:${bountyId}`;

    const cached = await getCache(cacheKey);

    if (cached) {
      console.log("App Hit");
      return res.json(cached);
    }

    const applications = await prisma.bountyApplication.findMany({
      where: { bountyId },
      include: {
        applicantUser: {
          select: USER_SELECT_BASIC,
        },
      },
      orderBy: { appliedAt: "desc" },
    });

    await setCache(cacheKey, applications, TTL.APPLICATIONS);
    res.json(applications);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.status ? err.message : "Internal server error" });
  }
});

// ─── Update application status (Admin) ───────────────────────────────────────
router.put("/applications/:applicationId", authenticate, async (req, res) => {
  try {
    const { applicationId } = req.params;
    const { status } = req.body;

    if (!["accepted", "rejected"].includes(status)) {
      return res
        .status(400)
        .json({ error: "status must be 'accepted' or 'rejected'" });
    }

    const application = await prisma.bountyApplication.findUnique({
      where: { id: applicationId },
      select: {
        id: true,
        bountyId: true,
        applicantId: true,
        bounty: {
          select: {
            title: true,
            createdBy: true,
            teamId: true,
            status: true,
            isPaid: true,
            paymentInFlight: true,
            exportedAt: true,
          },
        },
      },
    });

    if (!application) {
      return res.status(404).json({ error: "Application not found" });
    }

    // Accepting/rejecting mutates the bounty (assignee, status) — this is
    // administration, not ownership. Only global admins and the bounty's
    // team OWNER/ADMIN may do it, even if the caller created the bounty.
    if (!(await canAdministerBounty(application.bounty, req.user))) {
      return res.status(403).json({
        error: "You do not have permission to manage this application",
      });
    }

    if (
      status === "accepted" &&
      (await isLeaderOfBountyTeam(application.bounty, application.applicantId))
    ) {
      return res.status(400).json({
        error: "Team leaders can't be assigned to their own team's bounties",
      });
    }

    if (
      status === "accepted" &&
      (!["TO_DO", "IN_PROGRESS"].includes(application.bounty.status) ||
        application.bounty.isPaid ||
        application.bounty.paymentInFlight ||
        application.bounty.exportedAt)
    ) {
      return res
        .status(409)
        .json({ error: "This bounty can no longer take new assignees" });
    }

    const [result, updatedBounty, activityRow] = await prisma.$transaction(
      async (tx) => {
        const updated = await tx.bountyApplication.update({
          where: {
            id: applicationId,
          },
          data: {
            status,
            reviewedAt: new Date(),
            reviewedBy: req.user.id,
          },
          include: {
            applicantUser: {
              select: USER_SELECT_MINIMAL,
            },
          },
        });

        let activityRow = null;
        if (["accepted", "rejected"].includes(status)) {
          activityRow = await logActivity(tx, {
            bountyId: application.bountyId,
            actorId: req.user.id,
            type: `APPLICATION_${status.toUpperCase()}`,
            meta: {
              applicant:
                updated.applicantUser?.nickname || updated.applicantUser?.name,
            },
          });
        }

        let freshBounty = null;

        if (status === "accepted") {
          await tx.bountyAssignee.upsert({
            where: {
              bountyId_userId: {
                bountyId: application.bountyId,
                userId: application.applicantId,
              },
            },
            update: {},
            create: {
              bountyId: application.bountyId,
              userId: application.applicantId,
            },
          });

          await tx.bounty.update({
            where: {
              id: application.bountyId,
            },
            data: {
              status: "IN_PROGRESS",
              isApproved: true,
            },
          });

          // Read the bounty inside the same transaction so the returned
          // assignees list includes the newly accepted applicant.
          freshBounty = await tx.bounty.findUnique({
            where: {
              id: application.bountyId,
            },
            include: {
              ...ASSIGNEE_INCLUDE,
              assigneeUser: {
                select: USER_SELECT_FULL,
              },
              createdByUser: {
                select: USER_SELECT_WITH_ROLE,
              },
              team: {
                select: {
                  id: true,
                  name: true,
                  logo: true,
                },
              },
            },
          });
        }

        return [updated, freshBounty, activityRow];
      },
    );

    publishActivity(activityRow);
    // Invalidate affected caches after the transaction commits.
    await invalidateApplications(application.applicantId, application.bountyId);

    await invalidateBounty(application.bountyId);

    // Notify clients about the application change.
    const recipients = new Set(
      await getApplicationRecipients(application.bounty),
    );
    recipients.add(application.applicantId);
    await broadcastBountyEvent(
      "application_updated",
      result,
      application.bountyId,
      req.user.id,
      [...recipients],
    );

    // When accepted, also notify clients that the bounty itself changed.
    if (updatedBounty) {
      await broadcastBountyEvent(
        "bounty_updated",
        updatedBounty,
        application.bountyId,
        req.user.id,
      );
    }

    res.json(result);

    // Fire-and-forget email notification.
    if (
      status === "accepted" &&
      result.applicantUser?.email &&
      (await idsWithEmailOn([result.applicantUser.id])).size
    ) {
      const recipient = result.applicantUser;
      const bountyTitle = application.bounty?.title ?? "a bounty";

      sendMailIfEnabled({
        to: recipient.email,
        subject: `You've been assigned: ${bountyTitle}`,
        text: `Hi ${recipient.nickname || recipient.name},

Your application was accepted and you've been assigned to "${bountyTitle}". You can start working on it now.`,

        html: `
          <h2>You've been assigned a bounty</h2>
          <p>Hi ${escapeHtml(recipient.nickname || recipient.name)},</p>
          <p>Your application was accepted and you've been assigned to:</p>
          <p><strong>${escapeHtml(bountyTitle)}</strong></p>
          <p>You can start working on it now.</p>
        `,
      }).catch((mailErr) => {
        console.error("Assignment notification email failed:", mailErr);
      });
    }

    // Fire-and-forget Discord notification — mirrors the /:id/assignees path
    if (status === "accepted") {
      notifyAssignment({
        discordUsername: result.applicantUser?.discordUsername,
        bountyId: application.bountyId,
        bountyTitle: application.bounty?.title ?? "a bounty",
      });
    }
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: err.status ? err.message : "Internal server error",
    });
  }
});

// ─── Withdraw application (applicant only) ────────────────────────────────────
router.delete(
  "/applications/:applicationId",
  authenticate,
  async (req, res) => {
    try {
      const { applicationId } = req.params;

      const application = await prisma.bountyApplication.findUnique({
        where: { id: applicationId },
        select: { id: true, applicantId: true, status: true, bountyId: true },
      });
      if (!application)
        return res.status(404).json({ error: "Application not found" });
      if (application.applicantId !== req.user.id)
        return res.status(403).json({ error: "Access denied" });
      if (application.status !== "pending")
        return res
          .status(400)
          .json({ error: "Cannot withdraw a reviewed application" });

      const deleted = await prisma.bountyApplication.deleteMany({
        where: {
          id: applicationId,
          applicantId: req.user.id,
          status: "pending",
        },
      });
      if (deleted.count === 0) {
        const current = await prisma.bountyApplication.findUnique({
          where: { id: applicationId },
          select: { id: true },
        });
        if (!current)
          return res.status(404).json({ error: "Application not found" });
        return res
          .status(400)
          .json({ error: "Cannot withdraw a reviewed application" });
      }
      await invalidateApplications(
        application.applicantId,
        application.bountyId,
      );
      await invalidateBounty(application.bountyId);
      await broadcastBountyEvent(
        "application_deleted",
        { id: applicationId, bountyId: application.bountyId },
        application.bountyId,
        req.user.id,
      );
      res.json({ message: "Application withdrawn successfully" });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: err.status ? err.message : "Internal server error" });
    }
  },
);

// ─── Apply to bounty ──────────────────────────────────────────────────────────
router.post("/apply", authenticate, async (req, res) => {
  try {
    if (!requireOnboarded(req, res)) return;

    const { bountyId, message } = req.body;
    const applicantId = req.user.id;

    const bounty = await prisma.bounty.findUnique({
      where: { id: bountyId },
      select: {
        id: true,
        assignee: true,
        createdBy: true,
        isPrivate: true,
        teamId: true,
      },
    });
    if (!bounty) return res.status(404).json({ error: "Bounty not found" });
    if (!(await canViewPrivateBounty(bounty, req.user))) {
      return res.status(404).json({ error: "Bounty not found" });
    }
    if (bounty.assignee)
      return res.status(400).json({ error: "Bounty already assigned" });
    if (bounty.createdBy === applicantId)
      return res.status(400).json({ error: "Cannot apply to your own bounty" });
    if (await isLeaderOfBountyTeam(bounty, applicantId)) {
      return res.status(403).json({
        error: "Team leaders can't apply to their own team's bounties",
      });
    }

    const existing = await prisma.bountyApplication.findUnique({
      where: { bountyId_applicantId: { bountyId, applicantId } },
      select: { id: true },
    });
    if (existing)
      return res
        .status(400)
        .json({ error: "You have already applied to this bounty" });

    if (!message || !message.trim())
      return res.status(400).json({ error: "Message is required" });

    const application = await prisma.bountyApplication.create({
      data: { bountyId, applicantId, message: message.trim() },
      include: {
        bounty: { select: { id: true, title: true, bountyAmount: true } },
        applicantUser: { select: USER_SELECT_MINIMAL },
      },
    });
    await invalidateApplications(applicantId);
    await invalidateBounty(application.bountyId);

    await broadcastBountyEvent(
      "application_created",
      application,
      bountyId,
      applicantId,
      await getApplicationRecipients(bounty),
    );
    res.status(201).json(application);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.status ? err.message : "Internal server error" });
  }
});

const EXPORT_DATE_FIELDS = [
  "dateCreated",
  "paidAt",
  "completedAt",
  "timeToComplete",
  "updatedAt",
  "exportedAt",
];

const EXPORT_STATUSES = [
  "TO_DO",
  "IN_PROGRESS",
  "IN_REVIEW",
  "DONE",
  "CANCELLED",
];
const EXPORT_CHAINS = ["MAIN", "TEST"];
const EXPORT_DIFFICULTIES = ["EASY", "MEDIUM", "HARD"];
const validDate = (v) => !v || !Number.isNaN(new Date(v).getTime());

router.get("/export-all", authenticate, isAdmin, async (req, res) => {
  try {
    const q = req.query;
    if (
      (q.status && !EXPORT_STATUSES.includes(q.status)) ||
      (q.chain && q.chain !== "ALL" && !EXPORT_CHAINS.includes(q.chain)) ||
      (q.difficulty && !EXPORT_DIFFICULTIES.includes(q.difficulty)) ||
      !validDate(q.from) ||
      !validDate(q.to)
    ) {
      return res.status(400).json({ error: "Invalid filter value" });
    }
    const bool = (v) =>
      v === "true" ? true : v === "false" ? false : undefined;

    const dateField = EXPORT_DATE_FIELDS.includes(q.dateField)
      ? q.dateField
      : "dateCreated";

    const range =
      q.from || q.to
        ? {
            [dateField]: {
              ...(q.from && { gte: new Date(q.from) }),
              ...(q.to && { lte: new Date(`${q.to}T23:59:59.999Z`) }),
            },
          }
        : {};

    const where = {
      ...(q.status && { status: q.status }),
      ...(q.chain && q.chain !== "ALL" && { chain: q.chain }),
      ...(q.difficulty && { difficulty: q.difficulty }),
      ...(q.teamId && { teamId: q.teamId === "none" ? null : q.teamId }),
      ...(q.categoryId && { categoryId: q.categoryId }),
      ...(q.createdBy && { createdBy: q.createdBy }),
      ...(q.assignee && { assignee: q.assignee }),
      ...(bool(q.isPaid) !== undefined && { isPaid: bool(q.isPaid) }),
      ...(bool(q.isApproved) !== undefined && {
        isApproved: bool(q.isApproved),
      }),
      ...(bool(q.isPrivate) !== undefined && { isPrivate: bool(q.isPrivate) }),
      ...(bool(q.exported) !== undefined && {
        exportedAt: bool(q.exported) ? { not: null } : null,
      }),
      ...range,
    };

    const data = await prisma.bounty.findMany({
      where,
      orderBy: { dateCreated: "desc" },
      include: {
        assigneeUser: {
          select: USER_SELECT_EXPORT,
        },
        createdByUser: { select: { id: true, name: true, email: true } },
        category: { select: { name: true } },
        team: { select: { id: true, name: true } },
        assignees: {
          select: { userId: true, user: { select: USER_SELECT_EXPORT } },
        },
        _count: {
          select: {
            applications: true,
            workSubmissions: true,
            transactions: true,
          },
        },
      },
    });

    res.json({ data, total: data.length });
  } catch (err) {
    console.error("export-all failed:", err);
    res.status(500).json({ error: "Failed to export bounties" });
  }
});

// ─── Export payments (Admin) ──────────────────────────────────────────────────
router.get("/export-payments", authenticate, isAdmin, async (req, res) => {
  try {
    const { from, to } = req.query;
    const dateFilter = {};
    if (from) dateFilter.gte = new Date(from);
    if (to) dateFilter.lte = new Date(new Date(to).setHours(23, 59, 59, 999));

    const bounties = await prisma.bounty.findMany({
      where: { isPaid: true, ...(from || to ? { paidAt: dateFilter } : {}) },
      include: {
        team: { select: { id: true, name: true } },
        assigneeUser: {
          select: USER_SELECT_EXPORT,
        },
        assignees: {
          include: {
            user: {
              select: USER_SELECT_EXPORT,
            },
          },
        },
      },
      orderBy: { paidAt: "desc" },
    });

    res.json({ success: true, data: bounties });
  } catch (error) {
    console.error("Error fetching export data:", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to fetch export data" });
  }
});

router.get("/export-completed", authenticate, isAdmin, async (req, res) => {
  try {
    const bounties = await prisma.bounty.findMany({
      // Already exported bounties stay unpaid in the app, so without this the
      // list keeps growing with rows the modal throws away.
      where: { ...ADMIN_EXPORTABLE_BOUNTY, exportedAt: null },
      // Only what the modal and its CSV read.
      select: {
        id: true,
        title: true,
        bountyAmount: true,
        dateCreated: true,
        completedAt: true,
        chain: true,
        exportedAt: true,
        teamId: true,
        // The modal's Type badge and the CSV's "Team" column read team.name
        // and print "Platform" when it is missing.
        team: { select: { id: true, name: true } },
        assigneeUser: {
          select: USER_SELECT_EXPORT,
        },
        assignees: {
          select: {
            user: {
              select: USER_SELECT_EXPORT,
            },
          },
        },
      },
      orderBy: { completedAt: "desc" },
    });
    res.json({ success: true, data: bounties });
  } catch (error) {
    console.error("Error fetching completed bounties:", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to fetch completed bounties" });
  }
});

// ─── My bounties (creator or assignee — full list, no pagination) ────────────
router.get("/mine", authenticate, async (req, res) => {
  try {
    const userId = req.user.id;
    const userRole = req.user.role;

    const where =
      userRole === "ADMIN"
        ? {}
        : {
            OR: [
              { createdBy: userId },
              { assignee: userId },
              { assignees: { some: { userId } } },
            ],
          };

    const bounties = await prisma.bounty.findMany({
      where,
      orderBy: { dateCreated: "desc" },
      include: {
        assignees: {
          include: { user: { select: USER_SELECT } },
        },
        assigneeUser: {
          select: USER_SELECT_FULL,
        },
        createdByUser: {
          select: USER_SELECT_WITH_ROLE,
        },
      },
    });

    res.json({ data: bounties, total: bounties.length });
  } catch (error) {
    console.error("Error fetching my bounties:", error);
    res.status(500).json({ error: "Failed to fetch your bounties" });
  }
});

// ─── My bounty-creation quota ────────────────────────────────────────────────
router.get("/mine/quota", authenticate, async (req, res) => {
  try {
    // For a team account this is about what it posts for itself.
    const suggests = postsSuggestion(req.user.role, null);
    if (!hasWeeklyQuota(req.user.role) && !suggests) {
      return res.json({
        limit: null,
        used: 0,
        remaining: null,
        resetsAt: null,
      });
    }
    const quota = await getWeeklyBountyQuota(
      req.user.id,
      undefined,
      undefined,
      req.user.role,
    );
    if (suggests) {
      const elig = await hasCompletedEnoughToPost(req.user.id);
      return res.json({
        ...quota,
        postEligibility: {
          allowed: elig.allowed,
          completed: elig.completed,
          required: elig.required,
          mode: elig.mode,
        },
      });
    }
    res.json(quota);
  } catch (error) {
    console.error("Error fetching bounty quota:", error);
    res.status(500).json({ error: "Failed to fetch quota" });
  }
});

// ─── Stats totals (Admin) ──────────────────────────────────────────────────────
router.get("/stats/totals", authenticate, isAdmin, async (req, res) => {
  try {
    const cacheKey = "stats:totals";

    const cached = await getCache(cacheKey);
    if (cached) return res.json(cached);

    const [totalAmountResult, countResult, unpaidDoneCount, totalHunters] =
      await Promise.all([
        prisma.bounty.aggregate({
          where: { chain: "MAIN" },
          _sum: { bountyAmount: true },
          _count: { id: true },
        }),
        prisma.bounty.groupBy({
          by: ["status"],
          where: { chain: "MAIN" },
          _count: { id: true },
        }),
        // DONE, not yet paid, AND not already exported — an exported bounty
        // is already in someone's payout queue outside the app, so it
        // shouldn't keep counting as "due" until isPaid catches up.
        prisma.bounty.count({
          where: {
            chain: "MAIN",
            status: "DONE",
            isPaid: false,
            exportedAt: null,
            ...ADMIN_PAYOUT_SCOPE,
          },
        }),
        prisma.user.count({
          where: {
            role: "HUNTER",
            UA_address: { not: null },
            NOT: { UA_address: "" },
          },
        }),
      ]);

    const statusCounts = countResult.reduce((acc, row) => {
      acc[row.status] = row._count.id;
      return acc;
    }, {});

    const result = {
      totalBountyAmount: totalAmountResult._sum.bountyAmount ?? 0,
      totalBountyCount: totalAmountResult._count.id,
      statusCounts,
      unpaidDoneCount,
      totalHunters,
    };

    // Cache for 60 s — short TTL so it reflects recent changes quickly
    await setCache(cacheKey, result, 60);

    res.json(result);
  } catch (error) {
    console.error("Error fetching stats:", error);
    res.status(500).json({ error: "Failed to fetch stats" });
  }
});

// ─── Mark completed bounties as exported (Admin) ─────────────────────────────
// First-exported-wins: only stamps rows that haven't been exported before, so
// a later re-export never overwrites the original exportedAt/exportedBy.
// Only rows the export list offers (EXPORTABLE_BOUNTY) are stamped.
router.patch(
  "/export-completed/mark-exported",
  authenticate,
  isAdmin,
  async (req, res) => {
    try {
      const { bountyIds } = req.body;
      if (!Array.isArray(bountyIds) || bountyIds.length === 0) {
        return res
          .status(400)
          .json({ error: "bountyIds must be a non-empty array" });
      }

      const exportedAt = new Date();
      const result = await prisma.bounty.updateMany({
        where: {
          ...ADMIN_EXPORTABLE_BOUNTY,
          id: { in: bountyIds },
          exportedAt: null,
        },
        data: { exportedAt, exportedBy: req.user.id },
      });

      // Re-read what this request actually stamped. A concurrent in-app
      // payment (or a second export) can drop rows between the list and
      // this update; the CSV must only contain the ones we accepted.
      const stamped = await prisma.bounty.findMany({
        where: {
          id: { in: bountyIds },
          exportedAt,
          exportedBy: req.user.id,
        },
        select: { id: true },
      });
      const acceptedIds = stamped.map((b) => b.id);

      // exportedAt now feeds unpaidDoneCount in /stats/totals, so that cache
      // is stale the moment this commits — not just the versioned bounty
      // list/detail caches.
      await Promise.all([bumpVersion("bounties"), delCache("stats:totals")]);

      await notifyAdmins(
        "bounties_exported",
        { bountyIds: acceptedIds, exportedAt },
        req.user.id,
      );

      res.json({
        message: "Marked as exported",
        newlyMarked: result.count,
        exportedAt,
        acceptedIds,
      });
    } catch (error) {
      console.error("Error marking bounties exported:", error);
      res.status(500).json({ error: "Failed to mark bounties exported" });
    }
  },
);

// ─── Activity log for a bounty (creator / admin / team admin) ────────────────
router.get("/:id/activity", authenticate, async (req, res) => {
  try {
    const bounty = await prisma.bounty.findUnique({
      where: { id: req.params.id },
      select: { id: true, createdBy: true, teamId: true },
    });
    if (!bounty) return res.status(404).json({ error: "Bounty not found" });
    if (!(await canManageBounty(bounty, req.user))) {
      return res.status(403).json({ error: "Access denied" });
    }

    const activity = await prisma.bountyActivity.findMany({
      where: { bountyId: bounty.id },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { actor: { select: USER_SELECT } },
    });
    res.json(activity);
  } catch (err) {
    console.error("Error fetching bounty activity:", err);
    res.status(500).json({ error: "Failed to fetch activity" });
  }
});

// ─── Get single bounty ────────────────────────────────────────────────────
router.get("/:id", optionalAuthenticate, async (req, res) => {
  try {
    const bountyId = req.params.id;
    const isAuthed = Boolean(req.user);
    const userId = req.user?.id ?? "anon";
    const isAdmin = req.user?.role === "ADMIN";
    const [version, privacyVersion] = await Promise.all([
      getVersion("bounties"),
      getVersion("privacy"),
    ]);

    // Scoped per-viewer, not just per-auth-state — matches the GET / pattern
    // and prevents one user's cached view of a private bounty leaking to another.
    const cacheKey = `bounty:v${version}:p${privacyVersion}:${isAdmin ? "admin" : userId}:${bountyId}`;

    const cached = await getCache(cacheKey);
    if (cached) return res.json(cached);

    const { user: userSelect, createdByUser: createdByUserSelect } =
      bountyUserSelects({ isAuthed, isAdmin });

    const publicUserSelect = { ...userSelect, profileVisibility: true };
    // role only feeds isSuggestedTask below; redactUser strips it.
    const publicCreatedBySelect = {
      ...createdByUserSelect,
      role: true,
      profileVisibility: true,
    };

    const bounty = await prisma.bounty.findUnique({
      where: { id: bountyId },
      include: {
        assigneeUser: { select: publicUserSelect },
        assignees: { include: { user: { select: publicUserSelect } } },
        createdByUser: { select: publicCreatedBySelect },
        team: { select: { id: true, name: true, logo: true } },
      },
    });

    if (!bounty) return res.status(404).json({ error: "Bounty not found" });
    // Same rule as OPEN_SUGGESTION_WHERE; a private row with a team belongs to
    // a private team, so only teamless suggestions qualify here.
    const isOpenSuggestion =
      bounty.status === "TO_DO" && !bounty.teamId && isSuggestedTask(bounty);
    if (
      !isOpenSuggestion &&
      !(await canViewPrivateBounty(bounty, req.user))
    ) {
      return res.status(404).json({ error: "Bounty not found" });
    }
    const hidesReviewReason =
      bounty.suggestionReviewStatus === "PENDING" &&
      !(req.user && (await canManageBounty(bounty, req.user)));

    const redactUser = (u) => redactPublicUser(u, { forceFull: isAdmin });
    const redacted = {
      ...(hidesReviewReason ? hidePendingReviewReason(bounty) : bounty),
      isSuggestedTask: isSuggestedTask(bounty),
      assigneeUser: redactUser(bounty.assigneeUser),
      createdByUser: redactUser(bounty.createdByUser),
      assignees: Array.isArray(bounty.assignees)
        ? bounty.assignees.map((a) => ({ ...a, user: redactUser(a.user) }))
        : bounty.assignees,
    };

    await setCache(cacheKey, redacted, TTL.BOUNTY_SINGLE);
    res.json(redacted);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Failed to fetch bounty" });
  }
});

// ─── Edit bounty (Admin) ──────────────────────────────────────────────────────
router.put("/:id", authenticate, async (req, res) => {
  try {
    const existing = await prisma.bounty.findUnique({
      where: { id: req.params.id },
      select: {
        createdBy: true,
        teamId: true,
        chain: true,
        status: true,
        isPaid: true,
        paymentAuthorized: true,
        paymentInFlight: true,
        exportedAt: true,
        dateCreated: true,
        title: true,
        description: true,
        bountyAmount: true,
        timeToComplete: true,
        isApproved: true,
      },
    });
    if (!existing) return res.status(404).json({ error: "Bounty not found" });

    if (!(await canManageBounty(existing, req.user))) {
      return res
        .status(403)
        .json({ error: "You do not have permission to edit this bounty" });
    }

    // Validate the incoming fields (title/description/amount/deadline). This
    // validator was imported but never called, so bountyAmount reached the DB
    // unchecked.
    const bodyValidation = validateBountyUpdate(req.body);
    if (!bodyValidation.valid) {
      return res.status(400).json({ error: bodyValidation.error });
    }

    const chainChanged =
      req.body.chain !== undefined && req.body.chain !== existing.chain;

    if (chainChanged) {
      const chainError = validateBountyChain(req.body.chain);
      if (chainError) {
        return res
          .status(req.body.chain === "TEST" ? 403 : 400)
          .json({ error: chainError });
      }
    }

    // `assignee` and `bountyAmount` decide WHO is paid and HOW MUCH, and the
    // payout batch reads them live at send time. A plain bounty creator must
    // not be able to change them — only a global/team admin — and they must be
    // frozen once a payout is authorised, in flight, or done. Without this a
    // creator could repoint an approved payout to themselves or inflate the
    // amount before the batch runs.
    // The edit forms re-send the current reward with every save, so an
    // unchanged amount is not a payout edit.
    const editsPayoutFields =
      req.body.assignee !== undefined ||
      chainChanged ||
      (req.body.bountyAmount !== undefined &&
        Number(req.body.bountyAmount) !== Number(existing.bountyAmount));

    if (editsPayoutFields) {
      if (!(await canAdministerBounty(existing, req.user))) {
        return res.status(403).json({
          error: "Only admins can change the assignee or reward amount",
        });
      }
      if (
        existing.isPaid ||
        existing.paymentInFlight ||
        existing.paymentAuthorized ||
        existing.exportedAt
      ) {
        return res.status(409).json({
          error:
            "Assignee and reward cannot be changed once payment is authorised, in progress, or exported",
        });
      }
    }

    if (req.body.assignee && existing.teamId) {
      const leader = await prisma.teamMember.findUnique({
        where: {
          teamId_userId: {
            teamId: existing.teamId,
            userId: req.body.assignee,
          },
        },
      });
      if (leader) {
        return res.status(400).json({
          error: "Team leaders can't be assigned to their own team's bounties",
        });
      }
    }

    // Only global admins may reassign a bounty's approval/status via this route
    // Suggestions: creator only, within 15 min of creation, no team-admin bypass.
    // Global admins and team OWNER/ADMIN are exempt.
    if (postsSuggestion(req.user.role, existing.teamId)) {
      if (existing.createdBy !== req.user.id) {
        return res
          .status(403)
          .json({ error: "Only the bounty creator can edit this bounty" });
      }
      const elapsed = Date.now() - new Date(existing.dateCreated).getTime();
      if (elapsed > HUNTER_EDIT_WINDOW_MS) {
        return res.status(400).json({ error: "Edit window has expired" });
      }
    }

    // Only global admins may change a bounty's approval/status via this route
    if (req.body.isApproved !== undefined && req.user.role !== "ADMIN") {
      return res
        .status(403)
        .json({ error: "Only admins can change approval status" });
    }

    if (
      Object.prototype.hasOwnProperty.call(req.body, "teamId") &&
      req.user.role !== "ADMIN"
    ) {
      // Non-admins can't move a bounty to a different team via edit, including clearing it
      return res.status(403).json({ error: "Cannot reassign team" });
    }

    const validation = validateBountyUpdate(req.body);
    if (!validation.valid)
      return res.status(400).json({ error: validation.error });
    const categoryValidation = await validateCategory(
      prisma,
      req.body.categoryId,
    );
    if (!categoryValidation.valid) {
      return res.status(400).json({ error: categoryValidation.error });
    }

    const { notifyUsers = false } = req.body;

    let resolvedIsPrivate;
    if (req.body.teamId !== undefined) {
      if (req.body.teamId) {
        const newTeam = await prisma.team.findUnique({
          where: { id: req.body.teamId },
          select: { isPrivate: true, isVerified: true, name: true },
        });
        if (!newTeam) {
          return res.status(404).json({ error: "Team not found" });
        }
        if (!newTeam.isVerified) {
          return res.status(403).json({
            error: `${newTeam.name} must be verified by ${REQUIRED_TEAM_VERIFICATIONS} admins before bounties can be assigned to it`,
          });
        }
        resolvedIsPrivate = newTeam.isPrivate;
      } else {
        // Unassigning from a team — no team means it can't be private
        resolvedIsPrivate = false;
      }
    }

    // Includes the status flip hidden inside isApproved
    const nextStatus =
      req.body.isApproved !== undefined
        ? req.body.isApproved
          ? "IN_PROGRESS"
          : "CANCELLED"
        : existing.status;

    // Validate/normalize numeric + date inputs before touching the DB
    let bountyAmount;
    if (req.body.bountyAmount !== undefined) {
      bountyAmount = parseFloat(req.body.bountyAmount);
      if (!Number.isFinite(bountyAmount) || bountyAmount < 0) {
        return res.status(400).json({ error: "Invalid bountyAmount" });
      }
    }

    let timeToComplete;
    if (req.body.timeToComplete) {
      timeToComplete = new Date(req.body.timeToComplete);
      if (Number.isNaN(timeToComplete.getTime())) {
        return res.status(400).json({ error: "Invalid timeToComplete" });
      }
    }

    if (
      req.body.targetRepo !== undefined &&
      req.body.targetRepo !== null &&
      req.body.targetRepo !== "" &&
      resolveTargetRepo(req.body.targetRepo) === undefined
    ) {
      return res.status(400).json({ error: "Invalid targetRepo" });
    }
    if (req.body.targetRepo === "") req.body.targetRepo = null;

    const updated = await prisma.bounty.update({
      where: { id: req.params.id },
      data: {
        ...(req.body.title && { title: req.body.title }),
        ...(req.body.description && { description: req.body.description }),
        ...(req.body.bountyAmount !== undefined && {
          bountyAmount: Number(req.body.bountyAmount),
        }),
        ...(req.body.timeToComplete && {
          timeToComplete: new Date(req.body.timeToComplete),
        }),
        ...(req.body.difficulty !== undefined && {
          difficulty: req.body.difficulty,
        }),
        ...(req.body.assignee !== undefined && { assignee: req.body.assignee }),
        ...(req.body.assignee !== undefined && {
          assignees: {
            deleteMany: {},
            ...(req.body.assignee && {
              create: { userId: req.body.assignee },
            }),
          },
        }),
        ...(chainChanged && { chain: req.body.chain }),
        ...(req.body.isApproved !== undefined && {
          isApproved: req.body.isApproved,
          status: nextStatus,
        }),
        ...(req.body.teamId !== undefined && {
          teamId: req.body.teamId || null,
          isPrivate: resolvedIsPrivate,
        }),
        ...(req.body.targetRepo !== undefined && {
          targetRepo: req.body.targetRepo,
        }),
      },
      include: {
        assignees: {
          include: { user: { select: USER_SELECT_FULL } },
        },
        assigneeUser: { select: USER_SELECT_FULL },
        createdByUser: { select: USER_SELECT_WITH_ROLE },
        team: { select: { id: true, name: true, logo: true } },
      },
    });

    await broadcastBountyEvent(
      "bounty_updated",
      updated,
      req.params.id,
      req.user.id,
    );

    {
      const approvalChanged =
        req.body.isApproved !== undefined &&
        req.body.isApproved !== existing.isApproved;
      const edited = [
        "title",
        "description",
        "bountyAmount",
        "timeToComplete",
        "difficulty",
        "chain",
        "teamId",
      ].filter((k) =>
        k === "chain" ? chainChanged : req.body[k] !== undefined,
      );
      const entries = [];
      if (approvalChanged)
        entries.push({ type: req.body.isApproved ? "APPROVED" : "UNAPPROVED" });
      if (edited.length)
        entries.push({ type: "EDITED", meta: { fields: edited } });
      Promise.all(
        entries.map((e) =>
          logActivity(null, {
            bountyId: req.params.id,
            actorId: req.user.id,
            ...e,
          }),
        ),
      ).catch(console.error);
    }

    await invalidateBounty(req.params.id);
    res.json(updated);

    // isApproved can flip the status (see nextStatus), so send the same notices as /:id/status
    if (nextStatus === "IN_PROGRESS" && existing.status !== "IN_PROGRESS") {
      notifyBountyAssignees(prisma, req.params.id).catch((err) =>
        console.error("Discord in-progress notify failed:", err.message),
      );
    }
    notifyBountyState(prisma, req.params.id);
    // Always sent; notifyUsers (the edit form's checkbox) covers other edits.
    emailStatusChange(existing, updated, req.user.id);

    if (notifyUsers === true) {
      const changes = [];

      if (req.body.title && req.body.title !== existing.title) {
        changes.push(`Title updated to "${updated.title}"`);
      }
      if (
        req.body.description &&
        req.body.description !== existing.description
      ) {
        changes.push(`Description updated`);
      }
      if (
        bountyAmount !== undefined &&
        bountyAmount !== existing.bountyAmount
      ) {
        changes.push(`Reward updated to ${updated.bountyAmount} ZEC`);
      }
      if (
        timeToComplete &&
        timeToComplete.getTime() !== new Date(existing.timeToComplete).getTime()
      ) {
        changes.push(
          `Deadline updated to ${new Date(updated.timeToComplete).toLocaleDateString()}`,
        );
      }

      if (changes.length > 0) {
        const emailOn = await idsWithEmailOn(
          updated.assignees.map((a) => a.userId),
        );
        const recipients = updated.assignees
          .map((a) => a.user)
          .filter((u) => u?.email && emailOn.has(u.id));

        if (recipients.length > 0) {
          Promise.all(
            recipients.map((u) =>
              sendMailIfEnabled({
                to: u.email,
                subject: `Bounty update: ${updated.title}`,
                text: `Hi ${u.nickname || u.name},\n\n"${updated.title}" was updated:\n\n${changes.map((c) => `- ${c}`).join("\n")}`,
                html: `
                  <h2>Bounty update</h2>
                <p>Hi ${escapeHtml(u.nickname || u.name)},</p>
                <p><strong>${escapeHtml(updated.title)}</strong> was updated:</p>
                  <ul>
                    ${changes.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}
                  </ul>
                `,
              }),
            ),
          ).catch((mailErr) =>
            console.error("Bounty update notification email failed:", mailErr),
          );
        }
      }
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Failed to update bounty" });
  }
});

module.exports = router;
