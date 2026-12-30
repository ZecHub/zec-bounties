const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { loadModule } = require("./helpers/vmLoad");

const DELAY = 72 * 3600 * 1000;
const b64u = (buf) => Buffer.from(buf).toString("base64url");

// Tiny in-memory prisma: just enough where-matching for the queries the module makes.
function matches(row, where = {}) {
  return Object.entries(where).every(([k, cond]) => {
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("lte" in cond) return v <= cond.lte;
      if ("gt" in cond) return v > cond.gt;
      if ("lt" in cond) return v < cond.lt;
      return true;
    }
    return v === cond;
  });
}
function table(rows) {
  let n = 0;
  return {
    rows,
    findMany: async ({ where } = {}) => rows.filter((r) => matches(r, where)),
    findFirst: async ({ where } = {}) =>
      rows.find((r) => matches(r, where)) ?? null,
    count: async ({ where } = {}) =>
      rows.filter((r) => matches(r, where)).length,
    create: async ({ data }) => {
      const row = { id: `row${++n}`, revokedAt: null, createdAt: new Date(), ...data };
      rows.push(row);
      return row;
    },
    update: async ({ where, data }) => {
      const row = rows.find((r) => r.id === where.id);
      Object.assign(row, data);
      return row;
    },
    deleteMany: async ({ where }) => {
      const hit = rows.filter((r) => matches(r, where));
      for (const r of hit) rows.splice(rows.indexOf(r), 1);
      return { count: hit.length };
    },
  };
}

function setup({ keys = [], verify } = {}) {
  const calls = { verify: [], audit: [] };
  const prisma = {
    payoutChallenge: table([]),
    walletRecoveryKey: table(keys),
    $transaction: async (fn) => fn(prisma),
  };
  const passkeys = {
    RP_ID: "app.test",
    KEY_DELAY_MS: DELAY,
    b64u,
    registrationOptions: async () => ({ challenge: "reg-challenge" }),
    verifyRegistration: async () => ({
      id: "cred-new",
      publicKey: new Uint8Array([1, 2, 3]),
      counter: 0,
      transports: ["internal"],
    }),
    verifyAssertionForChallenge: async (args) => {
      calls.verify.push(args);
      if (verify) return verify(args);
      return { ok: true, newCounter: 7 };
    },
  };
  const mod = loadModule("utils/walletRecoveryKeys.js", {
    crypto,
    "./payoutPasskeys": passkeys,
    "./payoutAudit": {
      appendAudit: async (_tx, event, data) => calls.audit.push({ event, data }),
    },
  });
  return { prisma, mod, calls };
}

const activeKey = (over = {}) => ({
  id: "k1",
  userId: "u1",
  credentialId: "cred-1",
  publicKey: Buffer.from([9, 9, 9]),
  counter: 3,
  transports: ["internal"],
  label: "laptop",
  createdAt: new Date(0),
  activatesAt: new Date(Date.now() - 1000),
  revokedAt: null,
  ...over,
});
const assertionFor = (id = "cred-1") => ({ id, response: {} });

test("a challenge needs an ACTIVE key, not a missing or pending one", async () => {
  for (const keys of [[], [activeKey({ activatesAt: new Date(Date.now() + 60_000) })], [activeKey({ revokedAt: new Date() })]]) {
    const { prisma, mod } = setup({ keys });
    await assert.rejects(
      () => mod.issueChallenge(prisma, "u1", mod.contexts.recover("main")),
      (e) => e.status === 403 && e.code === "PASSKEY_REQUIRED",
    );
  }
});

test("a challenge lists the user's keys and is bound to its purpose", async () => {
  const { prisma, mod } = setup({ keys: [activeKey()] });
  const out = await mod.issueChallenge(prisma, "u1", mod.contexts.recover("main"));
  assert.equal(out.options.userVerification, "required");
  assert.equal(out.options.allowCredentials[0].id, "cred-1");
  const row = prisma.payoutChallenge.rows[0];
  assert.equal(row.candidateId, "recover:main");
  // The WebAuthn challenge is the hash of the message the user is shown.
  assert.equal(
    out.options.challenge,
    b64u(crypto.createHash("sha256").update(out.message).digest()),
  );
  assert.match(out.message, /recover:main/);
});

test("a valid signature passes, the challenge is single use, the counter moves", async () => {
  const { prisma, mod, calls } = setup({ keys: [activeKey()] });
  const ctx = mod.contexts.recover("main");
  const { challengeId } = await mod.issueChallenge(prisma, "u1", ctx);

  const out = await mod.consumeAssertion(prisma, "u1", ctx, challengeId, assertionFor());
  assert.equal(out.keyId, "k1");
  assert.equal(prisma.walletRecoveryKey.rows[0].counter, 7);
  assert.equal(calls.verify[0].counter, 3); // stored counter used for clone detection

  await assert.rejects(
    () => mod.consumeAssertion(prisma, "u1", ctx, challengeId, assertionFor()),
    (e) => e.status === 400,
  );
});

