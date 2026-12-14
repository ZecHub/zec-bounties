// Verifies that team leaders (TeamMember rows) cannot bypass the
// "Leaders of a team may not earn on that team's bounties" rule via:
//   1. POST /api/bounties/:id/assignees when the leader has also favorited their own team
//   2. PUT /api/bounties/applications/:applicationId when accepting an earlier application
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const anything = new Proxy(function () {}, {
  get: (_, key) => (key === "then" ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});

const USERS = [
  // Regular community member (not a team leader)
  { id: "member", role: "HUNTER", favoriteTeams: ["team-1"], teamMembers: [] },
  // Team leader who has also favorited their own team
  {
    id: "leader-with-fav",
    role: "TEAM",
    favoriteTeams: ["team-1"],
    teamMembers: ["team-1"],
  },
  // Another team's leader who favorited team-1 (allowed to earn on team-1)
  {
    id: "other-team-leader",
    role: "TEAM",
    favoriteTeams: ["team-1"],
    teamMembers: ["team-2"],
  },
  // User who applied before becoming a leader of team-1
  {
    id: "promoted-applicant",
    role: "TEAM",
    favoriteTeams: [],
    teamMembers: ["team-1"],
  },
  // Regular non-leader applicant
  { id: "applicant", role: "HUNTER", favoriteTeams: [], teamMembers: [] },
];

function userMatches(user, where = {}) {
  return Object.entries(where).every(([key, value]) => {
    if (key === "id") return value.in.includes(user.id);
    if (key === "role") return user.role !== value.not;
    if (key === "OR") return value.some((w) => userMatches(user, w));
    if (key === "favoriteTeams" || key === "teamMembers") {
      if (value.some) return user[key].includes(value.some.teamId);
      if (value.none) return !user[key].includes(value.none.teamId);
    }
    throw new Error(`fake db: unsupported user filter ${key}`);
  });
}

function createDb({
  assigneeIds = [],
  applicationApplicantId = "promoted-applicant",
  bountyTeamId = "team-1",
} = {}) {
  const teamMemberships = new Map([
    ["team-1:owner", { teamId: "team-1", userId: "owner", role: "OWNER" }],
    [
      "team-1:leader-with-fav",
      { teamId: "team-1", userId: "leader-with-fav", role: "ADMIN" },
    ],
    [
      "team-1:promoted-applicant",
      { teamId: "team-1", userId: "promoted-applicant", role: "ADMIN" },
    ],
    [
      "team-2:other-team-leader",
      { teamId: "team-2", userId: "other-team-leader", role: "OWNER" },
    ],
  ]);

  const db = {
    bountyRow: {
      id: "b1",
      title: "team task",
      status: "TO_DO",
      isApproved: true,
      teamId: bountyTeamId,
      createdBy: "owner",
      assignee: null,
    },
    rows: assigneeIds.map((userId) => ({ bountyId: "b1", userId })),
    applicationUpdated: false,
  };
  const withUser = (row) => ({ ...row, user: { id: row.userId } });

  Object.assign(db, {
    bounty: {
      findUnique: async () => ({
        ...db.bountyRow,
        assignees: db.rows.map((r) => ({ userId: r.userId })),
      }),
      findUniqueOrThrow: async () => ({ ...db.bountyRow }),
      update: async ({ data }) => Object.assign(db.bountyRow, data),
      updateMany: async () => ({ count: 0 }),
    },
    bountyAssignee: {
      findMany: async () => db.rows.map(withUser),
      deleteMany: async () => {
        db.rows = [];
      },
      createMany: async ({ data }) => {
        db.rows.push(...data);
      },
      upsert: async ({ create }) => {
        if (!db.rows.some((r) => r.userId === create.userId)) {
          db.rows.push(create);
        }
        return create;
      },
    },
    bountyApplication: {
      findUnique: async () => ({
        id: "app1",
        bountyId: "b1",
        applicantId: applicationApplicantId,
        bounty: {
          title: db.bountyRow.title,
          createdBy: db.bountyRow.createdBy,
          teamId: db.bountyRow.teamId,
        },
      }),
      update: async ({ data }) => {
        db.applicationUpdated = true;
        return {
          id: "app1",
          ...data,
          applicantUser: { id: applicationApplicantId },
        };
      },
    },
    teamMember: {
      findUnique: async ({ where }) => {
        const key = `${where.teamId_userId.teamId}:${where.teamId_userId.userId}`;
        return teamMemberships.get(key) ?? null;
      },
      findMany: async ({ where }) => {
        const teamId = where.teamId;
        const ids = where.userId?.in ?? [];
        return ids
          .map((userId) => teamMemberships.get(`${teamId}:${userId}`))
          .filter(Boolean)
          .map((row) => ({ userId: row.userId }));
      },
    },
    user: {
      findMany: async ({ where }) =>
        USERS.filter((u) => userMatches(u, where)).map((u) => ({ id: u.id })),
    },
    $queryRaw: async () => [{ id: "b1" }],
    $transaction: async (arg) =>
      typeof arg === "function" ? arg(db) : Promise.all(arg),
  });
  return db;
}

function loadBountyRoutes(db) {
  const routes = {};
  const router = new Proxy(
    {},
    {
      get: (_, method) => (url, ...handlers) => {
        routes[`${method} ${url}`] = handlers;
      },
    },
  );
  const dependencies = {
    express: { Router: () => router },
    "../prisma/client": db,
  };
  const filename = path.join(__dirname, "../routes/bounties.js");
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module,
      exports: module.exports,
      require: (name) =>
        Object.hasOwn(dependencies, name) ? dependencies[name] : anything,
      console: { log() {}, error() {} },
      process: { env: {} },
      setTimeout: () => {},
    },
    { filename },
  );
  const owner = { id: "owner", role: "TEAM" };
  const call = async (route, req) => {
    const res = {
      statusCode: 200,
      headersSent: false,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        this.headersSent = true;
        return this;
      },
    };
    await routes[route].at(-1)({ user: owner, ...req }, res);
    return res;
  };
  return {
    setAssignees: (userIds) =>
      call("post /:id/assignees", { params: { id: "b1" }, body: { userIds } }),
    reviewApplication: (status) =>
      call("put /applications/:applicationId", {
        params: { applicationId: "app1" },
        body: { status },
      }),
  };
}

