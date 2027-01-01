// A stolen session token must not be enough to get a working payout passkey.
const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

process.env.WEBAUTHN_RP_ID = "app.test";

const stub = (relative, exports) => {
  const file = require.resolve(path.join("..", relative));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

const HOUR = 3600 * 1000;
let users, members, keys, challenges, audit, mailed, rounds;

const matches = (row, where = {}) =>
  Object.entries(where).every(([field, cond]) => {
    const v = row[field] ?? null;
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond) return cond.in.includes(v);
      if ("gt" in cond) return v > cond.gt;
      if ("lte" in cond) return v <= cond.lte;
      if ("lt" in cond) return v < cond.lt;
    }
    return v === cond;
  });
const userById = (id) => users.find((u) => u.id === id);
const withUser = (k, include) => ({
  ...k,
  ...(include?.user && { user: { ...userById(k.userId) } }),
});
let n = 0;
const table = (rows) => ({
  findMany: async ({ where, include } = {}) =>
    rows()
      .filter((r) => matches(r, where))
      .map((r) => withUser(r, include)),
  findFirst: async ({ where }) => rows().find((r) => matches(r, where)) ?? null,
  findUnique: async ({ where, include }) => {
    const row = rows().find((r) => matches(r, where));
    return row ? withUser(row, include) : null;
  },
  create: async ({ data }) => {
    const row = {
      id: `row${++n}`,
      revokedAt: null,
      createdAt: new Date(),
      ...data,
    };
    rows().push(row);
    return row;
  },
  update: async ({ where, data }) =>
    Object.assign(
      rows().find((r) => matches(r, where)),
      data,
    ),
  updateMany: async ({ where, data }) => {
    const hit = rows().filter((r) => matches(r, where));
    hit.forEach((r) => Object.assign(r, data));
    return { count: hit.length };
  },
  deleteMany: async ({ where }) => {
    const hit = rows().filter((r) => matches(r, where));
    hit.forEach((r) => rows().splice(rows().indexOf(r), 1));
    return { count: hit.length };
  },
});
const prisma = {
  user: table(() => users),
  teamMember: {
    ...table(() => members),
    findUnique: async ({ where }) =>
      members.find((m) => matches(m, where.teamId_userId ?? where)) ?? null,
  },
  approverKey: {
    ...table(() => keys),
    groupBy: async () => [],
  },
  payoutChallenge: table(() => challenges),
  payoutProposal: { count: async () => rounds },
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
stub("utils/payoutAudit.js", {
  appendAudit: async (_tx, event, data) => audit.push({ event, ...data }),
});
stub("utils/bountyHelpers.js", {
  sendMailIfEnabled: async ({ to }) => mailed.push(to),
  sendPushToOptedIn: async () => {},
});
// Stand-in for WebAuthn: a signature is valid when it names the exact challenge.
const real = require("../utils/payoutPasskeys");
stub("utils/payoutPasskeys.js", {
  ...real,
  registrationOptions: async () => ({ challenge: `reg-${++n}` }),
  verifyRegistration: async (response) => ({
    id: response.id,
    publicKey: new Uint8Array([1]),
    counter: 0,
    transports: [],
  }),
  verifyAssertionForChallenge: async ({ challenge, assertion, key }) => ({
    ok: assertion.signed === challenge && assertion.id === key.credentialId,
    newCounter: 1,
  }),
});

const express = require("express");
const router = require("../routes/payoutKeys.routes");

let server, baseUrl;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/k", router);
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/k`;
});
after(() => server.close());

const active = (id, userId) => ({
  id,
  userId,
  credentialId: `cred-${id}`,
  publicKey: Buffer.from([1]),
  counter: 0,
  transports: [],
  createdAt: new Date(0),
  activatesAt: new Date(0),
  revokedAt: null,
});

beforeEach(() => {
  users = ["admin1", "admin2", "owner1", "lead1", "mallory"].map((id) => ({
    id,
    email: id,
    name: id,
    role: id.startsWith("admin") ? "ADMIN" : "TEAM",
  }));
  members = [
    { teamId: "t1", userId: "owner1", role: "OWNER" },
    { teamId: "t1", userId: "lead1", role: "ADMIN" },
    { teamId: "evil", userId: "mallory", role: "OWNER" },
  ];
  keys = [
    active("a1", "admin1"),
    active("a2", "admin2"),
    active("l1", "lead1"),
    active("m1", "mallory"),
  ];
  challenges = [];
  audit = [];
  mailed = [];
  rounds = 1; // payouts have happened, so the bootstrap rule is closed
});

const post = async (url, user, body = {}, method = "POST") => {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { "x-user": user, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const sign = (request, keyId) => ({
  challengeId: request.challengeId,
  assertion: { id: `cred-${keyId}`, signed: request.options.challenge },
});
const enroll = async (user, stepUp) => {
  const { body: start } = await post("/register/options", user);
  return post("/register/verify", user, {
    challengeId: start.challengeId,
    response: { id: `cred-new-${++n}` },
    stepUp: stepUp?.(start),
  });
};
const remove = async (id, user, keyId) => {
  const { status, body } = await post(`/${id}/revoke/options`, user);
  if (status !== 200) return { status, body };
  return post(`/${id}/revoke`, user, { stepUp: sign(body, keyId) });
};
const waits = (res) => new Date(res.body.activatesAt) - Date.now();

describe("adding a payout passkey", () => {
  it("is refused on a session alone when the user has an active passkey", async () => {
    const res = await enroll("admin1");
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "STEP_UP_REQUIRED");
    assert.equal(keys.length, 4);
  });

  it("works at once when the current passkey signs for it", async () => {
    const res = await enroll("admin1", (start) => sign(start.stepUp, "a1"));
    assert.equal(res.status, 201);
    assert.ok(waits(res) <= 0);
    assert.ok(mailed.includes("admin1") && mailed.includes("admin2"));
  });

  it("doesn't accept a signature made for another registration", async () => {
    const { body: other } = await post("/register/options", "admin1");
    const res = await enroll("admin1", () => sign(other.stepUp, "a1"));
    assert.equal(res.status, 400);
  });

  it("doesn't accept someone else's passkey", async () => {
    const res = await enroll("admin1", (start) => sign(start.stepUp, "a2"));
    assert.equal(res.status, 403);
  });

  it("after losing every passkey, the new one has to wait", async () => {
    assert.equal((await remove("a1", "admin2", "a2")).status, 200);
    const res = await enroll("admin1");
    assert.equal(res.status, 201);
    assert.ok(waits(res) > 23 * HOUR);
  });

  it("removing the key between the two steps doesn't skip the wait", async () => {
    const { body: start } = await post("/register/options", "admin1");
    await remove("a1", "admin2", "a2");
    const res = await post("/register/verify", "admin1", {
      challengeId: start.challengeId,
      response: { id: "cred-x" },
      stepUp: sign(start.stepUp, "a1"),
    });
    assert.ok(waits(res) > 23 * HOUR);
  });
});

describe("removing a payout passkey", () => {
  const isSet = (id) => keys.find((k) => k.id === id).revokedAt === null;

  it("an active one can't be removed with the owner's login alone", async () => {
    keys.push(active("a1b", "admin1"));
    const res = await post("/a1/revoke", "admin1");
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "STEP_UP_REQUIRED");
    assert.equal((await post("/a1", "admin1", {}, "DELETE")).status, 404);
    assert.ok(isSet("a1"));
  });

  it("nor with a colleague's login alone", async () => {
    assert.equal((await post("/a1/revoke", "admin2")).status, 403);
    assert.ok(isSet("a1"));
  });

  it("the owner can't remove their only one, even with it", async () => {
    assert.equal((await remove("a1", "admin1", "a1")).status, 409);
    assert.ok(isSet("a1"));
  });

  it("a pending one doesn't count as another", async () => {
    keys.push({
      ...active("a1b", "admin1"),
      activatesAt: new Date(Date.now() + HOUR),
    });
    assert.equal((await remove("a1", "admin1", "a1")).status, 409);
  });

  it("the owner can remove one of two with a passkey", async () => {
    keys.push(active("a1b", "admin1"));
    assert.equal((await remove("a1", "admin1", "a1b")).status, 200);
    assert.equal(isSet("a1"), false);
    assert.equal((await remove("a1b", "admin1", "a1b")).status, 409);
  });

  it("a signature for removing one key doesn't remove another", async () => {
    keys.push(active("a1b", "admin1"));
    const { body } = await post("/a1/revoke/options", "admin1");
    const res = await post("/a1b/revoke", "admin1", {
      stepUp: sign(body, "a1"),
    });
    assert.equal(res.status, 400);
    assert.ok(isSet("a1b"));
  });

  it("a team leader can't remove an admin's, even one leading their team", async () => {
    members.push({ teamId: "t1", userId: "admin1", role: "ADMIN" });
    assert.equal((await remove("a1", "lead1", "l1")).status, 403);
  });

  it("the owner can drop their own pending one without signing", async () => {
    keys = keys.filter((k) => k.userId !== "admin1");
    const { body } = await enroll("admin1");
    assert.equal(
      (await post(`/${body.id}/revoke/options`, "admin1")).body,
      null,
    );
    assert.equal((await post(`/${body.id}/revoke`, "admin1")).status, 200);
  });

  it("only removable colleagues' keys are listed", async () => {
    const list = async (user) =>
      (
        await (await fetch(baseUrl, { headers: { "x-user": user } })).json()
      ).colleagues.map((k) => k.id);
    assert.deepEqual(await list("admin1"), ["a2"]);
    assert.deepEqual(await list("mallory"), []);
  });
});

describe("approving a colleague's pending passkey", () => {
  const pendingKeyFor = async (user) => {
    keys = keys.filter((k) => k.userId !== user);
    return (await enroll(user)).body.id;
  };
  const approve = async (id, user, keyId) => {
    const { status, body } = await post(`/${id}/approve/options`, user);
    if (status !== 200) return { status, body };
    return post(`/${id}/approve`, user, { stepUp: sign(body, keyId) });
  };

  it("makes it active when another admin signs", async () => {
    const id = await pendingKeyFor("admin1");
    const res = await approve(id, "admin2", "a2");
    assert.equal(res.status, 200);
    assert.ok(waits(res) <= 0);
    assert.equal(audit.at(-1).event, "key.approved");
  });

  it("needs the signature, not just the colleague's session", async () => {
    const id = await pendingKeyFor("admin1");
    assert.equal((await post(`/${id}/approve`, "admin2")).status, 403);
  });

  it("can't be done by the key's own owner", async () => {
    const id = await pendingKeyFor("admin1");
    keys.push(active("a1b", "admin1"));
    assert.equal((await approve(id, "admin1", "a1b")).status, 403);
  });

  it("can't be done for an admin by a team leader", async () => {
    members.push({ teamId: "t1", userId: "admin1", role: "ADMIN" });
    const id = await pendingKeyFor("admin1");
    assert.equal((await approve(id, "lead1", "l1")).status, 403);
  });

  it("works between leaders of the same team", async () => {
    const id = await pendingKeyFor("owner1");
    assert.equal((await approve(id, "lead1", "l1")).status, 200);
  });

  it("can't be done by pulling the victim into the attacker's own team", async () => {
    const id = await pendingKeyFor("owner1");
    members.push({ teamId: "evil", userId: "owner1", role: "ADMIN" });
    assert.equal((await approve(id, "mallory", "m1")).status, 403);
  });

  it("can't revive a vetoed passkey", async () => {
    const id = await pendingKeyFor("admin1");
    const { body } = await post(`/${id}/approve/options`, "admin2");
    await post(`/${id}/revoke`, "admin2");
    const res = await post(`/${id}/approve`, "admin2", {
      stepUp: sign(body, "a2"),
    });
    assert.equal(res.status, 404);
  });

  it("is offered only to those who can do it", async () => {
    await pendingKeyFor("owner1");
    members.push({ teamId: "evil", userId: "owner1", role: "ADMIN" });
    const list = async (user) =>
      (await (await fetch(baseUrl, { headers: { "x-user": user } })).json())
        .pending;
    assert.deepEqual(
      (await list("mallory")).map((k) => k.canApprove),
      [false],
    );
    members.pop();
    assert.deepEqual(
      (await list("lead1")).map((k) => k.canApprove),
      [true],
    );
    assert.equal("role" in (await list("lead1"))[0].user, false);
  });
});

describe("relaxing the rules for one account", () => {
  const relax = async (userId, admin, keyId) => {
    const { status, body } = await post(`/relaxed/${userId}/options`, admin);
    if (status !== 200) return { status, body };
    return post(`/relaxed/${userId}`, admin, { stepUp: sign(body, keyId) });
  };

  it("lets the account add one passkey with just its login, once", async () => {
    assert.equal((await relax("lead1", "admin1", "a1")).status, 200);
    const first = await enroll("lead1");
    assert.equal(first.status, 201);
    assert.ok(waits(first) <= 0);
    assert.equal((await enroll("lead1")).status, 403);
  });

  it("works for an account that has no passkey", async () => {
    await relax("owner1", "admin1", "a1");
    assert.ok(waits(await enroll("owner1")) <= 0);
    assert.equal((await enroll("owner1")).status, 403);
  });

  it("needs the admin's passkey, not just their login", async () => {
    assert.equal((await post("/relaxed/lead1", "admin1")).status, 403);
    assert.equal((await enroll("lead1")).status, 403);
  });

  it("needs the admin to have a passkey", async () => {
    keys = keys.filter((k) => k.userId !== "admin1");
    assert.equal((await relax("lead1", "admin1", "a1")).status, 403);
  });

  it("can't be done for yourself, or by a team leader", async () => {
    assert.equal((await relax("admin1", "admin1", "a1")).status, 400);
    assert.equal((await relax("owner1", "lead1", "l1")).status, 403);
  });

  it("a signature for one account doesn't relax another", async () => {
    const { body } = await post("/relaxed/lead1/options", "admin1");
    const res = await post("/relaxed/owner1", "admin1", {
      stepUp: sign(body, "a1"),
    });
    assert.equal(res.status, 400);
  });

  it("only affects the chosen account", async () => {
    await relax("lead1", "admin1", "a1");
    assert.equal((await enroll("mallory")).status, 403);
  });

  it("stops when it's turned off or expires", async () => {
    await relax("lead1", "admin1", "a1");
    await post("/relaxed/lead1", "admin2", {}, "DELETE");
    assert.equal((await enroll("lead1")).status, 403);
    await relax("lead1", "admin1", "a1");
    challenges.find((c) => c.kind === "payout-key-relax").expiresAt = new Date(
      0,
    );
    assert.equal((await enroll("lead1")).status, 403);
  });

  it("isn't used up by adding a passkey the normal way", async () => {
    const { body: start } = await post("/register/options", "lead1");
    await relax("lead1", "admin1", "a1");
    const res = await post("/register/verify", "lead1", {
      challengeId: start.challengeId,
      response: { id: "cred-normal" },
      stepUp: sign(start.stepUp, "l1"),
    });
    assert.equal(res.status, 201);
    assert.ok(challenges.some((c) => c.kind === "payout-key-relax"));
  });

  it("tells the account and its colleagues", async () => {
    await relax("lead1", "admin1", "a1");
    assert.deepEqual(mailed.sort(), ["lead1", "owner1"]);
  });
});

// An accomplice's passkey is as good as the victim's own, so bringing one in as an
// admin or a team leader takes a signature too.
describe("bringing in an accomplice with a stolen login", () => {
  const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");
  const { router: teamsRouter, routes } = captureRouter();
  let invited;
  loadModule("routes/teams.js", {
    express: { Router: () => teamsRouter },
    "@prisma/client": {
      PrismaClient: function () {
        return prisma;
      },
    },
    "../utils/payoutKeyStepUp": require("../utils/payoutKeyStepUp"),
    "../utils/teamInvites": {
      createInvites: async (_db, { userIds }) =>
        (invited = userIds).map(() => ({})),
      listTeamInvites: async () => [],
    },
  });
  const call = async (name, user, { params, body }) => {
    const req = { user: userById(user), params, body, headers: {}, query: {} };
    const res = fakeRes();
    await routes[name].at(-1)(req, res);
    return res;
  };
  const promote = (userId, admin, stepUp) =>
    call("patch /convert-role/:userId", admin, {
      params: { userId },
      body: { toRole: "ADMIN", stepUp },
    });
  const invite = (userIds, leader, stepUp) =>
    call("post /:teamId/invites", leader, {
      params: { teamId: "t1" },
      body: { userIds, emails: [], stepUp },
    });
  const confirmFor = async (user, action) =>
    (await post("/confirm/options", user, action)).body;
  beforeEach(() => {
    invited = null;
    prisma.team = { findUnique: async () => ({ id: "t1", name: "T1" }) };
  });

  it("can't make their own account an admin", async () => {
    assert.equal((await promote("mallory", "admin1")).statusCode, 403);
    assert.equal(userById("mallory").role, "TEAM");
  });

  it("an admin with their passkey can", async () => {
    const ask = await confirmFor("admin1", {
      action: "promote",
      userId: "owner1",
    });
    assert.equal(
      (await promote("mallory", "admin1", sign(ask, "a1"))).statusCode,
      400,
    );
    const again = await confirmFor("admin1", {
      action: "promote",
      userId: "owner1",
    });
    assert.equal(
      (await promote("owner1", "admin1", sign(again, "a1"))).statusCode,
      200,
    );
    assert.equal(userById("owner1").role, "ADMIN");
  });

  it("can't invite their own account to lead the team", async () => {
    assert.equal((await invite(["mallory"], "lead1")).statusCode, 403);
    assert.equal(invited, null);
  });

  it("a leader with their passkey can, for exactly those people", async () => {
    const action = {
      action: "invite",
      teamId: "t1",
      userIds: ["owner9"],
      emails: [],
    };
    const ask = await confirmFor("lead1", action);
    assert.equal(
      (await invite(["mallory"], "lead1", sign(ask, "l1"))).statusCode,
      400,
    );
    assert.equal(invited, null);
    const again = await confirmFor("lead1", action);
    assert.equal(
      (await invite(["owner9"], "lead1", sign(again, "l1"))).statusCode,
      201,
    );
    assert.deepEqual(invited, ["owner9"]);
  });

  it("someone without a passkey is told to set one up", async () => {
    const res = await post("/confirm/options", "owner1", {
      action: "invite",
      teamId: "t1",
      userIds: ["mallory"],
    });
    assert.equal(res.status, 403);
    assert.match(res.body.error, /Set up your payout passkey/);
  });

  it("a relaxed account goes back to normal if that admin is removed", async () => {
    const { body } = await post("/relaxed/lead1/options", "admin1");
    await post("/relaxed/lead1", "admin1", { stepUp: sign(body, "a1") });
    userById("admin1").role = "TEAM";
    assert.equal((await enroll("lead1")).status, 403);
  });
});

it("production can't turn the wait off", () => {
  const { execFileSync } = require("node:child_process");
  const source = require("node:fs").readFileSync(
    path.join(__dirname, "../routes/payoutKeys.routes.js"),
    "utf8",
  );
  const rule = source.match(/const REVIEW_HOURS[\s\S]*?1000;/)[0];
  const ms = execFileSync(
    process.execPath,
    ["-e", `${rule} console.log(REVIEW_MS)`],
    {
      env: { NODE_ENV: "production", PAYOUT_KEY_REVIEW_HOURS: "0" },
    },
  );
  assert.equal(Number(ms), 24 * HOUR);
});
