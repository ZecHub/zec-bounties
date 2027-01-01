const express = require("express");
const { PrismaClient } = require("@prisma/client");
const path = require("path");
const { promises: fs } = require("fs");
const {
  authenticate,
  optionalAuthenticate,
  AUTH_USER_SELECT,
} = require("../middleware/auth");
const { isSettableMemberRole } = require("../helpers/teamRoles");
const {
  validateWalletConnection,
} = require("../helpers/zcash/walletConnection");
const { initZcashOnce, initZcashOnceForTeams } = require("../zcash/init");
const {
  sendRealtimeUpdate,
  sendToUser,
  sendUserUpdated,
} = require("../middleware/websocket");
const { invalidateZingo } = require("../utils/zingo/getZingo");
const executeZingoCliSeed = require("../utils/zingo/zingoLibSeed");
const executeZingoCliBalance = require("../utils/zingo/zingoLibBalance");
const executeZingoCliAddresses = require("../utils/zingo/zingoLibAddresses");
const executeZingoQuickSend = require("../utils/zingo/zingoLibQuickSend");
const {
  delCache,
  deleteCacheByPattern,
  bumpVersion,
  invalidateUserDirectory,
  getCache,
  setCache,
  getVersion,
  TTL,
} = require("../utils/cache");
const { getWalletDataDir } = require("../helpers/zcash/zcashHelper.js");
const executeZingoCliTransactions = require("../utils/zingo/zingoLibTransactions");
const executeZingoCliRescan = require("../utils/zingo/zingoLibRescan");
const executeZingoCliSync = require("../utils/zingo/zingoLibSync");
const { randomUUID } = require("crypto");
const { uploadToPinata, pinataUrl } = require("../utils/ipfs/pinata");
const { REQUIRED_TEAM_VERIFICATIONS } = require("../utils/constants");
const {
  validateBountyCreate,
  validateCategory,
} = require("../helpers/validateBounty");
const { bountyUserSelects, isSuggestedTask } = require("../utils/userSelects");
const { notifyNewBounty } = require("../utils/discord/discordNotify");
// Discord bot state notice, sent when a payment is confirmed
const { notifyBountyState } = require("../utils/discord/discordAssignWebhook");
const {
  sendMailIfEnabled,
  sendPushToOptedIn,
  broadcastBountyEvent,
  getBroadcastRecipients,
  broadcastTeamEvent,
  invalidateBounty,
  ONBOARDED_ROLES,
  requireOnboarded,
  createBountyWithQuota,
  WeeklyBountyQuotaError,
  requireTaskCreation,
  validateBountyChain,
} = require("../utils/bountyHelpers");
const { redactPublicUser } = require("../utils/privacy");
const { EXPORTABLE_BOUNTY } = require("../utils/exportableBounty");
const {
  USER_SELECT_EXPORT,
  canJoinCommunity,
} = require("../utils/userSelects");
const {
  loadDecidedProposals,
  consumeProposals,
  itemFor,
} = require("../utils/payoutProposals");
const sendMail = require("../utils/sendMail");
const executeZingoCliRecoveryInfo = require("../utils/zingo/zingoLibRecoveryInfo");
const { OtpStore } = require("../helpers/recoveryOtp");
const {
  planRound,
  getEligibleApproverIds,
  expireStaleRecoveryApprovals,
  hasPasskey,
  issueRecoveryChallenge,
  recordRecoverySignature,
  countValidSignatures,
  serializeRecoveryApproval,
  APPROVED_TTL_MS,
  OPEN_TTL_MS,
} = require("../utils/recoveryApprovals");
const { appendAudit } = require("../utils/payoutAudit");
const payoutStepUp = require("../utils/payoutKeyStepUp");
const {
  createInvites,
  listTeamInvites,
  listMyInvites,
  lookupInvite,
  acceptInvite,
  declineInvite,
  revokeInvite,
} = require("../utils/teamInvites");
const { escapeHtml } = require("../helpers/email");
const { normalizeHttpUrl } = require("../utils/urls");

const prisma = new PrismaClient();
const router = express.Router();

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Check that the calling user is a member of the team.
 * Returns the TeamMember record or null.
 */
async function getTeamMember(teamId, userId) {
  return prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId, userId } },
  });
}

const TEAM_ADMIN_ROLES = ["OWNER", "ADMIN"];

/**
 * Check that the calling user is a team OWNER or ADMIN, or a global ADMIN.
 */
async function requireTeamAdmin(teamId, req, res) {
  if (req.user.role === "ADMIN") return true;

  const member = await getTeamMember(teamId, req.user.id);

  if (!member || !TEAM_ADMIN_ROLES.includes(member.role)) {
    res.status(403).json({ error: "Team admin access required" });
    return false;
  }

  return true;
}

/**
 * Sync a team's shared wallet into each member's ZcashParams.
 *
 * The team's wallet directory is NOT constructed here.
 * walletId from the team's zcashParams record is the source of truth.
 */
async function syncWalletToMembers(teamId, wallet, userIds) {
  if (!wallet || !userIds.length) return;

  const teamParams = await prisma.zcashParams.findFirst({
    where: {
      teamId,
      accountName: wallet.accountName,
    },
  });

  if (!teamParams) return;

  for (const userId of userIds) {
    await prisma.$transaction(
      async (tx) => {
        // The copy is for the team's own pages. It is never made anyone's
        // default wallet: a member's default stays whatever they chose, and a
        // team copy that an older version made default is handed back to a
        // personal wallet (see demoteTeamDefaults).
        await tx.zcashParams.upsert({
          where: {
            ownerId_accountName_teamId: {
              ownerId: userId,
              accountName: wallet.accountName,
              teamId,
            },
          },
          update: {
            isTeam: true,
            teamId,
            chain: wallet.chain,
            serverUrl: wallet.serverUrl,
            walletId: teamParams.walletId,
          },
          create: {
            ownerId: userId,
            accountName: wallet.accountName,
            chain: wallet.chain,
            serverUrl: wallet.serverUrl,
            isDefault: false,
            isTeam: true,
            teamId,
            walletId: teamParams.walletId,
          },
        });

        await demoteTeamDefaults(tx, userId);
      },
      { timeout: 10000 },
    );
  }
}

/**
 * A team wallet is never a default wallet. If this user's default is a team
 * copy (made default by an older version), clear it and fall back to their
 * newest personal wallet, if they have one.
 */
async function demoteTeamDefaults(tx, userId) {
  const stale = await tx.zcashParams.findMany({
    where: { ownerId: userId, isDefault: true, isTeam: true },
  });
  if (!stale.length) return;

  await tx.zcashParams.updateMany({
    where: { ownerId: userId, isDefault: true, isTeam: true },
    data: { isDefault: false },
  });

  const stillDefault = await tx.zcashParams.findFirst({
    where: { ownerId: userId, isDefault: true },
  });
  if (stillDefault) return;

  const fallback = await tx.zcashParams.findFirst({
    where: { ownerId: userId, isTeam: false },
    orderBy: { createdAt: "desc" },
  });
  if (fallback) {
    await tx.zcashParams.update({
      where: { id: fallback.id },
      data: { isDefault: true },
    });
  }
}

async function removeWalletFromMembers(teamId, wallet, userIds) {
  if (!wallet || !userIds.length) return;

  for (const userId of userIds) {
    try {
      await prisma.$transaction(async (tx) => {
        await tx.zcashParams.deleteMany({
          where: {
            ownerId: userId,
            accountName: wallet.accountName,
            teamId,
          },
        });

        const hasDefault = await tx.zcashParams.findFirst({
          where: { ownerId: userId, isDefault: true },
        });
        if (hasDefault) return;

        // Only a personal wallet becomes the fallback. Promoting another
        // team wallet would leave the user with a default they may not
        // expect, and the UI already handles a missing default.
        const fallback = await tx.zcashParams.findFirst({
          where: { ownerId: userId, isTeam: false },
          orderBy: { createdAt: "desc" },
        });

        if (fallback) {
          await tx.zcashParams.update({
            where: { id: fallback.id },
            data: { isDefault: true },
          });
        }
      });
    } catch (err) {
      console.error(
        `Failed to remove team wallet copy for user ${userId}:`,
        err,
      );
    }
  }
}

// Full teardown of a team wallet. Order matters: resolve the params row
// BEFORE removeWalletFromMembers deletes rows, or the directory is orphaned.
async function teardownTeamWallet(teamId, wallet) {
  const zcashParams = await prisma.zcashParams.findFirst({
    where: { teamId, accountName: wallet.accountName },
  });

  const members = await prisma.teamMember.findMany({
    where: { teamId },
    select: { userId: true },
  });
  await removeWalletFromMembers(
    teamId,
    wallet,
    members.map((m) => m.userId),
  );

  if (zcashParams) {
    const dataDir = getWalletDataDir(zcashParams.walletId);
    invalidateZingo({
      chain: wallet.chain,
      serverUrl: wallet.serverUrl,
      dataDir,
    });
    await fs.rm(dataDir, { recursive: true, force: true });
  }

  // Sweeps rows owned by non-members (e.g. a global admin who created it)
  await prisma.zcashParams.deleteMany({ where: { teamId } });
  await prisma.teamWallet.delete({ where: { teamId } });
  await delCache(`team-donation-address:${teamId}`);
}

// A PENDING or UNKNOWN send can only be settled against the history of the
// wallet it was sent from, so that wallet has to stay until then.
async function assertPayoutsSettled(db, teamId) {
  const open = await db.transaction.findFirst({
    where: { bounty: { teamId }, status: { in: ["PENDING", "UNKNOWN"] } },
    select: { id: true },
  });
  if (!open) return;
  const err = new Error(
    "This team has a payout that is still being sent or whose outcome is unknown. Resolve it in the payment records first.",
  );
  err.status = 409;
  throw err;
}

async function canDeleteTeamWallet(teamId, req) {
  if (req.user.role === "ADMIN") return true;
  const member = await getTeamMember(teamId, req.user.id);
  return member?.role === "OWNER";
}

// Granting ADMIN grows the payout-approver pool, so it is owner / global-admin only.
async function canGrantTeamAdmin(teamId, req) {
  if (req.user.role === "ADMIN") return true;
  const member = await getTeamMember(teamId, req.user.id);
  return member?.role === "OWNER";
}

// Every member's copy of a team wallet points at the team's wallet directory.
// When the team itself is deleted, remove those copies too and give each
// owner a fallback default. Once the team is gone there is no team page to
// delete them from, and DELETE /api/zcash/params refuses team copies.
// Match by teamId alone so a renamed wallet's older copies are still removed.
async function removeTeamWalletCopies(teamId, wallet) {
  const copies = await prisma.zcashParams.findMany({
    where: { teamId },
    select: { ownerId: true, accountName: true },
  });
  const byName = new Map();
  for (const c of copies) {
    if (!byName.has(c.accountName)) byName.set(c.accountName, new Set());
    byName.get(c.accountName).add(c.ownerId);
  }
  for (const [accountName, ownerIds] of byName) {
    await removeWalletFromMembers(teamId, { ...wallet, accountName }, [
      ...ownerIds,
    ]);
  }
}

const multer = require("multer");

const imageFileFilter = (req, file, cb) => {
  if (!/^image\/(png|jpe?g|webp|svg\+xml)$/.test(file.mimetype)) {
    return cb(new Error("Only PNG, JPEG, WEBP, or SVG images are allowed"));
  }
  cb(null, true);
};

// Square avatars — people already have small, pre-cropped files for these.
const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: imageFileFilter,
});

// Wide cover images — screenshots/phone photos routinely exceed 5MB,
// especially as uncompressed PNG. Give banners real headroom.
const bannerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: imageFileFilter,
});

// Multer (and our fileFilter) reject by calling next(err) — without this,
// that error falls through to Express's default handler and returns HTML,
// which breaks `res.json()` on the frontend. Catch it here as real JSON.
function handleUploadError(err, req, res, next) {
  if (err) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        error: "Image is too large.",
      });
    }
    return res.status(400).json({
      error: err.message || "Invalid file upload",
    });
  }
  next();
}

function requireGlobalAdmin(req, res) {
  if (req.user.role !== "ADMIN") {
    res.status(403).json({ error: "Admin access required" });
    return false;
  }
  return true;
}

/**
 * Bust every cache entry that could contain a stale copy of this team's
 * name/logo — the bounty list, each individual bounty belonging to the
 * team, and the public teams listing.
 */
async function invalidateTeamBounties(teamId) {
  await Promise.all([
    deleteCacheByPattern("bounties:*"),
    bumpVersion("bounties"),
  ]);
}

// ─── Media URL helper ─────────────────────────────────────────────────────
// Team.logo / Team.banner are stored as bare Pinata CIDs. Every response
// that includes a team must convert them to full gateway URLs here — this
// is the one place that knows about IPFS, so the frontend never has to.
function toMediaUrl(cid) {
  if (!cid) return null;
  if (/^https?:\/\//i.test(cid)) return cid; // already a full URL, don't double-wrap
  return pinataUrl(cid);
}

function serializeTeam(team) {
  if (!team) return team;
  return {
    ...team,
    logo: toMediaUrl(team.logo),
    banner: toMediaUrl(team.banner),
  };
}

/**
 * Cascade-delete a team: tear down its Zcash wallet (if any) and remove
 * the team record. Used when converting a TEAM user to HUNTER.
 */
async function deleteTeamCascade(teamId) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: { wallet: true },
  });

  if (!team) return;

  if (team.wallet) {
    const params = await prisma.zcashParams.findFirst({
      where: {
        teamId,
        accountName: team.wallet.accountName,
      },
    });

    // Remove member copies before the directory so a failed cleanup does
    // not leave the directory gone and the copies still pointing at it.
    await removeTeamWalletCopies(teamId, team.wallet).catch((err) => {
      console.error("Failed to remove team wallet copies:", err);
    });

    if (params) {
      const dataDir = getWalletDataDir(params.walletId);

      invalidateZingo({
        chain: team.wallet.chain,
        serverUrl: team.wallet.serverUrl,
        dataDir,
      });

      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  await prisma.team.delete({ where: { id: teamId } }).catch(() => {});

  await prisma.user
    .deleteMany({ where: { email: `team+${teamId}@internal.local` } })
    .catch(() => {});
}

function findUnifiedAddress(value) {
  if (typeof value === "string") {
    return /^utest1[a-z0-9]+$/i.test(value) || /^u1[a-z0-9]+$/i.test(value)
      ? value
      : null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findUnifiedAddress(item);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) {
      const found = findUnifiedAddress(item);
      if (found) return found;
    }
  }
  return null;
}

