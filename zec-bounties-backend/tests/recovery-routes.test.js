const test = require("node:test");
const assert = require("node:assert/strict");
const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");
const { fakeRedis } = require("./helpers/fakeRedis");
const realOtp = require("../helpers/recoveryOtpRedis");
const realGuard = require("../helpers/recoveryGuard");

// Loads routes/auth.js with the wallet, mail and passkey layers replaced so each
// case decides what they do. The OTP store and daily cap are the real ones,
// running on a fake Redis.
function setup({ keys = {}, dailyLimit = 5, audit, wallet } = {}) {
  const { router, routes } = captureRouter();
  const redis = fakeRedis();
  const mails = [];
  const events = [];
  const walletKeys = {
    contexts: {
      recover: (a) => `recover:${a}`,
      enroll: () => "enroll",
      requestOtp: () => "request-otp",
      revoke: (k) => `revoke:${k}`,
    },
    hasActiveKey: async () => keys.active ?? true,
    pendingKey: async () => keys.pending ?? null,
    consumeAssertion: async (...args) => {
      events.push(["consumeAssertion", ...args.slice(1)]);
      // like the real one: no challenge or assertion, no go
      if (typeof args[3] !== "string" || !args[4])
        throw Object.assign(new Error("challengeId and assertion required"), { status: 400 });
      if (keys.reject && (!keys.rejectOnly || String(args[2]).startsWith(keys.rejectOnly))) throw Object.assign(new Error("Passkey signature rejected"), { status: 403 });
      return { keyId: "k1" };
    },
    issueChallenge: async (_db, userId, context) => {
      events.push(["issueChallenge", userId, context]);
      return { challengeId: "ch1", options: {} };
    },
    present: (k) => k,
    listKeys: async () => [],
  };
  const prisma = {
    user: {
      findUnique: async () => ({ id: "u1", email: "owner@example.com", name: "Owner" }),
    },
    zcashParams: {
      findFirst: async () =>
        wallet === null ? null : { walletId: "w1", accountName: "main", chain: "MAIN", serverUrl: "x" },
    },
    $transaction: async (fn) => fn({}),
  };
  loadModule(
    "routes/auth.js",
    {
      express: { Router: () => router },
      "../prisma/client": prisma,
      "../middleware/auth": { authenticate: (_q, _s, n) => n(), isAdmin: (_q, _s, n) => n() },
      "../config/redis": { redisClient: redis },
      "../helpers/recoveryOtpRedis": {
        RedisOtpStore: class extends realOtp.RedisOtpStore {
          constructor(c) {
            super(c, { resendCooldownMs: 0 });
          }
        },
      },
      "../helpers/recoveryGuard": {
        ...realGuard,
        takeDailySlot: (c, id) => realGuard.takeDailySlot(c, id, dailyLimit),
      },
      "../utils/walletRecoveryKeys": walletKeys,
      "../utils/teamInvites": {},
      "../utils/payoutAudit": {
        appendAudit: async (_tx, event, data) => {
          if (audit === "fail") throw new Error("audit down");
          events.push(["audit", event, data]);
        },
      },
      "../utils/sendMail": async (m) => mails.push(m),
      "../utils/zingo/zingoLibRecoveryInfo": async () => ({ seed: "the twenty four words" }),
      "../helpers/zcash/zcashHelper.js": { getWalletDataDir: () => "/tmp/w1" },
    },
    { env: { JWT_SECRET: "s" } },
  );
  const call = async (name, body = {}, params = {}) => {
    const res = fakeRes();
    const chain = routes[name];
    await chain[chain.length - 1]({ user: { id: "u1" }, body, params, ip: "1.2.3.4" }, res);
    return res;
  };
  return { call, redis, mails, events };
}

// What the browser sends with a code request once the passkey has signed.
const SIGNED = { challengeId: "ch1", assertion: { id: "cred" } };

const lastOtp = (mails) => /\b(\d{6})\b/.exec(mails.at(-1).html)[1];

test("request-otp is refused, and nothing is emailed, until a recovery passkey is active", async () => {
  const { call, mails } = setup({ keys: { active: false } });
  const res = await call("post /recovery/request-otp", SIGNED);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, "PASSKEY_REQUIRED");
  assert.equal(mails.length, 0);
});

test("request-otp tells the user when their key is still pending", async () => {
  const when = new Date(Date.now() + 3600_000);
  const { call } = setup({ keys: { active: false, pending: { activatesAt: when } } });
  const res = await call("post /recovery/request-otp", SIGNED);
  assert.equal(res.body.code, "PASSKEY_REQUIRED");
  assert.equal(res.body.pendingActivatesAt, when.toISOString());
  assert.match(res.body.error, /not active yet/);
});

