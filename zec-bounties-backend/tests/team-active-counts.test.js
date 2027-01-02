const test = require("node:test");
const assert = require("node:assert/strict");
const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");

// Exercise GET / with a paginated board's first 20 rows all completed.
// The team list must count across the whole relation, independently of that page.
async function listTeams(role, environment = "production") {
  const { router, routes } = captureRouter();
  const rows = [
    ...Array.from({ length: 20 }, () => ({ status: "DONE" })),
    { status: "IN_PROGRESS" },
    { status: "IN_REVIEW", suggestionReviewStatus: "APPROVED" },
    { status: "IN_PROGRESS", chain: "TEST" },
    { status: "IN_REVIEW", suggestionReviewStatus: "PENDING" },
    { status: "TO_DO" },
    { status: "CANCELLED" },
  ].map(row => ({ chain: "MAIN", suggestionReviewStatus: null, ...row }));

  function matches(row, filter) {
    return Object.entries(filter).every(([key, value]) => {
      if (key === "OR") return value.some(option => matches(row, option));
      if (value?.in) return value.in.includes(row[key]);
      if (value?.not) return row[key] !== null && row[key] !== value.not;
      return row[key] === value;
    });
  }

  const team = {
    async findMany({ include }) {
      const teams = [{ id: "busy" }, { id: "empty" }];
      const count = include._count?.select.bounties;
      if (!count) return teams;
      const active = rows.filter(row => matches(row, count.where ?? {}));
      return teams.map(t => ({
        ...t,
        _count: { bounties: t.id === "busy" ? active.length : 0 },
      }));
    },
  };
  loadModule("routes/teams.js", {
    express: { Router: () => router },
    "@prisma/client": { PrismaClient: class { team = team; } },
  }, { env: { NODE_ENV: environment } });
  const res = fakeRes();
  await routes["get /"].at(-1)({ user: { id: "one", role } }, res);
  assert.equal(res.statusCode, 200);
  return res.body.map(t => t.activeBountyCount);
}

test("team counts include off-page active work but omit test and pending rows", async () => {
  assert.deepEqual(await listTeams("TEAM"), [2, 0]);
});

test("admin counts cover both chains and include pending rows", async () => {
  assert.deepEqual(await listTeams("ADMIN"), [4, 0]);
});

test("development counts include test work but still omit pending suggestions", async () => {
  assert.deepEqual(await listTeams("TEAM", "development"), [3, 0]);
});
