const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Any dependency a test does not care about resolves to a do-nothing stub.
const anything = new Proxy(function () {}, {
  get: (_, key) => (key === "then" ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});

const matches = (row, where = {}) =>
  Object.entries(where).every(([key, value]) =>
    value && typeof value === "object" && "in" in value
      ? value.in.includes(row[key])
      : row[key] === value,
  );

function loadRoutes(file, db) {
  const routes = {};
  const router = new Proxy(
    {},
    { get: (_, method) => (url, ...handlers) => { routes[`${method} ${url}`] = handlers; } },
  );
  const dependencies = {
    express: { Router: () => router },
    "@prisma/client": { PrismaClient: function () { return db; } },
    "../prisma/client": db,
  };
  const filename = path.join(__dirname, "../routes", file);
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module: { exports: {} },
      exports: {},
      require: (name) => (Object.hasOwn(dependencies, name) ? dependencies[name] : anything),
      console: { log() {}, error() {} },
      process: { env: {} },
    },
    { filename },
  );
  return async (route, req) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    await routes[route].at(-1)({ params: {}, body: {}, ...req }, res);
    return res;
  };
}

function walletsTable(wallets) {
  return {
    findFirst: async ({ where, orderBy }) => {
      const rows = wallets.filter((r) => matches(r, where));
      if (orderBy) rows.sort((a, b) => b.createdAt - a.createdAt);
      return rows[0] ?? null;
    },
    findMany: async ({ where }) => wallets.filter((r) => matches(r, where)),
    update: async ({ where, data }) =>
      Object.assign(wallets.find((r) => r.id === where.id), data),
    updateMany: async ({ where, data }) => {
      const rows = wallets.filter((r) => matches(r, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
    upsert: async ({ where, update, create }) => {
      const k = where.ownerId_accountName_teamId;
      const row = wallets.find(
        (r) => r.ownerId === k.ownerId && r.accountName === k.accountName && r.teamId === k.teamId,
      );
      if (row) return Object.assign(row, update);
      const made = { id: wallets.length + 100, createdAt: 9, ...create };
      wallets.push(made);
      return made;
    },
  };
}

function addMemberDb() {
  const wallets = [
    { id: 1, ownerId: "newbie", accountName: "Main", teamId: null, walletId: "newbie-main", isTeam: false, isDefault: true, createdAt: 1 },
    // An older version made this the default; the personal wallet is not default.
    { id: 2, ownerId: "old", accountName: "Team", teamId: "team-1", walletId: "tw", isTeam: true, isDefault: true, createdAt: 2 },
    { id: 3, ownerId: "old", accountName: "Main", teamId: null, walletId: "old-main", isTeam: false, isDefault: false, createdAt: 1 },
    { id: 4, ownerId: "owner", accountName: "Team", teamId: "team-1", walletId: "tw", isTeam: true, isDefault: false, createdAt: 3 },
  ];
  const zcashParams = walletsTable(wallets);
  const members = [{ teamId: "team-1", userId: "owner", role: "OWNER" }];
  const db = {
    wallets,
    zcashParams,
    teamWallet: {
      findUnique: async () => ({ teamId: "team-1", accountName: "Team", chain: "mainnet", serverUrl: "s" }),
    },
    teamMember: {
      findUnique: async ({ where }) => members.find((m) => matches(m, where.teamId_userId)) ?? null,
      findFirst: async () => null,
      findMany: async () => members,
      upsert: async ({ where, create }) => {
        const k = where.teamId_userId;
        const row = { role: "MEMBER", ...create };
        if (!members.some((m) => m.userId === k.userId)) members.push(row);
        return { ...row, user: { id: k.userId } };
      },
    },
    user: {
      findMany: async ({ where }) =>
        where.id.in.map((id) => ({ id, role: "TEAM" })),
    },
    async $transaction(fn) {
      return fn({ zcashParams });
    },
  };
  return db;
}

test("adding a member gives them a team wallet copy that is not their default", async () => {
  const db = addMemberDb();
  const call = loadRoutes("teams.js", db);
  const res = await call("post /:teamId/members", {
    params: { teamId: "team-1" },
    body: { userIds: ["newbie"] },
    user: { id: "owner", role: "TEAM" },
  });
  assert.ok(res.statusCode < 400, JSON.stringify(res.body));
  const copy = db.wallets.find((w) => w.ownerId === "newbie" && w.teamId === "team-1");
  assert.ok(copy, "the copy exists");
  assert.equal(copy.isDefault, false);
  assert.equal(db.wallets.find((w) => w.id === 1).isDefault, true);
});

test("a team copy an older version made default goes back to a personal wallet", async () => {
  const db = addMemberDb();
  const call = loadRoutes("teams.js", db);
  await call("post /:teamId/members", {
    params: { teamId: "team-1" },
    body: { userIds: ["old"] },
    user: { id: "owner", role: "TEAM" },
  });
  assert.equal(db.wallets.find((w) => w.id === 2).isDefault, false);
  assert.equal(db.wallets.find((w) => w.id === 3).isDefault, true);
});

test("set-default refuses a team wallet and leaves the current default alone", async () => {
  const db = addMemberDb();
  db.zcashParams.findFirst = ((orig) => async (args) => orig(args))(db.zcashParams.findFirst);
  const call = loadRoutes("zcash.js", db);
  const res = await call("patch /params/:accountName/set-default", {
    params: { accountName: "Team" },
    body: { teamId: "team-1" },
    user: { id: "owner", role: "ADMIN" },
  });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /team wallet can't be the default/i);
  assert.equal(db.wallets.find((w) => w.id === 1).isDefault, true);
});

test("set-default still works for a personal wallet", async () => {
  const db = addMemberDb();
  const call = loadRoutes("zcash.js", db);
  const res = await call("patch /params/:accountName/set-default", {
    params: { accountName: "Main" },
    body: {},
    user: { id: "old", role: "ADMIN" },
  });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(db.wallets.find((w) => w.id === 3).isDefault, true);
});
