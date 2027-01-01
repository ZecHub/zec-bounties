// routes/payoutKeys.routes.js  (mount at /api/payout-keys)
// Passkey enrollment for payout approvers. A session token alone must never be enough
// to get a working passkey, or a stolen session could pay out. So a new key is active:
//   - at once, if one of the user's ACTIVE passkeys signs for it;
//   - otherwise (first or lost passkey) when a colleague approves it with THEIR passkey;
//   - or at once, if a platform admin relaxed the rules for that account, signing with
//     THEIR passkey (one new key, within a day);
//   - or, if nobody does, after REVIEW_MS. Colleagues can veto it until then.
// Removing an active key takes a passkey signature too, so a stolen session can't turn
// an approver who has a passkey into one who "lost" it.
const express = require("express");
const prisma = require("../prisma/client");
const { authenticate, isAdmin } = require("../middleware/auth");
const { appendAudit } = require("../utils/payoutAudit");
const {
  registrationOptions,
  verifyRegistration,
} = require("../utils/payoutPasskeys");
const {
  PAYOUT_THRESHOLD,
  TEAM_APPROVER_ROLES,
  isApprover,
  getEligibleApprovers,
  getColleagueApprovers,
  notifyApprovers,
} = require("../utils/payoutProposals");

const stepUp = require("../utils/payoutKeyStepUp");

const router = express.Router();

// How long an unapproved key waits. This is the only thing between a stolen session
// and a payout when no colleague is around, so production can't go below 24 hours.
const REVIEW_HOURS = Number(process.env.PAYOUT_KEY_REVIEW_HOURS ?? 24);
const REVIEW_MS =
  (process.env.NODE_ENV === "production"
    ? Math.max(24, REVIEW_HOURS || 0)
    : REVIEW_HOURS || 0) *
  3600 *
  1000;

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const who = (u) => u?.nickname || u?.name || "An approver";
const present = (k) => ({
  id: k.id,
  label: k.label,
  createdAt: k.createdAt,
  activatesAt: k.activatesAt,
  revokedAt: k.revokedAt,
  ...(k.user && { user: k.user }),
});

// Bootstrap rule (no env flag, no restart): until the first payout round has ever been
// opened AND while fewer than PAYOUT_THRESHOLD approvers hold a key, nobody can reach
// quorum, so new keys activate immediately. After that new keys need a signature or review.
// It closes by itself once enough approvers have enrolled.
async function activationTime(db) {
  if ((await db.payoutProposal.count()) === 0) {
    const holders = await db.approverKey.groupBy({
      by: ["userId"],
      where: { revokedAt: null },
    });
    if (holders.length < PAYOUT_THRESHOLD)
      return { at: new Date(), bootstrap: true };
  }
  return { at: new Date(Date.now() + REVIEW_MS), bootstrap: false };
}

async function requireApprover(user) {
  if (!(await isApprover(prisma, user)))
    throw httpError(403, "Only payout approvers can register passkeys");
}

// Whose pending keys this user may veto: approvers they share a pool with. A team
// leader can't veto a global admin who also leads their team, because that key
// approves the admin's own platform payouts too. Other admins can.
async function vetoableIds(user) {
  const colleagues = await getColleagueApprovers(prisma, user);
  if (user.role === "ADMIN") return colleagues;
  const admins = new Set(await getEligibleApprovers(prisma, null));
  return colleagues.filter((id) => !admins.has(id));
}

// The reverse: who may veto this user's keys, and so hears about them.
async function vetoerIds(user) {
  if (user.role !== "ADMIN") return getColleagueApprovers(prisma, user);
  const admins = await getEligibleApprovers(prisma, null);
  return admins.filter((id) => id !== user.id);
}

// Whose pending key this user may APPROVE. Narrower than the veto: a key works in every
// pool its owner belongs to, so the approver must belong to all of them. Otherwise
// someone could pull a victim into their own team and approve a key for the victim's.
async function canApproveFor(user, owner) {
  if (owner.id === user.id) return false;
  if (owner.role === "ADMIN") return user.role === "ADMIN";
  const teamsLedBy = async (userId) =>
    (
      await prisma.teamMember.findMany({
        where: { userId, role: { in: TEAM_APPROVER_ROLES } },
        select: { teamId: true },
      })
    ).map((m) => m.teamId);
  const [theirs, mine] = await Promise.all([
    teamsLedBy(owner.id),
    teamsLedBy(user.id),
  ]);
  return theirs.length > 0 && theirs.every((id) => mine.includes(id));
}

