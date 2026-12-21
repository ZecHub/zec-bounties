const test = require("node:test");
const assert = require("node:assert/strict");
const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");

// Loads routes/teams.js with the database stubbed. `role` is the caller's role
// in the team ("MEMBER", "ADMIN", "OWNER") or null when they are not a member.
function setup(role) {
  const { router, routes } = captureRouter();
  const writes = [];
  const record = (name) => async (args) => {
    writes.push(name);
    return { id: "x", ...(args?.data ?? {}) };
  };
  const prisma = {
    teamMember: {
      findUnique: async () => (role ? { teamId: "t1", userId: "u1", role } : null),
      create: record("teamMember.create"),
      update: record("teamMember.update"),
      delete: record("teamMember.delete"),
    },
    team: {
      update: record("team.update"),
      findUnique: async () => ({ id: "t1", isPrivate: false }),
    },
    user: { findUnique: async () => ({ id: "u2", role: "HUNTER" }) },
  };
  loadModule("routes/teams.js", {
    express: { Router: () => router },
    "@prisma/client": { PrismaClient: function () { return prisma; } },
    // Pass-through auth: the tests set req.user themselves.
    "../middleware/auth": { authenticate: (_q, _s, next) => next(), isAdmin: () => {} },
    "../helpers/teamRoles": require("../helpers/teamRoles"),
    "../utils/privacy": require("../utils/privacy"),
    "../utils/urls": require("../utils/urls"),
    "../utils/constants": { REQUIRED_TEAM_VERIFICATIONS: 3 },
    "../helpers/recoveryOtp": { OtpStore: function () {} },
  });
  return { routes, writes, prisma };
}

const callerOf = (globalRole = "HUNTER") => ({ id: "u1", role: globalRole });

// requireTeamManager is a standalone middleware registered on several routes.
function managerMiddleware(routes) {
  const chain = routes["get /:teamId/export-completed"];
  const middleware = chain.find((fn) => fn.name === "requireTeamManager");
  assert.ok(middleware, "requireTeamManager should be on the export route");
  return middleware;
}

async function runManager(role, globalRole) {
  const { routes } = setup(role);
  const res = fakeRes();
  let nextCalled = false;
  await managerMiddleware(routes)(
    { user: callerOf(globalRole), params: { teamId: "t1" } },
    res,
    () => { nextCalled = true; },
  );
  return { res, nextCalled };
}

// ─── requireTeamManager ──────────────────────────────────────────────────────

test("requireTeamManager rejects a plain team MEMBER", async () => {
  const { res, nextCalled } = await runManager("MEMBER");
  assert.equal(res.statusCode, 403);
  assert.equal(nextCalled, false);
});

test("requireTeamManager rejects someone who is not on the team", async () => {
  const { res, nextCalled } = await runManager(null);
  assert.equal(res.statusCode, 403);
  assert.equal(nextCalled, false);
});

test("requireTeamManager lets team OWNER and ADMIN through", async () => {
  for (const role of ["OWNER", "ADMIN"]) {
    const { res, nextCalled } = await runManager(role);
    assert.equal(nextCalled, true, role);
    assert.equal(res.statusCode, 200, role);
  }
});

test("requireTeamManager lets a platform ADMIN through without membership", async () => {
  const { nextCalled } = await runManager(null, "ADMIN");
  assert.equal(nextCalled, true);
});

// ─── requireTeamAdmin, exercised through the routes that call it ─────────────

async function callRoute(role, routeKey, body = {}) {
  const { routes, writes } = setup(role);
  const res = fakeRes();
  await routes[routeKey].at(-1)(
    { user: callerOf(), params: { teamId: "t1", userId: "u2" }, body },
    res,
  );
  return { res, writes };
}

test("a plain MEMBER cannot add team members", async () => {
  const { res, writes } = await callRoute("MEMBER", "post /:teamId/members", {
    userId: "u2",
    role: "MEMBER",
  });
  assert.equal(res.statusCode, 403);
  assert.deepEqual(writes, []);
});

test("a plain MEMBER cannot edit team settings", async () => {
  const { res, writes } = await callRoute("MEMBER", "patch /:teamId", {
    payoutBy: "ADMIN",
    isPrivate: true,
  });
  assert.equal(res.statusCode, 403);
  assert.deepEqual(writes, []);
});

test("a non-member cannot edit team settings", async () => {
  const { res, writes } = await callRoute(null, "patch /:teamId", { isPrivate: true });
  assert.equal(res.statusCode, 403);
  assert.deepEqual(writes, []);
});

test("a team ADMIN passes the admin gate on team settings", async () => {
  const { res } = await callRoute("ADMIN", "patch /:teamId", { description: "new" });
  assert.notEqual(res.statusCode, 403);
});

test("a team OWNER passes the admin gate on team settings", async () => {
  const { res } = await callRoute("OWNER", "patch /:teamId", { description: "new" });
  assert.notEqual(res.statusCode, 403);
});

// ─── Fix 13 on the update route: links are validated before anything is written

test("team update rejects a javascript: link and writes nothing", async () => {
  const { res, writes } = await callRoute("OWNER", "patch /:teamId", {
    twitterUrl: "javascript:alert(1)",
  });
  assert.equal(res.statusCode, 400);
  assert.deepEqual(writes, []);
});

test("one bad entry in additionalLinks rejects the whole update", async () => {
  const { res, writes } = await callRoute("OWNER", "patch /:teamId", {
    additionalLinks: ["https://ok.example", "data:text/html,x"],
  });
  assert.equal(res.statusCode, 400);
  assert.deepEqual(writes, []);
});

test("team update normalises bare domains and clears empty links", async () => {
  let saved;
  // Load with a team.update that captures the data written.
  const { router, routes } = captureRouter();
  const prisma = {
    teamMember: { findUnique: async () => ({ role: "OWNER" }) },
    team: {
      findUnique: async () => ({ id: "t1", isPrivate: false }),
      update: async ({ data }) => {
        saved = data;
        return { id: "t1", members: [], wallet: null, ...data };
      },
    },
  };
  loadModule("routes/teams.js", {
    express: { Router: () => router },
    "@prisma/client": { PrismaClient: function () { return prisma; } },
    "../middleware/auth": { authenticate: (_q, _s, next) => next(), isAdmin: () => {} },
    "../helpers/teamRoles": require("../helpers/teamRoles"),
    "../utils/privacy": require("../utils/privacy"),
    "../utils/urls": require("../utils/urls"),
    "../utils/constants": { REQUIRED_TEAM_VERIFICATIONS: 3 },
    "../helpers/recoveryOtp": { OtpStore: function () {} },
  });
  await routes["patch /:teamId"].at(-1)(
    {
      user: callerOf(),
      params: { teamId: "t1" },
      body: { twitterUrl: "x.com/zechub", discordUrl: "", additionalLinks: ["b.example", ""] },
    },
    fakeRes(),
  );

  assert.equal(saved.twitterUrl, "https://x.com/zechub");
  assert.equal(saved.discordUrl, null);
  assert.deepEqual(JSON.parse(JSON.stringify(saved.additionalLinks)), ["https://b.example"]);
});