test("a signature for one purpose cannot satisfy another", async () => {
  const { prisma, mod } = setup({ keys: [activeKey()] });
  const { challengeId } = await mod.issueChallenge(prisma, "u1", mod.contexts.recover("main"));
  await assert.rejects(
    () => mod.consumeAssertion(prisma, "u1", mod.contexts.recover("other-wallet"), challengeId, assertionFor()),
    (e) => e.status === 400,
  );
  const again = await mod.issueChallenge(prisma, "u1", mod.contexts.recover("main"));
  await assert.rejects(
    () => mod.consumeAssertion(prisma, "u1", mod.contexts.enroll(), again.challengeId, assertionFor()),
    (e) => e.status === 400,
  );
});

test("another user's challenge, and an expired one, are refused", async () => {
  const { prisma, mod } = setup({ keys: [activeKey()] });
  const ctx = mod.contexts.recover("main");
  const { challengeId } = await mod.issueChallenge(prisma, "u1", ctx);
  await assert.rejects(
    () => mod.consumeAssertion(prisma, "intruder", ctx, challengeId, assertionFor()),
    (e) => e.status === 400,
  );
  prisma.payoutChallenge.rows[0].expiresAt = new Date(Date.now() - 1);
  await assert.rejects(
    () => mod.consumeAssertion(prisma, "u1", ctx, challengeId, assertionFor()),
    (e) => e.status === 400,
  );
});

test("a rejected signature burns the challenge so it cannot be retried", async () => {
  const { prisma, mod } = setup({
    keys: [activeKey()],
    verify: async () => ({ ok: false, newCounter: 0 }),
  });
  const ctx = mod.contexts.recover("main");
  const { challengeId } = await mod.issueChallenge(prisma, "u1", ctx);
  await assert.rejects(
    () => mod.consumeAssertion(prisma, "u1", ctx, challengeId, assertionFor()),
    (e) => e.status === 403,
  );
  assert.equal(prisma.payoutChallenge.rows.length, 0);
  assert.equal(prisma.walletRecoveryKey.rows[0].counter, 3); // unchanged
});

test("a throwing verifier is treated as a rejection", async () => {
  const { prisma, mod } = setup({
    keys: [activeKey()],
    verify: async () => {
      throw new Error("bad origin");
    },
  });
  const ctx = mod.contexts.recover("main");
  const { challengeId } = await mod.issueChallenge(prisma, "u1", ctx);
  await assert.rejects(
    () => mod.consumeAssertion(prisma, "u1", ctx, challengeId, assertionFor()),
    (e) => e.status === 403,
  );
});

test("a passkey that is not one of the user's active keys is refused", async () => {
  const { prisma, mod } = setup({ keys: [activeKey()] });
  const ctx = mod.contexts.recover("main");
  const { challengeId } = await mod.issueChallenge(prisma, "u1", ctx);
  await assert.rejects(
    () => mod.consumeAssertion(prisma, "u1", ctx, challengeId, assertionFor("someone-elses")),
    (e) => e.status === 403,
  );
});

test("the first key can be added without a step-up and activates after the delay", async () => {
  const { prisma, mod, calls } = setup();
  const { challengeId } = await mod.beginEnrollment(prisma, { id: "u1", email: "a@b.c" });
  const before = Date.now();
  const key = await mod.finishEnrollment(prisma, "u1", { challengeId, response: {}, label: "  phone  " });
  assert.equal(key.label, "phone");
  const delay = key.activatesAt.getTime() - before;
  assert.ok(delay >= DELAY - 1000 && delay <= DELAY + 5000);
  assert.equal(calls.audit[0].event, "wallet.recovery.key.enrolled");
  // not usable yet
  assert.equal(await mod.hasActiveKey(prisma, "u1"), false);
  assert.ok(await mod.pendingKey(prisma, "u1"));
});

test("once a key is active, adding another needs a step-up for the enroll purpose", async () => {
  const { prisma, mod } = setup({ keys: [activeKey()] });
  const { challengeId } = await mod.beginEnrollment(prisma, { id: "u1", email: "a@b.c" });

  await assert.rejects(
    () => mod.finishEnrollment(prisma, "u1", { challengeId, response: {} }),
    (e) => e.status === 403 && e.code === "STEP_UP_REQUIRED",
  );

  // a recovery-purpose signature does not count as permission to add a key
  const wrong = await mod.issueChallenge(prisma, "u1", mod.contexts.recover("main"));
  await assert.rejects(
    () =>
      mod.finishEnrollment(prisma, "u1", {
        challengeId,
        response: {},
        stepUp: { challengeId: wrong.challengeId, assertion: assertionFor() },
      }),
    (e) => e.status === 400,
  );

  const enroll = await mod.issueChallenge(prisma, "u1", mod.contexts.enroll());
  const reg = await mod.beginEnrollment(prisma, { id: "u1", email: "a@b.c" });
  const key = await mod.finishEnrollment(prisma, "u1", {
    challengeId: reg.challengeId,
    response: {},
    stepUp: { challengeId: enroll.challengeId, assertion: assertionFor() },
  });
  assert.equal(key.credentialId, "cred-new");
});