async function pendingKeyToApprove(req) {
  await requireApprover(req.user);
  const key = await prisma.approverKey.findUnique({
    where: { id: req.params.id },
    include: {
      user: { select: { id: true, name: true, nickname: true, role: true } },
    },
  });
  if (!key || key.revokedAt) throw httpError(404, "Key not found");
  if (!(await canApproveFor(req.user, key.user)))
    throw httpError(403, "Not allowed");
  if (key.activatesAt <= new Date())
    throw httpError(409, "That passkey is already active");
  return key;
}

// My keys, plus other approvers' still-pending keys (so you can veto a suspicious one)
router.get(
  "/",
  authenticate,
  wrap(async (req, res) => {
    await requireApprover(req.user);
    const mine = await prisma.approverKey.findMany({
      where: { userId: req.user.id, revokedAt: null },
      orderBy: { createdAt: "desc" },
    });
    const colleagues = await vetoableIds(req.user);
    const pending = await prisma.approverKey.findMany({
      where: {
        userId: { in: colleagues },
        revokedAt: null,
        activatesAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
      include: {
        user: { select: { id: true, name: true, nickname: true, role: true } },
      },
    });
    const iCanSign = mine.some((k) => k.activatesAt <= new Date());
    // Colleagues' working keys that my passkey could remove, for someone who lost theirs
    const removable = iCanSign
      ? await prisma.approverKey.findMany({
          where: {
            userId: { in: colleagues },
            revokedAt: null,
            activatesAt: { lte: new Date() },
          },
          orderBy: { createdAt: "desc" },
          include: {
            user: {
              select: { id: true, name: true, nickname: true, role: true },
            },
          },
        })
      : [];
    const mayRemove = await Promise.all(
      removable.map((k) => canApproveFor(req.user, k.user)),
    );
    res.json({
      mine: mine.map(present),
      relaxedUntil: await stepUp.relaxedUntil(prisma, req.user.id),
      colleagues: removable
        .filter((_, i) => mayRemove[i])
        .map((k) => {
          const { role, ...user } = k.user;
          return present({ ...k, user });
        }),
      pending: await Promise.all(
        pending.map(async (k) => {
          const { role, ...user } = k.user;
          return {
            ...present({ ...k, user }),
            canApprove: iCanSign && (await canApproveFor(req.user, k.user)),
          };
        }),
      ),
    });
  }),
);

router.post(
  "/register/options",
  authenticate,
  wrap(async (req, res) => {
    await requireApprover(req.user);
    const existing = await prisma.approverKey.findMany({
      where: { userId: req.user.id, revokedAt: null },
    });
    const options = await registrationOptions(req.user, existing);
    await prisma.payoutChallenge.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    const row = await prisma.payoutChallenge.create({
      data: {
        userId: req.user.id,
        kind: "reg",
        challenge: options.challenge,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      },
    });
    // With an active passkey, adding another takes its signature
    const relaxed = await stepUp.relaxedUntil(prisma, req.user.id);
    const confirm = relaxed
      ? null
      : await stepUp.issue(prisma, req.user.id, stepUp.contexts.enroll(row.id));
    res.json({ challengeId: row.id, options, stepUp: confirm });
  }),
);

router.post(
  "/register/verify",
  authenticate,
  wrap(async (req, res) => {
    await requireApprover(req.user);
    const { challengeId, response, label } = req.body;
    if (typeof challengeId !== "string" || !response)
      throw httpError(400, "challengeId and response required");

    const hasActiveKey =
      (await stepUp.activeKeys(prisma, req.user.id)).length > 0;
    const relaxed =
      !req.body.stepUp &&
      (await stepUp.relaxedUntil(prisma, req.user.id)) !== null;
    if (hasActiveKey && !relaxed)
      await stepUp.consume(
        prisma,
        req.user.id,
        stepUp.contexts.enroll(challengeId),
        req.body.stepUp,
      );

    const row = await prisma.payoutChallenge.findFirst({
      where: {
        id: challengeId,
        userId: req.user.id,
        kind: "reg",
        expiresAt: { gt: new Date() },
      },
    });
    if (!row) throw httpError(400, "Registration expired; try again");
    const used = await prisma.payoutChallenge.deleteMany({
      where: { id: row.id },
    });
    if (used.count !== 1) throw httpError(400, "Registration already used");

    const credential = await verifyRegistration(response, row.challenge);
    const { at: activatesAt, bootstrap } =
      hasActiveKey || relaxed
        ? { at: new Date(), bootstrap: false }
        : await activationTime(prisma);

    const key = await prisma.$transaction(async (tx) => {
      // Used up here, so two requests at once can't both get a key out of it
      if (relaxed && !(await stepUp.endRelax(tx, req.user.id)))
        throw httpError(409, "That permission was already used or turned off");
      const k = await tx.approverKey.create({
        data: {
          userId: req.user.id,
          credentialId: credential.id,
          publicKey: Buffer.from(credential.publicKey),
          counter: credential.counter ?? 0,
          transports: credential.transports ?? [],
          label:
            typeof label === "string"
              ? label.trim().slice(0, 60) || null
              : null,
          activatesAt,
        },
      });
      await appendAudit(tx, "key.enrolled", {
        actorId: req.user.id,
        data: {
          keyId: k.id,
          activatesAt: activatesAt.toISOString(),
          bootstrap,
          signedByExistingKey: hasActiveKey && !relaxed,
          relaxed,
        },
      });
      return k;
    });

    const pending = activatesAt > new Date();
    await Promise.all([
      notifyApprovers(prisma, await vetoerIds(req.user), {
        subject: "New payout approver passkey",
        text: `${who(req.user)} registered a passkey for payout approvals. ${
          pending
            ? `It activates ${activatesAt.toISOString()} unless someone approves it sooner. Check with them outside the site before you approve it. If it isn't theirs, veto it from the payouts panel.`
            : "It is active now. If they don't recognise it, cancel any open payouts."
        }`,
      }),
      notifyApprovers(prisma, [req.user.id], {
        subject: "A payout passkey was added to your account",
        text: `A passkey for payout approvals was added to your account. If this wasn't you, someone has access to it: revoke the passkey from the payouts panel, sign out everywhere, and tell the other approvers.`,
      }),
    ]);

    res.status(201).json(present(key));
  }),
);

