const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const stub = (relative, exports) => {
  const file = require.resolve(path.join("..", relative));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

let currentUser, users, teamMembers, bounties, proposals, approverKeys, challenges, votes;
let rawQueries, bountyFindManyCalls, challengeCreates, auditEvents, mailCalls, realtimeEvents;

const matches = (row, where = {}) =>
  Object.entries(where).every(([key, cond]) => {
    if (key === "user" && cond && typeof cond === "object") {
      const u = users.find((x) => x.id === row.userId);
      return u ? matches(u, cond) : false;
    }
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond) return cond.in.includes(row[key]);
      if ("not" in cond) return row[key] !== cond.not;
      if ("lte" in cond) return new Date(row[key]) <= new Date(cond.lte);
      if ("gt" in cond) return new Date(row[key]) > new Date(cond.gt);
      if ("lt" in cond) return new Date(row[key]) < new Date(cond.lt);
      if ("hasSome" in cond) return cond.hasSome.some((id) => row[key].includes(id));
    }
    return row[key] === cond;
  });

const byId = (list, id) => {
  const hit = list.find((row) => row.id === id);
  return hit ? { ...hit } : null;
};
const filterRows = (list, where) => list.filter((r) => matches(r, where)).map((r) => ({ ...r }));

const prisma = {
  user: { findMany: async ({ where } = {}) => filterRows(users, where), findUnique: async ({ where } = {}) => byId(users, where.id) },
  teamMember: { findMany: async ({ where } = {}) => filterRows(teamMembers, where) },
  bounty: {
    findMany: async ({ where } = {}) => {
      bountyFindManyCalls.push(where);
      return filterRows(bounties, where).map((b) => ({ ...b, assigneeUser: byId(users, b.assignee) }));
    },
  },
  approverKey: {
    findMany: async ({ where } = {}) => filterRows(approverKeys, where),
    findUnique: async ({ where } = {}) => byId(approverKeys, where.id),
    update: async ({ where, data }) => Object.assign(approverKeys.find((k) => k.id === where.id), data),
  },
  payoutProposal: {
    findMany: async ({ where } = {}) => filterRows(proposals, where),
    findUnique: async ({ where } = {}) => byId(proposals, where.id),
    create: async ({ data }) => { const row = { id: `prop-${proposals.length + 1}`, ...data }; proposals.push(row); return { ...row }; },
    update: async ({ where, data }) => Object.assign(proposals.find((p) => p.id === where.id), data),
  },
  payoutVote: {
    findMany: async ({ where } = {}) => filterRows(votes, where),
    upsert: async ({ where, create, update }) => {
      const k = where.proposalId_signerId;
      const hit = votes.find((v) => v.proposalId === k.proposalId && v.signerId === k.signerId);
      return hit ? Object.assign(hit, update) : (votes.push(create), create);
    },
  },
  payoutChallenge: {
    deleteMany: async ({ where } = {}) => { const n = challenges.length; challenges = challenges.filter((c) => !matches(c, where)); return { count: n - challenges.length }; },
    create: async ({ data }) => { const row = { id: `ch-${challenges.length + 1}`, ...data }; challenges.push(row); challengeCreates.push(row); return { ...row }; },
    findFirst: async ({ where } = {}) => filterRows(challenges, where)[0] || null,
  },
  $queryRaw: async (strings, ...values) => {
    const sql = strings.join("?");
    rawQueries.push({ sql, values: values.map((v) => (v && Array.isArray(v.values) ? v.values : v)) });
    if (sql.includes('"PayoutProposal"')) { const hit = byId(proposals, values[0]); return hit ? [hit] : []; }
    return [];
  },
  $transaction: async (fn) => fn(prisma),
};