test("a user cannot keep more than five keys", async () => {
  const keys = Array.from({ length: 5 }, (_, i) => activeKey({ id: `k${i}`, credentialId: `c${i}` }));
  const { prisma, mod } = setup({ keys });
  await assert.rejects(
    () => mod.beginEnrollment(prisma, { id: "u1", email: "a@b.c" }),
    (e) => e.status === 409,
  );
});

test("removing an active key needs a step-up for that key; a pending one does not", async () => {
  const { prisma, mod } = setup({
    keys: [
      activeKey(),
      activeKey({ id: "k2", credentialId: "c2", activatesAt: new Date(Date.now() + 60_000) }),
    ],
  });

  await assert.rejects(
    () => mod.revokeKey(prisma, "u1", "k1"),
    (e) => e.status === 403 && e.code === "STEP_UP_REQUIRED",
  );

  // a step-up issued to remove k2 cannot remove k1
  const forOther = await mod.issueChallenge(prisma, "u1", mod.contexts.revoke("k2"));
  await assert.rejects(
    () => mod.revokeKey(prisma, "u1", "k1", { challengeId: forOther.challengeId, assertion: assertionFor() }),
    (e) => e.status === 400,
  );

  const forK1 = await mod.issueChallenge(prisma, "u1", mod.contexts.revoke("k1"));
  await mod.revokeKey(prisma, "u1", "k1", { challengeId: forK1.challengeId, assertion: assertionFor() });
  assert.ok(prisma.walletRecoveryKey.rows[0].revokedAt);

  // the pending key (the owner's way out of a rogue enrolment) needs no signature
  await mod.revokeKey(prisma, "u1", "k2");
  assert.ok(prisma.walletRecoveryKey.rows[1].revokedAt);
});

test("a user cannot remove someone else's key", async () => {
  const { prisma, mod } = setup({ keys: [activeKey({ userId: "u2" })] });
  await assert.rejects(
    () => mod.revokeKey(prisma, "u1", "k1"),
    (e) => e.status === 404,
  );
});

// ── step-up for changing a payout address ──
const ZNEW = "zs1" + "p".repeat(75);
const ZOTHER = "zs1" + "r".repeat(75);

test("address step-up: with no active key there is nothing to check", async () => {
  const { prisma, mod } = setup({ keys: [] });
  const gated = await mod.requireStepUpIfEnrolled(
    prisma, "u1", mod.contexts.address("z_address", ZNEW), undefined,
  );
  assert.equal(gated, false);
});

test("address step-up: an active key means a missing signature is refused", async () => {
  const { prisma, mod } = setup({ keys: [activeKey()] });
  await assert.rejects(
    () => mod.requireStepUpIfEnrolled(prisma, "u1", mod.contexts.address("z_address", ZNEW), undefined),
    (e) => e.status === 403 && e.code === "STEP_UP_REQUIRED",
  );
});

test("address step-up: a valid signature for that exact address passes", async () => {
  const { prisma, mod } = setup({ keys: [activeKey()] });
  const ctx = mod.contexts.address("z_address", ZNEW);
  const { challengeId } = await mod.issueChallenge(prisma, "u1", ctx);
  const gated = await mod.requireStepUpIfEnrolled(prisma, "u1", ctx, {
    challengeId, assertion: assertionFor(),
  });
  assert.equal(gated, true);
});

test("address step-up: a signature for one address cannot move payouts to another", async () => {
  const { prisma, mod, calls } = setup({ keys: [activeKey()] });
  const { challengeId } = await mod.issueChallenge(
    prisma, "u1", mod.contexts.address("z_address", ZNEW),
  );
  await assert.rejects(
    () => mod.requireStepUpIfEnrolled(prisma, "u1", mod.contexts.address("z_address", ZOTHER), {
      challengeId, assertion: assertionFor(),
    }),
    (e) => e.status === 400,
  );
  assert.equal(calls.verify.length, 0);
  // Nor can a signature for the shielded field cover the unified one.
  const second = await mod.issueChallenge(prisma, "u1", mod.contexts.address("z_address", ZNEW));
  await assert.rejects(
    () => mod.requireStepUpIfEnrolled(prisma, "u1", mod.contexts.address("UA_address", ZNEW), {
      challengeId: second.challengeId, assertion: assertionFor(),
    }),
    (e) => e.status === 400,
  );
});
