const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createHarness() {
  const effects = { initializations: [], socketEvents: [] };
  const routes = {};
  const router = Object.fromEntries(
    ["get", "post", "put", "patch", "delete", "use"].map((method) => [
      method,
      (url, ...handlers) => {
        routes[`${method} ${url}`] = handlers;
      },
    ]),
  );

  const authenticate = (req, _res, next) => next();
  const isAdmin = (req, res, next) => {
    if (req.user?.role !== "ADMIN") {
      return res.status(403).json({ error: "Admin access required" });
    }
    return next();
  };

  const unused = () => {
    throw new Error("Unexpected dependency call");
  };

  const dependencies = {
    express: { Router: () => router },
    "../prisma/client": {},
    "../middleware/auth": { authenticate, isAdmin },
    "../utils/zingo/zingoLibQuickSend.js": unused,
    "../zcash/init": {
      initZcashOnce: async (...args) => {
        effects.initializations.push(args);
        return { walletId: "w-1", accountName: args[1], chain: "mainnet" };
      },
    },
    "../utils/zingo/zingoLibTransactions.js": unused,
    "../utils/zingo/zingoLibAddresses.js": unused,
    "../helpers/zcash/zcashHelper.js": {
      getLatestZcashParams: unused,
      getDefaultZcashParams: unused,
    },
    "../utils/zingo/zingoLibSync.js": unused,
    "../utils/zingo/zingoLibRescan.js": unused,
    "../utils/zingo/zingoLibRecoveryInfo.js": unused,
    "../utils/zingo/zingoLibQuit.js": unused,
    "../utils/zingo/zingoLibBalance.js": unused,
    "../helpers/zcash/resolvePayingWallet": { resolvePayingWallet: unused },
    "../utils/cache": { delCache: unused, deleteCacheByPattern: unused },
    "../utils/bountyHelpers": { invalidateBounty: async () => {} },
    "../utils/discord/discordAssignWebhook": { notifyBountyState: async () => {} },
    "../utils/zingo/zingoLibInfo": unused,
    "../helpers/zcash/walletConnection": require("../helpers/zcash/walletConnection"),
    crypto: require("node:crypto"),
    "../middleware/websocket": {
      sendRealtimeUpdate() {},
      sendToUser(...args) {
        effects.socketEvents.push(args);
      },
    },
    "../utils/payoutProposals": {
      loadDecidedProposals: unused,
      consumeProposals: unused,
      itemFor: unused,
    },
    path,
  };

  const filename = path.join(__dirname, "../routes/transactions.js");
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module,
      exports: module.exports,
      require(name) {
        if (Object.hasOwn(dependencies, name)) return dependencies[name];
        throw new Error(`Unexpected dependency: ${name}`);
      },
      console: { log() {}, error() {} },
      process: { env: {} },
    },
    { filename },
  );

  return {
    effects,
    routes,
    authenticate,
    isAdmin,
    async postAccounts(body, user = { id: "user-1", role: "ADMIN" }) {
      const res = {
        statusCode: 200,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.body = payload;
          return this;
        },
      };
      const handlers = routes["post /accounts"];
      let index = 0;
      const runNext = async () => {
        const fn = handlers[index++];
        if (!fn) return;
        let nextCalled = false;
        const result = await fn({ user, body }, res, () => {
          nextCalled = true;
        });
        if (nextCalled) return runNext();
        return result;
      };
      await runNext();
      return res;
    },
  };
}

test("POST /accounts enforces authenticate and isAdmin middleware", async () => {
  const h = createHarness();
  assert.equal(h.routes["post /accounts"][0], h.authenticate);
  assert.equal(h.routes["post /accounts"][1], h.isAdmin);

  for (const role of ["HUNTER", "TEAM"]) {
    const res = await h.postAccounts(
      { accountName: "UnauthorizedWallet" },
      { id: "non-admin", role },
    );
    assert.equal(res.statusCode, 403);
    assert.deepEqual(h.effects.initializations, []);
  }
});

test("POST /accounts rejects non-string or blank accountName with 400", async () => {
  const h = createHarness();
  for (const body of [
    undefined,
    {},
    { accountName: "" },
    { accountName: "   " },
    { accountName: 123 },
    { accountName: ["Main"] },
    { accountName: { name: "Main" } },
  ]) {
    const res = await h.postAccounts(body);
    assert.equal(res.statusCode, 400);
    assert.deepEqual(h.effects.initializations, []);
  }
});

test("POST /accounts trims valid admin accountName before initialization", async () => {
  const h = createHarness();
  const res = await h.postAccounts({ accountName: "  Treasury  " });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.message, 'Account "Treasury" initialized');
  assert.deepEqual(h.effects.initializations, [["user-1", "Treasury"]]);
  assert.equal(h.effects.socketEvents.length, 1);
  assert.equal(h.effects.socketEvents[0][2].accountName, "Treasury");
});