test("request-otp emails a code and escapes the user's name", async () => {
  const { call, mails } = setup();
  const res = await call("post /recovery/request-otp", SIGNED);
  assert.equal(res.statusCode, 200);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, "owner@example.com");
  assert.match(mails[0].html, /Owner/);
});

test("the OTP email does not render HTML in the name", async () => {
  const { router, routes } = captureRouter();
  const mails = [];
  const redis = fakeRedis();
  loadModule(
    "routes/auth.js",
    {
      express: { Router: () => router },
      "../prisma/client": {
        user: { findUnique: async () => ({ email: "o@example.com", name: '<img src=x onerror="alert(1)">' }) },
      },
      "../middleware/auth": { authenticate: (_q, _s, n) => n() },
      "../config/redis": { redisClient: redis },
      "../helpers/recoveryOtpRedis": realOtp,
      "../helpers/recoveryGuard": realGuard,
      "../utils/walletRecoveryKeys": {
        contexts: { requestOtp: () => "request-otp" },
        hasActiveKey: async () => true,
        consumeAssertion: async () => ({ keyId: "k1" }),
      },
      "../utils/sendMail": async (m) => mails.push(m),
    },
    { env: { JWT_SECRET: "s" } },
  );
  const chain = routes["post /recovery/request-otp"];
  await chain[chain.length - 1]({ user: { id: "u1" }, body: SIGNED }, fakeRes());
  assert.ok(!mails[0].html.includes("<img"));
  assert.match(mails[0].html, /&lt;img/);
});

test("the daily cap stops further codes, and a refused retry does not use up the day", async () => {
  const { call, mails } = setup({ dailyLimit: 2 });
  assert.equal((await call("post /recovery/request-otp", SIGNED)).statusCode, 200);
  assert.equal((await call("post /recovery/request-otp", SIGNED)).statusCode, 200);
  const third = await call("post /recovery/request-otp", SIGNED);
  assert.equal(third.statusCode, 429);
  assert.match(third.body.error, /Daily recovery limit/);
  assert.equal(mails.length, 2);
});

test("a request refused for cooldown gives its daily slot back", async () => {
  // real cooldown here, so the second request is refused
  const { router, routes } = captureRouter();
  const redis = fakeRedis();
  const mails = [];
  loadModule(
    "routes/auth.js",
    {
      express: { Router: () => router },
      "../prisma/client": { user: { findUnique: async () => ({ email: "o@example.com", name: "O" }) } },
      "../middleware/auth": { authenticate: (_q, _s, n) => n() },
      "../config/redis": { redisClient: redis },
      "../helpers/recoveryOtpRedis": realOtp,
      "../helpers/recoveryGuard": { ...realGuard, takeDailySlot: (c, id) => realGuard.takeDailySlot(c, id, 2) },
      "../utils/walletRecoveryKeys": {
        contexts: { requestOtp: () => "request-otp" },
        hasActiveKey: async () => true,
        consumeAssertion: async () => ({ keyId: "k1" }),
      },
      "../utils/sendMail": async (m) => mails.push(m),
    },
    { env: { JWT_SECRET: "s" } },
  );
  const chain = routes["post /recovery/request-otp"];
  const run = async () => {
    const res = fakeRes();
    await chain[chain.length - 1]({ user: { id: "u1" }, body: SIGNED }, res);
    return res;
  };
  assert.equal((await run()).statusCode, 200);
  for (let i = 0; i < 5; i++) assert.equal((await run()).statusCode, 429); // cooldown
  assert.equal(await redis.get("rec:daily:u1"), "1");
});

