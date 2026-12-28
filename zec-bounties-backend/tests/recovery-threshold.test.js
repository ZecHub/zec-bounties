// Team-wallet seed recovery is a multi-approver control: revealing the raw
// 24-word seed must never be satisfiable by a single actor. These tests pin the
// invariants that enforce that without a database or real WebAuthn crypto (the
// passkey verifier is stubbed): the threshold counts the requester (3 = you + 2
// others), but the requester alone, or any crowd of others without the
// requester, can never reach it, and at least 2 OTHER approvers must sign.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadRecovery(overrides = {}) {
  const deps = {
    crypto: require("node:crypto"),
    "./payoutPasskeys": {
      RP_ID: "localhost",
      b64u: (buf) => Buffer.from(buf).toString("base64url"),
      // Signature validity is exercised by the passkey tests; here every
      // supplied signature verifies, so the counting logic is what is tested.
      verifyAssertionForChallenge: async () => ({ ok: true, newCounter: 1 }),
    },
    "./payoutAudit": { appendAudit: async () => {} },
    ...overrides,
  };
  const filename = path.join(__dirname, "../utils/recoveryApprovals.js");
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module,
      exports: module.exports,
      require: (name) => {
        if (Object.hasOwn(deps, name)) return deps[name];
        throw new Error(`Unexpected dependency: ${name}`);
      },
      console: { log() {}, error() {} },
      process: { env: {} },
      Buffer,
      setTimeout,
    },
    { filename },
  );
  return module.exports;
}

// A fake Prisma exposing just what countValidSignatures reads.
function makeDb({ sigs, eligible, keys }) {
  return {
    recoveryApprovalSignature: { findMany: async () => sigs },
    teamMember: {
      findMany: async () => eligible.map((userId) => ({ userId })),
    },
    approverKey: {
      count: async ({ where }) =>
        keys.filter((k) => k.userId === where.userId && k.revokedAt === null)
          .length,
      findMany: async ({ where }) =>
        keys.filter((k) => where.id.in.includes(k.id) && k.revokedAt === null),
    },
  };
}

const keyFor = (userId) => ({
  id: `key-${userId}`,
  userId,
  credentialId: `cred-${userId}`,
  publicKey: Buffer.from([1, 2, 3]),
  transports: [],
  counter: 0,
  revokedAt: null,
});

const sigFor = (userId) => ({
  approvalId: "a1",
  userId,
  keyId: `key-${userId}`,
  voteNonce: "nonce",
  assertion: {},
});

const approvalFor = (extra = {}) => ({
  id: "a1",
  teamId: "t1",
  requesterId: "owner",
  threshold: 3,
  approverIds: ["owner", "m1", "m2", "m3"],
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  ...extra,
});

test("threshold counts the requester and always needs at least 2 others", () => {
  const { requiredSignatures, requiredOthers } = loadRecovery();
  for (const n of [0, 1, 2, 3, 9]) {
    assert.equal(requiredOthers(n), 2, `others needed for ${n} eligible`);
    assert.equal(requiredSignatures(n), 3, `total shown for ${n} eligible`);
  }
});

test("a lone requester cannot satisfy their own recovery approval", async () => {
  const { countValidSignatures } = loadRecovery();
  const valid = await countValidSignatures(
    makeDb({
      sigs: [sigFor("owner")],
      eligible: ["owner"],
      keys: [keyFor("owner")],
    }),
    approvalFor(),
  );
  assert.equal(valid, 1);
  assert.ok(valid < 3, "the requester alone is far below the threshold");
});

test("the requester plus one other is still short", async () => {
  const { countValidSignatures } = loadRecovery();
  const valid = await countValidSignatures(
    makeDb({
      sigs: [sigFor("owner"), sigFor("m1")],
      eligible: ["owner", "m1", "m2", "m3"],
      keys: [keyFor("owner"), keyFor("m1")],
    }),
    approvalFor(),
  );
  assert.equal(valid, 2);
  assert.ok(valid < 3);
});

test("the requester plus two other approvers reach the threshold", async () => {
  const { countValidSignatures } = loadRecovery();
  const valid = await countValidSignatures(
    makeDb({
      sigs: [sigFor("owner"), sigFor("m1"), sigFor("m2")],
      eligible: ["owner", "m1", "m2", "m3"],
      keys: [keyFor("owner"), keyFor("m1"), keyFor("m2")],
    }),
    approvalFor(),
  );
  assert.equal(valid, 3);
});

