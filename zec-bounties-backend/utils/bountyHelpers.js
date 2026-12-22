// utils/bountyHelpers.js
//
// Pulled out of routes/bounties.js so routes/teams.js can use the exact same
// logic instead of keeping a second, divergent copy — which is what caused
// the stale-cache bug (teams.js's own invalidateBounty never bumped the
// shared "bounties" version counter). Both routers now import from here.

const prisma = require("../prisma/client");
const { delCache, bumpVersion } = require("./cache");
const sendMail = require("./sendMail");
const notifyUser = require("./notifyUser");
const { sendRealtimeUpdate } = require("../middleware/websocket");

const IS_DEV = process.env.NODE_ENV !== "production";

// ─── Email settings ─────────────────────────────────────────────────────
const ENABLE_EMAILS_IN_DEV = false; // Set to true when you want to test emails

const shouldSendEmails =
  process.env.NODE_ENV === "production" || ENABLE_EMAILS_IN_DEV;

const sendMailIfEnabled = async (options) => {
  if (!shouldSendEmails) {
    console.log(
      `[EMAIL SKIPPED] ${options.subject} -> ${options.to} (NODE_ENV=${process.env.NODE_ENV})`,
    );
    return;
  }
  return sendMail(options);
};

// Sends a push notification only to users who opted in AND have an active
// subscription. userIds: string[] — candidates to notify.
const sendPushToOptedIn = async (userIds, payload) => {
  if (!userIds.length) return;
  try {
    const recipients = await prisma.user.findMany({
      where: {
        id: { in: userIds },
        pushNotifications: true,
        pushSubscriptions: { some: {} },
      },
      select: { id: true },
    });
    await Promise.all(recipients.map((u) => notifyUser(u.id, payload)));
  } catch (err) {
    console.error("Push notification failed:", err);
  }
};

// Mirrors canViewPrivateBounty's rules, but returns the full recipient set
// instead of checking one user — used to scope websocket broadcasts so a
// private bounty's payload never reaches a socket outside its audience.
// Returns null for public bounties, meaning "broadcast to everyone".
async function getBroadcastRecipients(bounty) {
  if (!bounty.isPrivate) return null;

  const recipients = new Set([bounty.createdBy]);

  // Assignees are part of a private bounty's audience even when they are not
  // team members. Present only when called with a real bounty row (not the
  // synthetic team-event call), hence the guards.
  if (bounty.assignee) recipients.add(bounty.assignee);
  if (Array.isArray(bounty.assignees)) {
    bounty.assignees.forEach((a) => recipients.add(a.userId));
  }

  const admins = await prisma.user.findMany({
    where: { role: "ADMIN" },
    select: { id: true },
  });
  admins.forEach((a) => recipients.add(a.id));

  if (bounty.teamId) {
    const [members, favorites] = await Promise.all([
      prisma.teamMember.findMany({
        where: { teamId: bounty.teamId },
        select: { userId: true },
      }),
      prisma.teamFavorite.findMany({
        where: { teamId: bounty.teamId },
        select: { userId: true },
      }),
    ]);
    members.forEach((m) => recipients.add(m.userId));
    favorites.forEach((f) => recipients.add(f.userId));
  }

  return [...recipients];
}

async function getApplicationRecipients(bounty) {
  const recipients = new Set([bounty.createdBy]);

  const admins = await prisma.user.findMany({
    where: { role: "ADMIN" },
    select: { id: true },
  });
  admins.forEach((admin) => recipients.add(admin.id));

  if (bounty.teamId) {
    // Match canManageBounty (the REST /applications gate): only team OWNER/ADMIN,
    // not plain members. Application events carry applicant email/Discord/message,
    // so a plain member must not receive over the socket what REST denies them.
    const members = await prisma.teamMember.findMany({
      where: { teamId: bounty.teamId, role: { in: ["OWNER", "ADMIN"] } },
      select: { userId: true },
    });
    members.forEach((member) => recipients.add(member.userId));
  }

  return [...recipients];
}