// Reads the team wallet's UA, cached because this route is public-facing and
// should not hit the wallet on every page view. Returns null if the team has
// no wallet or the wallet can't be read.
async function getTeamDonationAddress(teamId) {
  const cacheKey = `team-donation-address:${teamId}`;

  try {
    const cached = await getCache(cacheKey);
    if (cached) return cached.address;

    const wallet = await prisma.teamWallet.findUnique({ where: { teamId } });
    if (!wallet) return null;

    const params = await buildTeamParams(teamId, wallet);
    const addresses = await executeZingoCliAddresses("addresses", params);
    const address = findUnifiedAddress(addresses);

    if (address) await setCache(cacheKey, { address }, TTL.BOUNTY_LIST);
    return address;
  } catch (err) {
    console.error("Failed to read team donation address:", err);
    return null;
  }
}

async function isCommunityMember(teamId, userId) {
  const fav = await prisma.teamFavorite.findUnique({
    where: { userId_teamId: { userId, teamId } },
    select: { userId: true },
  });
  return Boolean(fav);
}

// Platform ADMIN, or any leader of this team.

async function requireTeamManager(req, res, next) {
  try {
    if (req.user.role === "ADMIN") return next();
    const member = await prisma.teamMember.findUnique({
      where: {
        teamId_userId: { teamId: req.params.teamId, userId: req.user.id },
      },
      select: { role: true },
    });
    if (!member || !TEAM_ADMIN_ROLES.includes(member.role)) {
      return res.status(403).json({ error: "Team admin access required" });
    }
    next();
  } catch (err) {
    console.error("Team manager check failed:", err);
    res.status(500).json({ error: "Failed to verify team access" });
  }
}

// This team's leaders only. No platform-admin bypass.
async function requireTeamLeader(req, res, next) {
  try {
    const member = await getTeamMember(req.params.teamId, req.user.id);
    // A leader is the team's OWNER or ADMIN. A plain MEMBER is on the team
    // but has no payout or recovery control.
    if (!member || !TEAM_ADMIN_ROLES.includes(member.role))
      return res.status(403).json({ error: "Team leader access required" });
    next();
  } catch (err) {
    console.error("Team leader check failed:", err);
    res.status(500).json({ error: "Failed to verify team access" });
  }
}

async function requireSelfPayout(req, res, next) {
  try {
    const team = await prisma.team.findUnique({
      where: { id: req.params.teamId },
      select: { payoutBy: true },
    });
    if (!team) return res.status(404).json({ error: "Team not found" });
    if (team.payoutBy !== "TEAM") {
      return res.status(403).json({
        error: "Payouts for this team are handled by an admin",
      });
    }
    next();
  } catch (err) {
    console.error("Payout mode check failed:", err);
    res.status(500).json({ error: "Failed to verify payout settings" });
  }
}

// ─── Team wallet recovery (OTP-gated, OWNER / global ADMIN only) ─────────────

// Separate store from auth.js so a personal-wallet code can never unlock a
// team wallet. Keyed by team + user, so each team has its own code, cooldown
// and lockout counter.
const teamOtpStore = new OtpStore();
const teamOtpKey = (teamId, userId) => `team:${teamId}:${userId}`;

const maskEmail = (email) => {
  const [user, domain] = email.split("@");
  return `${user.slice(0, 2)}***@${domain}`;
};

async function sendTeamRecoveryOtpEmail(email, name, walletName, otp) {
  await sendMail({
    to: email,
    subject: "Team Wallet Recovery Verification Code",
    text: `Your OTP is ${otp}`,
    html: `
      <div style="font-family: Arial, sans-serif;">
        <h2>Team Wallet Recovery Verification</h2>
        <p>Hello ${escapeHtml(name || "User")},</p>
        <p>You requested access to the recovery information for the team wallet
        <strong>${escapeHtml(walletName)}</strong>.</p>
        <p>Your verification code is:</p>
        <h1 style="letter-spacing: 4px;">${otp}</h1>
        <p>This code expires in 5 minutes.</p>
        <p>If you did not make this request, please ignore this email.</p>
      </div>
    `,
  });
}

// Team OWNER only. Platform admins can't request a team's seed phrase.
async function requireRecoveryAccess(req, res, next) {
  try {
    const member = await getTeamMember(req.params.teamId, req.user.id);
    if (member?.role === "OWNER") return next();
    return res
      .status(403)
      .json({ error: "Only the team owner can access recovery information" });
  } catch (err) {
    console.error("Recovery access check failed:", err);
    res.status(500).json({ error: "Failed to verify access" });
  }
}

// The OTP step only runs against an approved, unexpired round that belongs
// to the caller.
async function requireApprovedRecovery(req, res, next) {
  try {
    const { approvalId } = req.body;
    if (!approvalId) {
      return res.status(403).json({ error: "Passkey approval required" });
    }
    const approval = await prisma.recoveryApproval.findFirst({
      where: { id: approvalId, teamId: req.params.teamId },
    });
    if (
      !approval ||
      approval.status !== "APPROVED" ||
      approval.requesterId !== req.user.id ||
      approval.expiresAt < new Date()
    ) {
      return res
        .status(403)
        .json({ error: "Recovery approval is missing, expired or not yours" });
    }
    // Re-verify every signature; the status column alone is not trusted.
    if ((await countValidSignatures(prisma, approval)) < approval.threshold) {
      return res.status(403).json({
        error:
          "Approval signatures are no longer valid (a signer lost access or a key was revoked)",
      });
    }
    req.recoveryApproval = approval;
    next();
  } catch (err) {
    console.error("Recovery approval check failed:", err);
    res.status(500).json({ error: "Failed to verify approval" });
  }
}

const auditRecovery = (event, approval, actorId, extra = {}) =>
  prisma.$transaction((tx) =>
    appendAudit(tx, event, {
      actorId,
      proposalId: approval.id,
      data: { teamId: approval.teamId, ...extra },
    }),
  );

// ─── Invite helpers ─────────────────────────────────────────────────────────

const inviteRoute = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error("Team invite failed:", err);
    res.status(500).json({ error: "Team invite failed" });
  }
};

async function notifyInApp(userIds, { type, title, body }) {
  if (!userIds.length) return;
  await prisma.inAppNotification.createMany({
    data: userIds.map((userId) => ({ userId, type, title, body })),
  });
  userIds.forEach((id) => sendToUser(id, "notification_new", {}));
}

// Never throws: the invite exists, and can be sent again.
async function notifyInvited(team, inviter, created) {
  const from = inviter.nickname || inviter.name;
  const site = process.env.FRONTEND_URL || "http://localhost:3000";
  try {
    await notifyInApp(
      [...new Set(created.filter((c) => c.user).map((c) => c.user.id))],
      {
        type: "TEAM_INVITE",
        title: `Invite to ${team.name}`,
        body: `${from} invited you to help lead ${team.name}.`,
      },
    );
    await Promise.all(
      created.map(({ user, email, token }) => {
        // People with an account and email turned off still see it in the app
        if (user && (!user.email || !user.emailNotifications)) return null;
        // The token goes in the fragment, which browsers don't send to servers
        const url = `${site}/team-invites${token ? `#invite=${token}` : ""}`;
        const text = `${from} invited you to help lead the team ${team.name} on ZEC Bounties. Team leaders manage its bounties and vote on its payouts.`;
        return sendMailIfEnabled({
          to: user?.email ?? email,
          subject: `You're invited to lead ${team.name.replace(/[\r\n]+/g, " ")}`,
          text: `${text}\n\nAccept or decline: ${url}\n\nThe invite expires in 7 days. If you don't know this team, ignore this email.`,
          html: `<p>${escapeHtml(text)}</p><p><a href="${escapeHtml(url)}">Accept or decline the invite</a></p><p>The invite expires in 7 days. If you don't know this team, ignore this email.</p>`,
        });
      }),
    );
  } catch (err) {
    console.error("Failed to send team invite notice:", err);
  }
}

// Tells the team's other leaders who is being let in. New leaders get payout
// votes, so nobody should join unnoticed. Never throws.
async function notifyLeaders(teamId, exceptUserId, { title, body }) {
  try {
    const leaders = await prisma.teamMember.findMany({
      where: {
        teamId,
        role: { in: TEAM_ADMIN_ROLES },
        userId: { not: exceptUserId },
      },
      select: {
        userId: true,
        user: { select: { email: true, emailNotifications: true } },
      },
    });
    await notifyInApp(
      leaders.map((l) => l.userId),
      { type: "TEAM_LEADERS", title, body },
    );
    await Promise.all(
      leaders
        .filter((l) => l.user?.email && l.user.emailNotifications)
        .map((l) =>
          sendMailIfEnabled({
            to: l.user.email,
            subject: title.replace(/[\r\n]+/g, " "),
            text: body,
            html: `<p>${escapeHtml(body)}</p>`,
          }),
        ),
    );
  } catch (err) {
    console.error("Failed to notify team leaders:", err);
  }
}

// ─── Team CRUD ───────────────────────────────────────────────────────────────

router.post("/", authenticate, async (req, res) => {
  try {
    const { name, description, twitterUrl, discordUrl, additionalLinks } =
      req.body;

    if (!name?.trim()) {
      return res.status(400).json({
        error: "Team name is required",
      });
    }

    if (!twitterUrl?.trim() || !discordUrl?.trim()) {
      return res.status(400).json({
        error: "Twitter and Discord links are required",
      });
    }

    const tw = normalizeHttpUrl(twitterUrl);
    const dc = normalizeHttpUrl(discordUrl);
    const extras = (Array.isArray(additionalLinks) ? additionalLinks : [])
      .filter((l) => typeof l === "string" && l.trim())
      .slice(0, 10) // sane cap
      .map(normalizeHttpUrl);
    const bad = [tw, dc, ...extras].find((r) => !r.ok);
    if (bad) {
      return res.status(400).json({ error: bad.error });
    }

    const team = await prisma.team.create({
      data: {
        name: name.trim(),
        description: description?.trim() || null,
        twitterUrl: tw.value,
        discordUrl: dc.value,
        additionalLinks: extras.map((r) => r.value),
        members: {
          create: {
            userId: req.user.id,
            role: "OWNER",
          },
        },
      },
      include: {
        members: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                avatar: true,
              },
            },
          },
        },
        wallet: true,
      },
    });

    await broadcastTeamEvent(
      "team_created",
      serializeTeam(team),
      team.id,
      req.user.id,
      { membersOnly: true },
    );
    res.status(201).json(serializeTeam(team));
  } catch (err) {
    if (err.code === "P2002") {
      return res.status(409).json({
        error: "A team with that name already exists",
      });
    }

    console.error(err);

    res.status(500).json({
      error: "Failed to create team",
    });
  }
});

// ─── My team invites (named routes, before /:teamId) ─────────────────────────

router.get(
  "/invites/mine",
  authenticate,
  inviteRoute(async (req, res) => {
    res.json({ invites: await listMyInvites(prisma, req.user.id) });
  }),
);

// Shows who an emailed invite is from, before signing in. The token is the proof.
router.post(
  "/invites/lookup",
  inviteRoute(async (req, res) => {
    res.json({ invite: await lookupInvite(prisma, req.body) });
  }),
);

router.post(
  "/invites/accept",
  authenticate,
  inviteRoute(async (req, res) => {
    const { teamId, member, becameTeam } = await acceptInvite(
      prisma,
      req.body,
      req.user.id,
    );

    // They have joined. A failure below must not read as a failed invite.
    try {
      const wallet = await prisma.teamWallet.findUnique({ where: { teamId } });
      if (wallet) await syncWalletToMembers(teamId, wallet, [req.user.id]);
      if (becameTeam) {
        await invalidateUserDirectory();
        sendUserUpdated(
          req.user.id,
          await prisma.user.findUnique({
            where: { id: req.user.id },
            select: AUTH_USER_SELECT,
          }),
        );
      }
      await broadcastTeamEvent(
        "team_members_updated",
        { teamId, members: [member] },
        teamId,
        req.user.id,
        { membersOnly: true },
      );
      await bumpVersion("bounties");
      const team = await prisma.team.findUnique({
        where: { id: teamId },
        select: { name: true },
      });
      await notifyLeaders(teamId, req.user.id, {
        title: `New leader in ${team?.name}`,
        body: `${req.user.nickname || req.user.name} accepted an invite and now leads ${team?.name}.`,
      });
    } catch (err) {
      console.error("After accepting a team invite:", err);
    }
    res.json({ teamId, becameTeam });
  }),
);

router.post(
  "/invites/decline",
  authenticate,
  inviteRoute(async (req, res) => {
    await declineInvite(prisma, req.body, req.user.id);
    res.json({ success: true });
  }),
);

router.get("/", authenticate, async (req, res) => {
  try {
    console.log("teams fetch — user:", req.user.id, req.user.role);

    const where =
      req.user.role === "ADMIN"
        ? {}
        : {
            members: {
              some: {
                userId: req.user.id,
              },
            },
          };

    const teams = await prisma.team.findMany({
      where,
      include: {
        members: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                avatar: true,
              },
            },
          },
        },
        wallet: true,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    res.json(teams.map(serializeTeam));
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to fetch teams",
    });
  }
});

