const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Stands in for dependencies outside the team-wallet-import flow.
const anything = new Proxy(function () {}, {
  get: (_, key) => (key === "then" ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createHarness({ seedHandler, raceBeforeCreate, existingWallets = [], existingParams = [] } = {}) {
  let nextWalletId = 100;
  let nextParamsId = 200;

  const teamWallets = [...existingWallets];
  const zcashParams = [...existingParams];
  const teamMembers = [
    { teamId: "team-1", userId: "owner-1", role: "OWNER" },
    { teamId: "team-2", userId: "owner-2", role: "OWNER" },
    { teamId: "team-3", userId: "owner-3", role: "OWNER" },
    { teamId: "team-4", userId: "owner-4", role: "OWNER" },
  ];

  const effects = {
    seeds: [],
    removedDirs: [],
    invalidated: [],
    deleteManyCalls: [],
  };

  const matches = (row, where) =>
    Object.entries(where).every(([k, v]) => row[k] === v);

  const db = {
    teamMember: {
      findUnique: async ({ where }) =>
        teamMembers.find((m) => matches(m, where.teamId_userId)) ?? null,
      findMany: async ({ where }) =>
        teamMembers.filter((m) => matches(m, where)),
    },
    teamWallet: {
      findUnique: async ({ where }) =>
        teamWallets.find((w) => matches(w, where)) ?? null,
      create: async ({ data }) => {
        if (raceBeforeCreate) {
          await raceBeforeCreate(data, { teamWallets, zcashParams });
        }
        if (teamWallets.some((w) => w.teamId === data.teamId)) {
          const err = new Error("Unique constraint failed on the fields: (`teamId`)");
          err.code = "P2002";
          throw err;
        }
        const row = { id: `tw-${++nextWalletId}`, ...data };
        teamWallets.push(row);
        return row;
      },
      delete: async ({ where }) => {
        const idx = teamWallets.findIndex((w) => matches(w, where));
        if (idx === -1) throw new Error("TeamWallet record not found");
        return teamWallets.splice(idx, 1)[0];
      },
      deleteMany: async ({ where }) => {
        effects.deleteManyCalls.push(["teamWallet", where]);
        let count = 0;
        for (let i = teamWallets.length - 1; i >= 0; i--) {
          if (matches(teamWallets[i], where)) {
            teamWallets.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    zcashParams: {
      findFirst: async ({ where }) =>
        zcashParams.find((p) => matches(p, where)) ?? null,
      create: async ({ data }) => {
        const row = { id: ++nextParamsId, walletId: `w-${nextParamsId}`, isDefault: false, isTeam: false, ...data };
        zcashParams.push(row);
        return row;
      },
      update: async ({ where, data }) => {
        const row = zcashParams.find((p) => p.id === where.id);
        if (!row) throw new Error("ZcashParams record not found");
        return Object.assign(row, data);
      },
      updateMany: async ({ where, data }) => {
        for (const row of zcashParams) {
          if (matches(row, where)) Object.assign(row, data);
        }
      },
      upsert: async ({ where, update, create }) => {
        const key = where.ownerId_accountName_teamId;
        const existing = zcashParams.find((p) => matches(p, key));
        if (existing) return Object.assign(existing, update);
        const row = { id: ++nextParamsId, walletId: create.walletId ?? `w-${nextParamsId}`, ...create };
        zcashParams.push(row);
        return row;
      },
      delete: async ({ where }) => {
        const idx = zcashParams.findIndex((p) => p.id === where.id);
        if (idx === -1) throw new Error("ZcashParams record not found");
        return zcashParams.splice(idx, 1)[0];
      },
      deleteMany: async ({ where }) => {
        effects.deleteManyCalls.push(["zcashParams", where]);
        let count = 0;
        for (let i = zcashParams.length - 1; i >= 0; i--) {
          if (matches(zcashParams[i], where)) {
            zcashParams.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
  };
  db.$transaction = async (fn) => fn(db);

  const routes = {};
  const router = new Proxy(
    {},
    {
      get: (_, method) => (url, ...handlers) => {
        routes[`${method} ${url}`] = handlers;
      },
    },
  );
  const authenticate = () => {};

  const dependencies = {
    express: { Router: () => router },
    "@prisma/client": { PrismaClient: function () { return db; } },
    "../middleware/auth": { authenticate, optionalAuthenticate() {}, AUTH_USER_SELECT: {} },
    "../helpers/zcash/walletConnection": require("../helpers/zcash/walletConnection"),
    "../zcash/init": {
      initZcashOnce: async (ownerId, accountName, chain, teamId) =>
        db.zcashParams.create({ data: { ownerId, accountName, chain, teamId } }),
      initZcashOnceForTeams: async () => {},
    },
    "../helpers/zcash/zcashHelper.js": {
      getWalletDataDir: (walletId) => `wallets/${walletId}`,
    },
    "../utils/zingo/zingoLibSeed": async (params, seed, birthdayHeight) => {
      effects.seeds.push({ params, seed, birthdayHeight });
      if (seedHandler) return seedHandler(params, seed, birthdayHeight);
      return {};
    },
    "../utils/zingo/getZingo": {
      invalidateZingo: (params) => effects.invalidated.push(params),
    },
    "../utils/bountyHelpers": {
      sendMailIfEnabled: async () => {},
      sendPushToOptedIn: async () => {},
      getBroadcastRecipients: async () => [],
      broadcastTeamEvent: async () => {},
      invalidateBounty: async () => {},
      ONBOARDED_ROLES: [],
      requireOnboarded: () => {},
      createBountyWithQuota: async () => {},
      WeeklyBountyQuotaError: class WeeklyBountyQuotaError extends Error {},
      requireTaskCreation: () => {},
      validateBountyChain: () => {},
    },
    fs: {
      promises: {
        rm: async (dir) => effects.removedDirs.push(dir),
      },
    },
  };

  const filename = path.join(__dirname, "../routes/teams.js");
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module,
      exports: module.exports,
      require: (name) => (Object.hasOwn(dependencies, name) ? dependencies[name] : anything),
      console: { log() {}, error() {} },
      process: { env: {} },
    },
    { filename },
  );

  return {
    teamWallets,
    zcashParams,
    effects,
    routes,
    authenticate,
    async importTeamWallet(teamId, body, user = { id: "admin-1", role: "ADMIN" }) {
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
      await routes["post /:teamId/wallet/import"].at(-1)(
        { params: { teamId }, user, body },
        res,
      );
      return res;
    },
  };
}

const VALID_SEED = Array.from({ length: 24 }, (_, i) => `word${i}`).join(" ");

test("rejects non-string or blank seedPhrase and accountName with 400 without side effects", async () => {
  const h = createHarness();
  for (const body of [
    { accountName: "Treasury", seedPhrase: 123456 },
    { accountName: "Treasury", seedPhrase: ["word1", "word2"] },
    { accountName: "Treasury", seedPhrase: { words: 24 } },
    { accountName: "Treasury", seedPhrase: "   " },
    { accountName: 999, seedPhrase: VALID_SEED },
    { accountName: "   ", seedPhrase: VALID_SEED },
  ]) {
    const res = await h.importTeamWallet("team-1", body);
    assert.equal(res.statusCode, 400);
    assert.deepEqual(h.teamWallets, []);
    assert.deepEqual(h.zcashParams, []);
    assert.deepEqual(h.effects.seeds, []);
  }
  assert.equal(h.routes["post /:teamId/wallet/import"][0], h.authenticate);
});

test("rejects concurrent import for the same team with 429 before teardown or spawn", async () => {
  const firstSeed = deferred();
  let calls = 0;
  const h = createHarness({
    seedHandler: async () => {
      calls++;
      if (calls === 1) await firstSeed.promise;
    },
  });

  const req1Promise = h.importTeamWallet("team-1", {
    accountName: "Treasury",
    seedPhrase: VALID_SEED,
  });

  // Yield until request 1 reaches executeZingoCliSeed.
  await new Promise((r) => setImmediate(r));
  assert.equal(h.effects.seeds.length, 1);

  const req2 = await h.importTeamWallet("team-1", {
    accountName: "Treasury2",
    seedPhrase: VALID_SEED,
    replace: true,
  });
  assert.equal(req2.statusCode, 429);
  assert.equal(h.effects.seeds.length, 1);
  assert.deepEqual(h.effects.removedDirs, []);
  assert.deepEqual(h.effects.deleteManyCalls, []);

  firstSeed.resolve();
  const req1 = await req1Promise;
  assert.equal(req1.statusCode, 201);
  assert.equal(h.teamWallets.length, 1);

  // Lock is released once req1 completes.
  const req3 = await h.importTeamWallet("team-1", {
    accountName: "TreasuryReplaced",
    seedPhrase: VALID_SEED,
    replace: true,
  });
  assert.equal(req3.statusCode, 201);
  assert.equal(h.teamWallets[0].accountName, "TreasuryReplaced");
});

test("enforces global concurrent import limit (503) without tearing down existing wallet, then frees slot", async () => {
  const gates = [deferred(), deferred(), deferred()];
  let callIndex = 0;
  const h = createHarness({
    existingWallets: [
      { id: "tw-existing-4", teamId: "team-4", accountName: "Existing4", chain: "mainnet", serverUrl: "https://zec.rocks:443" },
    ],
    existingParams: [
      { id: 99, ownerId: "owner-4", accountName: "Existing4", teamId: "team-4", walletId: "w-existing-4", isTeam: true },
    ],
    seedHandler: async () => {
      const idx = callIndex++;
      if (idx < gates.length) await gates[idx].promise;
    },
  });

  const p1 = h.importTeamWallet("team-1", { accountName: "W1", seedPhrase: VALID_SEED });
  const p2 = h.importTeamWallet("team-2", { accountName: "W2", seedPhrase: VALID_SEED });
  const p3 = h.importTeamWallet("team-3", { accountName: "W3", seedPhrase: VALID_SEED });

  await new Promise((r) => setImmediate(r));
  assert.equal(h.effects.seeds.length, 3);

  // 4th team with replace:true must fail with 503 BEFORE tearing down its existing wallet.
  const busyRes = await h.importTeamWallet("team-4", {
    accountName: "W4",
    seedPhrase: VALID_SEED,
    replace: true,
  });
  assert.equal(busyRes.statusCode, 503);
  assert.equal(h.teamWallets.some((w) => w.id === "tw-existing-4"), true);
  assert.equal(h.zcashParams.some((p) => p.id === 99), true);
  assert.deepEqual(h.effects.removedDirs, []);

  // Finish one slot; team-4 can now import and replace its wallet.
  gates[0].resolve();
  assert.equal((await p1).statusCode, 201);

  const retry4 = await h.importTeamWallet("team-4", {
    accountName: "W4",
    seedPhrase: VALID_SEED,
    replace: true,
  });
  assert.equal(retry4.statusCode, 201);

  gates[1].resolve();
  gates[2].resolve();
  await Promise.all([p2, p3]);
});

test("failed seed restore cleans up only the failed attempt rows/dir and releases lock", async () => {
  let failSeed = true;
  const h = createHarness({
    existingWallets: [
      { id: "tw-other", teamId: "team-2", accountName: "Other", chain: "mainnet", serverUrl: "https://zec.rocks:443" },
    ],
    existingParams: [
      { id: 50, ownerId: "owner-2", accountName: "Other", teamId: "team-2", walletId: "w-other", isTeam: true },
    ],
    seedHandler: async () => {
      if (failSeed) throw new Error("Zingo CLI error: invalid seed");
    },
  });

  const failRes = await h.importTeamWallet("team-1", {
    accountName: "Broken",
    seedPhrase: VALID_SEED,
  });
  assert.equal(failRes.statusCode, 500);
  assert.deepEqual(h.effects.deleteManyCalls, []);
  assert.deepEqual(h.effects.removedDirs, ["wallets/w-201"]);
  assert.equal(h.teamWallets.length, 1);
  assert.equal(h.teamWallets[0].id, "tw-other");
  assert.equal(h.zcashParams.length, 1);
  assert.equal(h.zcashParams[0].id, 50);

  failSeed = false;
  const retryRes = await h.importTeamWallet("team-1", {
    accountName: "Fixed",
    seedPhrase: VALID_SEED,
  });
  assert.equal(retryRes.statusCode, 201);
  assert.equal(h.teamWallets.some((w) => w.teamId === "team-1"), true);
});

test("P2002 race returns 409 and never deletes the winning request's TeamWallet or ZcashParams", async () => {
  const h = createHarness({
    raceBeforeCreate: async (data, store) => {
      // Simulate a concurrent POST /:teamId/wallet creating the wallet first.
      store.teamWallets.push({
        id: "tw-winner",
        teamId: data.teamId,
        accountName: "WinnerWallet",
        chain: "mainnet",
        serverUrl: "https://zec.rocks:443",
      });
      store.zcashParams.push({
        id: 777,
        ownerId: "owner-1",
        accountName: "WinnerWallet",
        teamId: data.teamId,
        walletId: "w-winner",
        isTeam: true,
      });
    },
  });

  const raceRes = await h.importTeamWallet("team-1", {
    accountName: "LoserImport",
    seedPhrase: VALID_SEED,
  });
  assert.equal(raceRes.statusCode, 409);
  assert.deepEqual(h.effects.deleteManyCalls, []);
  assert.deepEqual(h.effects.removedDirs, []);
  assert.equal(h.teamWallets.length, 1);
  assert.equal(h.teamWallets[0].id, "tw-winner");
  assert.equal(h.zcashParams.length, 1);
  assert.equal(h.zcashParams[0].id, 777);
});
