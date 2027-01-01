// utils/payoutKeyStepUp.js
// Proof that a payout passkey change comes from someone holding an ACTIVE payout
// passkey, not just a session token. Each signature is bound to one action
// (`context`), works once and expires quickly.
const crypto = require("crypto");
const {
  RP_ID,
  b64u,
  verifyAssertionForChallenge,
} = require("./payoutPasskeys");

const TTL_MS = 5 * 60 * 1000;
const KIND = "payout-key";

const contexts = {
  enroll: (registrationId) => `enroll:${registrationId}`,
  approve: (keyId) => `approve:${keyId}`,
  revoke: (keyId) => `revoke:${keyId}`,
  relax: (userId) => `relax:${userId}`,
  promote: (userId) => `promote:${userId}`,
  // Tied to the exact people, so the signature can't be used to invite anyone else
  invite: (teamId, { userIds, emails } = {}) => {
    const list = (v) => (Array.isArray(v) ? v.map(String).sort() : []);
    const people = crypto
      .createHash("sha256")
      .update(JSON.stringify([list(userIds), list(emails)]))
      .digest("hex");
    return `invite:${teamId}:${people}`;
  },
};

function httpError(status, message, code) {
  const e = new Error(message);
  e.status = status;
  if (code) e.code = code;
  return e;
}

const challengeFor = ({ userId, context, nonce }) =>
  b64u(
    crypto
      .createHash("sha256")
      .update(
        JSON.stringify({
          v: 1,
          domain: "zec-bounties/payout-key",
          user: userId,
          context,
          nonce,
        }),
      )
      .digest(),
  );

const activeKeys = (db, userId) =>
  db.approverKey.findMany({
    where: { userId, revokedAt: null, activatesAt: { lte: new Date() } },
  });

// Null when the user has no active passkey to sign with.
async function issue(db, userId, context) {
  const keys = await activeKeys(db, userId);
  if (!keys.length) return null;
  const nonce = crypto.randomBytes(16).toString("hex");
  const challenge = challengeFor({ userId, context, nonce });
  const row = await db.payoutChallenge.create({
    data: {
      userId,
      kind: KIND,
      candidateId: context, // what this challenge is for
      voteNonce: nonce,
      challenge,
      expiresAt: new Date(Date.now() + TTL_MS),
    },
  });
  return {
    challengeId: row.id,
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

// Throws unless `stepUp` is a fresh signature for exactly this context. The
// challenge is burned before the signature is checked, so it can't be retried.
async function consume(db, userId, context, stepUp) {
  if (typeof stepUp?.challengeId !== "string" || !stepUp.assertion?.id)
    throw httpError(
      403,
      "Confirm with your current payout passkey",
      "STEP_UP_REQUIRED",
    );
  const row = await db.payoutChallenge.findFirst({
    where: {
      id: stepUp.challengeId,
      userId,
      kind: KIND,
      candidateId: context,
      expiresAt: { gt: new Date() },
    },
  });
  if (!row) throw httpError(400, "Passkey request expired; try again");
  const used = await db.payoutChallenge.deleteMany({ where: { id: row.id } });
  if (used.count !== 1) throw httpError(400, "Passkey request already used");

  const key = (await activeKeys(db, userId)).find(
    (k) => k.credentialId === stepUp.assertion.id,
  );
  if (!key)
    throw httpError(403, "That is not one of your active payout passkeys");

  let result;
  try {
    result = await verifyAssertionForChallenge({
      challenge: challengeFor({ userId, context, nonce: row.voteNonce }),
      assertion: stepUp.assertion,
      key: {
        credentialId: key.credentialId,
        publicKey: Buffer.from(key.publicKey).toString("base64url"),
        transports: key.transports,
      },
      counter: key.counter,
    });
  } catch {
    throw httpError(403, "Passkey signature rejected");
  }
  if (!result.ok) throw httpError(403, "Passkey signature rejected");
  await db.approverKey.update({
    where: { id: key.id },
    data: { counter: Math.max(key.counter, result.newCounter) },
  });
  return key.id;
}

// ── Relaxed accounts ──
// A platform admin can let one account add ONE passkey with just its login: no current
// passkey, no approval, no wait. The way back in for someone who lost theirs. It is
// kept with the challenges: single use, and gone when it expires.
const RELAX_KIND = "payout-key-relax";
const RELAX_MS = 24 * 3600 * 1000;

const relaxedWhere = (userId) => ({
  ...(userId && { userId }),
  kind: RELAX_KIND,
  expiresAt: { gt: new Date() },
});

// { userId: expiresAt }
async function relaxedAccounts(db) {
  const rows = await db.payoutChallenge.findMany({ where: relaxedWhere() });
  return Object.fromEntries(rows.map((r) => [r.userId, r.expiresAt]));
}

async function relaxedUntil(db, userId) {
  const row = await db.payoutChallenge.findFirst({
    where: relaxedWhere(userId),
  });
  if (!row) return null;
  // Worth nothing once whoever allowed it is no longer an admin
  const admin = await db.user.findUnique({
    where: { id: row.candidateId },
    select: { role: true },
  });
  return admin?.role === "ADMIN" ? row.expiresAt : null;
}

// Also what turns it off. Resolves to whether there was one, so using it is atomic.
async function endRelax(db, userId) {
  const { count } = await db.payoutChallenge.deleteMany({
    where: relaxedWhere(userId),
  });
  return count > 0;
}

async function relax(db, userId, adminId) {
  await endRelax(db, userId);
  const expiresAt = new Date(Date.now() + RELAX_MS);
  await db.payoutChallenge.create({
    data: {
      userId,
      kind: RELAX_KIND,
      candidateId: adminId, // who allowed it
      challenge: crypto.randomBytes(16).toString("hex"), // unused, required
      expiresAt,
    },
  });
  return expiresAt;
}

module.exports = {
  contexts,
  activeKeys,
  issue,
  consume,
  relaxedAccounts,
  relaxedUntil,
  relax,
  endRelax,
};