router.get("/public", async (req, res) => {
  try {
    const teams = await prisma.team.findMany({
      where: { isVerified: true },
      select: {
        id: true,
        name: true,
        description: true,
        logo: true,
        _count: {
          select: { members: true, favoritedBy: true },
        },
      },
      orderBy: { name: "asc" },
    });

    res.json(
      teams.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        logo: toMediaUrl(t.logo),
        memberCount: t._count.members,
        communityCount: t._count.favoritedBy,
      })),
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch teams" });
  }
});

// ─── Role Conversion (Admin) ─────────────────────────────────────────────────

// Whitelist of allowed role transitions. Anything not listed here is rejected —
// this is deliberately explicit rather than "any role to any role".
const ALLOWED_ROLE_TRANSITIONS = {
  TEAM: ["HUNTER", "ADMIN"],
  ADMIN: ["TEAM"],
};

// Convert a user's role along one of the whitelisted paths above.
//
// TEAM -> HUNTER is the only transition with a side effect: if the user is an
// OWNER of a team (i.e. they created it) and is NOT an isRobin user, that team
// is deleted as part of the conversion. isRobin users keep their team intact.
// ADMIN <-> TEAM transitions never touch teams.
router.patch("/convert-role/:userId", authenticate, async (req, res) => {
  try {
    if (!requireGlobalAdmin(req, res)) return;

    const { userId } = req.params;
    const { toRole } = req.body;

    if (!["HUNTER", "TEAM", "ADMIN"].includes(toRole)) {
      return res.status(400).json({ error: "Invalid target role" });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    const fromRole = user.role;

    if (fromRole === toRole) {
      return res.status(400).json({ error: "User already has that role" });
    }

    const allowedTargets = ALLOWED_ROLE_TRANSITIONS[fromRole] || [];
    if (!allowedTargets.includes(toRole)) {
      return res.status(400).json({
        error: `Cannot convert a ${fromRole} user to ${toRole}`,
      });
    }

    // A new admin can approve passkeys and payouts, so a login isn't enough
    if (toRole === "ADMIN")
      await payoutStepUp.consume(
        prisma,
        req.user.id,
        payoutStepUp.contexts.promote(userId),
        req.body.stepUp,
      );

    let deletedTeamIds = [];

    // Only TEAM -> HUNTER ever cascades into team deletion.
    if (fromRole === "TEAM" && toRole === "HUNTER") {
      const ownedTeams = await prisma.teamMember.findMany({
        where: { userId, role: "OWNER" },
        select: { teamId: true },
      });

      if (!user.isRobin && ownedTeams.length > 0) {
        deletedTeamIds = ownedTeams.map((m) => m.teamId);
        for (const teamId of deletedTeamIds) {
          await deleteTeamCascade(teamId);
        }
      }
    }

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: { role: toRole },
      select: AUTH_USER_SELECT,
    });

    await invalidateUserDirectory();

    for (const teamId of deletedTeamIds) {
      sendRealtimeUpdate("team_deleted", { id: teamId }, req.user.id);
    }

    sendUserUpdated(userId, updatedUser);

    res.json({
      success: true,
      user: updatedUser,
      fromRole,
      toRole,
      deletedTeamIds,
    });
  } catch (err) {
    if (err.status)
      return res.status(err.status).json({ error: err.message, code: err.code });
    console.error(err);
    res.status(500).json({ error: "Failed to convert user role" });
  }
});

router.get(
  "/:teamId/export-completed",
  authenticate,
  requireTeamManager,
  requireSelfPayout,
  async (req, res) => {
    try {
      const bounties = await prisma.bounty.findMany({
        where: {
          ...EXPORTABLE_BOUNTY,
          teamId: req.params.teamId,
          exportedAt: null,
        },
        include: {
          assigneeUser: { select: USER_SELECT_EXPORT },
          assignees: { include: { user: { select: USER_SELECT_EXPORT } } },
        },
        orderBy: { completedAt: "desc" },
      });
      res.json({ success: true, data: bounties });
    } catch (error) {
      console.error("Error fetching completed team bounties:", error);
      res.status(500).json({
        success: false,
        message: "Failed to fetch completed bounties",
      });
    }
  },
);

router.patch(
  "/:teamId/export-completed/mark-exported",
  authenticate,
  requireTeamManager,
  requireSelfPayout,
  async (req, res) => {
    try {
      const { teamId } = req.params;
      const { bountyIds } = req.body;
      if (!Array.isArray(bountyIds) || bountyIds.length === 0) {
        return res
          .status(400)
          .json({ error: "bountyIds must be a non-empty array" });
      }

      const exportedAt = new Date();
      const result = await prisma.bounty.updateMany({
        where: {
          ...EXPORTABLE_BOUNTY,
          teamId, // ids from another team are silently not accepted
          id: { in: bountyIds },
          exportedAt: null,
        },
        data: { exportedAt, exportedBy: req.user.id },
      });

      const stamped = await prisma.bounty.findMany({
        where: {
          id: { in: bountyIds },
          teamId,
          exportedAt,
          exportedBy: req.user.id,
        },
        select: { id: true },
      });
      const acceptedIds = stamped.map((b) => b.id);

      // stats:totals counts unpaid DONE bounties across all teams, so it
      // goes stale here too, not just the versioned bounty caches.
      await Promise.all([bumpVersion("bounties"), delCache("stats:totals")]);

      await broadcastTeamEvent(
        "bounties_exported",
        { bountyIds: acceptedIds, exportedAt, teamId },
        teamId,
        req.user.id,
        { membersOnly: true },
      );

      res.json({
        message: "Marked as exported",
        newlyMarked: result.count,
        exportedAt,
        acceptedIds,
      });
    } catch (error) {
      console.error("Error marking team bounties exported:", error);
      res.status(500).json({ error: "Failed to mark bounties exported" });
    }
  },
);

// routes/teams.js — add this route (I put it near the other "Team Activity"
// routes, below GET /:teamId/submissions works fine, or wherever you like).
//
// Needs two changes to teams.js's existing requires:
//
// 1. Add getCache, setCache, getVersion, TTL to the cache import:
//
// 2. Pull in the shared select shapes (see userSelects.js):
//
// Access is resolved BEFORE the DB query runs, so there's no OR clause on
// the bounty query itself — `where: { teamId, ...chainFilter }` — which is
// what guarantees a full page of `limit` (or the true last page) instead of
// a page that's silently short because some rows got filtered out after
// the fact.
//
// Cache key reuses the same "bounties" version counter your existing
// invalidateBounty/invalidateTeamBounties calls already bump, so no new
// invalidation plumbing is needed — a team's cached page goes stale exactly
// when the general bounty cache does.

router.get("/:teamId/bounties", optionalAuthenticate, async (req, res) => {
  try {
    const { teamId } = req.params;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    // Clamp to 1..50 (see GET /api/bounties).
    const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 10), 50);

    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: { id: true, isPrivate: true },
    });
    if (!team) return res.status(404).json({ error: "Team not found" });

    const userId = req.user?.id;
    const isAdmin = req.user?.role === "ADMIN";

    // ------------------------------------------------------------
    // Access check, resolved once, up front. No access → empty page,
    // not a partial one.
    // ------------------------------------------------------------
    if (team.isPrivate && !isAdmin) {
      if (!userId) {
        return res.json({ data: [], total: 0, page, limit });
      }

      const member = await getTeamMember(teamId, userId);
      const community =
        !member &&
        canJoinCommunity(req.user.role) &&
        (await isCommunityMember(teamId, userId));

      if (!member && !community) {
        return res.json({ data: [], total: 0, page, limit });
      }
    }

    const isAuthed = Boolean(req.user);
    const isDev = process.env.NODE_ENV !== "production";

    // ------------------------------------------------------------
    // Chain filter — same rules as the public feed.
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

    const where = {
      teamId,
      ...chainFilter,
      ...(!isAdmin && {
        OR: [
          { suggestionReviewStatus: null },
          { suggestionReviewStatus: { not: "PENDING" } },
        ],
      }),
    };

    const version = await getVersion("bounties");
    const privacyVersion = await getVersion("privacy");
    const cacheKey = `team-bounties:${teamId}:v${version}:p${privacyVersion}:${JSON.stringify(
      {
        page,
        limit,
        chain: chainParam,
        viewer: isAdmin ? "admin" : isAuthed ? "member" : "public",
      },
    )}`;

    const cached = await getCache(cacheKey);
    if (cached) return res.json(cached);

    const { user: assigneeUserSelect, createdByUser: createdByUserSelect } =
      bountyUserSelects({ isAuthed, isAdmin });

    const publicUserSelect = { ...assigneeUserSelect, profileVisibility: true };
    // role only feeds isSuggestedTask below; redactUser strips it.
    const publicCreatedBySelect = {
      ...createdByUserSelect,
      role: true,
      profileVisibility: true,
    };

    const [bounties, total] = await Promise.all([
      prisma.bounty.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { dateCreated: "desc" },
        include: {
          assignees: { include: { user: { select: publicUserSelect } } },
          assigneeUser: { select: publicUserSelect },
          createdByUser: { select: publicCreatedBySelect },
          team: { select: { id: true, name: true, logo: true } },
        },
      }),
      prisma.bounty.count({ where }),
    ]);

    const redactUser = (u) => redactPublicUser(u, { forceFull: isAdmin });
    const data = bounties.map((b) => ({
      ...b,
      isSuggestedTask: isSuggestedTask(b),
      assigneeUser: redactUser(b.assigneeUser),
      createdByUser: redactUser(b.createdByUser),
      assignees: Array.isArray(b.assignees)
        ? b.assignees.map((a) => ({ ...a, user: redactUser(a.user) }))
        : b.assignees,
    }));

    const result = { data, total, page, limit };

    await setCache(cacheKey, result, TTL.BOUNTY_LIST);
    return res.json(result);
  } catch (error) {
    console.error("Failed to fetch team bounties:", error);
    return res.status(500).json({ error: "Failed to fetch team bounties" });
  }
});

router.post(
  "/:teamId/bounties",
  authenticate,
  requireTaskCreation,
  async (req, res) => {
    try {
      if (!requireOnboarded(req, res)) return;

      const { teamId } = req.params;

      if (req.user.role !== "ADMIN") {
        const membership = await getTeamMember(teamId, req.user.id);
        if (!membership) {
          return res
            .status(403)
            .json({ error: "You are not a member of this team" });
        }
      }
      const team = await prisma.team.findUnique({ where: { id: teamId } });
      if (!team) return res.status(404).json({ error: "Team not found" });

      if (!team.isVerified) {
        return res.status(403).json({
          error: `${team.name} must be verified by ${REQUIRED_TEAM_VERIFICATIONS} admins before it can post bounties`,
        });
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
        targetRepo,
      } = req.body;

      const validation = validateBountyCreate(req.body);
      if (!validation.valid)
        return res.status(400).json({ error: validation.error });
      const categoryValidation = await validateCategory(prisma, categoryId);
      if (!categoryValidation.valid) {
        return res.status(400).json({ error: categoryValidation.error });
      }
      const chainError = validateBountyChain(chain);
      if (chainError) {
        return res
          .status(chain === "TEST" ? 403 : 400)
          .json({ error: chainError });
      }

      if (req.user.role !== "ADMIN") {
        const membership = await getTeamMember(teamId, req.user.id);
        if (!membership) {
          return res
            .status(403)
            .json({ error: "You are not a member of this team" });
        }
      }

      const TARGET_REPOS = new Set([
        "namada",
        "zechub",
        "zechub-wiki",
        "zec-bounties",
      ]);
      if (
        targetRepo != null &&
        targetRepo !== "" &&
        !TARGET_REPOS.has(targetRepo)
      ) {
        return res.status(400).json({ error: "Invalid targetRepo" });
      }

      const canAssignOthers = ["ADMIN", "TEAM"].includes(req.user.role);
      const resolvedAssignee =
        canAssignOthers && assignee !== "none" ? assignee : null;
      if (resolvedAssignee) {
        const leader = await getTeamMember(teamId, resolvedAssignee);
        if (leader) {
          return res.status(400).json({
            error:
              "Team leaders can't be assigned to their own team's bounties",
          });
        }
      }
      const bounty = await createBountyWithQuota(req.user, {
        data: {
          title,
          description,
          bountyAmount: parseFloat(bountyAmount),
          timeToComplete: new Date(timeToComplete),
          createdBy: req.user.id,
          assignee: resolvedAssignee,
          isApproved: true,
          difficulty: difficulty || "EASY",
          categoryId: categoryId || null,
          ...(chain && { chain }),
          ...(targetRepo && { targetRepo }),
          teamId,
          isPrivate: team.isPrivate,
          ...(resolvedAssignee && {
            assignees: { create: { userId: resolvedAssignee } },
          }),
        },
        include: {
          createdByUser: {
            select: {
              id: true,
              name: true,
              nickname: true,
              email: true,
              role: true,
              avatar: true,
            },
          },
          assignees: {
            include: {
              user: {
                select: { id: true, name: true, nickname: true, avatar: true },
              },
            },
          },
          assigneeUser: {
            select: {
              id: true,
              name: true,
              nickname: true,
              email: true,
              avatar: true,
              z_address: true,
              UA_address: true,
            },
          },
          team: { select: { id: true, name: true, logo: true } },
        },
      });

      // Identical pattern to bounties.js's create route: recipients-scoped
      // broadcast, then bump version immediately (no cache read happens
      // in between, so there's nothing to invalidate — this is what makes
      // creation reliable where the payment-authorize path wasn't).
      await broadcastBountyEvent("new_bounties", bounty, bounty.id, req.user.id);
      const recipients = await getBroadcastRecipients(bounty);
      await bumpVersion("bounties");

      if (!bounty.isPrivate) notifyNewBounty(bounty);

      res.status(201).json(bounty);

      // Fire-and-forget notifications, scoped to the team's audience (members,
      // admins) rather than every user on the platform: a team bounty isn't
      // global marketplace news the way a public one is.
      (async () => {
        try {
          const notifyIds = (recipients ?? []).filter(
            (id) => id !== req.user.id,
          );
          if (!notifyIds.length) return;

          const users = await prisma.user.findMany({
            where: { id: { in: notifyIds } },
            select: {
              id: true,
              email: true,
              emailNotifications: true,
              pushNotifications: true,
            },
          });

          const emailRecipients = users
            .filter((u) => u.emailNotifications !== false)
            .map((u) => u.email)
            .filter(Boolean);
          const pushCandidateIds = users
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
                  text: `A new bounty has been created for ${team.name}.\n\nTitle: ${bounty.title}\nAmount: ${bounty.bountyAmount}`,
                  html: `
                  <h2>New Bounty Created — ${escapeHtml(team.name)}</h2>
                  <p><strong>Title:</strong> ${escapeHtml(bounty.title)}</p>
                  <p><strong>Amount:</strong> ${bounty.bountyAmount} ZEC</p>
                `,
                }),
              ),
            ),
          ]);
        } catch (notificationErr) {
          console.error("Team bounty notification failed:", notificationErr);
        }
      })();
    } catch (err) {
      if (err instanceof WeeklyBountyQuotaError) {
        return res.status(429).json({ error: err.message, ...err.quota });
      }
      console.error(err);
      res.status(500).json({ error: "Failed to create bounty" });
    }
  },
);

