// GET /api/users/:idOrNickname/public gives admins the full profile: raw
// payout address, GitHub id, Discord id, hidden stats and private bounty
// titles. The admin decision must come from the viewer's CURRENT database
// role, like every other route since #226/#264, not from the role baked into
// the 7-day JWT. An admin demoted through PATCH /api/teams/convert-role keeps
// the old token, and must lose the admin view at once.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const anything = new Proxy(function () {}, {
  get: (_, key) => (key === "then" ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});

function loadFile(rel, dependencies) {
  const filename = path.join(__dirname, "..", rel);
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module,
      exports: module.exports,
      require: (name) =>
        Object.hasOwn(dependencies, name) ? dependencies[name] : anything,
      console: { log() {}, error() {} },
      process: { env: {} },
    },
    { filename },
  );
  return module.exports;
}

const UA = "u1qqqqqqqqqqqqqqqqqqpk8rkp5a";

function loadUserRoutes() {
  const users = {
    alice: {
      id: "alice",
      name: "Alice",
      nickname: "alice",
      avatar: null,
      role: "HUNTER",
      badges: [],
      bio: null,
      // Defaults only: address type, GitHub, stats all hidden.
      profileVisibility: {},
      createdAt: new Date(0),
      githubId: "4242",
      discordUserId: null,
      UA_address: UA,
      z_address: null,
      teamMembers: [],
    },
    admin: { id: "admin", role: "ADMIN" },
    // Was ADMIN when its token was signed, then demoted to TEAM.
    demoted: { id: "demoted", role: "TEAM" },
  };
  const db = {
    user: {
      findUnique: async ({ where }) =>
        users[where.id] ? { ...users[where.id] } : null,
    },
    bounty: {
      count: async () => 0,
      aggregate: async () => ({ _sum: { bountyAmount: 0 } }),
      findMany: async () => [],
    },
    workSubmission: { count: async () => 0 },
  };
  // Test tokens are the JSON payload itself; verify returns it decoded.
  const jsonwebtoken = {
    verify: (token) => JSON.parse(token),
    sign: (payload) => JSON.stringify(payload),
  };
  const middleware = loadFile("middleware/auth.js", {
    jsonwebtoken,
    "../prisma/client": db,
  });
  const routes = {};
  const router = new Proxy(
    {},
    {
      get: (_, method) => (url, ...handlers) => {
        routes[`${method} ${url}`] = handlers;
      },
    },
  );
  loadFile("routes/users.js", {
    express: { Router: () => router },
    jsonwebtoken,
    "../prisma/client": db,
    "../middleware/auth": middleware,
    "../helpers/publicProfileAddress": require("../helpers/publicProfileAddress"),
    "../utils/profileBounties": require("../utils/profileBounties"),
    "../helpers/addressReceivers": {
      receiversForUser: async () => ({
        ironwood: true,
        sapling: false,
        transparent: false,
      }),
    },
    "../utils/staffBounties": {
      resolveStaffUser: async (prisma, key) => {
        const user = await prisma.user.findUnique({ where: { id: key } });
        return user ? { user } : { status: 404, error: "User not found" };
      },
    },
  });

  return {
    async view(idOrNickname, tokenPayload) {
      const handlers = routes["get /:idOrNickname/public"];
      const req = {
        headers: tokenPayload
          ? {
              authorization: `Bearer ${
                typeof tokenPayload === "string"
                  ? tokenPayload
                  : JSON.stringify(tokenPayload)
              }`,
            }
          : {},
        params: { idOrNickname },
        query: {},
      };
      const res = {
        statusCode: 200,
        body: undefined,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(b) {
          this.body = b;
          return this;
        },
        send(b) {
          this.body = b;
          return this;
        },
      };
      for (const handler of handlers) {
        let nextCalled = false;
        await handler(req, res, () => (nextCalled = true));
        if (!nextCalled) break;
      }
      return { status: res.statusCode, body: res.body };
    },
  };
}

function assertPublicView(body) {
  assert.equal(body.isAdminViewer, false);
  assert.equal(body.UA_address, undefined, "raw payout address leaked");
  assert.equal(body.githubId, undefined, "GitHub account id leaked");
  assert.equal(body.addressType, undefined, "hidden address type leaked");
  assert.equal(body.statsByChain, undefined, "hidden stats leaked");
}

test("a current admin still gets the full profile", async () => {
  const app = loadUserRoutes();
  const res = await app.view("alice", { id: "admin", role: "ADMIN" });
  assert.equal(res.status, 200);
  assert.equal(res.body.isAdminViewer, true);
  assert.equal(res.body.UA_address, UA);
  assert.equal(res.body.githubId, "4242");
});

test("a demoted admin's old token does not unlock the admin view", async () => {
  const app = loadUserRoutes();
  // Token signed while the account was ADMIN; the database now says TEAM.
  const res = await app.view("alice", { id: "demoted", role: "ADMIN" });
  assert.equal(res.status, 200);
  assertPublicView(res.body);
});

test("a token for an account that no longer exists gets the public view", async () => {
  const app = loadUserRoutes();
  const res = await app.view("alice", { id: "deleted", role: "ADMIN" });
  assert.equal(res.status, 200);
  assertPublicView(res.body);
});

test("anonymous and invalid-token viewers get the public view", async () => {
  const app = loadUserRoutes();
  for (const token of [undefined, "not-a-valid-token"]) {
    const res = await app.view("alice", token);
    assert.equal(res.status, 200);
    assertPublicView(res.body);
  }
});

test("the owner is recognised from the current account", async () => {
  const app = loadUserRoutes();
  const res = await app.view("alice", { id: "alice", role: "HUNTER" });
  assert.equal(res.status, 200);
  assert.equal(res.body.isOwner, true);
  assert.equal(res.body.isAdminViewer, false);
  // Owner gets their own raw address only through showAddressType/full=1,
  // never the admin-only GitHub id.
  assert.equal(res.body.githubId, undefined);
});
