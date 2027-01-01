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
let mailed;

const matches = (row, where = {}) =>
  Object.entries(where).every(([key, cond]) => {
    if (cond && typeof cond === "object") {
      if ("in" in cond) return cond.in.includes(row[key]);
      if ("gt" in cond) return row[key] > cond.gt;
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
      members.find((m) => matches(m, where)) || null,
    findMany: async ({ where }) => members.filter((m) => matches(m, where)),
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
  payoutChallenge: { findFirst: async () => null },
  $transaction: async (fn) => fn(prisma),
};

stub("prisma/client.js", prisma);
stub("middleware/auth.js", {
  isAdmin: (req, res, next) =>
    req.user.role === "ADMIN" ? next() : res.status(403).json({}),
  authenticate: (req, res, next) => {
    req.user = userById(req.headers["x-user"]);
    next();
  },
});
stub("utils/payoutAudit.js", { appendAudit: async () => {} });
stub("utils/bountyHelpers.js", {
  sendMailIfEnabled: async ({ to }) => mailed.push(to),
  sendPushToOptedIn: async () => {},
});

const express = require("express");
const router = require("../routes/payoutKeys.routes");
const { getEligibleApprovers } = require("../utils/payoutProposals");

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
  mailed = [];
  users = [
    { id: "admin1", role: "ADMIN", name: "Admin One" },
    { id: "admin2", role: "ADMIN", name: "Admin Two" },
    { id: "owner1", role: "USER", name: "Team owner" },
    { id: "tadmin1", role: "USER", name: "Team admin" },
    { id: "mallory", role: "USER", name: "Fresh account" },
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
    const res = await call("POST", "/k-admin2/revoke", "mallory");
    assert.equal(res.status, 403);
    assert.equal(revoked("k-admin2"), false);
  });

  it("a new team's owner isn't offered global admins' pending keys", async () => {
    const res = await call("GET", "/", "mallory");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.pending.map((k) => k.id), []);
  });

  it("a global admin can still revoke another admin's pending key", async () => {
    const res = await call("POST", "/k-admin2/revoke", "admin1");
    assert.equal(res.status, 200);
    assert.equal(revoked("k-admin2"), true);
  });

  it("a team owner can still revoke their own team admin's pending key", async () => {
    const listed = await call("GET", "/", "owner1");
    assert.deepEqual(listed.body.pending.map((k) => k.id), ["k-tadmin1"]);
    const res = await call("POST", "/k-tadmin1/revoke", "owner1");
    assert.equal(res.status, 200);
    assert.equal(revoked("k-tadmin1"), true);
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
    const res = await call("POST", "/k-plain/revoke", "tadmin1");
    assert.equal(res.status, 403);
    assert.equal(revoked("k-plain"), false);
  });
});

describe("a platform admin who is also a team leader", () => {
  beforeEach(() => {
    users.push({ id: "admin3", role: "ADMIN", name: "Admin Three" });
    users.forEach((u) => (u.email = u.id));
    members.push({ teamId: "t1", userId: "admin2", role: "ADMIN" });
  });

  it("approves that team's payouts, and no other team's", async () => {
    assert.deepEqual(await getEligibleApprovers(prisma, "t1"), [
      "owner1",
      "tadmin1",
      "admin2",
    ]);
    assert.deepEqual(await getEligibleApprovers(prisma, "t-new"), ["mallory"]);
  });

  it("doesn't approve when only a plain MEMBER", async () => {
    members.find((m) => m.userId === "admin2").role = "MEMBER";
    assert.deepEqual(await getEligibleApprovers(prisma, "t1"), [
      "owner1",
      "tadmin1",
    ]);
  });

  it("can't have their pending key seen or revoked by the team's leaders", async () => {
    const listed = await call("GET", "/", "owner1");
    assert.deepEqual(listed.body.pending.map((k) => k.id), ["k-tadmin1"]);
    assert.equal((await call("POST", "/k-admin2/revoke", "owner1")).status, 403);
    assert.equal(revoked("k-admin2"), false);
  });

  it("can have it revoked by another platform admin, and only admins are told", async () => {
    assert.equal((await call("POST", "/k-admin2/revoke", "admin1")).status, 200);
    assert.equal(revoked("k-admin2"), true);
    assert.deepEqual(mailed.sort(), ["admin2", "admin3"]); // the owner is told too
  });

  it("can revoke a fellow leader's pending key; other admins can't", async () => {
    assert.equal((await call("POST", "/k-tadmin1/revoke", "admin1")).status, 403);
    assert.equal(revoked("k-tadmin1"), false);
    assert.equal((await call("POST", "/k-tadmin1/revoke", "admin2")).status, 200);
    assert.equal(revoked("k-tadmin1"), true);
    assert.deepEqual(mailed.sort(), ["owner1", "tadmin1"]); // the owner is told too
  });
});
