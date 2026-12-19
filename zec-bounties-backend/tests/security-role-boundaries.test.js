const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const TEAM_MEMBERS = [
  { teamId: "team-1", userId: "owner", role: "OWNER" },
  { teamId: "team-1", userId: "team-admin", role: "ADMIN" },
  { teamId: "team-1", userId: "member", role: "MEMBER" },
  { teamId: "team-1", userId: "platform-admin", role: "OWNER" },
];
const USERS = [
  { id: "owner", role: "TEAM" },
  { id: "team-admin", role: "TEAM" },
  { id: "member", role: "TEAM" },
  { id: "platform-admin", role: "ADMIN" },
  { id: "platform-admin-2", role: "ADMIN" },
];

function matchesMember(member, where) {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "user") {
      const user = USERS.find((candidate) => candidate.id === member.userId);
      return user.role !== condition.role.not;
    }
    const value = member[key];
    if (condition && typeof condition === "object") {
      if (condition.in) return condition.in.includes(value);
    }
    return value === condition;
  });
}

function roleDb() {
  return {
    user: {
      findMany: async ({ where }) =>
        USERS.filter((user) => user.role === where.role).map((u) => ({
          id: u.id,
        })),
    },
    teamMember: {
      findFirst: async ({ where }) =>
        TEAM_MEMBERS.find((member) => matchesMember(member, where)) || null,
      findMany: async ({ where }) =>
        TEAM_MEMBERS.filter((member) => matchesMember(member, where)),
    },
  };
}

function loadModule(relativePath, dependencies) {
  const filename = path.join(__dirname, relativePath);
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module,
      exports: module.exports,
      require: (name) =>
        Object.hasOwn(dependencies, name)
          ? dependencies[name]
          : Object.hasOwn(dependencies, "*")
            ? dependencies["*"]
            : require(name),
      console: { log() {}, error() {} },
      process: { env: {} },
      Buffer,
      setTimeout,
    },
    { filename },
  );
  return module.exports;
}

test("team admin routes reject ordinary members but retain leader and global admin access", async () => {
  const routes = {};
  const prisma = {
    teamMember: {
      findUnique: async ({ where }) =>
        TEAM_MEMBERS.find(
          (member) =>
            member.teamId === where.teamId_userId.teamId &&
            member.userId === where.teamId_userId.userId,
        ) || null,
    },
    teamFavorite: { findMany: async () => [] },
  };
  const router = new Proxy(
    {},
    {
      get: (_, method) => (url, ...handlers) => {
        routes[`${method} ${url}`] = handlers;
      },
    },
  );
  const anything = new Proxy(function () {}, {
    get: (_, key) => (key === "then" ? undefined : anything),
    apply: () => anything,
    construct: () => anything,
  });
  loadModule("../routes/teams.js", {
    express: { Router: () => router },
    "@prisma/client": {
      PrismaClient: class {
        constructor() {
          return prisma;
        }
      },
    },
    "*": anything,
    "../middleware/auth": { authenticate: () => {} },
    "../helpers/teamRoles": { isSettableMemberRole: () => true },
    "../prisma/client": prisma,
  });

  const handler = routes["get /:teamId/community/members"].at(-1);
  const call = async (id, role) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    await handler({ params: { teamId: "team-1" }, user: { id, role } }, res);
    return res;
  };

  assert.equal((await call("member", "TEAM")).statusCode, 403);
  assert.equal((await call("owner", "TEAM")).statusCode, 200);
  assert.equal((await call("team-admin", "TEAM")).statusCode, 200);
  assert.equal((await call("platform-admin", "ADMIN")).statusCode, 200);

  const callTeamMiddleware = async (route, id, role) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    let continued = false;
    await routes[route][1](
      { params: { teamId: "team-1" }, user: { id, role } },
      res,
      () => {
        continued = true;
      },
    );
    return { statusCode: res.statusCode, continued };
  };

  assert.equal(
    (await callTeamMiddleware("get /:teamId/export-completed", "member", "TEAM"))
      .continued,
    false,
  );
  assert.equal(
    (await callTeamMiddleware("get /:teamId/export-completed", "owner", "TEAM"))
      .continued,
    true,
  );
  assert.equal(
    (
      await callTeamMiddleware(
        "post /:teamId/wallet/authorize-payment",
        "member",
        "TEAM",
      )
    ).continued,
    false,
  );
  assert.equal(
    (
      await callTeamMiddleware(
        "post /:teamId/wallet/authorize-payment",
        "owner",
        "TEAM",
      )
    ).continued,
    true,
  );
});

test("payout approvers and colleague pools contain only team leaders or platform admins", async () => {
  const payout = loadModule("../utils/payoutProposals.js", {
    "./payoutPasskeys": {},
    "./payoutAudit": {},
    "./bountyHelpers": {},
  });
  const db = roleDb();

  assert.deepEqual(
    [...(await payout.getEligibleApprovers(db, "team-1"))],
    ["owner", "team-admin"],
  );
  assert.deepEqual([...(await payout.getEligibleApprovers(db, null))], [
    "platform-admin",
    "platform-admin-2",
  ]);
  assert.equal(await payout.isApprover(db, { id: "member", role: "TEAM" }), false);
  assert.equal(await payout.isApprover(db, { id: "owner", role: "TEAM" }), true);
  assert.equal(
    await payout.isApprover(db, { id: "platform-admin", role: "ADMIN" }),
    true,
  );
  assert.deepEqual(
    [...(await payout.getColleagueApprovers(db, { id: "member", role: "TEAM" }))],
    [],
  );
  assert.deepEqual(
    [
      ...(await payout.getColleagueApprovers(db, {
        id: "owner",
        role: "TEAM",
      })),
    ].sort(),
    ["team-admin"],
  );
  assert.deepEqual(
    [
      ...(await payout.getColleagueApprovers(db, {
        id: "platform-admin",
        role: "ADMIN",
      })),
    ],
    ["platform-admin-2"],
  );
});

test("recovery eligibility excludes ordinary members and platform admins", async () => {
  const recovery = loadModule("../utils/recoveryApprovals.js", {
    "./payoutPasskeys": {},
    "./payoutAudit": {},
  });
  assert.deepEqual(
    [...(await recovery.getEligibleApproverIds(roleDb(), "team-1"))],
    ["owner", "team-admin"],
  );
});

test("mark-all-read updates only the authenticated user's notifications", async () => {
  let update;
  const routes = {};
  const db = {
    inAppNotification: {
      updateMany: async (args) => {
        update = args;
        return { count: 1 };
      },
    },
  };
  const router = new Proxy(
    {},
    {
      get: (_, method) => (url, ...handlers) => {
        routes[`${method} ${url}`] = handlers;
      },
    },
  );
  loadModule("../routes/notifications.js", {
    express: { Router: () => router },
    "../prisma/client": db,
    "../middleware/auth": { authenticate: () => {} },
    "../utils/pushEndpoint": {},
  });
  const res = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  await routes["patch /read-all"].at(-1)({ user: { id: "user-1" } }, res);

  assert.equal(update.where.userId, "user-1");
  assert.equal(update.where.readAt, null);
  assert.ok(Number.isFinite(update.data.readAt.getTime()));
  assert.equal(res.statusCode, 200);
});
