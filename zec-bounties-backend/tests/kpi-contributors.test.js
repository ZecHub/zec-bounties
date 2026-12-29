const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Run the registered handler; only Express registration and the database are
// replaced. Nullable assignees are valid in the Prisma Bounty model.
async function runKpi(route, db, query, role = "ADMIN") {
  const routes = new Map();
  const router = {
    get(route, ...handlers) { routes.set(route, handlers.at(-1)); },
    patch() {},
  };
  const dependencies = {
    express: { Router: () => router },
    "@prisma/client": { PrismaClient: function () { return db; } },
    "../middleware/auth": { authenticate() {}, isAdmin() {} },
    "../utils/cache": { delCache() {} },
  };
  const filename = path.join(__dirname, "../routes/kpis.js");
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
    module: { exports: {} }, console, Date,
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`);
      return dependencies[name];
    },
  }, { filename });
  let body;
  await routes.get(route)(
    { query, user: { role } },
    { json(value) { body = JSON.parse(JSON.stringify(value)); } },
  );
  return body;
}

async function contributors(rows, chain = "MAIN") {
  let query;
  const db = { bounty: { findMany: async (args) => { query = args; return rows; } } };
  const body = await runKpi("/contributors-over-time", db, { chain });
  return { body, query };
}
const bounty = (assignee, month) => ({ assignee, completedAt: `${month}-15T12:00:00Z` });

test("unassigned completed work does not invent a contributor", async () => {
  const { body } = await contributors([bounty("alice", "2026-09"), bounty(null, "2026-09")]);
  assert.deepEqual(body, [{ month: "2026-09", cumulativeContributors: 1 }]);
});

test("months containing only unassigned work retain the actual cumulative count", async () => {
  const { body } = await contributors([
    bounty(null, "2026-08"), bounty("alice", "2026-09"),
    bounty(null, "2026-10"), bounty("alice", "2026-10"), bounty("bob", "2026-11"),
  ]);
  assert.deepEqual(body, [
    { month: "2026-08", cumulativeContributors: 0 },
    { month: "2026-09", cumulativeContributors: 1 },
    { month: "2026-10", cumulativeContributors: 1 },
    { month: "2026-11", cumulativeContributors: 2 },
  ]);
});

test("repeat completions count each person once, including across months", async () => {
  const { body } = await contributors([
    bounty("alice", "2026-09"), bounty("alice", "2026-09"),
    bounty("alice", "2026-10"), bounty("bob", "2026-10"),
  ]);
  assert.deepEqual(body, [
    { month: "2026-09", cumulativeContributors: 1 },
    { month: "2026-10", cumulativeContributors: 2 },
  ]);
});

test("empty data stays empty and chain selection is retained", async () => {
  for (const [chain, expected] of [["MAIN", "MAIN"], ["TEST", "TEST"], ["ALL", undefined]]) {
    const { body, query } = await contributors([], chain);
    assert.deepEqual(body, []);
    assert.equal(query.where.chain, expected);
    assert.equal(query.where.status, "DONE");
    assert.equal(query.where.completedAt.not, null);
  }
});

function rankingDb(amounts) {
  const users = Object.keys(amounts).map(id => ({
    id, profileVisibility: { showEarnings: true },
  }));
  const rows = users.flatMap(user => amounts[user.id].map(bountyAmount => ({
    assignee: user.id, assigneeUser: user, status: "DONE",
    completedAt: "2026-09-10T12:00:00Z", bountyAmount,
  })));
  return {
    user: { findMany: async () => users },
    bounty: { findMany: async () => rows },
  };
}

test("equal ZEC totals reach the ID tiebreaker in both contributor lists", async () => {
  const db = rankingDb({ bob: [0.1, 0.2], alice: [0.15, 0.15] });
  for (const [role, all] of [["HUNTER", "false"], ["ADMIN", "true"]]) {
    const rows = await runKpi("/top-contributors", db, { all }, role);
    assert.deepEqual(rows.map(r => [r.id, r.completed, r.submitted, r.totalEarned]), [
      ["alice", 2, 2, 0.3], ["bob", 2, 2, 0.3],
    ]);
  }
});

test("a one-zatoshi lead still outranks an earlier ID", async () => {
  const db = rankingDb({ alice: [0.1, 0.2], bob: [0.15, 0.15000001] });
  const rows = await runKpi("/top-contributors", db, {}, "HUNTER");
  assert.deepEqual(rows.map(r => [r.id, r.totalEarned]), [
    ["bob", 0.30000001], ["alice", 0.3],
  ]);
});

test("hidden earnings stay hidden in both units", async () => {
  const db = rankingDb({ alice: [0.1, 0.2] });
  const [first] = await db.bounty.findMany();
  first.assigneeUser.profileVisibility.showEarnings = false;
  const [row] = await runKpi("/top-contributors", db, {}, "HUNTER");
  assert.equal(row.totalEarned, null);
  assert.equal(Object.hasOwn(row, "earnedZats"), false);
});