const roster = (db) => db.rows.map((r) => r.userId).sort();

test("POST /:id/assignees rejects a team leader who also favorited their own team", async () => {
  const db = createDb({ assigneeIds: [] });
  const routes = loadBountyRoutes(db);

  const res = await routes.setAssignees(["leader-with-fav"]);
  assert.equal(res.statusCode, 400, JSON.stringify(res.body));
  assert.match(res.body.error, /Team leaders/);
  assert.deepEqual(roster(db), []);
});

test("POST /:id/assignees still allows a leader of a different team who joined this community", async () => {
  const db = createDb({ assigneeIds: [] });
  const routes = loadBountyRoutes(db);

  const res = await routes.setAssignees(["other-team-leader"]);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(roster(db), ["other-team-leader"]);
});

test("PUT /applications/:applicationId rejects accepting an applicant who is now a leader of the bounty's team", async () => {
  const db = createDb({
    assigneeIds: [],
    applicationApplicantId: "promoted-applicant",
  });
  const routes = loadBountyRoutes(db);

  const res = await routes.reviewApplication("accepted");
  assert.equal(res.statusCode, 403, JSON.stringify(res.body));
  assert.match(res.body.error, /Team leaders/);
  assert.equal(db.applicationUpdated, false);
  assert.deepEqual(roster(db), []);
});

test("PUT /applications/:applicationId still allows rejecting an application from a team leader", async () => {
  const db = createDb({
    assigneeIds: [],
    applicationApplicantId: "promoted-applicant",
  });
  const routes = loadBountyRoutes(db);

  const res = await routes.reviewApplication("rejected");
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(db.applicationUpdated, true);
  assert.deepEqual(roster(db), []);
});

test("PUT /applications/:applicationId still allows accepting a regular non-leader applicant", async () => {
  const db = createDb({
    assigneeIds: [],
    applicationApplicantId: "applicant",
  });
  const routes = loadBountyRoutes(db);

  const res = await routes.reviewApplication("accepted");
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(roster(db), ["applicant"]);
});
