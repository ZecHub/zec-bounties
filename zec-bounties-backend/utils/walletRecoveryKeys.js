const crypto = require("crypto");
const {
  b64u,
  RP_ID,
  KEY_DELAY_MS,
  registrationOptions,
  verifyRegistration,
  verifyAssertionForChallenge,
} = require("./payoutPasskeys");
const { appendAudit } = require("./payoutAudit");

const CHALLENGE_TTL_MS = 2 * 60 * 1000;
const REG_TTL_MS = 5 * 60 * 1000;
const MAX_KEYS_PER_USER = 5;
const KIND = "wallet-recovery";
const KIND_REG = "wallet-recovery-reg";

function httpError(status, message, code) {
  const e = new Error(message);
  e.status = status;
  if (code) e.code = code;
  return e;
}

// What a challenge is FOR. A signature for one purpose can't satisfy another.
const contexts = {
  recover: (accountName) => `recover:${accountName}`,
  enroll: () => "enroll",
  requestOtp: () => "request-otp",
  revoke: (keyId) => `revoke:${keyId}`,
  // Changing where payouts go. The address is part of what is signed, so a
  // signature for one address can never be reused for another.
  address: (field, address) => `address:${field}:${address}`,
};

function messageFor({ userId, context, nonce }) {
  return JSON.stringify({
    v: 1,
    domain: "zec-bounties/wallet-recovery",
    user: userId,
    context,
    nonce,
  });
}
const challengeFor = (args) =>
  b64u(crypto.createHash("sha256").update(messageFor(args)).digest());

const pin = (k) => ({
  id: k.id,
  credentialId: k.credentialId,
  publicKey: Buffer.from(k.publicKey).toString("base64url"),
  transports: k.transports,
});

const activeKeys = (db, userId) =>
  db.walletRecoveryKey.findMany({
    where: { userId, revokedAt: null, activatesAt: { lte: new Date() } },
  });

async function hasActiveKey(db, userId) {
  return (
    (await db.walletRecoveryKey.count({
      where: { userId, revokedAt: null, activatesAt: { lte: new Date() } },
    })) > 0
  );
}

const pendingKey = (db, userId) =>
  db.walletRecoveryKey.findFirst({
    where: { userId, revokedAt: null, activatesAt: { gt: new Date() } },
    orderBy: { activatesAt: "asc" },
    select: { id: true, activatesAt: true },
  });

const present = (k) => ({
  id: k.id,
  label: k.label,
  createdAt: k.createdAt,
  activatesAt: k.activatesAt,
  active: k.activatesAt <= new Date(),
});

async function listKeys(db, userId) {
  const keys = await db.walletRecoveryKey.findMany({
    where: { userId, revokedAt: null },
    orderBy: { createdAt: "desc" },
  });
  return keys.map(present);
}