// Sends a realtime event about one team to the people allowed to see it.
// membersOnly — internal team business (members, roles, wallets, payments):
//   team members and platform admins, whatever the team's privacy.
// otherwise — directory-level changes: everyone for a public team; for a
//   private team, the same audience as its private bounties.
// Fails closed, like broadcastBountyEvent.
async function broadcastTeamEvent(
  type,
  payload,
  teamId,
  excludeUserId,
  { membersOnly = false, extraUserIds = [] } = {},
) {
  try {
    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: { isPrivate: true },
    });
    if (!team) return;

    let recipients = null;
    if (membersOnly) {
      const [members, admins] = await Promise.all([
        prisma.teamMember.findMany({
          where: { teamId },
          select: { userId: true },
        }),
        prisma.user.findMany({
          where: { role: "ADMIN" },
          select: { id: true },
        }),
      ]);
      recipients = [
        ...members.map((m) => m.userId),
        ...admins.map((a) => a.id),
        ...extraUserIds,
      ];
    } else if (team.isPrivate) {
      recipients = await getBroadcastRecipients({ isPrivate: true, teamId });
    }
    sendRealtimeUpdate(type, payload, excludeUserId, recipients);
  } catch (err) {
    console.error(`Realtime ${type} for team ${teamId} not sent:`, err);
  }
}

// Sends a realtime event about one bounty to that bounty's audience only:
// everyone for a public bounty, getBroadcastRecipients() for a private one.
// Looks the bounty up itself so callers can pass any payload shape
// (bounty, submission, application, { bountyId }). Fails closed — if the
// audience can't be resolved nothing is sent; clients refetch on their own.
// Who REST lets see one submission's body: the bounty creator, platform
// admins, and the submitter. Assignees only see their own via REST, so other
// assignees are not in this set. Returns [] when the bounty is gone so the
// caller fails closed.
async function getSubmissionRecipients(bountyId, submitterId) {
  const bounty = await prisma.bounty.findUnique({
    where: { id: bountyId },
    select: { createdBy: true },
  });
  if (!bounty) return [];
  const admins = await prisma.user.findMany({
    where: { role: "ADMIN" },
    select: { id: true },
  });
  return [
    ...new Set(
      [bounty.createdBy, submitterId, ...admins.map((a) => a.id)].filter(
        Boolean,
      ),
    ),
  ];
}

// Wide bounty_updated events must not carry submission bodies. Involved
// clients get those on the scoped work_submitted / submission_* events.
function withoutSubmissionBodies(bounty) {
  if (
    !bounty ||
    typeof bounty !== "object" ||
    !Array.isArray(bounty.workSubmissions)
  ) {
    return bounty;
  }
  const { workSubmissions, ...rest } = bounty;
  return rest;
}

// recipientsOverride scopes the event even for a public bounty. Used for
// submission bodies, which REST does not give to every viewer of a public
// bounty. Omit it for ordinary bounty events.
async function broadcastBountyEvent(
  type,
  payload,
  bountyId,
  excludeUserId,
  recipientsOverride,
) {
  try {
    const bounty = await prisma.bounty.findUnique({
      where: { id: bountyId },
      select: {
        isPrivate: true,
        createdBy: true,
        teamId: true,
        assignee: true,
        assignees: { select: { userId: true } },
      },
    });
    if (!bounty) return;
    const recipients =
      recipientsOverride !== undefined
        ? recipientsOverride
        : await getBroadcastRecipients(bounty);
    sendRealtimeUpdate(type, payload, excludeUserId, recipients);
  } catch (err) {
    console.error(`Realtime ${type} for bounty ${bountyId} not sent:`, err);
  }
}

// The ONE canonical bounty-cache invalidator. Every route in every router
// that changes a bounty calls this — never a local copy.
async function invalidateBounty(bountyId) {
  await Promise.all([
    delCache(`assignees:admin:${bountyId}`, `assignees:user:${bountyId}`),
    delCache("stats:totals"),
    bumpVersion("bounties"),
  ]);
}

const ONBOARDED_ROLES = ["ADMIN", "HUNTER", "TEAM"];

function requireOnboarded(req, res) {
  if (!ONBOARDED_ROLES.includes(req.user.role)) {
    res
      .status(403)
      .json({ error: "Complete onboarding before performing this action" });
    return false;
  }
  return true;
}

// ─── Weekly bounty-creation quota ───────────────────────────────────────
// Tier breakpoints match the admin "Star Override" list in the KPIs
// dashboard (avatar:1 / avatar:5 / avatar:10 / avatar:15 / avatar:25 /
// avatar:50). Gold star = 15+ completed tasks.
const GOLD_STAR_THRESHOLD = 15;

// Only these roles are subject to the weekly creation quota.
// Every other role (ADMIN, TEAM, ...) creates bounties without a limit.
const QUOTA_ROLES = ["HUNTER", "CLIENT"];
const hasWeeklyQuota = (role) => QUOTA_ROLES.includes(role);

