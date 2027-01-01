const test = require("node:test");
const assert = require("node:assert/strict");
const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");
const { redactPublicUser } = require("../utils/privacy");

// ─── GET /api/kpis/top-contributors ──────────────────────────────────────────

function assigned(id, extra = {}) {
  return {
    assignee: id,
    status: "DONE",
    bountyAmount: 5,
    completedAt: new Date().toISOString(),
    assigneeUser: {
      id,
      name: `Name ${id}`,
      nickname: `nick-${id}`,
      avatar: `https://img.example/${id}.png`,
      UA_address: id === "ua" ? "u1secret" : null,
      z_address: id === "sap" ? "zs1secret" : null,
      role: "HUNTER",
      badges: ["early"],
      profileVisibility: {},
      ...extra,
    },
  };
}

async function topContributors(bounties, user = { id: "viewer", role: "HUNTER" }, query = {}) {
  const { router, routes } = captureRouter();
  const prisma = {
    bounty: { findMany: async () => bounties },
    user: { findMany: async () => [] },
  };
  loadModule(
    "routes/kpis.js",
    {
      express: { Router: () => router },
      "@prisma/client": { PrismaClient: function () { return prisma; } },
      "../middleware/auth": { authenticate: () => {}, isAdmin: () => {} },
      "../utils/cache": { delCache() {} },
    },
    { strict: true },
  );
  const res = fakeRes();
  await routes["get /top-contributors"].at(-1)({ user, query }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body;
}

const ALL_VISIBLE = {
  showDisplayName: true,
  showAvatar: true,
  showCompleted: true,
  showEarnings: true,
  showBadges: true,
  showAddressType: true,
};

test("a user who hid their name and avatar is anonymous on top-contributors", async () => {
  const rows = await topContributors([
    assigned("hidden", { profileVisibility: { showDisplayName: false, showAvatar: false } }),
  ]);
  const row = rows[0];

  assert.equal(row.name, "Anonymous contributor");
  assert.equal(row.nickname, null);
  assert.equal(row.avatar, null);
  assert.ok(!JSON.stringify(row).includes("Name hidden"));
  assert.ok(!JSON.stringify(row).includes("nick-hidden"));
});

test("an anonymous contributor's account id only goes to its owner", async () => {
  const rows = [assigned("a", { profileVisibility: { showDisplayName: false } })];
  const [other] = await topContributors(rows);
  const [own] = await topContributors(rows, { id: "a", role: "HUNTER" });
  assert.equal(other.id, "anonymous-1");
  assert.equal(own.id, "a");
});

test("activity counts, badges and address type are withheld by default", async () => {
  // Defaults: showCompleted, showBadges, showAddressType, showEarnings are all off.
  const [row] = await topContributors([assigned("sap")]);

  assert.equal(row.completed, null);
  assert.equal(row.submitted, null);
  assert.equal(row.cancelled, null);
  assert.deepEqual(row.badges, []);
  assert.equal(row.addressType, null);
  assert.equal(row.receivers, null);
  assert.equal(row.totalEarned, null);
});

test("a user who opted in to everything keeps their full public row", async () => {
  const [row] = await topContributors([assigned("sap", { profileVisibility: ALL_VISIBLE })]);

  assert.equal(row.name, "Name sap");
  assert.equal(row.nickname, "nick-sap");
  assert.equal(row.avatar, "https://img.example/sap.png");
  assert.equal(row.completed, 1);
  assert.equal(row.submitted, 1);
  assert.equal(row.totalEarned, 5);
  assert.deepEqual(row.badges, ["early"]);
  assert.equal(row.addressType, "Sapling");
});

test("each flag is applied independently", async () => {
  const [row] = await topContributors([
    assigned("sap", { profileVisibility: { ...ALL_VISIBLE, showCompleted: false } }),
  ]);

  assert.equal(row.name, "Name sap");
  assert.equal(row.completed, null);
  assert.equal(row.submitted, null);
  assert.equal(row.addressType, "Sapling");
  assert.equal(row.totalEarned, 5);
});

test("non-admins never receive wallet addresses or the raw visibility settings", async () => {
  const rows = await topContributors([
    assigned("sap", { profileVisibility: ALL_VISIBLE }),
    assigned("ua", { profileVisibility: ALL_VISIBLE }),
  ]);
  const text = JSON.stringify(rows);

  assert.ok(!text.includes("zs1secret"));
  assert.ok(!text.includes("u1secret"));
  assert.ok(!text.includes("profileVisibility"));
  for (const row of rows) {
    assert.ok(!("z_address" in row));
    assert.ok(!("UA_address" in row));
  }
});

test("admins still receive the full, unredacted rows", async () => {
  const rows = await topContributors(
    [assigned("sap", { profileVisibility: { showDisplayName: false } })],
    { id: "boss", role: "ADMIN" },
  );

  assert.equal(rows[0].name, "Name sap");
  assert.equal(rows[0].completed, 1);
  assert.equal(rows[0].z_address, "zs1secret");
});

test("a non-admin cannot widen the response with all=true", async () => {
  const rows = await topContributors(
    [assigned("sap", { profileVisibility: { showDisplayName: false } })],
    { id: "viewer", role: "HUNTER" },
    { all: "true" },
  );
  assert.equal(rows[0].name, "Anonymous contributor");
});

// ─── The user directory (GET /api/bounties/users) uses redactPublicUser ──────

test("redactPublicUser hides name and nickname when showDisplayName is off", () => {
  const out = redactPublicUser({
    id: "u1",
    name: "Real Name",
    nickname: "real",
    avatar: "https://img.example/a.png",
    profileVisibility: { showDisplayName: false },
  });
  assert.equal(out.name, "Anonymous contributor");
  assert.equal(out.nickname, null);
  assert.equal(out.avatar, "https://img.example/a.png");
});

test("redactPublicUser hides the avatar when showAvatar is off", () => {
  const out = redactPublicUser({
    id: "u1",
    name: "Real Name",
    avatar: "https://img.example/a.png",
    profileVisibility: { showAvatar: false },
  });
  assert.equal(out.avatar, null);
  assert.equal(out.name, "Real Name");
});

test("redactPublicUser never returns addresses or email", () => {
  const out = redactPublicUser({
    id: "u1",
    name: "N",
    email: "n@example.com",
    z_address: "zs1secret",
    UA_address: "u1secret",
    profileVisibility: {},
  });
  assert.ok(!("email" in out));
  assert.ok(!("z_address" in out));
  assert.ok(!("UA_address" in out));
});
