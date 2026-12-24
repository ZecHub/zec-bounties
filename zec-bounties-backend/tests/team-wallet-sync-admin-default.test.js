const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

for (const mod of ["../utils/sendMail", "../utils/notifyUser"]) {
  const file = require.resolve(path.join(__dirname, mod));
  require.cache[file] = {
    id: file,
    filename: file,
    loaded: true,
    exports: async () => {},
  };
}

const { redisClient } = require("../config/redis");
for (const method of ["get", "setEx", "del", "incr"]) {
  redisClient[method] = async () => null;
}

// routes/teams.js builds its own PrismaClient at load.
const state = {
  adminIds: [],
  teamParams: { id: 1, teamId: "team-1", accountName: "Team" },
  upserts: [],
  defaultsCleared: [],
};

const fakePrisma = {
  user: {
    findMany: async ({ where }) => {
      const wanted = where.id?.in ?? [];
      return state.adminIds
        .filter((id) => wanted.includes(id))
        .map((id) => ({ id }));
    },
  },
  zcashParams: {
    findFirst: async () => state.teamParams,
  },
  $transaction: async (fn) =>
    fn({
      zcashParams: {
        updateMany: async ({ where }) => {
          state.defaultsCleared.push(where.ownerId);
          return { count: 1 };
        },
        upsert: async ({ where, create }) => {
          state.upserts.push({ ownerId: where.ownerId_accountName_teamId.ownerId, ...create });
          return create;
        },
      },
    }),
};

const prismaModule = require("@prisma/client");
prismaModule.PrismaClient = function PrismaClient() {
  return fakePrisma;
};

const router = require("../routes/teams");
const syncWalletToMembers = router.syncWalletToMembers;

const wallet = { accountName: "Team" };

test("wallet sync: an admin keeps their own default wallet", async () => {
  state.adminIds = ["admin-1"];
  state.upserts = [];
  state.defaultsCleared = [];

  await syncWalletToMembers("team-1", wallet, ["admin-1", "member-1"]);

  assert.deepEqual(state.defaultsCleared, ["member-1"]);
  assert.deepEqual(
    state.upserts.map((row) => row.ownerId),
    ["member-1"],
  );
});

test("wallet sync: only admins in the list means nothing is touched", async () => {
  state.adminIds = ["admin-1", "admin-2"];
  state.upserts = [];
  state.defaultsCleared = [];

  await syncWalletToMembers("team-1", wallet, ["admin-1", "admin-2"]);

  assert.deepEqual(state.upserts, []);
  assert.deepEqual(state.defaultsCleared, []);
});

test("wallet sync: no admins present keeps the old behaviour", async () => {
  state.adminIds = [];
  state.upserts = [];
  state.defaultsCleared = [];

  await syncWalletToMembers("team-1", wallet, ["member-1", "member-2"]);

  assert.deepEqual(state.defaultsCleared.sort(), ["member-1", "member-2"]);
  assert.equal(state.upserts.length, 2);
});