// ── Challenge / assertion ──
async function issueChallenge(db, userId, context) {
  const keys = await activeKeys(db, userId);
  if (!keys.length)
    throw httpError(403, "A recovery passkey is required", "PASSKEY_REQUIRED");

  const nonce = crypto.randomBytes(16).toString("hex");
  const challenge = challengeFor({ userId, context, nonce });
  await db.payoutChallenge.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
  const row = await db.payoutChallenge.create({
    data: {
      userId,
      kind: KIND,
      candidateId: context, // what this challenge is for
      voteNonce: nonce,
      challenge,
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    },
  });

  return {
    challengeId: row.id,
    message: messageFor({ userId, context, nonce }),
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

// The challenge is burned BEFORE the signature is checked, so a failed
// attempt can't be retried on the same challenge.
async function consumeAssertion(
  prisma,
  userId,
  context,
  challengeId,
  assertion,
) {
  if (typeof challengeId !== "string" || !assertion || !assertion.id)
    throw httpError(400, "challengeId and assertion required");

  const ch = await prisma.payoutChallenge.findFirst({
    where: {
      id: challengeId,
      userId,
      kind: KIND,
      candidateId: context,
      expiresAt: { gt: new Date() },
    },
  });
  if (!ch) throw httpError(400, "Passkey request expired; try again");
  const used = await prisma.payoutChallenge.deleteMany({
    where: { id: ch.id },
  });
  if (used.count !== 1) throw httpError(400, "Passkey request already used");

  const keyRow = await prisma.walletRecoveryKey.findFirst({
    where: {
      userId,
      credentialId: assertion.id,
      revokedAt: null,
      activatesAt: { lte: new Date() },
    },
  });
  if (!keyRow)
    throw httpError(
      403,
      "That passkey is not one of your active recovery keys",
    );

  let result;
  try {
    result = await verifyAssertionForChallenge({
      challenge: challengeFor({ userId, context, nonce: ch.voteNonce }),
      assertion,
      key: pin(keyRow),
      counter: keyRow.counter,
    });
  } catch {
    throw httpError(403, "Passkey signature rejected");
  }
  if (!result.ok) throw httpError(403, "Passkey signature rejected");

  await prisma.walletRecoveryKey.update({
    where: { id: keyRow.id },
    data: { counter: Math.max(keyRow.counter, result.newCounter) },
  });
  return { keyId: keyRow.id };
}

// Passkey gate for an action that is only protected once the owner has set up
// a recovery passkey. No active key: nothing to check (the caller still sends
// its email alert). An active key: the request must carry a fresh signature for
// exactly this action, so a stolen session token alone is not enough.
async function requireStepUpIfEnrolled(prisma, userId, context, stepUp) {
  if (!(await hasActiveKey(prisma, userId))) return false;
  if (!stepUp || typeof stepUp !== "object")
    throw httpError(
      403,
      "Confirm with your passkey to change your payout address",
      "STEP_UP_REQUIRED",
    );
  await consumeAssertion(
    prisma,
    userId,
    context,
    stepUp.challengeId,
    stepUp.assertion,
  );
  return true;
}

// ── Enrolment / revocation ──
async function beginEnrollment(db, user) {
  const existing = await db.walletRecoveryKey.findMany({
    where: { userId: user.id, revokedAt: null },
  });
  if (existing.length >= MAX_KEYS_PER_USER)
    throw httpError(409, `You can keep at most ${MAX_KEYS_PER_USER} passkeys`);

  const options = await registrationOptions(user, existing);
  await db.payoutChallenge.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
  const row = await db.payoutChallenge.create({
    data: {
      userId: user.id,
      kind: KIND_REG,
      challenge: options.challenge,
      expiresAt: new Date(Date.now() + REG_TTL_MS),
    },
  });
  return { challengeId: row.id, options };
}

async function finishEnrollment(
  prisma,
  userId,
  { challengeId, response, label, stepUp },
) {
  if (typeof challengeId !== "string" || !response)
    throw httpError(400, "challengeId and response required");

  // Already have an active key? Adding another needs a signature from it.
  if (await hasActiveKey(prisma, userId)) {
    if (!stepUp)
      throw httpError(
        403,
        "Confirm with an existing recovery passkey to add another",
        "STEP_UP_REQUIRED",
      );
    await consumeAssertion(
      prisma,
      userId,
      contexts.enroll(),
      stepUp.challengeId,
      stepUp.assertion,
    );
  }

  const row = await prisma.payoutChallenge.findFirst({
    where: {
      id: challengeId,
      userId,
      kind: KIND_REG,
      expiresAt: { gt: new Date() },
    },
  });
  if (!row) throw httpError(400, "Registration expired; try again");
  const used = await prisma.payoutChallenge.deleteMany({
    where: { id: row.id },
  });
  if (used.count !== 1) throw httpError(400, "Registration already used");

  const credential = await verifyRegistration(response, row.challenge);
  const activatesAt = new Date(Date.now() + KEY_DELAY_MS); // the 72h delay

  return prisma.$transaction(async (tx) => {
    const k = await tx.walletRecoveryKey.create({
      data: {
        userId,
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey),
        counter: credential.counter ?? 0,
        transports: credential.transports ?? [],
        label:
          typeof label === "string" ? label.trim().slice(0, 60) || null : null,
        activatesAt,
      },
    });
    await appendAudit(tx, "wallet.recovery.key.enrolled", {
      actorId: userId,
      data: { keyId: k.id, activatesAt: activatesAt.toISOString() },
    });
    return k;
  });
}

async function revokeKey(prisma, userId, keyId, stepUp) {
  const key = await prisma.walletRecoveryKey.findFirst({
    where: { id: keyId, userId, revokedAt: null },
  });
  if (!key) throw httpError(404, "Key not found");

  // A pending key can always be removed (owner's way out of a rogue enrolment).
  if (key.activatesAt <= new Date()) {
    if (!stepUp)
      throw httpError(
        403,
        "Confirm with a recovery passkey to remove one",
        "STEP_UP_REQUIRED",
      );
    await consumeAssertion(
      prisma,
      userId,
      contexts.revoke(keyId),
      stepUp.challengeId,
      stepUp.assertion,
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.walletRecoveryKey.update({
      where: { id: key.id },
      data: { revokedAt: new Date() },
    });
    await appendAudit(tx, "wallet.recovery.key.revoked", {
      actorId: userId,
      data: { keyId: key.id },
    });
  });
}

module.exports = {
  KEY_DELAY_MS,
  MAX_KEYS_PER_USER,
  contexts,
  hasActiveKey,
  pendingKey,
  listKeys,
  issueChallenge,
  consumeAssertion,
  requireStepUpIfEnrolled,
  beginEnrollment,
  finishEnrollment,
  revokeKey,
  present,
};
