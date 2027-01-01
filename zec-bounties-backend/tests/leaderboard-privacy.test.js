const test = require("node:test");
const assert = require("node:assert/strict");
const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");
const privacy = require("../utils/privacy");

const USERS = [
  { id: "open", name: "Open Name", nickname: "open", avatar: "a.png", profileVisibility: {} },
  {
    id: "hidden",
    name: "Real Name",
    nickname: "real",
    avatar: "b.png",
    profileVisibility: { showDisplayName: false, showAvatar: false },
  },
];

function setup() {
  const { router, routes } = captureRouter();
  const cache = new Map();
  const authenticate = () => {};
  loadModule(
    "routes/leaderboard.js",
    {
      express: { Router: () => router },
      "../prisma/client": {
        user: { findMany: async () => USERS },
        bounty: {
          groupBy: async () =>
            USERS.map((u, i) => ({
              assignee: u.id,
              _sum: { bountyAmount: 5 - i },
              _count: { id: 1 },
            })),
        },
      },
      "../middleware/auth": { authenticate },
      "../utils/cache": {
        getCache: async (key) => cache.get(key) ?? null,
        setCache: async (key, value) => void cache.set(key, value),
        getVersion: async () => 1,
      },
      "../utils/privacy": privacy,
    },
    { strict: true },
  );
  const handlers = routes["get /"];
  const get = async (user) => {
    const res = fakeRes();
    await handlers.at(-1)({ user, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return res.body;
  };
  return { handlers, authenticate, get };
}

test("the leaderboard requires a signed-in user", () => {
  const { handlers, authenticate } = setup();
  assert.equal(handlers[0], authenticate);
});

test("an anonymous row does not carry the account id, cached or not", async () => {
  const { get } = setup();
  for (const pass of ["fresh", "cached"]) {
    const [open, hidden] = await get({ id: "viewer", role: "HUNTER" });
    assert.equal(open.id, "open", pass);
    assert.equal(hidden.id, "anonymous-2", pass);
    assert.equal(hidden.name, "Anonymous contributor", pass);
    assert.equal(hidden.nickname, null, pass);
    assert.equal(hidden.avatar, null, pass);
  }
});

test("a hidden user still finds their own row", async () => {
  const { get } = setup();
  await get({ id: "viewer", role: "HUNTER" });
  const [, mine] = await get({ id: "hidden", role: "HUNTER" });
  assert.equal(mine.id, "hidden");
});

test("completed count and earnings stay hidden unless the user shows them", async () => {
  const { get } = setup();
  for (const row of await get({ id: "viewer", role: "HUNTER" })) {
    assert.equal(row.completed, null);
    assert.equal(row.earned, null);
    assert.equal(row.points, null);
  }
});