stub("prisma/client.js", prisma);
stub("middleware/auth.js", { authenticate: (req, _res, next) => { req.user = currentUser; next(); } });
stub("middleware/websocket.js", { sendRealtimeUpdate: (...args) => realtimeEvents.push(args) });
stub("utils/bountyHelpers.js", {
  invalidateBounty: async () => {},
  sendMailIfEnabled: async (msg) => mailCalls.push(msg),
  sendPushToOptedIn: async () => {},
});
stub("utils/payoutAudit.js", {
  appendAudit: async (_tx, event, meta) => auditEvents.push({ event, meta }),
  verifyAuditChain: async () => ({ ok: true, count: 0, head: "GENESIS" }),
});
stub("utils/payoutPasskeys.js", {
  RP_ID: "bounties.test",
  itemsOf: (p) => p.items || [],
  totalZatOf: (items) => items.reduce((sum, i) => sum + BigInt(i.amountZat), 0n).toString(),
  voteMessage: () => "{}",
  voteChallenge: () => "challenge",
  verifyVoteAssertion: async () => ({ ok: true, newCounter: 1 }),
});

const express = require("express");
const router = require("../routes/payoutProposals.routes");

const makeBounty = (overrides) => ({
  chain: "MAIN", status: "DONE", isApproved: true, isPaid: false,
  paymentInFlight: false, exportedAt: null, bountyAmount: 1, assignee: "hunter-1",
  ...overrides,
});
const pinnedKey = (id, cred) => [{ id, credentialId: cred, publicKey: "pk", transports: [] }];
const makeProposal = (overrides) => ({
  teamId: "team-a", createdById: "teamA-owner", status: "OPEN", threshold: 1,
  bountyIds: ["b-team-a-ok"],
  items: [{ bountyId: "b-team-a-ok", payeeId: "hunter-1", recipient: "u1verified", amountZat: "100000000" }],
  approverKeys: { "teamA-owner": pinnedKey("k-ta1", "c-k-ta1") },
  expiresAt: new Date(Date.now() + 60_000),
  ...overrides,
});

let server, baseUrl;
const savedOfac = process.env.OFAC_ENFORCE;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/payout-proposals", router);
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  if (savedOfac === undefined) delete process.env.OFAC_ENFORCE;
  else process.env.OFAC_ENFORCE = savedOfac;
  server.close();
});

beforeEach(() => {
  process.env.OFAC_ENFORCE = "1";
  rawQueries = []; bountyFindManyCalls = []; challengeCreates = [];
  auditEvents = []; mailCalls = []; realtimeEvents = [];
  proposals = []; challenges = []; votes = [];

  users = [
    { id: "admin-1", role: "ADMIN", name: "Admin One", email: "a1@test.local" },
    { id: "admin-2", role: "ADMIN", name: "Admin Two", email: "a2@test.local" },
    { id: "ex-admin", role: "HUNTER", name: "Former Admin", email: "ex@test.local" },
    { id: "hunter-1", role: "HUNTER", name: "Hunter", email: "h1@test.local", UA_address: "u1verified", ofacVerified: true },
    { id: "hunter-unverified", role: "HUNTER", name: "Unverified", email: "h2@test.local", UA_address: "u1unverified", ofacVerified: false },
    { id: "teamA-owner", role: "TEAM", name: "Team A Owner", email: "ta1@test.local" },
    { id: "teamA-admin", role: "TEAM", name: "Team A Admin", email: "ta2@test.local" },
    { id: "teamA-unkeyed", role: "TEAM", name: "Team A Unkeyed", email: "ta3@test.local" },
    { id: "teamA-member", role: "TEAM", name: "Team A Member", email: "tam@test.local" },
    { id: "teamA-removed", role: "TEAM", name: "Removed Leader", email: "tar@test.local" },
    { id: "teamB-owner", role: "TEAM", name: "Team B Owner", email: "tb1@test.local" },
    { id: "dual-owner", role: "TEAM", name: "Dual Owner", email: "dual@test.local" },
  ];
  teamMembers = [
    { teamId: "team-a", userId: "teamA-owner", role: "OWNER" },
    { teamId: "team-a", userId: "teamA-admin", role: "ADMIN" },
    { teamId: "team-a", userId: "teamA-unkeyed", role: "ADMIN" },
    { teamId: "team-a", userId: "teamA-member", role: "MEMBER" },
    { teamId: "team-a", userId: "dual-owner", role: "OWNER" },
    { teamId: "team-b", userId: "teamB-owner", role: "OWNER" },
    { teamId: "team-b", userId: "dual-owner", role: "OWNER" },
    { teamId: "team-b", userId: "admin-1", role: "OWNER" }, // dual-role ADMIN stays platform-only
  ];
  const past = new Date(Date.now() - 60_000);
  approverKeys = [
    ["k-a1", "admin-1"], ["k-ta1", "teamA-owner"], ["k-ta2", "teamA-admin"],
    ["k-dual", "dual-owner"], ["k-tb1", "teamB-owner"],
  ].map(([id, userId]) => ({
    id, userId, credentialId: `c-${id}`, publicKey: Buffer.from("pk"),
    counter: 0, transports: [], activatesAt: past, revokedAt: null,
  }));
  bounties = [
    makeBounty({ id: "b-team-a-ok", title: "Team A Payable", teamId: "team-a" }),
    makeBounty({ id: "b-team-a-unverified", title: "Team A Pending OFAC", teamId: "team-a", assignee: "hunter-unverified" }),
    makeBounty({ id: "b-team-b-secret", title: "Secret Team B Vulnerability Audit", teamId: "team-b", isPrivate: true, bountyAmount: 2, assignee: "hunter-unverified" }),
    makeBounty({ id: "b-team-b-ok", title: "Team B Payable", teamId: "team-b" }),
    makeBounty({ id: "b-platform-ok", title: "Platform Payable", teamId: null }),
    makeBounty({ id: "b-platform-draft", title: "Internal Platform Draft", teamId: null, status: "IN_PROGRESS", bountyAmount: 0.5 }),
  ];
});

