const test = require("node:test");
const assert = require("node:assert/strict");

// Stub the database and Redis so the real list handlers run without either.
function stub(id, exports) {
  const file = require.resolve(id);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

const rows = [
  { id: "suggested", createdByUser: { id: "h", name: "Hunter", role: "HUNTER" } },
  { id: "admin", createdByUser: { id: "a", name: "Admin", role: "ADMIN" } },
];
let lastQuery;
const prisma = {
  bounty: {
    findMany: async (query) => ((lastQuery = query), rows),
    findUnique: async (query) => ((lastQuery = query), rows[0]),
    count: async () => rows.length,
  },
  team: { findUnique: async () => ({ id: "t1", isPrivate: false }) },
  teamMember: { findUnique: async () => null, findFirst: async () => null },
};
stub("@prisma/client", {
  PrismaClient: function () {
    return prisma;
  },
  Prisma: {},
});
stub("../prisma/client", prisma);
stub("web-push", { setVapidDetails() {}, sendNotification: async () => {} });

const { redisClient } = require("../config/redis");
for (const method of ["get", "setEx", "del", "incr"]) {
  redisClient[method] = async () => null;
}

async function list(file, path, user) {
  const router = require(`../routes/${file}`);
  const { route } = router.stack.find(
    (l) => l.route?.path === path && l.route.methods.get,
  );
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
  await route.stack.at(-1).handle({ user, query: {}, params: { teamId: "t1", id: "suggested" } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body.data ?? [res.body];
}

const viewers = {
  anonymous: undefined,
  hunter: { id: "viewer", role: "HUNTER" },
  admin: { id: "boss", role: "ADMIN" },
};

for (const [file, path] of [
  ["bounties", "/"],
  ["bounties", "/open"],
  ["teams", "/:teamId/bounties"],
]) {
  for (const [name, user] of Object.entries(viewers)) {
    test(`${file} ${path} flags suggested tasks for ${name} viewers without sending the role`, async () => {
      const data = await list(file, path, user);
      assert.equal(lastQuery.include.createdByUser.select.role, true);
      assert.deepEqual(
        data.map((b) => [b.id, b.isSuggestedTask]),
        [
          ["suggested", true],
          ["admin", false],
        ],
      );
      for (const b of data) assert.equal("role" in b.createdByUser, false);
    });
  }
}

test("bounties /:id flags a suggested task without sending the role", async () => {
  const [bounty] = await list("bounties", "/:id", undefined);
  assert.equal(bounty.isSuggestedTask, true);
  assert.equal("role" in bounty.createdByUser, false);
});

// Evaluates the subset of Prisma `where` that the list route uses.
function matches(row, where) {
  return Object.entries(where).every(([key, want]) => {
    if (key === "AND") return want.every((w) => matches(row, w));
    if (key === "OR") return want.some((w) => matches(row, w));
    const have = row[key] ?? null;
    if (want === null || typeof want !== "object") return have === want;
    if ("some" in want) return (have ?? []).some((r) => matches(r, want.some));
    if ("not" in want) return have !== null && have !== want.not;
    return have !== null && matches(have, want);
  });
}

test("open suggestions are listed for everyone, other private bounties are not", async () => {
  const hunter = { id: "h", role: "HUNTER" };
  const base = {
    chain: "MAIN",
    status: "TO_DO",
    isPrivate: true,
    createdBy: "h",
    createdByUser: hunter,
    assignee: "h",
  };
  const publicTeam = { teamId: "t1", team: { isPrivate: false } };
  const pending = { suggestionReviewStatus: "PENDING" };
  const db = {
    suggestion: base,
    teamSuggestion: { ...base, ...publicTeam, ...pending, isPrivate: false },
    privateTeamSuggestion: {
      ...base, ...pending, teamId: "t2", team: { isPrivate: true },
    },
    startedPrivate: { ...base, status: "IN_PROGRESS" },
    declined: { ...base, status: "CANCELLED" },
    privateAdminBounty: { ...base, createdBy: "a", createdByUser: { id: "a", role: "ADMIN" }, assignee: "a" },
  };
  for (const path of ["/", "/open"]) {
    for (const user of [undefined, { id: "viewer", role: "HUNTER" }, { id: "t", role: "TEAM" }]) {
      await list("bounties", path, user);
      const seen = Object.keys(db).filter((k) => matches(db[k], lastQuery.where));
      assert.deepEqual(seen, ["suggestion", "teamSuggestion"]);
    }
  }
});

test("a pending review note is only sent to the creator and reviewers", async () => {
  const original = rows[0];
  rows[0] = {
    ...original,
    status: "TO_DO",
    isPrivate: true,
    teamId: null,
    createdBy: "h",
    suggestionReviewStatus: "PENDING",
    suggestionReviewReason: "Please lower the amount",
  };
  try {
    for (const path of ["/open", "/:id"]) {
      for (const [user, expected] of [
        [undefined, null],
        [{ id: "viewer", role: "HUNTER" }, null],
        [{ id: "h", role: "HUNTER" }, "Please lower the amount"],
        [{ id: "boss", role: "ADMIN" }, "Please lower the amount"],
      ]) {
        const [bounty] = await list("bounties", path, user);
        assert.equal(bounty.suggestionReviewReason, expected);
      }
    }
  } finally {
    rows[0] = original;
  }
});