// ─── Favorites ───────────────────────────────────────────────────────────────

router.get("/favorites", authenticate, async (req, res) => {
  try {
    const favorites = await prisma.teamFavorite.findMany({
      where: {
        userId: req.user.id,
      },
      select: {
        teamId: true,
      },
    });

    res.json({
      favorites: favorites.map((f) => f.teamId),
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to fetch favorite teams",
    });
  }
});

router.post("/:teamId/favorite", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    const team = await prisma.team.findUnique({
      where: {
        id: teamId,
      },
    });

    if (!team) {
      return res.status(404).json({
        error: "Team not found",
      });
    }

    await prisma.teamFavorite.upsert({
      where: {
        userId_teamId: {
          userId: req.user.id,
          teamId,
        },
      },
      update: {},
      create: {
        userId: req.user.id,
        teamId,
      },
    });

    await Promise.all([
      deleteCacheByPattern("bounties:*"),
      bumpVersion("bounties"),
    ]);

    sendToUser(req.user.id, "team_favorited", {
      teamId,
    });

    res.status(201).json({
      success: true,
      teamId,
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to favorite team",
    });
  }
});

router.delete("/:teamId/favorite", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    await prisma.teamFavorite
      .delete({
        where: {
          userId_teamId: {
            userId: req.user.id,
            teamId,
          },
        },
      })
      .catch(() => {});

    await Promise.all([
      deleteCacheByPattern("bounties:*"),
      bumpVersion("bounties"),
    ]);

    sendToUser(req.user.id, "team_unfavorited", {
      teamId,
    });

    res.json({
      success: true,
      teamId,
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to unfavorite team",
    });
  }
});

// ─── Community ───────────────────────────────────────────────────────────────
// NOTE: place this block above `router.get("/:teamId", ...)`

router.get("/community", authenticate, async (req, res) => {
  try {
    const favs = await prisma.teamFavorite.findMany({
      where: { userId: req.user.id },
      select: { teamId: true },
    });
    res.json({ communities: favs.map((f) => f.teamId) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch communities" });
  }
});

// ─── Verification ────────────────────────────────────────────────────────────

router.get("/:teamId/verification", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: { isVerified: true },
    });
    if (!team) return res.status(404).json({ error: "Team not found" });

    const verifications = await prisma.teamVerification.findMany({
      where: { teamId },
      include: {
        admin: {
          select: { id: true, name: true, nickname: true, avatar: true },
        },
      },
      orderBy: { verifiedAt: "asc" },
    });

    res.json({
      success: true,
      verificationCount: verifications.length,
      requiredVerifications: REQUIRED_TEAM_VERIFICATIONS,
      isVerified: team.isVerified,
      verifiedByMe: verifications.some((v) => v.adminUserId === req.user.id),
      verifiers: verifications.map((v) => ({
        adminUserId: v.adminUserId,
        verifiedAt: v.verifiedAt,
        admin: v.admin,
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch team verification status" });
  }
});

router.post("/:teamId/verify", authenticate, async (req, res) => {
  try {
    if (!requireGlobalAdmin(req, res)) return;

    const { teamId } = req.params;

    const team = await prisma.team.findUnique({ where: { id: teamId } });
    if (!team) return res.status(404).json({ error: "Team not found" });

    await prisma.teamVerification.upsert({
      where: { teamId_adminUserId: { teamId, adminUserId: req.user.id } },
      update: {},
      create: { teamId, adminUserId: req.user.id },
    });

    const verificationCount = await prisma.teamVerification.count({
      where: { teamId },
    });
    const isVerified = verificationCount >= REQUIRED_TEAM_VERIFICATIONS;

    if (isVerified !== team.isVerified) {
      await prisma.team.update({ where: { id: teamId }, data: { isVerified } });
    }

    const payload = {
      teamId,
      verificationCount,
      requiredVerifications: REQUIRED_TEAM_VERIFICATIONS,
      isVerified,
    };

    await broadcastTeamEvent(
      "team_verification_updated",
      payload,
      teamId,
      req.user.id,
    );

    res.status(201).json({ success: true, ...payload, verifiedByMe: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to verify team" });
  }
});

router.delete("/:teamId/verify", authenticate, async (req, res) => {
  try {
    if (!requireGlobalAdmin(req, res)) return;

    const { teamId } = req.params;

    await prisma.teamVerification
      .delete({
        where: { teamId_adminUserId: { teamId, adminUserId: req.user.id } },
      })
      .catch(() => {});

    const verificationCount = await prisma.teamVerification.count({
      where: { teamId },
    });
    const isVerified = verificationCount >= REQUIRED_TEAM_VERIFICATIONS;

    await prisma.team.update({ where: { id: teamId }, data: { isVerified } });

    const payload = {
      teamId,
      verificationCount,
      requiredVerifications: REQUIRED_TEAM_VERIFICATIONS,
      isVerified,
    };

    await broadcastTeamEvent(
      "team_verification_updated",
      payload,
      teamId,
      req.user.id,
    );

    res.json({ success: true, ...payload, verifiedByMe: false });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to remove verification" });
  }
});

// router.post("/:teamId/community/join", authenticate, async (req, res) => {
//   try {
//     const { teamId } = req.params;
//     const team = await prisma.team.findUnique({ where: { id: teamId } });
//     if (!team) return res.status(404).json({ error: "Team not found" });

//     await prisma.communityMember.upsert({
//       where: { teamId_userId: { teamId, userId: req.user.id } },
//       update: {},
//       create: { teamId, userId: req.user.id },
//     });

//     sendToUser(req.user.id, "community_joined", { teamId });
//     res.status(201).json({ success: true, teamId });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ error: "Failed to join community" });
//   }
// });

// router.delete("/:teamId/community/leave", authenticate, async (req, res) => {
//   try {
//     const { teamId } = req.params;
//     await prisma.communityMember
//       .delete({ where: { teamId_userId: { teamId, userId: req.user.id } } })
//       .catch(() => {});
//     sendToUser(req.user.id, "community_left", { teamId });
//     res.json({ success: true, teamId });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ error: "Failed to leave community" });
//   }
// });

// The community is the followers who aren't on the team itself. A leader may
// still follow their own team, for their favorites on the home page.
const notOnTeam = (teamId) => ({ teamMembers: { none: { teamId } } });

router.get("/:teamId/community/members", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;
    if (!(await requireTeamAdmin(teamId, req, res))) return;

    const favs = await prisma.teamFavorite.findMany({
      where: { teamId, user: notOnTeam(teamId) },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            nickname: true,
            email: true,
            avatar: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    res.json({
      success: true,
      members: favs.map((f) => ({
        teamId: f.teamId,
        userId: f.userId,
        joinedAt: f.createdAt,
        user: f.user,
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch community members" });
  }
});

router.get("/:teamId/community/directory", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;
    if (!(await requireTeamAdmin(teamId, req, res))) return;

    const favs = await prisma.teamFavorite.findMany({
      where: { teamId, user: { role: { not: "ADMIN" }, ...notOnTeam(teamId) } },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: {
        createdAt: true,
        user: {
          select: {
            id: true,
            name: true,
            nickname: true,
            email: true,
            avatar: true,
            role: true,
            z_address: true,
            UA_address: true,
          },
        },
      },
    });

    res.set("Cache-Control", "no-store");
    res.json({
      success: true,
      members: favs.map(
        ({ createdAt, user: { z_address, UA_address, ...u } }) => ({
          joinedAt: createdAt,
          ...u,
          hasUnifiedAddress:
            typeof UA_address === "string" && /^u(test)?1/i.test(UA_address),
          hasShieldedAddress: !!z_address,
        }),
      ),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to load community directory" });
  }
});

router.get("/:teamId/community", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    const member =
      req.user.role === "ADMIN"
        ? true
        : await getTeamMember(teamId, req.user.id);

    if (!member) {
      return res.status(403).json({ error: "Access denied" });
    }

    const favorites = await prisma.teamFavorite.findMany({
      where: { teamId, user: notOnTeam(teamId) },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            nickname: true,
            email: true,
            avatar: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    res.json({ success: true, community: favorites });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch team community" });
  }
});

// ─── Role Conversion (Admin) ─────────────────────────────────────────────────

// Convert a TEAM-role user to HUNTER. If the user is an OWNER of a team
// (i.e. they created it) and is NOT an isRobin user, that team is deleted
// as part of the conversion. isRobin users keep their created team intact.
router.patch("/convert-to-hunter/:userId", authenticate, async (req, res) => {
  try {
    if (!requireGlobalAdmin(req, res)) return;

    const { userId } = req.params;

    const user = await prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    if (user.role !== "TEAM") {
      return res.status(400).json({
        error: "User must have the TEAM role to be converted to HUNTER",
      });
    }

    const ownedTeams = await prisma.teamMember.findMany({
      where: { userId, role: "OWNER" },
      select: { teamId: true },
    });

    let deletedTeamIds = [];

    if (!user.isRobin && ownedTeams.length > 0) {
      deletedTeamIds = ownedTeams.map((m) => m.teamId);

      for (const teamId of deletedTeamIds) {
        await deleteTeamCascade(teamId);
      }
    }

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: { role: "HUNTER" },
      select: AUTH_USER_SELECT,
    });

    await invalidateUserDirectory();

    for (const teamId of deletedTeamIds) {
      sendRealtimeUpdate("team_deleted", { id: teamId }, req.user.id);
    }

    sendUserUpdated(userId, updatedUser);

    res.json({
      success: true,
      user: updatedUser,
      deletedTeamIds,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to convert user to hunter" });
  }
});

router.get("/:teamId/overview", optionalAuthenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: {
        id: true,
        name: true,
        description: true,
        logo: true,
        banner: true,
        twitterUrl: true,
        discordUrl: true,
        additionalLinks: true,
        isVerified: true,
        createdAt: true,
        _count: { select: { members: true, favoritedBy: true } },
      },
    });

    if (!team) return res.status(404).json({ error: "Team not found" });

    // Verified teams are public (same as /public). Unverified teams are only
    // visible to a signed-in member or admin.
    if (!team.isVerified && req.user?.role !== "ADMIN") {
      const member = req.user ? await getTeamMember(teamId, req.user.id) : null;
      if (!member) return res.status(404).json({ error: "Team not found" });
    }

    // The team's Unified Address lives in its shared Zcash wallet (Team has no
    // address column), so ask the wallet. Never let a wallet problem break the
    // page — a failure just means no donation section.
    const donationAddress = await getTeamDonationAddress(teamId);

    res.json({
      id: team.id,
      name: team.name,
      description: team.description,
      logo: toMediaUrl(team.logo),
      banner: toMediaUrl(team.banner),
      twitterUrl: team.twitterUrl,
      discordUrl: team.discordUrl,
      additionalLinks: team.additionalLinks ?? [],
      isVerified: team.isVerified,
      createdAt: team.createdAt,
      memberCount: team._count.members,
      communityCount: team._count.favoritedBy,
      donationAddress,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch team overview" });
  }
});

// ─── Single Team ─────────────────────────────────────────────────────────────

router.get("/:teamId", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    const team = await prisma.team.findUnique({
      where: {
        id: teamId,
      },
      include: {
        members: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                avatar: true,
              },
            },
          },
        },
        wallet: true,
      },
    });

    if (!team) {
      return res.status(404).json({
        error: "Team not found",
      });
    }

    if (req.user.role !== "ADMIN") {
      const member = await getTeamMember(teamId, req.user.id);

      if (!member) {
        return res.status(403).json({
          error: "Access denied",
        });
      }
    }

    res.json(serializeTeam(team));
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to fetch team",
    });
  }
});

