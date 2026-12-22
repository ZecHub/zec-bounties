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

// routes/teams.js builds its own PrismaClient at load, so the fake has to be in
// place before the module is required. It is the same delegate surface the real
// client has, and every call is recorded.
const calls = { findMany: [], groupBy: [] };
let teamsResult = [];
let groupedResult = [];
let failFindMany = false;

const fakePrisma = {
  team: {
    findMany: async (args) => {
      calls.findMany.push(args);
      if (failFindMany) throw new Error("db down");
      return teamsResult;
    },
  },
  bounty: {
    groupBy: async (args) => {
      calls.groupBy.push(args);
      return groupedResult;
    },
  },
};

const prismaModule = require("@prisma/client");
prismaModule.PrismaClient = function PrismaClient() {
  return fakePrisma;
};

const router = require("../routes/teams");

function handler(method, routePath) {
  const layer = router.stack.find(
    (l) => l.route?.path === routePath && l.route.methods[method],
  );
  assert.ok(layer, `no ${method.toUpperCase()} ${routePath} route`);
  const stack = layer.route.stack;
  return stack[stack.length - 1].handle;
}

function mockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(body) {
      res.body = body;
      return res;
    },
  };
  return res;
}

function reset({ teams = [], grouped = [], fail = false } = {}) {
  teamsResult = teams;
  groupedResult = grouped;
  failFindMany = fail;
  calls.findMany.length = 0;
  calls.groupBy.length = 0;
}

test("active counts: counts the viewer's own teams, and only active statuses", async () => {
  reset({
    teams: [{ id: "north" }, { id: "south" }],
    grouped: [
      { teamId: "north", _count: { _all: 2 } },
      { teamId: "south", _count: { _all: 1 } },
    ],
  });
  const res = mockRes();

  await handler("get", "/active-counts")(
    { user: { id: "u1", role: "HUNTER" } },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { north: 2, south: 1 });
  assert.deepEqual(calls.findMany[0].where, {
    members: { some: { userId: "u1" } },
  });
  assert.deepEqual(calls.groupBy[0].where.teamId, { in: ["north", "south"] });
  assert.deepEqual(calls.groupBy[0].where.status, {
    in: ["IN_PROGRESS", "IN_REVIEW"],
  });
});

test("active counts: a team with nothing active is simply absent", async () => {
  reset({
    teams: [{ id: "north" }, { id: "south" }],
    grouped: [{ teamId: "north", _count: { _all: 3 } }],
  });
  const res = mockRes();

  await handler("get", "/active-counts")(
    { user: { id: "u1", role: "HUNTER" } },
    res,
  );

  assert.deepEqual(res.body, { north: 3 });
  assert.equal(res.body.south, undefined);
});

test("active counts: an admin counts every team", async () => {
  reset({ teams: [{ id: "north" }] });
  const res = mockRes();

  await handler("get", "/active-counts")(
    { user: { id: "admin", role: "ADMIN" } },
    res,
  );

  assert.deepEqual(calls.findMany[0].where, {});
  assert.deepEqual(res.body, {});
});

test("active counts: no teams means no groupBy query", async () => {
  reset();
  const res = mockRes();

  await handler("get", "/active-counts")(
    { user: { id: "u1", role: "HUNTER" } },
    res,
  );

  assert.deepEqual(res.body, {});
  assert.equal(calls.groupBy.length, 0);
});

test("active counts: a database failure is a 500, not a crash", async () => {
  reset({ fail: true });
  const res = mockRes();

  await handler("get", "/active-counts")(
    { user: { id: "u1", role: "HUNTER" } },
    res,
  );

  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, "Failed to count active bounties");
});
