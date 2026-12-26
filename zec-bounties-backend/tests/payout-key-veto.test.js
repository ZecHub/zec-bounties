// Who may veto (revoke) another approver's still-pending payout passkey.
// Anyone can create a team and become its OWNER, which makes them a payout approver.
// That must let them vet their own team's approvers, not the global admins whose
// keys approve platform payouts.
const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const stub = (relative, exports) => {
  const file = require.resolve(path.join("..", relative));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

// ─── In-memory stand-ins for the route's collaborators ─────────────────────

let users;
let members;
let keys;
let sentEmails;

const matches = (row, where = {}) =>
  Object.entries(where).every(([key, cond]) => {
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond) return cond.in.includes(row[key]);
      if ("gt" in cond) return row[key] > cond.gt;
      if ("not" in cond) return row[key] !== cond.not;
      return row[key] != null && matches(row[key], cond);
    }
    return row[key] === cond;
  });

const userById = (id) => users.find((u) => u.id === id);

const prisma = {
  user: {
    findMany: async ({ where }) =>
      users.filter((u) => matches(u, where)).map((u) => ({ ...u })),
  },
  teamMember: {
    findFirst: async ({ where }) =>
      members.find((m) => matches({ ...m, user: userById(m.userId) }, where)) ||
      null,
    findMany: async ({ where }) =>
      members.filter((m) => matches({ ...m, user: userById(m.userId) }, where)),
  },
  approverKey: {
    findMany: async ({ where, include }) =>
      keys
        .filter((k) => matches(k, where))
        .map((k) => ({ ...k, ...(include?.user && { user: userById(k.userId) }) })),
    findUnique: async ({ where, include }) => {
      const k = keys.find((x) => x.id === where.id);
      return k ? { ...k, ...(include?.user && { user: userById(k.userId) }) } : null;
    },
    update: async ({ where, data }) =>
      Object.assign(keys.find((k) => k.id === where.id), data),
  },
  $transaction: async (fn) => fn(prisma),
};

stub("prisma/client.js", prisma);
stub("middleware/auth.js", {
  authenticate: (req, res, next) => {
    req.user = userById(req.headers["x-user"]);
    next();
  },
});
stub("utils/payoutAudit.js", { appendAudit: async () => {} });
stub("utils/bountyHelpers.js", {
  sendMailIfEnabled: async (msg) => {
    sentEmails.push(msg.to);
  },
  sendPushToOptedIn: async () => {},
});

const express = require("express");
const router = require("../routes/payoutKeys.routes");
const {
  getColleagueApprovers,
  getEligibleApprovers,
} = require("../utils/payoutProposals");

// ─── Harness ───────────────────────────────────────────────────────────────

let server;
let baseUrl;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/payout-keys", router);
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  console.error = () => {};
});

after(() => server.close());

beforeEach(() => {
  const soon = new Date(Date.now() + 72 * 3600 * 1000);
  sentEmails = [];
  users = [
    { id: "admin1", role: "ADMIN", name: "Admin One", email: "admin1@example.com" },
    { id: "admin2", role: "ADMIN", name: "Admin Two", email: "admin2@example.com" },
    { id: "owner1", role: "USER", name: "Team owner", email: "owner1@example.com" },
    { id: "tadmin1", role: "USER", name: "Team admin", email: "tadmin1@example.com" },
    { id: "mallory", role: "USER", name: "Fresh account", email: "mallory@example.com" },
  ];
  members = [
    { teamId: "t1", userId: "owner1", role: "OWNER" },
    { teamId: "t1", userId: "tadmin1", role: "ADMIN" },
    // a team made a minute ago with POST /api/teams, which any user can call
    { teamId: "t-new", userId: "mallory", role: "OWNER" },
  ];
  keys = [
    { id: "k-admin2", userId: "admin2", activatesAt: soon, revokedAt: null, createdAt: new Date() },
    { id: "k-tadmin1", userId: "tadmin1", activatesAt: soon, revokedAt: null, createdAt: new Date() },
  ];
});