router.patch("/:teamId", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;
    if (!(await requireTeamAdmin(teamId, req, res))) return;

    const {
      name,
      description,
      isPrivate,
      twitterUrl,
      discordUrl,
      additionalLinks,
      payoutBy,
    } = req.body;
    const data = {};

    if (payoutBy !== undefined) {
      if (!["ADMIN", "TEAM"].includes(payoutBy)) {
        return res.status(400).json({ error: "Invalid payoutBy" });
      }
      data.payoutBy = payoutBy;
    }

    if (name !== undefined) data.name = name.trim();
    if (description !== undefined)
      data.description = description?.trim() || null;
    if (isPrivate !== undefined) data.isPrivate = !!isPrivate;

    // Validate every provided link before anything is written. An empty value
    // still clears the link (value: null), same as before.
    const linkResults = [];
    if (twitterUrl !== undefined) {
      const r = normalizeHttpUrl(twitterUrl);
      linkResults.push(r);
      data.twitterUrl = r.value;
    }
    if (discordUrl !== undefined) {
      const r = normalizeHttpUrl(discordUrl);
      linkResults.push(r);
      data.discordUrl = r.value;
    }
    if (additionalLinks !== undefined) {
      const extras = (Array.isArray(additionalLinks) ? additionalLinks : [])
        .filter((l) => typeof l === "string" && l.trim())
        .slice(0, 10)
        .map(normalizeHttpUrl);
      linkResults.push(...extras);
      data.additionalLinks = extras.map((r) => r.value);
    }
    const badLink = linkResults.find((r) => !r.ok);
    if (badLink) {
      return res.status(400).json({ error: badLink.error });
    }

    const team = await prisma.team.update({
      where: { id: teamId },
      data,
      include: { members: true, wallet: true },
    });

    // Cascade the flip onto every existing bounty owned by this team,
    // and notify connected clients which bounties changed
    if (isPrivate !== undefined) {
      const affected = await prisma.bounty.findMany({
        where: { teamId },
        select: { id: true },
      });

      await prisma.bounty.updateMany({
        where: { teamId },
        data: { isPrivate: !!isPrivate },
      });

      await broadcastTeamEvent(
        "team_bounties_privacy_changed",
        {
          teamId,
          isPrivate: !!isPrivate,
          bountyIds: affected.map((b) => b.id),
        },
        teamId,
        req.user.id,
      );
    }

    if (
      name !== undefined ||
      isPrivate !== undefined ||
      payoutBy !== undefined
    ) {
      await invalidateTeamBounties(teamId);
    }
    if (payoutBy !== undefined) await delCache("stats:totals");

    await broadcastTeamEvent(
      "team_updated",
      serializeTeam(team),
      team.id,
      req.user.id,
    );
    res.json(serializeTeam(team));
  } catch (err) {
    if (err.code === "P2002") {
      return res.status(409).json({ error: "Team name already taken" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to update team" });
  }
});

router.delete("/:teamId", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    if (req.user.role !== "ADMIN") {
      const member = await getTeamMember(teamId, req.user.id);

      if (!member || member.role !== "OWNER") {
        return res.status(403).json({
          error: "Only the team owner can delete a team",
        });
      }
    }

    const team = await prisma.team.findUnique({
      where: {
        id: teamId,
      },
      include: {
        wallet: true,
      },
    });

    if (team?.wallet) {
      const params = await prisma.zcashParams.findFirst({
        where: {
          teamId,
          accountName: team.wallet.accountName,
        },
      });

      // Remove member copies before the directory. If this throws, the
      // directory and team are still intact and the request can be retried.
      await removeTeamWalletCopies(teamId, team.wallet);

      if (params) {
        const dataDir = getWalletDataDir(params.walletId);

        invalidateZingo({
          chain: team.wallet.chain,
          serverUrl: team.wallet.serverUrl,
          dataDir,
        });

        await fs.rm(dataDir, {
          recursive: true,
          force: true,
        });
      }
    }

    await prisma.team.delete({
      where: {
        id: teamId,
      },
    });

    await prisma.user.deleteMany({
      where: {
        email: `team+${teamId}@internal.local`,
      },
    });

    sendRealtimeUpdate(
      "team_deleted",
      {
        id: teamId,
      },
      req.user.id,
    );

    res.json({
      message: "Team deleted successfully",
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to delete team",
    });
  }
});

// ─── Member Management ───────────────────────────────────────────────────────

// Leaders and platform admins invite; the person joins by accepting.
router.get(
  "/:teamId/invites",
  authenticate,
  inviteRoute(async (req, res) => {
    const { teamId } = req.params;
    if (!(await requireTeamAdmin(teamId, req, res))) return;
    res.json({ invites: await listTeamInvites(prisma, teamId) });
  }),
);

router.post(
  "/:teamId/invites",
  authenticate,
  inviteRoute(async (req, res) => {
    const { teamId } = req.params;
    if (!(await requireTeamAdmin(teamId, req, res))) return;
    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: { id: true, name: true },
    });
    if (!team) return res.status(404).json({ error: "Team not found" });
    // A leader can approve passkeys and payouts, so a login isn't enough
    await payoutStepUp.consume(
      prisma,
      req.user.id,
      payoutStepUp.contexts.invite(teamId, req.body),
      req.body?.stepUp,
    );

    const created = await createInvites(prisma, {
      teamId,
      inviter: req.user,
      userIds: req.body?.userIds,
      emails: req.body?.emails,
    });
    await notifyInvited(team, req.user, created);
    await notifyLeaders(teamId, req.user.id, {
      title: `New invite to ${team.name}`,
      body: `${req.user.nickname || req.user.name} invited ${created.length} ${created.length === 1 ? "person" : "people"} to lead ${team.name}. If you didn't expect this, cancel it on the team page.`,
    });
    res.status(201).json({ invites: await listTeamInvites(prisma, teamId) });
  }),
);

router.delete(
  "/:teamId/invites/:inviteId",
  authenticate,
  inviteRoute(async (req, res) => {
    const { teamId, inviteId } = req.params;
    if (!(await requireTeamAdmin(teamId, req, res))) return;
    await revokeInvite(prisma, teamId, inviteId);
    res.json({ success: true });
  }),
);

router.patch("/:teamId/members/:userId", authenticate, async (req, res) => {
  try {
    const { teamId, userId } = req.params;

    if (!(await requireTeamAdmin(teamId, req, res))) return;

    const { role } = req.body;

    // OWNER is not assignable here (mirrors POST /:teamId/members). Allowing it
    // let a team ADMIN — who passes requireTeamAdmin — self-promote to OWNER.
    if (!isSettableMemberRole(role)) {
      return res.status(400).json({
        error: "Invalid role",
      });
    }

    if (role === "ADMIN" && !(await canGrantTeamAdmin(teamId, req))) {
      return res
        .status(403)
        .json({ error: "Only the team owner can grant the ADMIN role" });
    }

    // Never let this route modify the current OWNER's row (e.g. demote the
    // founder so the caller can take over) unless the caller is a global admin.
    const targetMember = await prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId, userId } },
      select: { role: true },
    });
    if (!targetMember) {
      return res.status(404).json({ error: "Member not found" });
    }
    if (targetMember.role === "OWNER" && req.user.role !== "ADMIN") {
      return res
        .status(403)
        .json({ error: "The team owner's role cannot be changed here" });
    }

    const member = await prisma.teamMember.update({
      where: {
        teamId_userId: {
          teamId,
          userId,
        },
      },
      data: {
        role,
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            avatar: true,
          },
        },
      },
    });

    await broadcastTeamEvent(
      "team_member_role_updated",
      {
        teamId,
        member,
      },
      teamId,
      req.user.id,
      { membersOnly: true },
    );

    res.json(member);
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to update member role",
    });
  }
});

router.delete("/:teamId/members/:userId", authenticate, async (req, res) => {
  try {
    const { teamId, userId } = req.params;

    if (userId !== req.user.id) {
      if (!(await requireTeamAdmin(teamId, req, res))) return;
    }

    // A team admin must not be able to evict the team OWNER (the companion to
    // self-promotion: remove the founder, then claim the team). The owner may
    // still leave on their own, and a global admin may still act.
    const targetMember = await prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId, userId } },
      select: { role: true },
    });
    if (
      targetMember?.role === "OWNER" &&
      userId !== req.user.id &&
      req.user.role !== "ADMIN"
    ) {
      return res
        .status(403)
        .json({ error: "The team owner cannot be removed" });
    }

    if (targetMember?.role === "OWNER" && req.user.role !== "ADMIN") {
      return res.status(409).json({
        error:
          "The team owner can't leave. Delete the team, or ask a platform admin to reassign ownership.",
      });
    }

    await prisma.teamMember.delete({
      where: {
        teamId_userId: {
          teamId,
          userId,
        },
      },
    });

    const wallet = await prisma.teamWallet.findUnique({
      where: {
        teamId,
      },
    });

    if (wallet) {
      await removeWalletFromMembers(teamId, wallet, [userId]);
    }

    await broadcastTeamEvent(
      "team_member_removed",
      {
        teamId,
        userId,
      },
      teamId,
      req.user.id,
      { membersOnly: true, extraUserIds: [userId] },
    );
    await bumpVersion("bounties");

    res.json({
      message: "Member removed successfully",
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to remove member",
    });
  }
});

// ─── Team Wallet ─────────────────────────────────────────────────────────────

router.post("/:teamId/wallet", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    if (!(await requireTeamAdmin(teamId, req, res))) return;

    const {
      accountName,
      chain = "mainnet",
      serverUrl = "https://zec.rocks:443",
    } = req.body;

    if (!accountName?.trim()) {
      return res.status(400).json({
        error: "accountName is required",
      });
    }

    const connectionError = validateWalletConnection({ chain, serverUrl });
    if (connectionError) {
      return res.status(400).json({ error: connectionError });
    }

    const existing = await prisma.teamWallet.findUnique({
      where: {
        teamId,
      },
    });

    if (existing) {
      return res.status(409).json({
        error: "Team already has a wallet. Delete it first to replace.",
      });
    }

    let wallet = null;
    let zcashParams = null;

    try {
      wallet = await prisma.teamWallet.create({
        data: {
          teamId,
          accountName: accountName.trim(),
          chain,
          serverUrl,
        },
      });

      /*
       * initZcashOnce creates the walletId and wallet directory.
       * From this point onward, walletId is the source of truth.
       */
      zcashParams = await initZcashOnce(
        req.user.id,
        wallet.accountName,
        wallet.chain,
        teamId,
      );
      zcashParams = await prisma.zcashParams.update({
        where: {
          id: zcashParams.id,
        },
        data: {
          isTeam: true,
          teamId,
        },
      });
    } catch (err) {
      if (wallet) {
        await prisma.teamWallet
          .delete({
            where: {
              id: wallet.id,
            },
          })
          .catch(() => {});
      }

      if (zcashParams) {
        await prisma.zcashParams
          .delete({
            where: {
              id: zcashParams.id,
            },
          })
          .catch(() => {});

        const walletDir = getWalletDataDir(zcashParams.walletId);

        await fs
          .rm(walletDir, {
            recursive: true,
            force: true,
          })
          .catch(() => {});
      }

      throw err;
    }

    const allMembers = await prisma.teamMember.findMany({
      where: {
        teamId,
      },
    });

    const memberUserIds = allMembers.map((m) => m.userId);

    await syncWalletToMembers(teamId, wallet, memberUserIds);

    await broadcastTeamEvent(
      "team_wallet_created",
      {
        teamId,
        wallet,
      },
      teamId,
      req.user.id,
      { membersOnly: true },
    );

    res.status(201).json({
      success: true,
      wallet,
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to create team wallet",
    });
  }
});

router.post("/:teamId/wallet/import", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    if (!(await requireTeamAdmin(teamId, req, res))) return;

    const {
      accountName,
      seedPhrase,
      chain = "mainnet",
      serverUrl = "https://zec.rocks:443",
      birthdayHeight,
      replace = false,
    } = req.body;

    if (!accountName?.trim() || !seedPhrase) {
      return res
        .status(400)
        .json({ error: "accountName and seedPhrase are required" });
    }

    const words = seedPhrase.trim().split(/\s+/);
    if (words.length !== 24) {
      return res.status(400).json({ error: "Seed phrase must be 24 words" });
    }

    const connectionError = validateWalletConnection({ chain, serverUrl });
    if (connectionError) {
      return res.status(400).json({ error: connectionError });
    }

    // All validation is done before anything destructive happens.
    const existing = await prisma.teamWallet.findUnique({ where: { teamId } });
    if (existing) {
      if (!replace) {
        return res.status(409).json({ error: "Team already has a wallet" });
      }
      if (!(await canDeleteTeamWallet(teamId, req))) {
        return res
          .status(403)
          .json({ error: "Only the team owner can replace the wallet" });
      }
      await assertPayoutsSettled(prisma, teamId);
    }
    const oldParams =
      existing &&
      (await prisma.zcashParams.findFirst({
        where: { teamId, accountName: existing.accountName },
      }));

    // Restore into a new directory first. No row points at it yet, so a bad
    // seed or a timeout leaves the current wallet as it was.
    const connection = { accountName: accountName.trim(), chain, serverUrl };
    const walletId = randomUUID();
    const dataDir = getWalletDataDir(walletId);
    let wallet;

    try {
      await fs.mkdir(dataDir, { recursive: true });
      await executeZingoCliSeed(
        { ...connection, dataDir },
        seedPhrase,
        birthdayHeight,
      );

      // Then switch the rows in one step.
      wallet = await prisma.$transaction(async (tx) => {
        if (existing) {
          await tx.teamWallet.delete({ where: { id: existing.id } });
          await assertPayoutsSettled(tx, teamId);
          const defaults = await tx.zcashParams.findMany({
            where: { teamId, isDefault: true },
            select: { ownerId: true },
          });
          for (const { ownerId } of defaults) {
            await demoteTeamDefaults(tx, ownerId);
          }
          await tx.zcashParams.deleteMany({ where: { teamId } });
        }
        const created = await tx.teamWallet.create({
          data: { teamId, ...connection },
        });
        await tx.zcashParams.create({
          data: {
            ...connection,
            walletId,
            ownerId: req.user.id,
            teamId,
            isTeam: true,
          },
        });
        return created;
      });
    } catch (err) {
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }

    if (existing) await delCache(`team-donation-address:${teamId}`);
    if (oldParams?.walletId) {
      const oldDir = getWalletDataDir(oldParams.walletId);
      invalidateZingo({
        chain: existing.chain,
        serverUrl: existing.serverUrl,
        dataDir: oldDir,
      });
      await fs
        .rm(oldDir, { recursive: true, force: true })
        .catch((err) => console.error("Old team wallet not removed:", err));
    }

    const allMembers = await prisma.teamMember.findMany({ where: { teamId } });
    await syncWalletToMembers(
      teamId,
      wallet,
      allMembers.map((m) => m.userId),
    );

    await broadcastTeamEvent(
      "team_wallet_imported",
      { teamId, wallet },
      teamId,
      req.user.id,
      { membersOnly: true },
    );

    res.status(201).json({ success: true, wallet });
  } catch (err) {
    if (err.status === 409) return res.status(409).json({ error: err.message });
    console.error(err);
    res.status(500).json({
      error: err.status
        ? `Failed to import team wallet: ${err.message}`
        : "Failed to import team wallet",
    });
  }
});