const WEEKLY_BOUNTY_LIMIT_GOLD =
  process.env.NODE_ENV === "production"
    ? 2
    : Number(process.env.WEEKLY_BOUNTY_LIMIT_GOLD ?? 2);

const WEEKLY_BOUNTY_LIMIT_STANDARD =
  process.env.NODE_ENV === "production"
    ? 1
    : Number(process.env.WEEKLY_BOUNTY_LIMIT_STANDARD ?? 1);

// Mirrors the "avatar:N" override the admin badge modal writes via
// PATCH /api/kpis/users/:id/badges.
function getAvatarOverrideTier(badges) {
  if (!Array.isArray(badges)) return null;
  for (const b of badges) {
    const match = typeof b === "string" && b.match(/^avatar:(\d+)$/);
    if (match) return parseInt(match[1], 10);
  }
  return null;
}

async function isGoldStarOrAbove(userId, db) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { badges: true },
  });
  const overrideTier = getAvatarOverrideTier(user?.badges);
  if (overrideTier !== null) return overrideTier >= GOLD_STAR_THRESHOLD;

  const completed = await db.bounty.count({
    where: { assignee: userId, status: "DONE" },
  });
  return completed >= GOLD_STAR_THRESHOLD;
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

async function getWeeklyBountyQuota(userId, db = prisma, date = new Date()) {
  const isGold = await isGoldStarOrAbove(userId, db);
  const limit = isGold
    ? WEEKLY_BOUNTY_LIMIT_GOLD
    : WEEKLY_BOUNTY_LIMIT_STANDARD;
  const { start, end } = getCalendarWeekBounds(date);
  const used = await db.bounty.count({
    where: { createdBy: userId, dateCreated: { gte: start, lt: end } },
  });
  return { limit, used, remaining: Math.max(0, limit - used), resetsAt: end };
}

class WeeklyBountyQuotaError extends Error {
  constructor(quota) {
    super(`Weekly bounty creation limit reached (${quota.limit} per week)`);
    this.quota = quota;
  }
}

// Both creation routes must count and insert in the same transaction. A plain
// transaction at PostgreSQL's default Read Committed isolation still allows
// simultaneous requests to consume the same last slot.
async function createBountyWithQuota(
  user,
  args,
  { enforce = hasWeeklyQuota(user.role) } = {},
) {
  if (!enforce) return prisma.bounty.create(args);

  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          // Use one timestamp for the quota window and inserted row, including
          // when a retry crosses Monday 00:00 UTC.
          const dateCreated = new Date();
          const quota = await getWeeklyBountyQuota(user.id, tx, dateCreated);
          if (quota.remaining <= 0) throw new WeeklyBountyQuotaError(quota);
          return tx.bounty.create({
            ...args,
            data: { ...args.data, dateCreated },
          });
        },
        { isolationLevel: "Serializable" },
      );
    } catch (error) {
      // Prisma reports serialization conflicts/deadlocks as P2034. Retry the
      // entire check, so a losing request observes the newly consumed slot.
      if (error.code !== "P2034" || attempt >= 4) throw error;
    }
  }
}

/**
 * Returns an error string, or null if the chain value is acceptable.
 * TEST is only allowed outside production.
 */
function validateBountyChain(chain) {
  if (chain == null || chain === "") return null; // falls back to schema default
  if (!["MAIN", "TEST"].includes(chain)) return "Invalid chain value";
  if (chain === "TEST" && !IS_DEV) {
    return "Testnet bounties can only be created in development mode";
  }
  return null;
}

const requireTaskCreation = async (req, res, next) => {
  try {
    const u = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { canCreateTasks: true },
    });
    if (!u?.canCreateTasks) {
      return res
        .status(403)
        .json({ error: "You are blocked from creating tasks" });
    }
    next();
  } catch (err) {
    console.error("requireTaskCreation failed:", err);
    res.status(500).json({ error: "Failed to verify task access" });
  }
};

async function notifyAdmins(type, payload, excludeUserId) {
  try {
    const admins = await prisma.user.findMany({
      where: { role: "ADMIN" },
      select: { id: true },
    });
    sendRealtimeUpdate(
      type,
      payload,
      excludeUserId,
      admins.map((a) => a.id),
    );
  } catch (err) {
    console.error(`Realtime ${type} not sent:`, err);
  }
}

module.exports = {
  shouldSendEmails,
  sendMailIfEnabled,
  sendPushToOptedIn,
  getBroadcastRecipients,
  getApplicationRecipients,
  getSubmissionRecipients,
  withoutSubmissionBodies,
  broadcastBountyEvent,
  broadcastTeamEvent,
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
};
