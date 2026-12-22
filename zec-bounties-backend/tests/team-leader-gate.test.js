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

// requireTeamLeader sits second in the chain on the team's payout, record
// resolution, recovery and passkey-activity routes.
function leaderGate(role) {
  const routes = {};
  const db = {
    teamMember: {
      findUnique: async () => (role ? { role } : null),
    },
  };
  const deps = {
    express: {
      Router: () =>
        new Proxy({}, { get: (_, m) => (url, ...h) => { routes[`${m} ${url}`] = h; } }),
    },
    "../prisma/client": db,
    "@prisma/client": { PrismaClient: function () { return db; } },
  };
  const filename = path.join(__dirname, "../routes/teams.js");
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module: { exports: {} },
      exports: {},
      require: (n) => (Object.hasOwn(deps, n) ? deps[n] : anything),
      console: { log() {}, error() {} },
      process: { env: {} },
    },
    { filename },
  );
  const gate = routes["get /:teamId/passkey-activity"][1];
  return async () => {
    const res = {
      statusCode: 200,
      status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; return this; },
    };
    let passed = false;
    await gate({ params: { teamId: "t1" }, user: { id: "u1", role: "TEAM" } }, res, () => (passed = true));
    return { passed, status: res.statusCode };
  };
}

test("a plain team MEMBER is refused by the leader gate", async () => {
  const r = await leaderGate("MEMBER")();
  assert.equal(r.passed, false);
  assert.equal(r.status, 403);
});

test("someone who is not on the team is refused", async () => {
  assert.equal((await leaderGate(null)()).status, 403);
});

test("a team OWNER or ADMIN passes the leader gate", async () => {
  for (const role of ["OWNER", "ADMIN"]) {
    const r = await leaderGate(role)();
    assert.equal(r.passed, true, role);
  }
});