// Something to sign before handing out payout power: making a site admin, or inviting
// team leaders. Those accounts can approve passkeys and payouts, so with only a login
// a stolen session could bring in an accomplice. The routes that do it check the
// signature, and who is allowed.
router.post(
  "/confirm/options",
  authenticate,
  wrap(async (req, res) => {
    await requireApprover(req.user);
    const { action, userId, teamId, userIds, emails } = req.body ?? {};
    let context;
    if (action === "promote" && typeof userId === "string")
      context = stepUp.contexts.promote(userId);
    else if (action === "invite" && typeof teamId === "string")
      context = stepUp.contexts.invite(teamId, { userIds, emails });
    else throw httpError(400, "Unknown action");
    const confirm = await stepUp.issue(prisma, req.user.id, context);
    if (!confirm)
      throw httpError(
        403,
        "Set up your payout passkey first, then you can do this",
      );
    res.json(confirm);
  }),
);

// ── Relaxing the rules for one account (platform admins) ──
// Turning it on takes the admin's passkey, so a stolen admin session can't open an
// account up. Turning it off doesn't: that only makes things stricter.
async function accountToRelax(req) {
  if (req.params.userId === req.user.id)
    throw httpError(400, "Another admin has to do this for your own account");
  const user = await prisma.user.findUnique({
    where: { id: req.params.userId },
    select: { id: true, name: true, nickname: true, role: true },
  });
  if (!user || !(await isApprover(prisma, user)))
    throw httpError(404, "That account doesn't approve payouts");
  return user;
}

