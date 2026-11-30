// Team-wallet seed recovery is a multi-approver control: revealing the raw
// 24-word seed must never be satisfiable by a single actor. These tests pin the
// two invariants that enforce that -- the threshold never floors to 1, and the
// requester's own signature never counts toward their own approval -- without a
// database or real WebAuthn crypto (the passkey verifier is stubbed).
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

test("requiredSignatures never floors to 1 and caps at the threshold", () => {
  const { requiredSignatures } = loadRecovery();
  // Fewer eligible non-requester approvers than the hard minimum still returns
  // the minimum; the creation guard then refuses the unmeetable round.
  assert.equal(requiredSignatures(0), 2);
  assert.equal(requiredSignatures(1), 2);
  assert.equal(requiredSignatures(2), 2);
  assert.equal(requiredSignatures(3), 3);
  assert.equal(requiredSignatures(9), 3);
});

test("a lone requester cannot satisfy their own recovery approval", async () => {
  const { countValidSignatures } = loadRecovery();
  const approval = {
    id: "a1",
    teamId: "t1",
    requesterId: "owner",
    threshold: 2,
    approverIds: ["owner", "m1", "m2"],
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  // The owner has collapsed the team to just themselves and self-signed.
  const valid = await countValidSignatures(
    makeDb({
      sigs: [sigFor("owner")],
      eligible: ["owner"],
      keys: [keyFor("owner")],
    }),
    approval,
  );
  assert.equal(valid, 0, "the requester's own signature must not count");
});

test("the requester's signature is dropped but other approvers count", async () => {
  const { countValidSignatures } = loadRecovery();
  const approval = {
    id: "a1",
    teamId: "t1",
    requesterId: "owner",
    threshold: 2,
    approverIds: ["owner", "m1", "m2"],
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  const valid = await countValidSignatures(
    makeDb({
      sigs: [sigFor("owner"), sigFor("m1")],
      eligible: ["owner", "m1", "m2"],
      keys: [keyFor("owner"), keyFor("m1")],
    }),
    approval,
  );
  assert.equal(valid, 1, "only the non-requester signature counts");
});

test("two distinct non-requester approvers reach the threshold", async () => {
  const { countValidSignatures } = loadRecovery();
  const approval = {
    id: "a1",
    teamId: "t1",
    requesterId: "owner",
    threshold: 2,
    approverIds: ["owner", "m1", "m2"],
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  const valid = await countValidSignatures(
    makeDb({
      sigs: [sigFor("m1"), sigFor("m2")],
      eligible: ["owner", "m1", "m2"],
      keys: [keyFor("m1"), keyFor("m2")],
    }),
    approval,
  );
  assert.equal(valid, 2);
  assert.ok(valid >= approval.threshold);
});

test("a signer removed from the team after signing no longer counts", async () => {
  const { countValidSignatures } = loadRecovery();
  const approval = {
    id: "a1",
    teamId: "t1",
    requesterId: "owner",
    threshold: 2,
    approverIds: ["owner", "m1", "m2"],
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  // m2 signed, then was removed; only m1 remains eligible.
  const valid = await countValidSignatures(
    makeDb({
      sigs: [sigFor("m1"), sigFor("m2")],
      eligible: ["owner", "m1"],
      keys: [keyFor("m1"), keyFor("m2")],
    }),
    approval,
  );
  assert.equal(valid, 1, "a signer no longer eligible is not counted");
});