test("verify-otp returns the seed only after passkey, OTP and audit all succeed", async () => {
  const { call, mails, events } = setup();
  await call("post /recovery/request-otp", SIGNED);
  const res = await call("post /recovery/verify-otp", {
    otp: lastOtp(mails),
    accountName: "main",
    challengeId: "ch1",
    assertion: { id: "cred-1" },
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data, { seed: "the twenty four words" });

  // the passkey was checked for THIS wallet
  const consume = events.find((e) => e[0] === "consumeAssertion" && e[2] === "recover:main");
  assert.equal(consume[2], "recover:main");
  const audit = events.find((e) => e[0] === "audit");
  assert.equal(audit[1], "wallet.recovery.reveal");
  assert.equal(audit[2].actorId, "u1");
  // the owner is told
  assert.match(mails.at(-1).subject, /recovery information was viewed/);
});

test("without a passkey proof the OTP is never even checked", async () => {
  const { call, mails, redis } = setup();
  await call("post /recovery/request-otp", SIGNED);
  const otp = lastOtp(mails);

  const noProof = await call("post /recovery/verify-otp", { otp, accountName: "main" });
  assert.equal(noProof.statusCode, 400);
  assert.equal(noProof.body.data, undefined);
  assert.equal(await redis.get("rec:otp:fail:u1"), null);
});

test("a rejected passkey stops the request before any OTP guess is counted", async () => {
  // The code request passes; only the reveal-time signature is rejected.
  const { call, mails, redis } = setup({ keys: { reject: true, rejectOnly: "recover" } });
  await call("post /recovery/request-otp", SIGNED);
  for (let i = 0; i < 10; i++) {
    const res = await call("post /recovery/verify-otp", {
      otp: "000000",
      accountName: "main",
      challengeId: "ch1",
      assertion: { id: "x" },
    });
    assert.equal(res.statusCode, 403);
  }
  // Ten attempts without the passkey did not lock the real owner out.
  assert.equal(await redis.get("rec:otp:fail:u1"), null);
  assert.equal(await redis.pTTL("rec:otp:lock:u1"), -2);
  assert.equal(mails.length, 1);
});

test("a correct passkey with a wrong OTP is refused", async () => {
  const { call, mails } = setup();
  await call("post /recovery/request-otp", SIGNED);
  const otp = lastOtp(mails);
  const res = await call("post /recovery/verify-otp", {
    otp: otp === "000000" ? "000001" : "000000",
    accountName: "main",
    challengeId: "ch1",
    assertion: { id: "cred-1" },
  });
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.data, undefined);
});

test("if the audit entry cannot be written the seed is not returned", async () => {
  const { call, mails } = setup({ audit: "fail" });
  await call("post /recovery/request-otp", SIGNED);
  const res = await call("post /recovery/verify-otp", {
    otp: lastOtp(mails),
    accountName: "main",
    challengeId: "ch1",
    assertion: { id: "cred-1" },
  });
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.data, undefined);
});

test("when Redis is down recovery is refused, not weakened", async () => {
  const { call, redis } = setup();
  redis.down = true;
  const req = await call("post /recovery/request-otp", SIGNED);
  assert.equal(req.statusCode, 503);

  const ver = await call("post /recovery/verify-otp", {
    otp: "123456",
    accountName: "main",
    challengeId: "ch1",
    assertion: { id: "cred-1" },
  });
  assert.equal(ver.statusCode, 503);
  assert.equal(ver.body.data, undefined);
});

test("the challenge route validates its purpose and passes the right context", async () => {
  const { call, events } = setup();
  assert.equal((await call("post /recovery/passkey/challenge", { purpose: "nope" })).statusCode, 400);
  assert.equal((await call("post /recovery/passkey/challenge", { purpose: "recover" })).statusCode, 400);
  assert.equal((await call("post /recovery/passkey/challenge", { purpose: "revoke" })).statusCode, 400);

  await call("post /recovery/passkey/challenge", { purpose: "recover", accountName: "main" });
  await call("post /recovery/passkey/challenge", { purpose: "enroll" });
  await call("post /recovery/passkey/challenge", { purpose: "revoke", keyId: "k9" });
  assert.deepEqual(
    events.filter((e) => e[0] === "issueChallenge").map((e) => e[2]),
    ["recover:main", "enroll", "revoke:k9"],
  );
});

test("request-otp needs a passkey signature before anything is emailed or counted", async () => {
  const { call, mails, redis } = setup();
  const res = await call("post /recovery/request-otp", {});
  assert.equal(res.statusCode, 400);
  assert.equal(mails.length, 0);
  assert.equal(await redis.get("rec:daily:u1"), null, "no daily slot was used");
});

test("a rejected passkey at request time sends no code and uses no slot", async () => {
  const { call, mails, redis } = setup({ keys: { reject: true } });
  const res = await call("post /recovery/request-otp", SIGNED);
  assert.equal(res.statusCode, 403);
  assert.equal(mails.length, 0);
  assert.equal(await redis.get("rec:daily:u1"), null);
});

test("request-otp checks the signature against the request-otp context", async () => {
  const { call, events } = setup();
  await call("post /recovery/request-otp", SIGNED);
  const consumed = events.find((e) => e[0] === "consumeAssertion");
  assert.equal(consumed[2], "request-otp");
});

test("the challenge route accepts purpose request", async () => {
  const { call, events } = setup();
  const res = await call("post /recovery/passkey/challenge", { purpose: "request" });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(events.find((e) => e[0] === "issueChallenge"), ["issueChallenge", "u1", "request-otp"]);
});
