const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Run the registered handler; only Express registration and the database are
// replaced. Nullable assignees are valid in the Prisma Bounty model.
async function monthlyKpi(route, rows, chain, users = []) {
  const routes = new Map();
  const router = {
    get(route, ...handlers) { routes.set(route, handlers.at(-1)); },
    patch() {},
  };
  let query;
  const db = {
    bounty: { findMany: async (args) => { query = args; return rows; } },
    user: { findMany: async ({ select }) => users.map(user =>
      Object.fromEntries(Object.keys(select).map(key => [key, user[key]]))
    ) },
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
    { query: { chain }, user: { role: "ADMIN" } },
    { json(value) { body = JSON.parse(JSON.stringify(value)); } },
  );
  return { body, query };
}
const contributors = (rows, chain = "MAIN") =>
  monthlyKpi("/contributors-over-time", rows, chain);
const stars = (rows, users) =>
  monthlyKpi("/star-badges-over-time", rows, "MAIN", users);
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

test("star overrides start in the account creation month, in UTC", async () => {
  const rows = ["2026-10", "2026-11", "2026-12"].map(month => bounty("alice", month));
  const { body } = await stars(rows, [
    { id: "bob", badges: ["avatar:10"], createdAt: new Date("2026-10-31T20:00:00-04:00") },
    { id: "carol", badges: ["avatar:25"], createdAt: new Date("2027-01-01T00:00:00Z") },
  ]);
  assert.deepEqual(body.map(row => [row.month, row["1-task"], row["10-tasks"], row["25-tasks"]]), [
    ["2026-10", 1, 0, 0],
    ["2026-11", 1, 1, 0],
    ["2026-12", 1, 1, 0],
  ]);
});

test("an override is counted once when its holder later completes tasks", async () => {
  const { body, query } = await stars([
    bounty("alice", "2026-09"),
    ...Array.from({ length: 5 }, () => bounty("bob", "2026-11")),
  ], [{ id: "bob", badges: ["writer", "avatar:15"], createdAt: new Date("2026-09-30T23:59:59Z") }]);
  assert.deepEqual(body.map(row => [row.month, row["5-tasks"], row["15-tasks"]]), [
    ["2026-09", 0, 1],
    ["2026-11", 0, 1],
  ]);
  assert.equal(query.where.chain, "MAIN");
  assert.equal(query.where.status, "DONE");
});

test("unrecognized overrides cannot add a contributor with no completions", async () => {
  const users = [{ id: "bob", badges: ["avatar:unknown"], createdAt: new Date("2026-01-01") }];
  const { body } = await stars([bounty("alice", "2026-11")], users);
  assert.equal(body[0]["1-task"], 1);
  assert.deepEqual((await stars([], users)).body, []);
});
