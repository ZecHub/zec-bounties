const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createZcashHarness({ role = "ADMIN", initialRows = [] } = {}) {
  const rows = initialRows.map((r) => ({ ...r }));
  let nextId = rows.reduce((max, r) => Math.max(max, r.id || 0), 0) + 1;
  const effects = {
    inits: [],
    infoCalls: [],
    created: [],
    updated: [],
  };

  const zcashParams = {
    findMany: async ({ where }) =>
      rows.filter((row) => row.ownerId === where.ownerId),
    findFirst: async ({ where }) =>
      rows.find(
        (row) =>
          row.ownerId === where.ownerId &&
          row.accountName === where.accountName &&
          (!("teamId" in where) || row.teamId === where.teamId),
      ) ?? null,
    count: async ({ where }) =>
      rows.filter((row) => row.ownerId === where.ownerId).length,
    create: async ({ data }) => {
      const row = {
        id: nextId,
        walletId: `wallet-${nextId}`,
        teamId: null,
        isDefault: false,
        ...data,
      };
      nextId += 1;
      rows.push(row);
      effects.created.push(row);
      return row;
    },
    update: async ({ where, data }) => {
      const row = rows.find((r) => r.id === where.id);
      Object.assign(row, data);
      effects.updated.push({ id: row.id, data });
      return row;
    },
  };

  const prisma = { zcashParams, $transaction: (fn) => fn(prisma) };
  const routes = {};
  const router = Object.fromEntries(
    ["get", "post", "put", "patch", "delete", "use"].map((method) => [
      method,
      (url, ...handlers) => {
        routes[`${method} ${url}`] = handlers;
      },
    ]),
  );

  const authenticate = () => {};
  const isAdmin = () => {};
  const dependencies = {
    express: { Router: () => router },
    axios: {},
    bcrypt: {},
    jsonwebtoken: {},
    "../prisma/client": prisma,
    "../middleware/auth": { authenticate, isAdmin },
    "../zcash/init": {
      initZcashOnce: async (...args) => {
        effects.inits.push(args);
        const [ownerId, accountName] = args;
        return (
          rows.find(
            (r) =>
              r.ownerId === ownerId &&
              r.accountName === accountName &&
              r.teamId === null,
          ) ?? null
        );
      },
    },
    "../utils/zingo/zingoLibSeed": async () => ({}),
    "../helpers/zcash/zcashHelper.js": {
      getWalletDataDir: (walletId) => `wallets/${walletId}`,
      getDefaultZcashParams: async () => null,
    },
    "../utils/zingo/zingoLibInfo": async (cmd, params) => {
      effects.infoCalls.push({ cmd, params });
      return { chain_name: "main", latest_block_height: 123 };
    },
    "../helpers/zcash/walletConnection": require("../helpers/zcash/walletConnection"),
    "../middleware/websocket": { sendToUser() {} },
    fs: { promises: { rm: async () => {} } },
    path,
    "../utils/zingo/getZingo": { invalidateZingo() {} },
  };

  const filename = path.join(__dirname, "../routes/zcash.js");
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
    rows,
    effects,
    routes,
    async call(route, { params = {}, body = {}, userId = "u1", userRole = role } = {}) {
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
      await routes[route].at(-1)(
        { user: { id: userId, role: userRole }, params, body },
        res,
      );
      return res;
    },
  };
}

