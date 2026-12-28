// A team account is an admin inside its own team and a hunter everywhere else.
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
const withDefaults = (stubs) =>
  new Proxy(stubs, { get: (t, key) => (key in t ? t[key] : anything) });

// leaders / followers: user ids of team t1. bounty: the row under test.
function setup({ bounty = {}, leaders = [], followers = [], tables = {} } = {}) {
  const writes = [];
  const queries = [];
  const row = {
    id: "b1",
    title: "T",
    description: "D",
    bountyAmount: 1,
    status: "IN_PROGRESS",
    isApproved: true,
    isPrivate: false,
    createdBy: "poster",
    assignee: null,
    teamId: "t1",
    dateCreated: new Date(),
    timeToComplete: new Date("2099-01-01"),
    assignees: [],
    ...bounty,
  };
  const write = async (args) => {
    writes.push(args);
    return { ...row, ...args.data };
  };
  const db = withDefaults({
    user: { findMany: async () => [] },
    bounty: {
      findUnique: async () => row,
      findMany: async (args) => (queries.push(args), []),
      count: async () => 0,
      update: write,
      updateMany: write,
    },
    bountyAssignee: {
      findUnique: async ({ where }) =>
        row.assignees.find(
          (a) => a.userId === where.bountyId_userId.userId,
        ) ?? null,
      upsert: write,
    },
    bountyApplication: {
      findUnique: async () => ({
        id: "a1",
        bountyId: "b1",
        applicantId: "colleague",
        bounty: row,
      }),
      findMany: async () => [{ id: "a1", message: "secret" }],
      update: write,
    },
    workSubmission: {
      findUnique: async () => ({
        id: "s1",
        submittedBy: "colleague",
        bounty: row,
      }),
      findMany: async () => [{ id: "s1", description: "secret" }],
      findFirst: async () => null,
      update: write,
    },
    team: {
      findUnique: async () => ({ id: "t1", isVerified: true, isPrivate: true }),
    },
    teamMember: {
      findUnique: async ({ where }) =>
        leaders.includes(where.teamId_userId.userId) ? { role: "OWNER" } : null,
      findMany: async () => leaders.map((userId) => ({ userId, teamId: "t1" })),
    },
    teamFavorite: {
      findUnique: async ({ where }) =>
        followers.includes(where.userId_teamId.userId) ? { userId: "x" } : null,
      findMany: async () => followers.map(() => ({ teamId: "t1" })),
    },
    ...tables,
  });
  db.$transaction = async (fn) => (typeof fn === "function" ? fn(db) : Promise.all(fn));
  const valid = () => ({ valid: true });
  const load = (file) => {
    const routes = {};
    const dependencies = {
      express: Object.assign(() => anything, {
        Router: () =>
          new Proxy({}, {
            get: (_, m) => (url, ...h) => { routes[`${m} ${url}`] ??= h.at(-1); },
          }),
      }),
      "../prisma/client": db,
      "@prisma/client": { PrismaClient: function () { return db; } },
      "../helpers/email": require("../helpers/email"),
      "../helpers/validateBounty": {
        validateBountyCreate: valid,
        validateBountyUpdate: valid,
        validateCategory: async () => ({ valid: true }),
      },
      "../utils/userSelects": require("../utils/userSelects"),
      "../utils/privacy": require("../utils/privacy"),
      "../utils/bountySuggestionReview": require("../utils/bountySuggestionReview"),
      "../utils/cache": withDefaults({
        getCache: async () => null,
        setCache: async () => {},
        getVersion: async () => 1,
      }),
      "../utils/bountyHelpers": withDefaults({
        requireOnboarded: () => true,
        validateBountyChain: () => null,
      }),
    };
    const filename = path.join(__dirname, "../routes", file);
    vm.runInNewContext(
      fs.readFileSync(filename, "utf8"),
      {
        module: { exports: {} },
        require: (name) => dependencies[name] ?? anything,
        console: { log() {}, error() {}, warn() {} },
        process: { env: { NODE_ENV: "production" }, cwd: () => "/" },
        setTimeout: () => {},
        setInterval: () => anything,
        __dirname: path.join(__dirname, "../routes"),
        Buffer, URL,
      },
      { filename },
    );
    return routes;
  };
  const call = async (file, route, user, body = {}) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    const params = { id: "b1", bountyId: "b1", teamId: "t1", applicationId: "a1", submissionId: "s1" };
    await load(file)[route]({ user, body, params, query: {} }, res);
    return res;
  };
  return { call, writes, queries };
}

const B = "bounties.js";
const leader = { id: "leader", role: "TEAM" };
const poster = { id: "poster", role: "TEAM" };
const outsider = { id: "outsider", role: "TEAM" };

