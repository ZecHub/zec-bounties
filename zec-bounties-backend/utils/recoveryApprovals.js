const crypto = require("crypto");
const {
  RP_ID,
  b64u,
  verifyAssertionForChallenge,
} = require("./payoutPasskeys");
const { appendAudit } = require("./payoutAudit");

const RECOVERY_THRESHOLD = 3;
// Seed recovery hands back the raw 24-word wallet seed, so the control must
// never be satisfiable by a single actor. RECOVERY_THRESHOLD is the TOTAL
// number of signatures, the requester's own included (3 = you + 2 others).
// The requester's signature is required but can never stand in for another
// approver's: at least RECOVERY_MIN_SIGNERS distinct OTHER approvers must
// also sign, and a round that cannot reach that is refused at creation.
const RECOVERY_MIN_SIGNERS = 2;
const OPEN_TTL_MS = 30 * 60 * 1000;
const APPROVED_TTL_MS = 10 * 60 * 1000; // window to reveal once approved

// eligibleCount is the number of eligible approvers EXCLUDING the requester.
// How many of those OTHER approvers must sign: at least RECOVERY_MIN_SIGNERS
// (never fewer, so a lone owner can never self-clear the round) and at most
// RECOVERY_THRESHOLD - 1, because the requester supplies the last signature.
// When eligibleCount is below the floor the creation guard refuses the round
// rather than opening an unmeetable one.
const requiredOthers = (eligibleCount) =>
  Math.max(
    1,
    Math.min(
      RECOVERY_THRESHOLD - 1,
      Math.max(RECOVERY_MIN_SIGNERS, eligibleCount),
    ),
  );

// Total signatures needed, the requester's included (the "x / N" shown in the UI).
const requiredSignatures = (eligibleCount) => requiredOthers(eligibleCount) + 1;