const call = async (method, url, user) => {
  const res = await fetch(`${baseUrl}/api/payout-keys${url}`, {
    method,
    headers: { "x-user": user },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const revoked = (id) => keys.find((k) => k.id === id).revokedAt !== null;

describe("vetoing a pending payout passkey", () => {
  it("a new team's owner can't revoke a global admin's pending key", async () => {
    const res = await call("DELETE", "/k-admin2", "mallory");
    assert.equal(res.status, 403);
    assert.equal(revoked("k-admin2"), false);
  });

  it("a new team's owner isn't offered global admins' pending keys", async () => {
    const res = await call("GET", "/", "mallory");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.pending.map((k) => k.id), []);
  });

  it("a global admin can still revoke another admin's pending key", async () => {
    const res = await call("DELETE", "/k-admin2", "admin1");
    assert.equal(res.status, 200);
    assert.equal(revoked("k-admin2"), true);
  });

  it("a team owner can still revoke their own team admin's pending key", async () => {
    const listed = await call("GET", "/", "owner1");
    assert.deepEqual(listed.body.pending.map((k) => k.id), ["k-tadmin1"]);
    const res = await call("DELETE", "/k-tadmin1", "owner1");
    assert.equal(res.status, 200);
    assert.equal(revoked("k-tadmin1"), true);
  });

  it("a teammate can't see or revoke a global admin's pending key when that admin is also in the team", async () => {
    members.push({ teamId: "t1", userId: "admin2", role: "ADMIN" });

    const listed = await call("GET", "/", "owner1");
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.pending.map((k) => k.id), ["k-tadmin1"]);

    const res = await call("DELETE", "/k-admin2", "owner1");
    assert.equal(res.status, 403);
    assert.equal(revoked("k-admin2"), false);
  });

  it("a global admin who is also in a team can't see or revoke that team's pending keys", async () => {
    members.push({ teamId: "t1", userId: "admin2", role: "OWNER" });

    const listed = await call("GET", "/", "admin2");
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.pending.map((k) => k.id), []);

    const res = await call("DELETE", "/k-tadmin1", "admin2");
    assert.equal(res.status, 403);
    assert.equal(revoked("k-tadmin1"), false);
  });

  it("revoking a dual-membership global admin's pending key notifies only other global admins", async () => {
    users.push({ id: "admin3", role: "ADMIN", name: "Admin Three", email: "admin3@example.com" });
    members.push({ teamId: "t1", userId: "admin2", role: "ADMIN" });

    const listed = await call("GET", "/", "admin1");
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.pending.map((k) => k.id), ["k-admin2"]);

    const res = await call("DELETE", "/k-admin2", "admin1");
    assert.equal(res.status, 200);
    assert.equal(revoked("k-admin2"), true);
    assert.deepEqual(sentEmails, ["admin3@example.com"]);
  });

  it("revoking a team leader's pending key notifies only non-admin teammates", async () => {
    users.push({ id: "tmember2", role: "TEAM", name: "Team Two", email: "tmember2@example.com" });
    members.push(
      { teamId: "t1", userId: "admin2", role: "OWNER" },
      { teamId: "t1", userId: "tmember2", role: "ADMIN" },
    );

    const res = await call("DELETE", "/k-tadmin1", "owner1");
    assert.equal(res.status, 200);
    assert.equal(revoked("k-tadmin1"), true);
    assert.deepEqual(sentEmails, ["tmember2@example.com"]);
  });
});