function createTransactionsHarness({ initialRows = [] } = {}) {
  const rows = initialRows.map((r) => ({ ...r }));
  const effects = { inits: [], wsEvents: [] };
  const routes = {};
  const router = Object.fromEntries(
    ["get", "post", "put", "patch", "delete", "use"].map((method) => [
      method,
      (url, ...handlers) => {
        routes[`${method} ${url}`] = handlers;
      },
    ]),
  );
  const authenticate = () => {};
  const isAdmin = () => {};
  const unused = () => {
    throw new Error("Unexpected dependency call");
  };

  const prisma = {
    zcashParams: {
      findFirst: async ({ where }) =>
        rows.find(
          (row) =>
            row.ownerId === where.ownerId &&
            row.accountName === where.accountName &&
            (!("teamId" in where) || row.teamId === where.teamId),
        ) ?? null,
      count: async ({ where }) =>
        rows.filter((row) => row.ownerId === where.ownerId).length,
    },
  };

  const dependencies = {
    express: { Router: () => router },
    "../prisma/client": prisma,
    "../middleware/auth": { authenticate, isAdmin },
    "../utils/zingo/zingoLibQuickSend.js": unused,
    "../zcash/init": {
      initZcashOnce: async (ownerId, accountName) => {
        effects.inits.push([ownerId, accountName]);
        const existing = rows.find(
          (r) =>
            r.ownerId === ownerId &&
            r.accountName === accountName &&
            r.teamId === null,
        );
        if (existing) return existing;
        const created = {
          id: rows.length + 1,
          walletId: `w-${rows.length + 1}`,
          ownerId,
          accountName,
          teamId: null,
        };
        rows.push(created);
        return created;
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
    "../utils/bountyHelpers": { invalidateBounty: async () => {} },
    "../utils/discord/discordAssignWebhook": { notifyBountyState: async () => {} },
    "../utils/zingo/zingoLibInfo": unused,
    crypto: require("node:crypto"),
    "../middleware/websocket": {
      sendRealtimeUpdate() {},
      sendToUser(...args) {
        effects.wsEvents.push(args);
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
    rows,
    effects,
    routes,
    authenticate,
    isAdmin,
    async postAccounts(body, user = { id: "admin-1", role: "ADMIN" }) {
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
      await routes["post /accounts"].at(-1)({ user, body }, res);
      return res;
    },
  };
}

// ─── POST /api/transactions/accounts ────────────────────────────────────────

test("POST /api/transactions/accounts requires both authenticate and isAdmin", () => {
  const h = createTransactionsHarness();
  assert.equal(h.routes["post /accounts"][0], h.authenticate);
  assert.equal(h.routes["post /accounts"][1], h.isAdmin);
});

test("POST /api/transactions/accounts rejects non-string or blank accountName", async () => {
  for (const bad of ["", "   ", 123, { name: "x" }, null]) {
    const h = createTransactionsHarness();
    const res = await h.postAccounts({ accountName: bad });
    assert.equal(res.statusCode, 400);
    assert.deepEqual(h.effects.inits, []);
  }
});

test("POST /api/transactions/accounts enforces the 25-wallet cap for new accounts while allowing existing ones", async () => {
  const existing = Array.from({ length: 25 }, (_, i) => ({
    id: i + 1,
    walletId: `w-${i + 1}`,
    ownerId: "admin-1",
    accountName: `acct-${i}`,
    teamId: null,
  }));
  const h = createTransactionsHarness({ initialRows: existing });

  const blocked = await h.postAccounts({ accountName: "acct-26" });
  assert.equal(blocked.statusCode, 429);
  assert.match(blocked.body.error, /Wallet limit reached \(25\)/);
  assert.deepEqual(h.effects.inits, []);

  // Re-initializing an existing account at the cap remains idempotent.
  const idempotent = await h.postAccounts({ accountName: "acct-0" });
  assert.equal(idempotent.statusCode, 200);
  assert.deepEqual(h.effects.inits, [["admin-1", "acct-0"]]);
});

// ─── POST /api/zcash/params/upsert cap + server.js rate limit ───────────────

test("POST /api/zcash/params/upsert enforces the 25-wallet cap on creation but still updates existing wallets", async () => {
  const existing = Array.from({ length: 25 }, (_, i) => ({
    id: i + 1,
    walletId: `w-${i + 1}`,
    ownerId: "u1",
    accountName: `acct-${i}`,
    chain: "mainnet",
    serverUrl: "https://zec.rocks:443",
    teamId: null,
  }));
  const h = createZcashHarness({ role: "ADMIN", initialRows: existing });

  const blocked = await h.call("post /params/upsert", {
    body: { accountName: "acct-26", chain: "mainnet" },
  });
  assert.equal(blocked.statusCode, 429);
  assert.match(blocked.body.message, /Wallet limit reached \(25\)/);
  assert.equal(h.rows.length, 25);

  // Updating an existing wallet at the cap still succeeds.
  const updated = await h.call("post /params/upsert", {
    body: {
      accountName: "acct-0",
      serverUrl: "https://eu.zec.rocks:443",
    },
  });
  assert.equal(updated.statusCode, 200);
  assert.equal(h.rows.length, 25);
  assert.equal(h.rows[0].serverUrl, "https://eu.zec.rocks:443");
});

test("server.js rate-limits POST /api/zcash/params/upsert before mounting the zcash router", () => {
  const source = fs.readFileSync(path.join(__dirname, "../server.js"), "utf8");
  const zcashMount = source.indexOf('app.use("/api/zcash", require("./routes/zcash"))');
  const upsertLimit = source.indexOf('app.post("/api/zcash/params/upsert", heavyLimiter)');
  assert.notEqual(zcashMount, -1);
  assert.notEqual(upsertLimit, -1, "server.js should apply heavyLimiter to POST /api/zcash/params/upsert");
  assert.ok(upsertLimit < zcashMount);
});

// ─── Role boundaries on wallet-mutating and CLI-spawning zcash routes ───────

for (const role of ["HUNTER", "CLIENT"]) {
  test(`non-ADMIN/TEAM role (${role}) is forbidden from mutating wallets or spawning zingo-cli`, async () => {
    const h = createZcashHarness({
      role,
      initialRows: [
        {
          id: 1,
          walletId: "w-1",
          ownerId: "u1",
          accountName: "Main",
          chain: "mainnet",
          serverUrl: "https://zec.rocks:443",
          teamId: null,
        },
      ],
    });

    const cases = [
      ["post /params", { body: { accountName: "New" } }],
      ["put /params/:accountName", { params: { accountName: "Main" }, body: { serverUrl: "https://eu.zec.rocks:443" } }],
      ["patch /params/:accountName", { params: { accountName: "Main" }, body: { serverUrl: "https://eu.zec.rocks:443" } }],
      ["post /params/upsert", { body: { accountName: "UpsertNew" } }],
      ["post /test-connection/:accountName", { params: { accountName: "Main" } }],
    ];

    for (const [route, req] of cases) {
      const res = await h.call(route, req);
      assert.equal(res.statusCode, 403, `${role} should be forbidden on ${route}`);
    }

    assert.deepEqual(h.effects.created, []);
    assert.deepEqual(h.effects.updated, []);
    assert.deepEqual(h.effects.inits, []);
    assert.deepEqual(h.effects.infoCalls, []);

    // Read-only listing stays open for bounty-context.tsx fetchZcashParams().
    const listRes = await h.call("get /params");
    assert.equal(listRes.statusCode, 200);
  });
}

for (const role of ["ADMIN", "TEAM"]) {
  test(`${role} role can create and update wallet params under the cap`, async () => {
    const h = createZcashHarness({ role });

    const created = await h.call("post /params", {
      body: { accountName: "Primary" },
    });
    assert.equal(created.statusCode, 201);

    const putRes = await h.call("put /params/:accountName", {
      params: { accountName: "Primary" },
      body: { serverUrl: "https://eu.zec.rocks:443" },
    });
    assert.equal(putRes.statusCode, 200);

    const patchRes = await h.call("patch /params/:accountName", {
      params: { accountName: "Primary" },
      body: { serverUrl: "https://na.zec.rocks:443" },
    });
    assert.equal(patchRes.statusCode, 200);

    const upsertNew = await h.call("post /params/upsert", {
      body: { accountName: "Secondary", chain: "mainnet" },
    });
    assert.equal(upsertNew.statusCode, 200);
    assert.equal(h.rows.length, 2);
  });
}

// ─── POST /api/zcash/test-connection/:accountName passes wallet dataDir ─────

for (const role of ["ADMIN", "TEAM"]) {
  test(`POST /api/zcash/test-connection/:accountName initializes and passes the wallet's dataDir (${role})`, async () => {
    const h = createZcashHarness({
      role,
      initialRows: [
        {
          id: 1,
          walletId: "wallet-abc-123",
          ownerId: "u1",
          accountName: "Main",
          chain: "mainnet",
          serverUrl: "https://zec.rocks:443",
          teamId: null,
        },
      ],
    });

    const res = await h.call("post /test-connection/:accountName", {
      params: { accountName: "Main" },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.chain_name, "main");
    assert.deepEqual(h.effects.inits, [["u1", "Main", "mainnet"]]);
    assert.equal(h.effects.infoCalls.length, 1);
    assert.equal(h.effects.infoCalls[0].cmd, "info");
    assert.equal(
      h.effects.infoCalls[0].params.dataDir,
      "wallets/wallet-abc-123",
      "must pass wallet dataDir so getZingo does not fall back to ./backup/trash",
    );
  });
}