// Decides whether a round may open and with what threshold. Throws {status}.
// The requester signs too, so they must be an eligible approver holding an
// active passkey, and enough OTHER approvers must hold one as well.
async function planRound(db, requesterId, approverIds) {
  if (!approverIds.includes(requesterId))
    throw httpError(
      409,
      "You are not an eligible approver for this wallet, so you cannot sign your own recovery round.",
    );
  if (!(await hasPasskey(db, requesterId)))
    throw httpError(
      409,
      "You need an active payout passkey to request recovery, because you sign the round too.",
    );

  const others = approverIds.filter((id) => id !== requesterId);
  const needed = requiredOthers(others.length);
  const keyed = [];
  for (const id of others) if (await hasPasskey(db, id)) keyed.push(id);
  if (keyed.length < needed)
    throw httpError(
      409,
      `${needed} other approvers need an active payout passkey (enrolled and past the activation delay), plus you; only ${keyed.length} have one.`,
    );
  return { threshold: needed + 1, othersNeeded: needed };
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// Only a team's leaders (OWNER and ADMIN) approve a seed recovery. A plain
// MEMBER does not. Unlike payouts, neither does a platform admin who leads the
// team: this reveals the whole wallet.
const RECOVERY_APPROVER_ROLES = ["OWNER", "ADMIN"];

async function getEligibleApproverIds(db, teamId) {
  const members = await db.teamMember.findMany({
    where: {
      teamId,
      role: { in: RECOVERY_APPROVER_ROLES },
      user: { role: { not: "ADMIN" } },
    },
    select: { userId: true },
  });
  return members.map((m) => m.userId);
}

async function expireStaleRecoveryApprovals(db, teamId) {
  await db.recoveryApproval.updateMany({
    where: {
      teamId,
      status: { in: ["OPEN", "APPROVED"] },
      expiresAt: { lt: new Date() },
    },
    data: { status: "EXPIRED" },
  });
}

// ── Passkeys (reuses ApproverKey / PayoutChallenge) ─────────────────────────

const activeKeys = (db, userId) =>
  db.approverKey.findMany({
    where: { userId, revokedAt: null, activatesAt: { lte: new Date() } },
  });

const pin = (k) => ({
  id: k.id,
  credentialId: k.credentialId,
  publicKey: Buffer.from(k.publicKey).toString("base64url"),
  transports: k.transports,
});

async function hasPasskey(db, userId) {
  return (
    (await db.approverKey.count({
      where: { userId, revokedAt: null, activatesAt: { lte: new Date() } },
    })) > 0
  );
}

// Only immutable fields go in the message (expiresAt changes on approval).
function recoveryMessage(a, voteNonce) {
  return JSON.stringify({
    v: 1,
    domain: "zec-bounties/team-recovery",
    approval: a.id,
    team: a.teamId,
    requester: a.requesterId,
    threshold: a.threshold,
    approvers: [...a.approverIds].sort(),
    createdAt: new Date(a.createdAt).toISOString(),
    voteNonce,
  });
}

const recoveryChallenge = (a, voteNonce) =>
  b64u(
    crypto.createHash("sha256").update(recoveryMessage(a, voteNonce)).digest(),
  );

async function issueRecoveryChallenge(db, userId, approval) {
  const keys = await activeKeys(db, userId);
  if (!keys.length) throw httpError(403, "You have no active payout passkey");

  const voteNonce = crypto.randomBytes(16).toString("hex");
  const challenge = recoveryChallenge(approval, voteNonce);
  await db.payoutChallenge.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
  const row = await db.payoutChallenge.create({
    data: {
      userId,
      kind: "recovery",
      proposalId: approval.id, // no FK; just the round id
      voteNonce,
      challenge,
      expiresAt: new Date(Date.now() + 2 * 60 * 1000),
    },
  });

  return {
    challengeId: row.id,
    message: recoveryMessage(approval, voteNonce),
    options: {
      challenge,
      rpId: RP_ID,
      timeout: 60000,
      userVerification: "required",
      allowCredentials: keys.map((k) => ({
        id: k.credentialId,
        type: "public-key",
        transports: k.transports,
      })),
    },
  };
}

// Consumes the challenge, verifies the assertion, bumps the key counter and
// stores the signature. Throws {status} errors.
async function recordRecoverySignature(
  prisma,
  approval,
  userId,
  challengeId,
  assertion,
) {
  if (typeof challengeId !== "string" || !assertion)
    throw httpError(400, "challengeId and assertion required");

  return prisma.$transaction(async (tx) => {
    const ch = await tx.payoutChallenge.findFirst({
      where: {
        id: challengeId,
        userId,
        kind: "recovery",
        proposalId: approval.id,
        expiresAt: { gt: new Date() },
      },
    });
    if (!ch) throw httpError(400, "Signing request expired; try again");
    const used = await tx.payoutChallenge.deleteMany({ where: { id: ch.id } });
    if (used.count !== 1) throw httpError(400, "Signing request already used");

    const keyRow = await tx.approverKey.findFirst({
      where: {
        userId,
        credentialId: assertion.id,
        revokedAt: null,
        activatesAt: { lte: new Date() },
      },
    });
    if (!keyRow)
      throw httpError(400, "That passkey is not one of your active keys");

    let result;
    try {
      result = await verifyAssertionForChallenge({
        challenge: recoveryChallenge(approval, ch.voteNonce),
        assertion,
        key: pin(keyRow),
        counter: keyRow.counter,
      });
    } catch {
      throw httpError(400, "Passkey signature rejected");
    }
    if (!result.ok) throw httpError(400, "Passkey signature rejected");

    await tx.approverKey.update({
      where: { id: keyRow.id },
      data: { counter: Math.max(keyRow.counter, result.newCounter) },
    });
    await tx.recoveryApprovalSignature.create({
      data: {
        approvalId: approval.id,
        userId,
        keyId: keyRow.id,
        voteNonce: ch.voteNonce,
        assertion,
      },
    });
    await appendAudit(tx, "recovery.vote", {
      actorId: userId,
      proposalId: approval.id,
      data: {
        teamId: approval.teamId,
        revealerId: approval.requesterId,
        keyId: keyRow.id,
      },
    });
  });
}

// Re-verifies every stored signature. A row counts only if its signer is a
// still-eligible approver from the snapshot and holds the non-revoked key that
// signed. The total is the requester's own signature (if valid) plus OTHER
// approvers' signatures, with the others capped at threshold - 1, so neither
// the requester alone nor a crowd of others without the requester can reach the
// threshold: it needs the requester and enough distinct other approvers.
async function countValidSignatures(db, approval) {
  const [sigs, eligibleNow] = await Promise.all([
    db.recoveryApprovalSignature.findMany({
      where: { approvalId: approval.id },
    }),
    getEligibleApproverIds(db, approval.teamId),
  ]);
  const eligible = new Set(eligibleNow);
  const keys = await db.approverKey.findMany({
    where: { id: { in: sigs.map((s) => s.keyId) }, revokedAt: null },
  });
  const keyById = new Map(keys.map((k) => [k.id, k]));

  let others = 0;
  let requesterSigned = false;
  for (const s of sigs) {
    if (!approval.approverIds.includes(s.userId) || !eligible.has(s.userId))
      continue;
    const k = keyById.get(s.keyId);
    if (!k || k.userId !== s.userId) continue;
    try {
      const r = await verifyAssertionForChallenge({
        challenge: recoveryChallenge(approval, s.voteNonce),
        assertion: s.assertion,
        key: pin(k),
      });
      if (!r.ok) continue;
      if (s.userId === approval.requesterId) requesterSigned = true;
      else others++;
    } catch {
      /* invalid signature, not counted */
    }
  }
  return Math.min(others, Math.max(0, approval.threshold - 1)) +
    (requesterSigned ? 1 : 0);
}

async function serializeRecoveryApproval(db, approval) {
  const [signatures, users] = await Promise.all([
    db.recoveryApprovalSignature.findMany({
      where: { approvalId: approval.id },
      select: { userId: true },
    }),
    db.user.findMany({
      where: { id: { in: approval.approverIds } },
      select: { id: true, name: true, nickname: true, avatar: true },
    }),
  ]);
  return {
    id: approval.id,
    teamId: approval.teamId,
    requesterId: approval.requesterId,
    status: approval.status,
    threshold: approval.threshold,
    expiresAt: approval.expiresAt,
    approvers: users,
    signedIds: signatures.map((s) => s.userId),
    // Signatures that actually count toward the threshold (the UI's "x / N").
    signedCount: await countValidSignatures(db, approval),
  };
}

module.exports = {
  requiredSignatures,
  requiredOthers,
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
};
