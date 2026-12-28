// The team wallet directory is usually the only copy of the wallet, so a failed
// replace must leave it alone, and it must stay while a payout from it is open.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");

const matches = (row, where = {}) =>
  Object.entries(where).every(([k, v]) => v?.in?.includes(row[k]) ?? row[k] === v);

function table(rows) {
  const drop = (hit) => hit.forEach((r) => rows.splice(rows.indexOf(r), 1));
  return {
    rows,
    findFirst: async ({ where }) => rows.find((r) => matches(r, where)) ?? null,
    findUnique: async ({ where }) => rows.find((r) => matches(r, where)) ?? null,
    findMany: async ({ where }) => rows.filter((r) => matches(r, where)),
    create: async ({ data }) => (rows.push({ id: crypto.randomUUID(), ...data }), rows.at(-1)),
    update: async ({ where, data }) => Object.assign(rows.find((r) => matches(r, where)), data),
    delete: async ({ where }) => drop([rows.find((r) => matches(r, where))]),
    deleteMany: async ({ where }) => drop(rows.filter((r) => matches(r, where))),
  };
}

// Team t1 with an OWNER and a working wallet in wallets/old.
function setup({ seedError, payout } = {}) {
  const dirs = new Set(["wallets/old"]);
  const db = {
    teamWallet: table([{ id: "w1", teamId: "t1", accountName: "Treasury", chain: "mainnet", serverUrl: "s" }]),
    zcashParams: table([{ id: "z1", ownerId: "owner", teamId: "t1", accountName: "Treasury", walletId: "old", isTeam: true }]),
    teamMember: {
      findUnique: async () => ({ role: "OWNER" }),
      findMany: async () => [],
    },
    transaction: {
      findFirst: async ({ where }) =>
        payout && where.status.in.includes(payout) ? { id: "tx1" } : null,
    },
    $transaction: async (fn) => fn(db),
  };
  const { router, routes } = captureRouter();
  loadModule("routes/teams.js", {
    express: { Router: () => router },
    crypto,
    fs: {
      promises: {
        mkdir: async (dir) => dirs.add(dir),
        rm: async (dir) => dirs.delete(dir),
      },
    },
    "@prisma/client": { PrismaClient: function () { return db; } },
    "../helpers/zcash/walletConnection": { validateWalletConnection: () => null },
    "../helpers/zcash/zcashHelper.js": { getWalletDataDir: (id) => `wallets/${id}` },
    "../zcash/init": {
      initZcashOnce: async (ownerId, accountName, chain, teamId) => {
        dirs.add("wallets/new");
        return db.zcashParams.create({ data: { ownerId, accountName, chain, teamId, walletId: "new" } });
      },
    },
    "../utils/zingo/zingoLibSeed": async () => {
      if (seedError) throw seedError;
    },
  });
  const call = async (route, body) => {
    const res = fakeRes();
    await routes[route].at(-1)(
      { user: { id: "owner", role: "TEAM" }, params: { teamId: "t1" }, body },
      res,
    );
    return res;
  };
  return {
    db,
    dirs,
    replace: () =>
      call("post /:teamId/wallet/import", {
        accountName: "New",
        seedPhrase: "word ".repeat(24),
        replace: true,
      }),
    remove: () => call("delete /:teamId/wallet"),
  };
}

const assertOldWalletWorks = ({ db, dirs }) => {
  assert.deepEqual([...dirs], ["wallets/old"]);
  assert.deepEqual(db.teamWallet.rows.map((w) => w.id), ["w1"]);
  assert.deepEqual(db.zcashParams.rows.map((p) => p.walletId), ["old"]);
};

test("a failed restore keeps the current team wallet", async () => {
  const t = setup({ seedError: new Error("Zingo seed restore timeout") });
  const res = await t.replace();
  assert.equal(res.statusCode, 500);
  assertOldWalletWorks(t);
});

test("a successful restore replaces the wallet and removes the old directory", async () => {
  const t = setup();
  const res = await t.replace();
  assert.equal(res.statusCode, 201);
  assert.deepEqual(t.db.teamWallet.rows.map((w) => w.accountName), ["New"]);
  const [params, ...rest] = t.db.zcashParams.rows;
  assert.equal(rest.length, 0);
  assert.equal(params.accountName, "New");
  assert.deepEqual([...t.dirs], [`wallets/${params.walletId}`]);
});

for (const payout of ["PENDING", "UNKNOWN"]) {
  test(`a wallet with a ${payout} payout can be neither replaced nor deleted`, async () => {
    const t = setup({ payout });
    for (const res of [await t.replace(), await t.remove()]) {
      assert.equal(res.statusCode, 409);
      assert.match(res.body.error, /Resolve it in the payment records first/);
    }
    assertOldWalletWorks(t);
  });
}