// Get team wallet info
router.get("/:teamId/wallet", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    const member =
      req.user.role === "ADMIN"
        ? true
        : await getTeamMember(teamId, req.user.id);

    if (!member) {
      return res.status(403).json({
        error: "Access denied",
      });
    }

    const wallet = await prisma.teamWallet.findUnique({
      where: {
        teamId,
      },
    });

    if (!wallet) {
      return res.status(404).json({
        error: "No wallet found for this team",
      });
    }

    res.json({
      success: true,
      wallet,
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to fetch team wallet",
    });
  }
});

// Get team wallet balance
router.get("/:teamId/wallet/balance", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    const member =
      req.user.role === "ADMIN"
        ? true
        : await getTeamMember(teamId, req.user.id);

    if (!member) {
      return res.status(403).json({
        error: "Access denied",
      });
    }

    const wallet = await prisma.teamWallet.findUnique({
      where: {
        teamId,
      },
    });

    if (!wallet) {
      return res.status(404).json({
        error: "No wallet found for this team",
      });
    }

    const params = await buildTeamParams(teamId, wallet);

    const data = await executeZingoCliBalance("balance", params);

    sendToUser(req.user.id, "team_balance_fetched", {
      teamId,
      balance: data,
    });

    res.json({
      success: true,
      balance: data,
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to fetch team wallet balance",
    });
  }
});

// Get team wallet addresses
router.get("/:teamId/wallet/addresses", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    const member =
      req.user.role === "ADMIN"
        ? true
        : await getTeamMember(teamId, req.user.id);

    if (!member) {
      return res.status(403).json({
        error: "Access denied",
      });
    }

    const wallet = await prisma.teamWallet.findUnique({
      where: {
        teamId,
      },
    });

    if (!wallet) {
      return res.status(404).json({
        error: "No wallet found for this team",
      });
    }

    const params = await buildTeamParams(teamId, wallet);

    const addresses = await executeZingoCliAddresses("addresses", params);

    sendToUser(req.user.id, "team_addresses_fetched", {
      teamId,
      addresses,
    });

    res.json({
      success: true,
      addresses,
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to fetch team wallet addresses",
    });
  }
});

// Get team wallet transaction history (any team member)
router.get("/:teamId/wallet/transactions", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    const member =
      req.user.role === "ADMIN"
        ? true
        : await getTeamMember(teamId, req.user.id);
    if (!member) return res.status(403).json({ error: "Access denied" });

    const wallet = await prisma.teamWallet.findUnique({ where: { teamId } });
    if (!wallet)
      return res.status(404).json({ error: "No wallet found for this team" });

    const params = await buildTeamParams(teamId, wallet);
    const transactions = await executeZingoCliTransactions(params);

    sendToUser(req.user.id, "team_transactions_fetched", {
      teamId,
      transactions,
    });

    res.json({
      success: true,
      transactions,
      chain: wallet.chain,
      serverUrl: wallet.serverUrl,
    });
  } catch (err) {
    console.error(err);
    res
      .status(500)
      .json({ error: "Failed to fetch team wallet transaction history" });
  }
});

// Rescan team wallet (team admin or global admin)
router.post("/:teamId/wallet/rescan", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;
    if (!(await requireTeamAdmin(teamId, req, res))) return;

    const wallet = await prisma.teamWallet.findUnique({ where: { teamId } });
    if (!wallet)
      return res.status(404).json({ error: "No wallet found for this team" });

    const params = await buildTeamParams(teamId, wallet);
    await executeZingoCliRescan("rescan", params);

    sendToUser(req.user.id, "team_rescan_started", { teamId });
    res.json({ success: true, message: "Rescan started" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to start team wallet rescan" });
  }
});

router.get("/:teamId/wallet/sync-status", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    const member =
      req.user.role === "ADMIN"
        ? true
        : await getTeamMember(teamId, req.user.id);
    if (!member) return res.status(403).json({ error: "Access denied" });

    const wallet = await prisma.teamWallet.findUnique({ where: { teamId } });
    if (!wallet)
      return res.status(404).json({ error: "No wallet found for this team" });

    const params = await buildTeamParams(teamId, wallet);
    const data = await executeZingoCliSync("sync status", params);

    sendToUser(req.user.id, "team_sync_status_fetched", { teamId, data });

    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch team wallet sync status" });
  }
});

// Send payment from team wallet
router.post("/:teamId/wallet/pay", authenticate, (req, res) =>
  res.status(410).json({
    error: "Direct sends are disabled; payouts go through approval rounds",
  }),
);

// ─── Team Wallet Payments (bounty payouts) ───────────────────────────────

// Authorize payout for DONE, unpaid, approved bounties of this team that have a
// DECIDED payout round (threshold votes reached), from the team's shared wallet.
router.post(
  "/:teamId/wallet/authorize-payment",
  authenticate,
  requireTeamLeader,
  async (req, res) => {
    try {
      const { teamId } = req.params;

      const { bountyIds } = req.body;

      if (!bountyIds || !Array.isArray(bountyIds) || bountyIds.length === 0) {
        return res
          .status(400)
          .json({ error: "No bounties selected for payment" });
      }

      const wallet = await prisma.teamWallet.findUnique({ where: { teamId } });

      if (!wallet) {
        return res.status(400).json({
          error:
            "This team has no wallet configured. Set one up before authorizing payments.",
        });
      }

      const teamParams = await buildTeamParams(teamId, wallet);
      const bountyChainForWallet = wallet.chain === "mainnet" ? "MAIN" : "TEST";

      // Fetch the selected bounties, scoped to THIS team, with their assignees
      const bounties = await prisma.bounty.findMany({
        where: {
          id: { in: bountyIds },
          teamId,
          status: "DONE",
          isPaid: false,
          isApproved: true,
          paymentInFlight: false,
          exportedAt: null, // paid outside the app (Export Completed)
        },
        include: {
          assigneeUser: {
            select: {
              id: true,
              name: true,
              z_address: true,
              UA_address: true,
              ofacVerified: true,
            },
          },
        },
      });

      const chainMismatches = bounties.filter(
        (b) => b.chain !== bountyChainForWallet,
      );
      if (chainMismatches.length > 0) {
        return res.status(400).json({
          error: `Chain mismatch: the team wallet is on ${wallet.chain} but ${chainMismatches.length} selected bounty/ies are on ${bountyChainForWallet === "MAIN" ? "testnet" : "mainnet"}. Deselect those bounties.`,
          mismatched: chainMismatches.map((b) => ({
            id: b.id,
            title: b.title,
            chain: b.chain,
          })),
        });
      }

      if (bounties.length === 0) {
        return res.status(400).json({
          error:
            "None of the selected bounties are eligible for payment (must belong to this team, be DONE, approved, unpaid, and not exported)",
        });
      }

      // ── Approval gate ────────────────────────────────────────────────
      // Only bounties with a DECIDED round whose recipient/amount/chain still
      // match are payable, and they are paid to the address the approvers locked.
      const { usable, rejected } = await loadDecidedProposals(
        prisma,
        bounties,
        req.user.id,
      );

      const paymentList = [];
      const skipped = [];

      for (const bounty of bounties) {
        const proposal = usable.get(bounty.id);
        if (!proposal) {
          skipped.push({
            id: bounty.id,
            title: bounty.title,
            reason:
              rejected.get(bounty.id) ||
              "No usable decided payout round for this bounty",
          });
          continue;
        }

        paymentList.push({
          address: itemFor(proposal, bounty.id).recipient,
          amount: Math.round(bounty.bountyAmount * 1e8), // zatoshis
          memo: `Bounty: ${bounty.title} (ID: ${bounty.id})`,
          bountyId: bounty.id,
          chain: bounty.chain,
        });
      }

      if (paymentList.length === 0) {
        console.warn(
          `Team payout rejected: team=${teamId} user=${req.user.id} skipped=${JSON.stringify(skipped)}`,
        );
        return res.status(400).json({
          error: `No payable bounties: ${skipped
            .map((s) => `${s.title} (${s.reason})`)
            .join("; ")}`,
          skipped,
        });
      }

      // ── Claim before send ─────────────────────────────────────────────
      const payableIds = paymentList.map((p) => p.bountyId);
      const batchKey = randomUUID();
      const claimConflict = new Error("claim-conflict");

      try {
        await prisma.$transaction(async (tx) => {
          const result = await tx.bounty.updateMany({
            where: {
              id: { in: payableIds },
              teamId,
              status: "DONE",
              isApproved: true,
              isPaid: false,
              paymentInFlight: false,
              exportedAt: null,
            },
            data: { paymentInFlight: true },
          });

          if (result.count !== payableIds.length) throw claimConflict;

          // DECIDED -> EXECUTED: a round can fund exactly one send
          await consumeProposals(
            tx,
            paymentList.map((p) => usable.get(p.bountyId)),
            claimConflict,
            req.user.id,
          );

          await tx.transaction.createMany({
            data: paymentList.map((p) => ({
              bountyId: p.bountyId,
              amountZat: BigInt(p.amount),
              toAddress: p.address,
              memo: p.memo,
              batchKey,
            })),
          });
        });
      } catch (err) {
        if (err !== claimConflict) throw err;
        return res.status(409).json({
          error:
            "Some of the selected bounties are no longer eligible for payment (already paid, in flight, exported or approval changed). Refresh and try again.",
        });
      }

      console.log(
        `💸 Paying ${paymentList.length} bounties from team "${teamId}" wallet "${wallet.accountName}" (by: ${req.user.id}, batch: ${batchKey})`,
      );

      // Outcome unknown: keep bounties AND rounds locked (no auto-retry) and hand
      // the decision to a human via the resolve route.
      const respondUnknown = async (detail, raw) => {
        console.error(
          `⚠️ UNKNOWN team payment outcome for batch ${batchKey} (bounties: ${payableIds.join(", ")}): ${detail}`,
        );
        await prisma.transaction.updateMany({
          where: { batchKey },
          data: {
            status: "UNKNOWN",
            rawResult: raw || null,
            errorDetail: detail,
          },
        });
        await Promise.all(payableIds.map((id) => invalidateBounty(id)));
        return res.status(502).json({
          success: false,
          outcome: "unknown",
          error: "Payment outcome unknown — the send may have completed",
          details:
            "The wallet didn't confirm in time. These bounties are locked and will NOT be auto-retried. Check the team wallet's transaction history before taking further action.",
          batchKey,
        });
      };

      // ── Send ───────────────────────────────────────────────────────────
      let sendResult;
      try {
        sendResult = await executeZingoQuickSend(paymentList, teamParams);
      } catch (err) {
        return respondUnknown(err.message);
      }

      if (sendResult.timedOut) {
        return respondUnknown("Send timed out", sendResult.raw);
      }

      if (sendResult.error) {
        const errorMessage = sendResult.error || "Unknown payment error";
        console.error("❌ Zingo team payment error:", errorMessage);

        await releaseTeamClaim(
          batchKey,
          payableIds,
          errorMessage,
          sendResult.raw,
        );

        return res.status(422).json({
          success: false,
          error: "Payment failed",
          details: errorMessage,
        });
      }

      // No error, no timeout, but also no txid: only a txid proves payment.
      const txResult = sendResult[1];
      const txid = sendResult.txids?.[0] ?? txResult?.txid ?? null;
      if (!txid) {
        return respondUnknown("Zingo returned no txid", sendResult.raw);
      }

      // ── Clean success ──────────────────────────────────────────────────
      const paidAt = new Date();

      await prisma.$transaction([
        prisma.transaction.updateMany({
          where: { batchKey },
          data: { status: "BROADCAST", txid, settledAt: paidAt },
        }),
        prisma.bounty.updateMany({
          where: { id: { in: payableIds } },
          data: {
            isPaid: true,
            paymentAuthorized: true,
            paidAt,
            paymentInFlight: false,
          },
        }),
      ]);
      await Promise.all(payableIds.map((id) => invalidateBounty(id)));
      // Paid bounties can have their Discord channels closed
      payableIds.forEach((id) => notifyBountyState(prisma, id));

      // teamId in the payload lets the frontend WS handler distinguish this
      // from an admin (non-team) payout and refetch the right team's data.
      await broadcastTeamEvent(
        "payment_authorized",
        {
          teamId,
          result: txResult,
          paidCount: payableIds.length,
          skippedCount: skipped.length,
          skipped,
          walletAccountName: wallet.accountName,
          batchKey,
        },
        teamId,
        req.user.id,
        { membersOnly: true },
      );

      res.json({
        success: true,
        result: txResult,
        txids: sendResult.txids?.length ? sendResult.txids : [txid],
        batchKey,
        paidCount: payableIds.length,
        skipped,
      });
    } catch (error) {
      console.error("Error in team authorize-payment:", error);
      res.status(500).json({ error: error.status ? error.message : "Internal server error" });
    }
  },
);

