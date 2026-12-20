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

const anything = new Proxy(function () {}, {
  get: (_, key) => (key === "then" ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});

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

function createRoleDb() {
  return {
    teamFavorite: { findMany: async () => [] },
    user: {
      findMany: async ({ where }) =>
        USERS.filter((user) => user.role === where.role).map((user) => ({
          id: user.id,
        })),
    },
    teamMember: {
      findFirst: async ({ where }) =>
        TEAM_MEMBERS.find((member) => matchesMember(member, where)) || null,
      findMany: async ({ where }) =>
        TEAM_MEMBERS.filter((member) => matchesMember(member, where)),
      findUnique: async ({ where }) => {
        const key = where.teamId_userId;
        return (
          TEAM_MEMBERS.find(
            (member) =>
              member.teamId === key.teamId && member.userId === key.userId,
          ) || null
        );
      },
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

function loadTeamRoutes(prisma) {
  const routes = {};
  const router = new Proxy(
    {},
    {
      get: (_, method) => (url, ...handlers) => {
        routes[`${method} ${url}`] = handlers;
      },
    },
  );

  loadModule("../routes/teams.js", {
    express: { Router: () => router },
    "@prisma/client": {
      PrismaClient: class {
        constructor() {
          return prisma;
        }
      },
    },
    "../prisma/client": prisma,
    "../middleware/auth": { authenticate: () => {}, optionalAuthenticate: () => {} },
    "../helpers/teamRoles": { isSettableMemberRole: () => true },
    "*": anything,
  });
  return routes;
}

async function callMiddleware(handlers, user) {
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
  await handlers[1](
    { params: { teamId: "team-1" }, user },
    res,
    () => {
      continued = true;
    },
  );
  return { res, continued };
}

test("team admin and leader guards require OWNER or ADMIN team roles", async () => {
  const routes = loadTeamRoutes(createRoleDb());
  const communityHandler = routes["get /:teamId/community/members"].at(-1);
  const callCommunity = async (id, role) => {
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
    await communityHandler(
      { params: { teamId: "team-1" }, user: { id, role } },
      res,
    );
    return res;
  };

  assert.equal((await callCommunity("member", "TEAM")).statusCode, 403);
  assert.equal((await callCommunity("owner", "TEAM")).statusCode, 200);
  assert.equal((await callCommunity("team-admin", "TEAM")).statusCode, 200);
  assert.equal((await callCommunity("platform-admin", "ADMIN")).statusCode, 200);

  const teamManager = routes["get /:teamId/export-completed"];
  assert.equal(
    (await callMiddleware(teamManager, { id: "member", role: "TEAM" })).continued,
    false,
  );
  assert.equal(
    (await callMiddleware(teamManager, { id: "owner", role: "TEAM" })).continued,
    true,
  );
  assert.equal(
    (await callMiddleware(teamManager, { id: "platform-admin", role: "ADMIN" }))
      .continued,
    true,
  );

  const teamLeader = routes["post /:teamId/wallet/authorize-payment"];
  assert.equal(
    (await callMiddleware(teamLeader, { id: "member", role: "TEAM" })).continued,
    false,
  );
  assert.equal(
    (await callMiddleware(teamLeader, { id: "team-admin", role: "TEAM" }))
      .continued,
    true,
  );
});

test("payout approvers and colleague pools contain only team leaders", async () => {
  const payout = loadModule("../utils/payoutProposals.js", {
    "./payoutPasskeys": {},
    "./payoutAudit": {},
    "./bountyHelpers": {},
  });
  const db = createRoleDb();

  assert.deepEqual(
    [...(await payout.getEligibleApprovers(db, "team-1"))],
    ["owner", "team-admin"],
  );
  assert.deepEqual(
    [...(await payout.getEligibleApprovers(db, null))],
    ["platform-admin", "platform-admin-2"],
  );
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
    ],
    ["team-admin"],
  );
});

test("recovery eligibility excludes ordinary members and platform admins", async () => {
  const recovery = loadModule("../utils/recoveryApprovals.js", {
    "./payoutPasskeys": {},
    "./payoutAudit": {},
  });
  assert.deepEqual(
    [...(await recovery.getEligibleApproverIds(createRoleDb(), "team-1"))],
    ["owner", "team-admin"],
  );
});

test("mark-all-read updates only the authenticated user's notifications", async () => {
  let update;
  const routes = {};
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
    "../prisma/client": {
      inAppNotification: {
        updateMany: async (args) => {
          update = args;
          return { count: 1 };
        },
      },
    },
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