test("three other approvers without the requester do not reach the threshold", async () => {
  const { countValidSignatures } = loadRecovery();
  const valid = await countValidSignatures(
    makeDb({
      sigs: [sigFor("m1"), sigFor("m2"), sigFor("m3")],
      eligible: ["owner", "m1", "m2", "m3"],
      keys: [keyFor("m1"), keyFor("m2"), keyFor("m3")],
    }),
    approvalFor(),
  );
  assert.equal(valid, 2, "others are capped at threshold - 1");
  assert.ok(valid < 3, "the requester's own signature is still required");
});

test("a signer removed from the team after signing no longer counts", async () => {
  const { countValidSignatures } = loadRecovery();
  // m2 signed, then was removed; only owner and m1 remain eligible.
  const valid = await countValidSignatures(
    makeDb({
      sigs: [sigFor("owner"), sigFor("m1"), sigFor("m2")],
      eligible: ["owner", "m1"],
      keys: [keyFor("owner"), keyFor("m1"), keyFor("m2")],
    }),
    approvalFor(),
  );
  assert.equal(valid, 2, "a signer no longer eligible is not counted");
});

test("the requester's signature is dropped if they lost eligibility", async () => {
  const { countValidSignatures } = loadRecovery();
  const valid = await countValidSignatures(
    makeDb({
      sigs: [sigFor("owner"), sigFor("m1"), sigFor("m2")],
      eligible: ["m1", "m2"],
      keys: [keyFor("owner"), keyFor("m1"), keyFor("m2")],
    }),
    approvalFor(),
  );
  assert.equal(valid, 2);
});

// ── Opening a round ──────────────────────────────────────────────────────────

const plan = (eligible, keyed, requester = "owner") => {
  const { planRound } = loadRecovery();
  return planRound(
    makeDb({ sigs: [], eligible, keys: keyed.map(keyFor) }),
    requester,
    eligible,
  );
};

test("a round opens with the requester and two other keyed approvers", async () => {
  const r = await plan(["owner", "m1", "m2"], ["owner", "m1", "m2"]);
  assert.equal(r.threshold, 3);
  assert.equal(r.othersNeeded, 2);
});

test("a round is refused when fewer than two others hold a passkey", async () => {
  await assert.rejects(
    () => plan(["owner", "m1", "m2", "m3"], ["owner", "m1"]),
    (e) =>
      e.status === 409 &&
      /2 other approvers need an active payout passkey.*plus you.*only 1/.test(e.message),
  );
});

test("a round is refused when the requester has no active passkey", async () => {
  await assert.rejects(
    () => plan(["owner", "m1", "m2"], ["m1", "m2"]),
    (e) => e.status === 409 && /you sign the round too/.test(e.message),
  );
});

test("a round is refused when the requester is not an eligible approver", async () => {
  await assert.rejects(
    () => plan(["m1", "m2", "m3"], ["owner", "m1", "m2", "m3"]),
    (e) => e.status === 409 && /not an eligible approver/.test(e.message),
  );
});

test("a lone owner cannot open a round at all", async () => {
  await assert.rejects(
    () => plan(["owner"], ["owner"]),
    (e) => e.status === 409,
  );
});

test("only a team's OWNER and ADMIN count as recovery approvers, never a plain MEMBER", async () => {
  const members = [
    { userId: "owner", role: "OWNER", user: { role: "TEAM" } },
    { userId: "lead", role: "ADMIN", user: { role: "TEAM" } },
    { userId: "plain", role: "MEMBER", user: { role: "TEAM" } },
    { userId: "platform", role: "ADMIN", user: { role: "ADMIN" } },
  ];
  const db = {
    teamMember: {
      findMany: async ({ where }) =>
        members
          .filter(
            (m) =>
              where.role.in.includes(m.role) &&
              m.user.role !== where.user.role.not,
          )
          .map((m) => ({ userId: m.userId })),
    },
  };
  const { getEligibleApproverIds } = loadRecovery();
  assert.deepEqual(await getEligibleApproverIds(db, "t1"), ["owner", "lead"]);
});