// Durable payout records (DB) for this team's bounties — any team member may
// view, same access pattern as balance/transactions below it.
router.get(
  "/:teamId/wallet/payment-records",
  authenticate,
  async (req, res) => {
    try {
      const { teamId } = req.params;

      const member =
        req.user.role === "ADMIN"
          ? true
          : await getTeamMember(teamId, req.user.id);
      if (!member) return res.status(403).json({ error: "Access denied" });

      const records = await prisma.transaction.findMany({
        where: { bounty: { teamId } },
        orderBy: { createdAt: "desc" },
        take: 200,
        include: {
          bounty: {
            select: {
              id: true,
              title: true,
              chain: true,
              assigneeUser: {
                select: { id: true, name: true, nickname: true },
              },
            },
          },
        },
      });

      res.json({ records: records.map(serializeTxRecord) });
    } catch (error) {
      console.error("Error fetching team payment records:", error);
      res.status(500).json({ error: error.status ? error.message : "Internal server error" });
    }
  },
);

// Resolve an UNKNOWN-outcome team payment record after checking the wallet
router.post(
  "/:teamId/wallet/payment-records/:id/resolve",
  authenticate,
  requireTeamLeader,
  async (req, res) => {
    try {
      const { teamId, id } = req.params;

      const { outcome, txid, confirm } = req.body;

      if (outcome !== "broadcast" && outcome !== "failed") {
        return res
          .status(400)
          .json({ error: 'outcome must be "broadcast" or "failed"' });
      }
      if (
        outcome === "broadcast" &&
        (typeof txid !== "string" || !/^[0-9a-f]{64}$/i.test(txid.trim()))
      ) {
        return res.status(400).json({
          error:
            "A 64-character hex txid from the wallet history is required to resolve as broadcast",
        });
      }
      // "failed" re-opens the bounty for payment; if the send did go out, the
      // next payout pays it twice. Make the caller say they checked.
      if (outcome === "failed" && confirm !== true) {
        return res.status(400).json({
          error:
            "Resolving as failed re-opens the bounty for payment. Pass confirm: true after checking the wallet history.",
        });
      }

      const record = await prisma.transaction.findUnique({
        where: { id },
        include: { bounty: { select: { id: true, teamId: true } } },
      });

      if (!record || record.bounty?.teamId !== teamId) {
        return res.status(404).json({ error: "Record not found" });
      }
      // Only an UNKNOWN row (a send whose outcome we couldn't observe) is
      // resolvable. PENDING is deliberately excluded: its send may still be
      // queued behind other sends on the shared wallet process, and the send's
      // own timeout only starts once it is written, so age says nothing about
      // whether it is still live -- resolving it "failed" by age could re-open
      // and double-pay a send that later goes through. Mirrors the admin
      // resolver in routes/transactions.js.
      if (record.status !== "UNKNOWN") {
        return res.status(409).json({
          error:
            record.status === "PENDING"
              ? "This send may still be in flight and cannot be resolved manually yet"
              : `Record is already ${record.status}`,
        });
      }

      const settledAt = new Date();
      const alreadySettled = new Error("already-settled");

      if (outcome === "broadcast") {
        const wallet = await prisma.teamWallet.findUnique({
          where: { teamId },
        });
        if (!wallet) {
          return res
            .status(404)
            .json({ error: "No wallet found for this team" });
        }
        let history;
        try {
          history = await executeZingoCliTransactions(
            await buildTeamParams(teamId, wallet),
          );
        } catch (err) {
          console.error("Resolve: wallet history unavailable:", err);
          return res.status(502).json({
            error:
              "Couldn't read wallet history to verify the txid. Try again.",
          });
        }
        const needle = txid.trim().toLowerCase();
        if (!JSON.stringify(history).toLowerCase().includes(needle)) {
          return res.status(400).json({
            error: "That txid was not found in this team wallet's history",
          });
        }
      }

      try {
        await prisma.$transaction(async (tx) => {
          // Compare-and-swap on UNKNOWN, so two admins resolving the same
          // record can't both apply (one paying, one re-opening).
          const { count } = await tx.transaction.updateMany({
            where: { id: record.id, status: record.status },
            data:
              outcome === "broadcast"
                ? {
                    status: "BROADCAST",
                    txid: txid.trim().toLowerCase(),
                    settledAt,
                  }
                : { status: "FAILED", settledAt },
          });
          if (count !== 1) throw alreadySettled;

          await tx.bounty.update({
            where: { id: record.bountyId },
            data:
              outcome === "broadcast"
                ? { isPaid: true, paymentInFlight: false, paidAt: settledAt }
                : { paymentInFlight: false },
          });

          // A manual "failed" must not silently re-run an approved payout:
          // cancel the round so the approvers vote again.
          if (outcome === "failed") {
            await tx.payoutProposal.updateMany({
              where: {
                bountyIds: { has: record.bountyId },
                status: "EXECUTED",
              },
              data: { status: "CANCELLED" },
            });
          }
        });
      } catch (err) {
        if (err !== alreadySettled) throw err;
        return res
          .status(409)
          .json({ error: "Record was settled by another request; refresh" });
      }

      await invalidateBounty(record.bountyId);
      res.json({ success: true });
      // Only a confirmed payment (broadcast) is sent to the bot; failed or unknown outcomes are not
      if (outcome === "broadcast") notifyBountyState(prisma, record.bountyId);
    } catch (error) {
      console.error("Error resolving team payment record:", error);
      res.status(500).json({ error: error.status ? error.message : "Internal server error" });
    }
  },
);

// Delete team wallet
router.delete("/:teamId/wallet", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    if (!(await canDeleteTeamWallet(teamId, req))) {
      return res
        .status(403)
        .json({ error: "Only the team owner can delete the wallet" });
    }

    const wallet = await prisma.teamWallet.findUnique({ where: { teamId } });
    if (!wallet) return res.status(404).json({ error: "Wallet not found" });
    await assertPayoutsSettled(prisma, teamId);

    await teardownTeamWallet(teamId, wallet);

    await broadcastTeamEvent(
      "team_wallet_deleted",
      { teamId },
      teamId,
      req.user.id,
      { membersOnly: true },
    ).catch(() => {});

    res.json({ message: "Team wallet deleted successfully" });
  } catch (err) {
    if (err.status === 409) return res.status(409).json({ error: err.message });
    console.error(err);
    res.status(500).json({
      error: err.status
        ? `Failed to delete team wallet: ${err.message}`
        : "Failed to delete team wallet",
    });
  }
});