const post = async (url, body = {}) => {
  const res = await fetch(`${baseUrl}/api/payout-proposals${url}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

describe("POST /api/payout-proposals authorization", () => {
  it("rejects hunters, plain team members, and concurrently demoted admins before reading bounties", async () => {
    for (const user of [
      { id: "hunter-1", role: "HUNTER" },
      { id: "teamA-member", role: "TEAM" },
      { id: "ex-admin", role: "ADMIN" }, // stale req.user.role; DB role is HUNTER
    ]) {
      rawQueries = [];
      bountyFindManyCalls = [];
      currentUser = user;
      const res = await post("/", { bountyIds: ["b-team-b-secret", "b-platform-draft"] });
      assert.equal(res.status, 403, JSON.stringify(res.body));
      assert.equal(res.body.skipped, undefined);
      assert.equal(rawQueries.length, 0);
      assert.equal(bountyFindManyCalls.length, 0);
    }
  });

  it("hides out-of-scope private bounty titles and OFAC status and notifies unkeyed leaders", async () => {
    currentUser = { id: "teamA-owner", role: "TEAM", name: "Team A Owner" };
    const teamRes = await post("/", { bountyIds: ["b-team-a-ok", "b-team-b-secret"] });
    assert.equal(teamRes.status, 201, JSON.stringify(teamRes.body));
    assert.deepEqual(teamRes.body.skipped, [{ id: "b-team-b-secret", reason: "Bounty not found" }]);
    assert.match(rawQueries[0].sql, /"teamId" IN/i);
    assert.deepEqual(rawQueries[0].values, [["b-team-a-ok", "b-team-b-secret"], ["team-a"]]);
    assert.deepEqual(mailCalls.map((m) => m.to).sort(), ["dual@test.local", "ta2@test.local", "ta3@test.local"]);

    // Dual-role platform ADMIN (also team-b OWNER) stays strictly scoped to teamId IS NULL.
    rawQueries = []; mailCalls = [];
    currentUser = { id: "admin-1", role: "ADMIN", name: "Admin One" };
    const adminProbe = await post("/", { bountyIds: ["b-team-b-secret"] });
    assert.equal(adminProbe.status, 409, JSON.stringify(adminProbe.body));
    assert.deepEqual(adminProbe.body.skipped, [{ id: "b-team-b-secret", reason: "Bounty not found" }]);
    assert.match(rawQueries[0].sql, /"teamId" IS NULL/i);
    assert.deepEqual(rawQueries[0].values, [["b-team-b-secret"]]);

    const platOpen = await post("/", { bountyIds: ["b-platform-ok"] });
    assert.equal(platOpen.status, 201, JSON.stringify(platOpen.body));
    assert.deepEqual(mailCalls.map((m) => m.to), ["a2@test.local"]);
  });

  it("preserves skip reasons within a leader's own team and rejects cross-team batches", async () => {
    currentUser = { id: "teamA-owner", role: "TEAM", name: "Team A Owner" };
    const ownRes = await post("/", { bountyIds: ["b-team-a-unverified"] });
    assert.equal(ownRes.status, 409);
    assert.deepEqual(ownRes.body.skipped, [
      { id: "b-team-a-unverified", title: "Team A Pending OFAC", reason: "Assignee has not passed the OFAC check" },
    ]);

    currentUser = { id: "dual-owner", role: "TEAM", name: "Dual Owner" };
    const mixRes = await post("/", { bountyIds: ["b-team-a-ok", "b-team-b-ok"] });
    assert.equal(mixRes.status, 400);
    assert.match(mixRes.body.error, /single team/);
  });
});

describe("POST /api/payout-proposals/:id/cancel authorization", () => {
  it("blocks demoted and removed former approvers without taking FOR UPDATE locks", async () => {
    proposals.push(
      makeProposal({
        id: "team-round", createdById: "teamA-member",
        approverKeys: { "teamA-owner": pinnedKey("k-ta1", "c-k-ta1"), "teamA-member": pinnedKey("k-d", "c-d"), "teamA-removed": pinnedKey("k-r", "c-r") },
      }),
      makeProposal({
        id: "platform-round", teamId: null, createdById: "ex-admin", status: "DECIDED",
        bountyIds: ["b-platform-draft"], approverKeys: { "ex-admin": pinnedKey("k-ex", "c-ex") },
      }),
    );

    for (const [user, id, expectedStatus] of [
      [{ id: "teamA-member", role: "TEAM" }, "team-round", "OPEN"],
      [{ id: "teamA-removed", role: "TEAM" }, "team-round", "OPEN"],
      [{ id: "admin-1", role: "ADMIN" }, "team-round", "OPEN"],
      [{ id: "ex-admin", role: "HUNTER" }, "platform-round", "DECIDED"],
    ]) {
      rawQueries = [];
      currentUser = user;
      const res = await post(`/${id}/cancel`);
      assert.equal(res.status, 403, `${user.id} -> ${id}: ${JSON.stringify(res.body)}`);
      assert.equal(rawQueries.length, 0);
      assert.equal(proposals.find((p) => p.id === id).status, expectedStatus);
    }
    assert.equal(auditEvents.length, 0);
    assert.equal(mailCalls.length, 0);
  });

  it("lets a current unkeyed team leader cancel and notifies only current approvers", async () => {
    proposals.push(makeProposal({
      id: "team-round-2",
      approverKeys: { "teamA-owner": pinnedKey("k-ta1", "c-k-ta1"), "teamA-removed": pinnedKey("k-r", "c-r") },
    }));

    currentUser = { id: "teamA-unkeyed", role: "TEAM", name: "Team A Unkeyed" };
    const res = await post("/team-round-2/cancel");
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(proposals[0].status, "CANCELLED");
    assert.equal(proposals[0].cancelledById, "teamA-unkeyed");
    assert.deepEqual(mailCalls.map((m) => m.to).sort(), ["dual@test.local", "ta1@test.local", "ta2@test.local"]);
  });

  it("returns 403 rather than leaking terminal status to unauthorized callers", async () => {
    proposals.push(makeProposal({ id: "exec-round", status: "EXECUTED" }));

    currentUser = { id: "hunter-1", role: "HUNTER" };
    assert.equal((await post("/exec-round/cancel")).status, 403);
    assert.equal(rawQueries.length, 0);

    currentUser = { id: "teamA-owner", role: "TEAM" };
    assert.equal((await post("/exec-round/cancel")).status, 409);
  });
});

describe("vote routes enforce eligibility before state checks and notifications", () => {
  it("rejects unauthorized vote/options and removed candidates without creating challenges", async () => {
    proposals.push(
      makeProposal({ id: "decided-round", status: "DECIDED" }),
      makeProposal({
        id: "open-round",
        approverKeys: { "teamA-owner": pinnedKey("k-ta1", "c-k-ta1"), "teamA-removed": pinnedKey("k-r", "c-r") },
      }),
    );

    currentUser = { id: "hunter-1", role: "HUNTER" };
    assert.equal((await post("/decided-round/vote/options", { candidateId: "teamA-owner" })).status, 403);

    currentUser = { id: "teamA-removed", role: "TEAM" };
    assert.equal((await post("/open-round/vote/options", { candidateId: "not-in-snap" })).status, 403);

    currentUser = { id: "teamA-owner", role: "TEAM" };
    assert.equal((await post("/open-round/vote/options", { candidateId: "teamA-removed" })).status, 400);
    assert.equal(challengeCreates.length, 0);
  });

  it("rejects unauthorized vote without locking/expiring and blocks removed candidates at vote time", async () => {
    proposals.push(
      makeProposal({ id: "expired-round", expiresAt: new Date(Date.now() - 60_000) }),
      makeProposal({
        id: "cand-round",
        approverKeys: { "teamA-owner": pinnedKey("k-ta1", "c-k-ta1"), "teamA-removed": pinnedKey("k-r", "c-r") },
      }),
    );

    currentUser = { id: "hunter-1", role: "HUNTER" };
    const unauth = await post("/expired-round/vote", { challengeId: "ch-1", assertion: { id: "c-k-ta1" } });
    assert.equal(unauth.status, 403);
    assert.equal(rawQueries.length, 0);
    assert.equal(proposals[0].status, "OPEN");
    assert.equal(realtimeEvents.length, 0);

    challenges.push({
      id: "ch-demoted", userId: "teamA-owner", kind: "vote", proposalId: "cand-round",
      candidateId: "teamA-removed", voteNonce: "n1", challenge: "c", expiresAt: new Date(Date.now() + 60_000),
    });
    currentUser = { id: "teamA-owner", role: "TEAM" };
    assert.equal((await post("/cand-round/vote", { challengeId: "ch-demoted", assertion: { id: "c-k-ta1" } })).status, 400);
    assert.equal(proposals[1].status, "OPEN");
  });

  it("sends DECIDED notifications only to current eligible approvers (excluding removed, including unkeyed and other admins)", async () => {
    proposals.push(
      makeProposal({
        id: "team-decide",
        approverKeys: { "teamA-owner": pinnedKey("k-ta1", "c-k-ta1"), "teamA-removed": pinnedKey("k-r", "c-r") },
      }),
      makeProposal({
        id: "plat-decide", teamId: null, createdById: "admin-1", bountyIds: ["b-platform-ok"],
        approverKeys: { "admin-1": pinnedKey("k-a1", "c-k-a1") },
      }),
    );
    challenges.push(
      { id: "ch-team", userId: "teamA-owner", kind: "vote", proposalId: "team-decide", candidateId: "teamA-owner", voteNonce: "n1", challenge: "c", expiresAt: new Date(Date.now() + 60_000) },
      { id: "ch-plat", userId: "admin-1", kind: "vote", proposalId: "plat-decide", candidateId: "admin-1", voteNonce: "n2", challenge: "c", expiresAt: new Date(Date.now() + 60_000) },
    );

    currentUser = { id: "teamA-owner", role: "TEAM", name: "Team A Owner" };
    const teamVote = await post("/team-decide/vote", { challengeId: "ch-team", assertion: { id: "c-k-ta1" } });
    assert.equal(teamVote.status, 200, JSON.stringify(teamVote.body));
    assert.equal(teamVote.body.status, "DECIDED");
    assert.deepEqual(mailCalls.map((m) => m.to).sort(), ["dual@test.local", "ta2@test.local", "ta3@test.local"]);

    mailCalls = [];
    currentUser = { id: "admin-1", role: "ADMIN", name: "Admin One" };
    const platVote = await post("/plat-decide/vote", { challengeId: "ch-plat", assertion: { id: "c-k-a1" } });
    assert.equal(platVote.status, 200, JSON.stringify(platVote.body));
    assert.equal(platVote.body.status, "DECIDED");
    assert.deepEqual(mailCalls.map((m) => m.to), ["a2@test.local"]);
  });
});