test("a team account has no admin power over other teams' or platform bounties", async () => {
  for (const teamId of ["t1", null]) {
    const app = setup({ bounty: { teamId }, leaders: ["leader"] });
    for (const [route, body] of [
      ["put /:id", { title: "x" }],
      ["patch /:id/status", { status: "DONE" }],
      ["post /:id/assignees", { userIds: ["outsider"] }],
      ["delete /:id/assignees/:userId", {}],
      ["get /:bountyId/applications", {}],
      ["get /:id/submissions", {}],
      ["get /:id/activity", {}],
      ["put /applications/:applicationId", { status: "accepted" }],
      ["patch /submissions/:submissionId/review", { status: "approved" }],
    ]) {
      const res = await app.call(B, route, outsider, body);
      assert.equal(res.code, 403, `${route} team=${teamId}`);
    }
    assert.equal(app.writes.length, 0);
  }
});

test("someone who left the team loses control of the bounties they posted for it", async () => {
  const inTeam = setup({ leaders: ["poster"] });
  assert.equal((await inTeam.call(B, "get /:bountyId/applications", poster)).code, 200);

  const left = setup();
  for (const [route, body] of [
    ["put /:id", { title: "x" }],
    ["get /:bountyId/applications", {}],
    ["get /:id/submissions", {}],
    ["get /:id/activity", {}],
  ]) {
    assert.equal((await left.call(B, route, poster, body)).code, 403, route);
  }
  assert.equal(left.writes.length, 0);
});

test("a hunter keeps access to a task they suggested to a team", async () => {
  const app = setup();
  const res = await app.call(B, "get /:bountyId/applications", { id: "poster", role: "HUNTER" });
  assert.equal(res.code, 200);
});

test("a team account cannot approve, privatise or move its own suggestion", async () => {
  const own = { teamId: null, status: "TO_DO", isApproved: false, assignee: "poster" };
  const app = setup({ bounty: own });
  for (const body of [
    { isApproved: true },
    { teamId: "t1" },
    { teamId: null },
    { bountyAmount: 99 },
    { assignee: "friend" },
  ]) {
    const res = await app.call(B, "put /:id", poster, body);
    assert.equal(res.code, 403, JSON.stringify(body));
  }
  assert.equal((await app.call(B, "patch /:id/status", poster, { status: "DONE" })).code, 403);
  assert.equal(app.writes.length, 0);
});

test("a team account's own suggestion can only be edited for 15 minutes", async () => {
  const own = { teamId: null, status: "TO_DO", isApproved: false, assignee: "poster" };
  const old = setup({ bounty: { ...own, dateCreated: new Date(Date.now() - 16 * 60e3) } });
  assert.equal((await old.call(B, "put /:id", poster, { title: "x" })).code, 400);
  const fresh = setup({ bounty: own });
  assert.equal((await fresh.call(B, "put /:id", poster, { title: "x" })).code, 200);
});

test("leaders cannot have each other paid for their own team's bounties", async () => {
  const app = setup({
    leaders: ["leader", "colleague"],
    bounty: { assignees: [{ userId: "colleague" }] },
  });
  assert.equal((await app.call(B, "patch /:id/status", leader, { status: "DONE" })).code, 403);
  assert.equal((await app.call(B, "put /applications/:applicationId", leader, { status: "accepted" })).code, 400);
  assert.equal((await app.call(B, "patch /submissions/:submissionId/review", leader, { status: "approved" })).code, 403);
  assert.equal(app.writes.length, 0);

  // An ordinary assignee can still be marked as the winner
  const normal = setup({ leaders: ["leader"], bounty: { assignees: [{ userId: "colleague" }] } });
  assert.equal((await normal.call(B, "patch /:id/status", leader, { status: "DONE" })).code, 200);
});

test("nobody reviews their own suggestion to a team", async () => {
  const app = setup({
    leaders: ["poster"],
    bounty: { suggestionReviewStatus: "PENDING", assignee: "poster" },
  });
  const res = await app.call(B, "patch /:id/suggestion-review", poster, { action: "approve" });
  assert.equal(res.code, 403);
  assert.equal(app.writes.length, 0);
});

test("private team bounties: followers and members only, as for hunters", async () => {
  const app = setup({ bounty: { isPrivate: true }, followers: ["fan"], leaders: ["leader"] });
  const apply = (id, role) => app.call(B, "post /apply", { id, role }, { bountyId: "b1", message: "hi" });
  for (const role of ["TEAM", "HUNTER"]) {
    assert.equal((await apply("stranger", role)).code, 404, role);
    assert.notEqual((await apply("fan", role)).code, 404, role);
  }
  assert.equal((await apply("leader", "TEAM")).code, 403);
  assert.equal((await apply("fan", "CLIENT")).code, 404);
});
