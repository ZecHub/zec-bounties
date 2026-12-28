// A team account posting outside its team page follows the hunter rules.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadModule } = require("./helpers/vmLoad");
const { isSuggestedTask, postsSuggestion } = require("../utils/userSelects");

const anything = new Proxy(function () {}, {
  get: (_, key) => (key === "then" ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});
const withDefaults = (stubs) =>
  new Proxy(stubs, { get: (t, key) => (key in t ? t[key] : anything) });

// Real quota code, with counts taken from `rows` for this user.
function setup({ done = 0, teamPosts = 0, ownPosts = 0, badges = [] } = {}) {
  const created = [];
  const db = withDefaults({
    user: { findUnique: async () => ({ badges, canCreateTasks: true }), findMany: async () => [] },
    team: { findUnique: async () => ({ id: "t1", name: "T", isVerified: true, isPrivate: false }) },
    teamMember: { findUnique: async () => ({ role: "OWNER" }) },
    bounty: {
      count: async ({ where }) =>
        where.status === "DONE" ? done : ownPosts + (where.teamId === null ? 0 : teamPosts),
      create: async ({ data }) => (created.push(data), { id: "b1", ...data }),
    },
  });
  db.$transaction = async (fn) => fn(db);
  const helpers = loadModule("utils/bountyHelpers.js", {
    "../prisma/client": db,
    "./cache": { delCache: async () => {}, bumpVersion: async () => {} },
    "./sendMail": async () => {},
    "./notifyUser": async () => {},
    "../middleware/websocket": { sendRealtimeUpdate() {}, sendToUser() {} },
  });
  const valid = () => ({ valid: true });
  const routes = {};
  const dependencies = {
    express: {
      Router: () =>
        new Proxy({}, { get: (_, m) => (url, ...h) => { routes[`${m} ${url}`] = h.at(-1); } }),
    },
    "../prisma/client": db,
    "../helpers/email": require("../helpers/email"),
    "../helpers/validateBounty": {
      validateBountyCreate: valid,
      validateBountyUpdate: valid,
      validateCategory: async () => ({ valid: true }),
    },
    "../utils/suggestionSettings": {
      getSuggestionSettings: async () => ({ mode: "threshold", threshold: 5 }),
    },
    "../utils/userSelects": require("../utils/userSelects"),
    "../utils/bountyHelpers": helpers,
    "../utils/bountyActivity": withDefaults({ logActivity: async () => {} }),
  };
  const filename = path.join(__dirname, "../routes/bounties.js");
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module: { exports: {} },
      require: (name) => dependencies[name] ?? anything,
      console: { log() {}, error() {} },
      process: { env: { NODE_ENV: "production" } },
    },
    { filename },
  );
  const call = async (route, body = {}, role = "TEAM") => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; } };
    await routes[route]({ user: { id: "u1", role }, body, params: {}, query: {} }, res);
    return res;
  };
  return { call, created };
}

const post = { title: "T", description: "D", bountyAmount: 1, timeToComplete: "2099-01-01" };

test("a team account needs 5 completed bounties to post for itself", async () => {
  const app = setup({ done: 4 });
  const res = await app.call("post /", post);
  assert.equal(res.code, 403);
  assert.match(res.body.error, /Complete at least 5 bounties/);
  assert.equal(app.created.length, 0);
});

test("with 5 done it posts an unapproved suggestion assigned to itself", async () => {
  const app = setup({ done: 5 });
  // Trying to assign someone else is ignored, as for hunters
  const res = await app.call("post /", { ...post, assignee: "friend" });
  assert.equal(res.code, 201);
  assert.equal(res.body.isSuggestedTask, true);
  const [row] = app.created;
  assert.equal(row.isApproved, false);
  assert.equal(row.assignee, "u1");
  assert.equal(row.isPrivate, true);
});

test("the weekly limit is the hunters' limit: 1, or 2 from gold star", async () => {
  for (const [done, ownPosts, code] of [[5, 1, 429], [15, 1, 201], [15, 2, 429]]) {
    for (const role of ["TEAM", "HUNTER"]) {
      const res = await setup({ done, ownPosts }).call("post /", post, role);
      assert.equal(res.code, code, `${role} done=${done} posted=${ownPosts}`);
    }
  }
});

test("team bounties do not use up the personal limit", async () => {
  const own = setup({ done: 5, teamPosts: 9 });
  assert.equal((await own.call("post /", post)).code, 201);
});

test("a team account cannot post a live team bounty outside the team page", async () => {
  // Used to create an approved bounty with any assignee, even themselves
  const app = setup({ done: 50 });
  const res = await app.call("post /", { ...post, teamId: "t1", assignee: "u1" });
  assert.equal(res.code, 403);
  assert.equal(app.created.length, 0);
});

test("a hunter who leads a team cannot suggest to that team", async () => {
  const app = setup({ done: 50 });
  const res = await app.call("post /", { ...post, teamId: "t1" }, "HUNTER");
  assert.equal(res.code, 403);
  assert.equal(app.created.length, 0);
});

test("the quota route tells a team account its limit and eligibility", async () => {
  const { body } = await setup({ done: 2, teamPosts: 9 }).call("get /mine/quota");
  assert.equal(body.limit, 1);
  assert.equal(body.remaining, 1);
  assert.equal(body.postEligibility.allowed, false);
  assert.equal(body.postEligibility.completed, 2);
});

test("which bounties count as suggestions", () => {
  assert.equal(postsSuggestion("HUNTER", "t1"), true);
  assert.equal(postsSuggestion("TEAM", null), true);
  assert.equal(postsSuggestion("TEAM", "t1"), false);
  assert.equal(postsSuggestion("ADMIN", null), false);
  const row = (role, teamId, assignee) =>
    isSuggestedTask({ createdBy: "u1", teamId, assignee, createdByUser: { role } });
  assert.equal(row("TEAM", null, "u1"), true);
  assert.equal(row("TEAM", "t1", null), false);
  assert.equal(row("TEAM", null, null), false, "a team bounty whose team was removed");
  assert.equal(row("HUNTER", null, null), true);
  assert.equal(row("ADMIN", null, "u1"), false);
});