// Current open/approved round (approvers + requester see the same thing)
router.get(
  "/:teamId/wallet/recovery/requests/current",
  authenticate,
  requireTeamLeader,
  async (req, res) => {
    try {
      const { teamId } = req.params;
      await expireStaleRecoveryApprovals(prisma, teamId);
      const approval = await prisma.recoveryApproval.findFirst({
        where: { teamId, status: { in: ["OPEN", "APPROVED"] } },
      });
      res.set("Cache-Control", "no-store");
      res.json({
        approval: approval
          ? await serializeRecoveryApproval(prisma, approval, req.user.id)
          : null,
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to fetch recovery approval" });
    }
  },
);

router.post(
  "/:teamId/wallet/recovery/requests",
  authenticate,
  requireRecoveryAccess,
  async (req, res) => {
    try {
      const { teamId } = req.params;
      const wallet = await prisma.teamWallet.findUnique({ where: { teamId } });
      if (!wallet)
        return res.status(404).json({ error: "No wallet found for this team" });

      await expireStaleRecoveryApprovals(prisma, teamId);
      const existing = await prisma.recoveryApproval.findFirst({
        where: { teamId, status: { in: ["OPEN", "APPROVED"] } },
      });
      if (existing) {
        return res.status(409).json({
          error: "A recovery approval is already in progress",
          approval: await serializeRecoveryApproval(
            prisma,
            existing,
            req.user.id,
          ),
        });
      }

      const approverIds = await getEligibleApproverIds(prisma, teamId);
      // The requester signs too (threshold counts them), but at least two
      // OTHER approvers must also sign, so no single actor can clear a round.
      // Fail now rather than let a round sit unreachable for 30 minutes.
      let plan;
      try {
        plan = await planRound(prisma, req.user.id, approverIds);
      } catch (e) {
        if (e.status) return res.status(e.status).json({ error: e.message });
        throw e;
      }
      const { threshold } = plan;

      const approval = await prisma.recoveryApproval.create({
        data: {
          teamId,
          requesterId: req.user.id,
          threshold,
          approverIds,
          expiresAt: new Date(Date.now() + OPEN_TTL_MS),
        },
      });

      await auditRecovery("recovery.requested", approval, req.user.id, {
        threshold,
        approvers: approverIds,
      }).catch((e) => console.error("audit failed:", e));

      const payload = await serializeRecoveryApproval(
        prisma,
        approval,
        req.user.id,
      );
      await broadcastTeamEvent(
        "recovery_approval_updated",
        payload,
        teamId,
        req.user.id,
        { membersOnly: true },
      );
      res.status(201).json({ approval: payload });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to open recovery approval" });
    }
  },
);

async function loadSignableApproval(req, res) {
  const { teamId, approvalId } = req.params;
  const approval = await prisma.recoveryApproval.findFirst({
    where: { id: approvalId, teamId },
  });
  if (
    !approval ||
    approval.status !== "OPEN" ||
    approval.expiresAt < new Date()
  ) {
    res.status(409).json({ error: "This approval round is no longer open" });
    return null;
  }
  // Snapshot says who may sign, but they must still hold the role.
  const eligibleNow = await getEligibleApproverIds(prisma, teamId);
  if (
    !approval.approverIds.includes(req.user.id) ||
    !eligibleNow.includes(req.user.id)
  ) {
    res.status(403).json({ error: "You are not an approver for this wallet" });
    return null;
  }
  return approval;
}

router.post(
  "/:teamId/wallet/recovery/requests/:approvalId/challenge",
  authenticate,
  async (req, res) => {
    try {
      const approval = await loadSignableApproval(req, res);
      if (!approval) return;
      res.json(await issueRecoveryChallenge(prisma, req.user.id, approval));
    } catch (err) {
      if (err.status)
        return res.status(err.status).json({ error: err.message });
      console.error(err);
      res.status(500).json({ error: "Failed to issue challenge" });
    }
  },
);

router.post(
  "/:teamId/wallet/recovery/requests/:approvalId/approve",
  authenticate,
  async (req, res) => {
    try {
      const { teamId } = req.params;
      const approval = await loadSignableApproval(req, res);
      if (!approval) return;

      const { challengeId, assertion } = req.body;
      try {
        await recordRecoverySignature(
          prisma,
          approval,
          req.user.id,
          challengeId,
          assertion,
        );
      } catch (err) {
        if (err.code === "P2002")
          return res.status(409).json({ error: "You already signed" });
        if (err.status)
          return res.status(err.status).json({ error: err.message });
        throw err;
      }

      const valid = await countValidSignatures(prisma, approval);
      if (valid >= approval.threshold) {
        const flipped = await prisma.recoveryApproval.updateMany({
          where: { id: approval.id, status: "OPEN" },
          data: {
            status: "APPROVED",
            expiresAt: new Date(Date.now() + APPROVED_TTL_MS),
          },
        });
        if (flipped.count === 1) {
          await auditRecovery("recovery.approved", approval, req.user.id, {
            revealerId: approval.requesterId,
          }).catch((e) => console.error("audit failed:", e));
        }
      }

      const fresh = await prisma.recoveryApproval.findUnique({
        where: { id: approval.id },
      });
      const payload = await serializeRecoveryApproval(prisma, fresh);
      await broadcastTeamEvent(
        "recovery_approval_updated",
        payload,
        teamId,
        req.user.id,
        { membersOnly: true },
      );
      res.json({ approval: payload });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to record approval" });
    }
  },
);

router.post(
  "/:teamId/wallet/recovery/requests/:approvalId/cancel",
  authenticate,
  async (req, res) => {
    try {
      const { teamId, approvalId } = req.params;
      const approval = await prisma.recoveryApproval.findFirst({
        where: { id: approvalId, teamId, status: { in: ["OPEN", "APPROVED"] } },
      });
      if (!approval) return res.status(404).json({ error: "No active round" });
      if (approval.requesterId !== req.user.id) {
        return res.status(403).json({ error: "Only the requester can cancel" });
      }
      await prisma.recoveryApproval.update({
        where: { id: approval.id },
        data: { status: "CANCELLED" },
      });

      await auditRecovery("recovery.cancelled", approval, req.user.id, {
        wasStatus: approval.status,
      }).catch((e) => console.error("audit failed:", e));

      const fresh = await prisma.recoveryApproval.findUnique({
        where: { id: approval.id },
      });
      await broadcastTeamEvent(
        "recovery_approval_updated",
        await serializeRecoveryApproval(prisma, fresh, req.user.id),
        teamId,
        req.user.id,
        { membersOnly: true },
      );
      res.json({ success: true });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to cancel" });
    }
  },
);

router.post(
  "/:teamId/wallet/recovery/request-otp",
  authenticate,
  requireRecoveryAccess,
  requireApprovedRecovery,
  async (req, res) => {
    try {
      const { teamId } = req.params;

      const wallet = await prisma.teamWallet.findUnique({ where: { teamId } });
      if (!wallet) {
        return res.status(404).json({ error: "No wallet found for this team" });
      }

      const user = await prisma.user.findUnique({
        where: { id: req.user.id },
        select: { email: true, name: true },
      });
      if (!user?.email) {
        return res
          .status(400)
          .json({ error: "No email associated with account" });
      }

      const issued = teamOtpStore.issue(teamOtpKey(teamId, req.user.id));

      if (issued.error === "locked") {
        return res.status(429).json({
          error: "Too many incorrect attempts. Please try again later.",
          retryAfterMs: issued.retryAfterMs,
        });
      }
      if (issued.error === "cooldown") {
        return res.status(429).json({
          error:
            "An OTP was sent recently. Please wait before requesting another.",
          retryAfterMs: issued.retryAfterMs,
        });
      }

      await sendTeamRecoveryOtpEmail(
        user.email,
        user.name,
        wallet.accountName,
        issued.otp,
      );

      await auditRecovery(
        "recovery.otp_sent",
        req.recoveryApproval,
        req.user.id,
      ).catch((e) => console.error("audit failed:", e));

      res.json({ message: "OTP sent", email: maskEmail(user.email) });
    } catch (err) {
      console.error("Team recovery request-otp failed:", err);
      res.status(500).json({ error: "Failed to send OTP" });
    }
  },
);

router.post(
  "/:teamId/wallet/recovery/verify-otp",
  authenticate,
  requireRecoveryAccess,
  requireApprovedRecovery,
  async (req, res) => {
    const { teamId } = req.params;
    const { otp } = req.body;

    if (!otp) return res.status(400).json({ error: "OTP required" });

    const result = teamOtpStore.verify(teamOtpKey(teamId, req.user.id), otp);

    if (result.status === "none") {
      return res
        .status(401)
        .json({ error: "No OTP requested. Request a new one." });
    }
    if (result.status === "expired") {
      return res.status(401).json({ error: "OTP expired. Request a new one." });
    }
    if (result.status === "locked") {
      return res.status(429).json({
        error: "Too many incorrect attempts. Please try again later.",
        retryAfterMs: result.retryAfterMs,
      });
    }
    if (result.status === "incorrect") {
      return res.status(401).json({ error: "Incorrect OTP" });
    }

    // Single use: whoever flips APPROVED -> CONSUMED gets to reveal.
    const consumed = await prisma.recoveryApproval.updateMany({
      where: { id: req.recoveryApproval.id, status: "APPROVED" },
      data: { status: "CONSUMED", consumedAt: new Date() },
    });
    if (consumed.count !== 1) {
      return res.status(409).json({ error: "This approval was already used" });
    }

    try {
      const wallet = await prisma.teamWallet.findUnique({ where: { teamId } });
      if (!wallet) {
        return res.status(404).json({ error: "No wallet found for this team" });
      }

      // walletId from the team's ZcashParams row is the only source of the
      // wallet directory (see buildTeamParams).
      const params = await buildTeamParams(teamId, wallet);
      const recoveryInfo = await executeZingoCliRecoveryInfo(
        "recovery_info",
        params,
      );

      // Audit trail. Never log recoveryInfo.
      console.warn(
        `🔑 Team wallet recovery revealed: team=${teamId} by user=${req.user.id}`,
      );
      await auditRecovery(
        "recovery.revealed",
        req.recoveryApproval,
        req.user.id,
      );

      res.set("Cache-Control", "no-store");
      res.json({ data: recoveryInfo });
    } catch (err) {
      console.error("Team recovery fetch failed:", err);
      await prisma.recoveryApproval
        .updateMany({
          where: { id: req.recoveryApproval.id, status: "CONSUMED" },
          data: { status: "APPROVED", consumedAt: null },
        })
        .catch(() => {});
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// Only fields safe to show; never keys, assertions, nonces or payee addresses.
const AUDIT_SAFE = [
  "candidateId",
  "executorId",
  "revealerId",
  "keyId",
  "chain",
  "executableAt",
  "wasStatus",
  "threshold",
];
function publicAuditData(d) {
  const o = {};
  for (const k of AUDIT_SAFE) if (d?.[k] !== undefined) o[k] = d[k];
  if (d?.totalZat !== undefined) o.totalZat = Number(d.totalZat);
  if (Array.isArray(d?.items)) o.itemCount = d.items.length;
  else if (Array.isArray(d?.bountyIds)) o.itemCount = d.bountyIds.length;
  return o;
}

router.get(
  "/:teamId/passkey-activity",
  authenticate,
  requireTeamLeader,
  async (req, res) => {
    try {
      const { teamId } = req.params;
      const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 50), 100);
      const cursor = parseInt(req.query.cursor) || null;

      const [proposals, approvals] = await Promise.all([
        prisma.payoutProposal.findMany({
          where: { teamId },
          select: { id: true },
        }),
        prisma.recoveryApproval.findMany({
          where: { teamId },
          select: { id: true },
        }),
      ]);
      const payoutIds = proposals.map((p) => p.id);
      const recoveryIds = approvals.map((a) => a.id);

      const kind = req.query.kind;
      const payoutOr = [{ proposalId: { in: payoutIds } }];
      const recoveryOr = [
        { proposalId: { in: recoveryIds }, event: { startsWith: "recovery." } },
      ];

      const OR =
        kind === "recovery"
          ? recoveryOr
          : kind === "payout"
            ? payoutOr
            : [...payoutOr, ...recoveryOr];

      const rows = await prisma.payoutAudit.findMany({
        where: {
          ...(cursor && { id: { lt: cursor } }),
          OR,
        },
        orderBy: { id: "desc" },
        take: limit + 1,
      });

      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const events = page.map((r) => ({
        id: r.id,
        at: r.at,
        event: r.event,
        actorId: r.actorId,
        proposalId: r.proposalId,
        data: publicAuditData(r.data),
      }));

      const ids = new Set();
      for (const e of events) {
        [e.actorId, e.data.candidateId, e.data.executorId, e.data.revealerId]
          .filter(Boolean)
          .forEach((id) => ids.add(id));
      }
      const users = await prisma.user.findMany({
        where: { id: { in: [...ids] } },
        select: { id: true, name: true, nickname: true, avatar: true },
      });

      res.set("Cache-Control", "no-store");
      res.json({
        events,
        users: Object.fromEntries(users.map((u) => [u.id, u])),
        nextCursor: hasMore ? page[page.length - 1].id : null,
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to fetch passkey activity" });
    }
  },
);

// ─── Team Activity ───────────────────────────────────────────────────────────

router.get("/:teamId/applications", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    const member =
      req.user.role === "ADMIN"
        ? true
        : await getTeamMember(teamId, req.user.id);

    if (!member) {
      return res.status(403).json({
        error: "Access denied",
      });
    }

    const applications = await prisma.bountyApplication.findMany({
      where: {
        bounty: {
          teamId,
        },
      },
      include: {
        applicantUser: {
          select: {
            id: true,
            name: true,
            nickname: true,
            email: true,
            avatar: true,
          },
        },
        bounty: {
          select: {
            id: true,
            title: true,
          },
        },
      },
      orderBy: {
        appliedAt: "desc",
      },
    });

    res.json({
      success: true,
      applications,
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to fetch team applications",
    });
  }
});

router.get("/:teamId/submissions", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    const member =
      req.user.role === "ADMIN"
        ? true
        : await getTeamMember(teamId, req.user.id);

    if (!member) {
      return res.status(403).json({
        error: "Access denied",
      });
    }

    const submissions = await prisma.workSubmission.findMany({
      where: {
        bounty: {
          teamId,
        },
      },
      include: {
        submitterUser: {
          select: {
            id: true,
            name: true,
            nickname: true,
            email: true,
            avatar: true,
          },
        },
        bounty: {
          select: {
            id: true,
            title: true,
          },
        },
      },
      orderBy: {
        submittedAt: "desc",
      },
    });

    res.json({
      success: true,
      submissions,
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to fetch team submissions",
    });
  }
});

// ─── Team Logo ───────────────────────────────────────────────────────────────

router.post(
  "/:teamId/logo",
  authenticate,
  imageUpload.single("logo"),
  handleUploadError,
  async (req, res) => {
    try {
      const { teamId } = req.params;

      if (!(await requireTeamAdmin(teamId, req, res))) return;

      if (!req.file) {
        return res.status(400).json({
          error: "No image file provided",
        });
      }

      const team = await prisma.team.findUnique({
        where: {
          id: teamId,
        },
      });

      if (!team) {
        return res.status(404).json({
          error: "Team not found",
        });
      }

      const pinataResult = await uploadToPinata(req.file);

      const cid = pinataResult.cid;

      if (!cid) {
        throw new Error("Pinata did not return a CID");
      }

      const updated = await prisma.team.update({
        where: {
          id: teamId,
        },
        data: {
          logo: cid,
        },
        include: {
          members: true,
          wallet: true,
        },
      });

      await invalidateTeamBounties(teamId);

      await broadcastTeamEvent(
        "team_updated",
        serializeTeam(updated),
        updated.id,
        req.user.id,
      );
      res.json({
        success: true,
        logo: toMediaUrl(cid),
        team: serializeTeam(updated),
      });
    } catch (err) {
      console.error("Pinata team logo upload failed:", err);

      // Refused file content is the uploader's to fix; anything else is ours.
      if (err.status === 400) return res.status(400).json({ error: err.message });
      res.status(500).json({
        error: "Failed to upload team logo",
      });
    }
  },
);

router.delete("/:teamId/logo", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;

    if (!(await requireTeamAdmin(teamId, req, res))) return;

    const team = await prisma.team.findUnique({
      where: {
        id: teamId,
      },
    });

    if (!team) {
      return res.status(404).json({
        error: "Team not found",
      });
    }

    if (team.logo?.startsWith("/uploads/team-logos/")) {
      const oldPath = path.join(process.cwd(), team.logo);

      await fs.unlink(oldPath).catch(() => {});
    }

    const updated = await prisma.team.update({
      where: {
        id: teamId,
      },
      data: {
        logo: null,
      },
      include: {
        members: true,
        wallet: true,
      },
    });

    await invalidateTeamBounties(teamId);

    await broadcastTeamEvent(
      "team_updated",
      serializeTeam(updated),
      updated.id,
      req.user.id,
    );
    res.json({ success: true, team: serializeTeam(updated) });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to remove team logo",
    });
  }
});

router.post(
  "/:teamId/banner",
  authenticate,
  bannerUpload.single("banner"),
  handleUploadError,
  async (req, res) => {
    try {
      const { teamId } = req.params;

      if (!(await requireTeamAdmin(teamId, req, res))) return;

      if (!req.file) {
        return res.status(400).json({
          error: "No image file provided",
        });
      }

      const team = await prisma.team.findUnique({
        where: { id: teamId },
      });

      if (!team) {
        return res.status(404).json({
          error: "Team not found",
        });
      }

      const pinataResult = await uploadToPinata(req.file);
      const cid = pinataResult.cid;

      if (!cid) {
        throw new Error("Pinata did not return a CID");
      }

      const updated = await prisma.team.update({
        where: { id: teamId },
        data: { banner: cid },
        include: {
          members: true,
          wallet: true,
        },
      });

      await invalidateTeamBounties(teamId);

      await broadcastTeamEvent(
        "team_updated",
        serializeTeam(updated),
        updated.id,
        req.user.id,
      );
      res.json({
        success: true,
        banner: toMediaUrl(cid),
        team: serializeTeam(updated),
      });
    } catch (err) {
      console.error("Pinata team banner upload failed:", err);

      // Refused file content is the uploader's to fix; anything else is ours.
      if (err.status === 400) return res.status(400).json({ error: err.message });
      res.status(500).json({
        error: "Failed to upload team banner",
      });
    }
  },
);

router.delete("/:teamId/banner", authenticate, async (req, res) => {
  try {
    const { teamId } = req.params;
    if (!(await requireTeamAdmin(teamId, req, res))) return;

    const team = await prisma.team.findUnique({ where: { id: teamId } });
    if (!team) return res.status(404).json({ error: "Team not found" });

    const updated = await prisma.team.update({
      where: { id: teamId },
      data: { banner: null },
      include: { members: true, wallet: true },
    });

    await invalidateTeamBounties(teamId);
    await broadcastTeamEvent(
      "team_updated",
      serializeTeam(updated),
      updated.id,
      req.user.id,
    );

    res.json({ success: true, team: serializeTeam(updated) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to remove team banner" });
  }
});

// BigInt doesn't survive res.json.
const serializeTxRecord = (record) => ({
  ...record,
  amountZat: Number(record.amountZat),
});

// Clean failure before anything reached the network: record it, put the bounties
// back in the payable set, and put their approved rounds back to DECIDED.
async function releaseTeamClaim(batchKey, bountyIds, errorDetail, raw) {
  await prisma.$transaction([
    prisma.transaction.updateMany({
      where: { batchKey },
      data: {
        status: "FAILED",
        errorDetail: errorDetail || null,
        rawResult: raw || null,
        settledAt: new Date(),
      },
    }),
    prisma.bounty.updateMany({
      where: { id: { in: bountyIds } },
      data: { paymentInFlight: false },
    }),
    prisma.payoutProposal.updateMany({
      where: { bountyIds: { hasSome: bountyIds }, status: "EXECUTED" },
      data: { status: "DECIDED", executedAt: null },
    }),
  ]);
  await Promise.all(bountyIds.map((id) => invalidateBounty(id)));
}

// ─── Internal Zcash helper ───────────────────────────────────────────────────

/**
 * Build the params object expected by the Zingo utilities.
 *
 * walletId is the source of truth for the wallet's filesystem location.
 * There is intentionally NO path construction based on teamId/accountName.
 */
async function buildTeamParams(teamId, wallet) {
  const params = await prisma.zcashParams.findFirst({
    where: {
      teamId,
      accountName: wallet.accountName,
    },
  });

  if (!params) {
    throw new Error("Team wallet ZcashParams not found");
  }

  return {
    chain: wallet.chain,
    serverUrl: wallet.serverUrl,
    accountName: wallet.accountName,
    walletId: params.walletId,
    dataDir: getWalletDataDir(params.walletId),
  };
}

module.exports = router;