router.get(
  "/relaxed",
  authenticate,
  isAdmin,
  wrap(async (req, res) => {
    const leaders = await prisma.teamMember.findMany({
      where: { role: { in: TEAM_APPROVER_ROLES } },
      select: { userId: true, team: { select: { name: true } } },
    });
    const teams = {};
    for (const l of leaders) (teams[l.userId] ||= []).push(l.team?.name);
    const users = await prisma.user.findMany({
      where: {
        OR: [{ role: "ADMIN" }, { id: { in: Object.keys(teams) } }],
        NOT: { id: req.user.id },
      },
      select: { id: true, name: true, nickname: true, role: true },
      orderBy: { name: "asc" },
    });
    const keys = await prisma.approverKey.findMany({
      where: {
        userId: { in: users.map((u) => u.id) },
        revokedAt: null,
        activatesAt: { lte: new Date() },
      },
      select: { userId: true },
    });
    const withKey = new Set(keys.map((k) => k.userId));
    const relaxed = await stepUp.relaxedAccounts(prisma);
    res.json(
      users.map((u) => ({
        ...u,
        teams: (teams[u.id] ?? []).filter(Boolean),
        hasPasskey: withKey.has(u.id),
        relaxedUntil: relaxed[u.id] ?? null,
      })),
    );
  }),
);

router.post(
  "/relaxed/:userId/options",
  authenticate,
  isAdmin,
  wrap(async (req, res) => {
    const user = await accountToRelax(req);
    const confirm = await stepUp.issue(
      prisma,
      req.user.id,
      stepUp.contexts.relax(user.id),
    );
    if (!confirm) throw httpError(403, "Set up your own payout passkey first");
    res.json(confirm);
  }),
);

router.post(
  "/relaxed/:userId",
  authenticate,
  isAdmin,
  wrap(async (req, res) => {
    const user = await accountToRelax(req);
    await stepUp.consume(
      prisma,
      req.user.id,
      stepUp.contexts.relax(user.id),
      req.body?.stepUp,
    );
    const relaxedUntil = await prisma.$transaction(async (tx) => {
      const until = await stepUp.relax(tx, user.id, req.user.id);
      await appendAudit(tx, "key.relaxed", {
        actorId: req.user.id,
        data: { userId: user.id, until: until.toISOString() },
      });
      return until;
    });
    const others = (await vetoerIds(user)).filter((id) => id !== req.user.id);
    await Promise.all([
      notifyApprovers(prisma, others, {
        subject: "Passkey rules relaxed for an approver",
        text: `${who(req.user)} let ${who(user)} add one payout passkey without the usual checks, until ${relaxedUntil.toISOString()}. If this looks wrong, ask a site admin to turn it off in Settings.`,
      }),
      notifyApprovers(prisma, [user.id], {
        subject: "You can add a new payout passkey",
        text: `${who(req.user)} let you add one new payout passkey without your old one, until ${relaxedUntil.toISOString()}. If you didn't ask for this, tell them straight away.`,
      }),
    ]);
    res.json({ relaxedUntil });
  }),
);

router.delete(
  "/relaxed/:userId",
  authenticate,
  isAdmin,
  wrap(async (req, res) => {
    await prisma.$transaction(async (tx) => {
      if (await stepUp.endRelax(tx, req.params.userId))
        await appendAudit(tx, "key.relax_ended", {
          actorId: req.user.id,
          data: { userId: req.params.userId },
        });
    });
    res.json({ relaxedUntil: null });
  }),
);

// Approve a colleague's pending key so it works at once. Signed, so a stolen session
// can't approve its own way in.
router.post(
  "/:id/approve/options",
  authenticate,
  wrap(async (req, res) => {
    const key = await pendingKeyToApprove(req);
    const confirm = await stepUp.issue(
      prisma,
      req.user.id,
      stepUp.contexts.approve(key.id),
    );
    if (!confirm)
      throw httpError(403, "You need an active payout passkey to approve one");
    res.json(confirm);
  }),
);