describe("getColleagueApprovers pool isolation", () => {
  it("deduplicates across multiple teams while excluding global admins and unrelated teams", async () => {
    users.push(
      { id: "t2lead", role: "TEAM", name: "Team 2 Lead", email: "t2lead@example.com" },
      { id: "t3lead", role: "TEAM", name: "Team 3 Lead", email: "t3lead@example.com" },
    );
    members.push(
      { teamId: "t1", userId: "admin2", role: "OWNER" },
      { teamId: "t2", userId: "owner1", role: "OWNER" },
      { teamId: "t2", userId: "tadmin1", role: "ADMIN" },
      { teamId: "t2", userId: "t2lead", role: "ADMIN" },
      { teamId: "t2", userId: "admin1", role: "ADMIN" },
      { teamId: "t3", userId: "t3lead", role: "OWNER" },
    );

    const colleagues = await getColleagueApprovers(prisma, userById("owner1"));
    assert.deepEqual(colleagues.sort(), ["t2lead", "tadmin1"]);
  });

  it("returns only other global admins for an admin who belongs to multiple teams", async () => {
    members.push(
      { teamId: "t1", userId: "admin2", role: "OWNER" },
      { teamId: "t-new", userId: "admin2", role: "ADMIN" },
    );

    const colleagues = await getColleagueApprovers(prisma, userById("admin2"));
    assert.deepEqual(colleagues, ["admin1"]);
  });

  it("returns empty when a lone global admin is in a team, a user has no teams, or a team has only admins as peers", async () => {
    users = [
      { id: "sole-admin", role: "ADMIN", name: "Sole Admin" },
      { id: "solo-leader", role: "TEAM", name: "Solo Leader" },
      { id: "hunter", role: "HUNTER", name: "Hunter" },
    ];
    members = [
      { teamId: "t1", userId: "sole-admin", role: "OWNER" },
      { teamId: "t1", userId: "solo-leader", role: "OWNER" },
    ];

    assert.deepEqual(await getColleagueApprovers(prisma, userById("sole-admin")), []);
    assert.deepEqual(await getColleagueApprovers(prisma, userById("solo-leader")), []);
    assert.deepEqual(await getColleagueApprovers(prisma, userById("hunter")), []);
  });

  it("is symmetric, irreflexive, and matches the union of getEligibleApprovers pools", async () => {
    users.push({ id: "hunter", role: "HUNTER", name: "Hunter" });
    members.push(
      { teamId: "t1", userId: "admin2", role: "OWNER" },
      { teamId: "t-new", userId: "admin1", role: "ADMIN" },
    );

    const pools = [null, "t1", "t-new"];
    const eligibleByPool = await Promise.all(
      pools.map(async (teamId) => new Set(await getEligibleApprovers(prisma, teamId))),
    );

    const byUser = new Map();
    for (const u of users) {
      const list = await getColleagueApprovers(prisma, u);
      assert.equal(list.includes(u.id), false, `${u.id} must not be their own colleague`);
      assert.equal(new Set(list).size, list.length, `${u.id} colleagues must be unique`);
      byUser.set(u.id, new Set(list));

      const expected = new Set();
      for (const pool of eligibleByPool) {
        if (pool.has(u.id)) {
          for (const id of pool) if (id !== u.id) expected.add(id);
        }
      }
      assert.deepEqual(
        [...list].sort(),
        [...expected].sort(),
        `${u.id} colleagues must match eligible pools`,
      );
    }

    for (const a of users) {
      for (const b of users) {
        assert.equal(
          byUser.get(a.id).has(b.id),
          byUser.get(b.id).has(a.id),
          `symmetry violated between ${a.id} and ${b.id}`,
        );
      }
    }
  });
});

describe("only a team's owners and admins hold payout control", () => {
  beforeEach(() => {
    users.push({ id: "plain", role: "USER", name: "Plain member" });
    members.push({ teamId: "t1", userId: "plain", role: "MEMBER" });
  });

  it("a plain team MEMBER is not a payout approver", async () => {
    const res = await call("GET", "/", "plain");
    assert.equal(res.status, 403);
  });

  it("the team's OWNER and ADMIN still are", async () => {
    assert.equal((await call("GET", "/", "owner1")).status, 200);
    assert.equal((await call("GET", "/", "tadmin1")).status, 200);
  });

  it("a team admin does not share a veto pool with a plain MEMBER", async () => {
    keys.push({
      id: "k-plain",
      userId: "plain",
      activatesAt: new Date(Date.now() + 72 * 3600 * 1000),
      revokedAt: null,
      createdAt: new Date(),
    });
    const res = await call("DELETE", "/k-plain", "tadmin1");
    assert.equal(res.status, 403);
    assert.equal(revoked("k-plain"), false);
  });
});