router.post(
  "/:id/approve",
  authenticate,
  wrap(async (req, res) => {
    const key = await pendingKeyToApprove(req);
    await stepUp.consume(
      prisma,
      req.user.id,
      stepUp.contexts.approve(key.id),
      req.body.stepUp,
    );
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      // Loses to a veto that lands first
      const { count } = await tx.approverKey.updateMany({
        where: { id: key.id, revokedAt: null, activatesAt: { gt: now } },
        data: { activatesAt: now },
      });
      if (count !== 1)
        throw httpError(409, "That passkey is no longer pending");
      await appendAudit(tx, "key.approved", {
        actorId: req.user.id,
        data: { keyId: key.id, ownerId: key.userId },
      });
    });
    const others = (await vetoerIds(key.user)).filter(
      (id) => id !== req.user.id,
    );
    await notifyApprovers(prisma, [...others, key.userId], {
      subject: "Payout approver passkey approved",
      text: `${who(req.user)} approved ${who(key.user)}'s new payout passkey. It can approve payouts now.`,
    });
    res.json(present({ ...key, user: undefined, activatesAt: now }));
  }),
);

// An ACTIVE passkey stays set: a login can't remove it, only a signature from another
// of the owner's passkeys (or the same one), or from a colleague who may approve for
// them. Otherwise a stolen session could clear the way for a passkey of its own.
// A PENDING one can be dropped by its owner or vetoed by a colleague without signing.
async function keyToRevoke(req) {
  await requireApprover(req.user);
  const key = await prisma.approverKey.findUnique({
    where: { id: req.params.id },
    include: {
      user: { select: { id: true, name: true, nickname: true, role: true } },
    },
  });
  if (!key || key.revokedAt) throw httpError(404, "Key not found");
  const own = key.userId === req.user.id;
  const active = key.activatesAt <= new Date();
  const allowed =
    own ||
    (active
      ? await canApproveFor(req.user, key.user)
      : (await vetoableIds(req.user)).includes(key.userId));
  if (!allowed) throw httpError(403, "Not allowed");
  // Your last working passkey stays set. To change device, add the new one first; if
  // it's lost, a colleague removes it.
  if (own && active) {
    const working = await stepUp.activeKeys(prisma, req.user.id);
    if (working.length < 2)
      throw httpError(
        409,
        "This is your only passkey, so it stays set. Add another one first",
      );
  }
  return { key, own, active };
}

router.post(
  "/:id/revoke/options",
  authenticate,
  wrap(async (req, res) => {
    const { key, active } = await keyToRevoke(req);
    if (!active) return res.json(null); // nothing to sign
    const confirm = await stepUp.issue(
      prisma,
      req.user.id,
      stepUp.contexts.revoke(key.id),
    );
    if (!confirm)
      throw httpError(403, "You need an active payout passkey to remove one");
    res.json(confirm);
  }),
);

router.post(
  "/:id/revoke",
  authenticate,
  wrap(async (req, res) => {
    const { key, own, active } = await keyToRevoke(req);
    if (active)
      await stepUp.consume(
        prisma,
        req.user.id,
        stepUp.contexts.revoke(key.id),
        req.body?.stepUp,
      );

    await prisma.$transaction(async (tx) => {
      await tx.approverKey.update({
        where: { id: key.id },
        data: { revokedAt: new Date(), revokedById: req.user.id },
      });
      await appendAudit(tx, "key.revoked", {
        actorId: req.user.id,
        data: { keyId: key.id, ownerId: key.userId, own },
      });
    });

    const colleagues = await vetoerIds(key.user);
    await notifyApprovers(
      prisma,
      [...colleagues.filter((id) => id !== req.user.id), key.userId],
      {
        subject: "Payout approver passkey revoked",
        text: `${who(req.user)} revoked ${own ? "their own" : `${who(key.user)}'s`} payout approval passkey.`,
      },
    );

    res.json({ success: true });
  }),
);

router.use((err, req, res, next) => {
  if (err.status)
    return res
      .status(err.status)
      .json({ error: err.message, ...(err.code && { code: err.code }) });
  if (err.code === "P2002")
    return res
      .status(409)
      .json({ error: "That passkey is already registered" });
  console.error("payout-keys error:", err);
  res.status(500).json({ error: "Passkey request failed (see server log)" });
});

module.exports = router;
