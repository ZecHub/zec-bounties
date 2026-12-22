const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");

const SECRET = "test-secret-for-discord-tests";
const FRONT = "https://app.test";

// Loads routes/auth.js with the network and database replaced. `discord` is
// what Discord's /users/@me returns; `db` holds the prisma stubs a case needs.
function setup({ discord = {}, db = {} } = {}) {
  const { router, routes } = captureRouter();
  const calls = { update: [], create: [], findUnique: [], findFirst: [] };
  const prisma = {
    user: {
      findUnique: async (args) => {
        calls.findUnique.push(args);
        return db.findUnique ? db.findUnique(args) : null;
      },
      findFirst: async (args) => {
        calls.findFirst.push(args);
        return db.findFirst ? db.findFirst(args) : null;
      },
      update: async (args) => {
        calls.update.push(args);
        return { id: args.where.id, role: "HUNTER", ...args.data };
      },
      create: async (args) => {
        calls.create.push(args);
        return { id: "new-user", role: "CLIENT", ...args.data };
      },
    },
  };
  loadModule(
    "routes/auth.js",
    {
      express: { Router: () => router },
      axios: {
        post: async () => ({ data: { access_token: "discord-token" } }),
        get: async () => ({
          data: {
            id: "discord-1",
            username: "attacker",
            global_name: "Attacker",
            email: "victim@example.com",
            verified: true,
            ...discord,
          },
        }),
      },
      crypto,
      jsonwebtoken: jwt,
      "../prisma/client": prisma,
      "../middleware/auth": {
        // Mirrors the real middleware closely enough for the link flow.
        authenticate: (req, _res, next) => {
          req.user = { id: "victim", role: "HUNTER" };
          next();
        },
        signSessionToken: (user) => `session-for-${user.id}`,
        isAdmin: () => {},
      },
      "../helpers/authRedirect": require("../helpers/authRedirect"),
      "../helpers/githubLogin": require("../helpers/githubLogin"),
      "../utils/cache": { invalidateUserDirectory: async () => {} },
    },
    {
      env: {
        JWT_SECRET: SECRET,
        FRONTEND_URL: FRONT,
        DISCORD_CLIENT_ID: "cid",
        DISCORD_CLIENT_SECRET: "secret",
      },
    },
  );
  return {
    calls,
    start: async (headers = {}) => {
      const res = fakeRes();
      await routes["get /discord"].at(-1)({ headers, cookies: {}, query: {} }, res);
      return res;
    },
    callback: async ({ state = "state-1", cookies = {}, code = "code-1" } = {}) => {
      const res = fakeRes();
      await routes["get /discord/callback"].at(-1)(
        { query: { code, state }, cookies: { dc_state: "state-1", ...cookies } },
        res,
      );
      return res;
    },
  };
}

const signLink = (claims, options = { expiresIn: "10m" }, secret = SECRET) =>
  jwt.sign(claims, secret, options);

// ─── Fix 1: the account-link cookie is signed and bound to the OAuth state ───

test("starting a link flow sets a signed cookie, never the raw user id", async () => {
  const { start } = setup();
  const res = await start({ authorization: "Bearer whatever" });

  const cookie = res.cookies.dc_link_user;
  assert.notEqual(cookie, "victim");
  const claims = jwt.verify(cookie, SECRET);
  assert.equal(claims.purpose, "dc_link");
  assert.equal(claims.uid, "victim");
  assert.equal(claims.state, res.cookies.dc_state, "cookie is tied to this OAuth state");
});

test("an anonymous login start sends no link cookie", async () => {
  const { start } = setup();
  const res = await start();
  assert.equal(res.cookies.dc_link_user, null);
});

test("a raw, unsigned user id in dc_link_user is rejected and nothing is linked", async () => {
  const { callback, calls } = setup();
  const res = await callback({ cookies: { dc_link_user: "victim" } });

  assert.equal(res.location, `${FRONT}/login?error=oauth_failed`);
  assert.equal(calls.update.length, 0);
  assert.equal(calls.create.length, 0);
  assert.equal(calls.findUnique.length, 0);
});

test("a link token signed for a different OAuth state is rejected", async () => {
  const { callback, calls } = setup();
  const token = signLink({ purpose: "dc_link", uid: "victim", state: "some-other-state" });
  const res = await callback({ cookies: { dc_link_user: token } });

  assert.equal(res.location, `${FRONTEND_ERR("oauth_failed")}`);
  assert.equal(calls.update.length, 0);
});

test("a session-style token cannot be replayed as a link token", async () => {
  const { callback, calls } = setup();
  const token = signLink({ id: "victim", role: "ADMIN", state: "state-1" });
  const res = await callback({ cookies: { dc_link_user: token } });

  assert.equal(res.location, `${FRONTEND_ERR("oauth_failed")}`);
  assert.equal(calls.update.length, 0);
});

test("a link token signed with another secret is rejected", async () => {
  const { callback, calls } = setup();
  const token = signLink(
    { purpose: "dc_link", uid: "victim", state: "state-1" },
    { expiresIn: "10m" },
    "attacker-secret",
  );
  const res = await callback({ cookies: { dc_link_user: token } });

  assert.equal(res.location, `${FRONTEND_ERR("oauth_failed")}`);
  assert.equal(calls.update.length, 0);
});

test("an expired link token is rejected", async () => {
  const { callback, calls } = setup();
  const token = signLink(
    { purpose: "dc_link", uid: "victim", state: "state-1" },
    { expiresIn: -10 },
  );
  const res = await callback({ cookies: { dc_link_user: token } });

  assert.equal(res.location, `${FRONTEND_ERR("oauth_failed")}`);
  assert.equal(calls.update.length, 0);
});

test("a valid link token links Discord to the account that started the flow", async () => {
  const { callback, calls } = setup({
    db: {
      findUnique: ({ where }) =>
        where.id === "victim" ? { id: "victim", discordUserId: null } : null,
      findFirst: () => ({ id: "victim", discordUserId: null }),
    },
  });
  const token = signLink({ purpose: "dc_link", uid: "victim", state: "state-1" });
  const res = await callback({ cookies: { dc_link_user: token } });

  assert.equal(calls.update.length, 1);
  assert.equal(calls.update[0].where.id, "victim");
  assert.equal(calls.update[0].data.discordUserId, "discord-1");
  assert.ok(!/error=/.test(res.location ?? ""), res.location);
});

// ─── Fix 2: Discord email must be verified, and must not hijack other accounts ─

test("an unverified Discord email is refused before any account lookup", async () => {
  const { callback, calls } = setup({ discord: { verified: false } });
  const res = await callback();

  assert.equal(res.location, `${FRONT}/login?error=no_email`);
  assert.equal(calls.findUnique.length + calls.findFirst.length, 0);
  assert.equal(calls.update.length + calls.create.length, 0);
});

test("a missing verified flag is treated as unverified", async () => {
  const { callback, calls } = setup({ discord: { verified: undefined } });
  const res = await callback();

  assert.equal(res.location, `${FRONT}/login?error=no_email`);
  assert.equal(calls.update.length + calls.create.length, 0);
});

test("a truthy non-boolean verified value is not accepted", async () => {
  const { callback } = setup({ discord: { verified: "true" } });
  const res = await callback();
  assert.equal(res.location, `${FRONT}/login?error=no_email`);
});

test("logging in by email is refused when that account already has a different Discord ID", async () => {
  const { callback, calls } = setup({
    db: {
      findUnique: () => null, // this Discord ID is not linked to anyone yet
      findFirst: () => ({ id: "victim", email: "victim@example.com", discordUserId: "discord-OTHER" }),
    },
  });
  const res = await callback();

  assert.equal(res.location, `${FRONT}/login?error=account_mismatch`);
  assert.equal(calls.update.length + calls.create.length, 0);
});

test("a verified email still logs in to an account that has no Discord linked", async () => {
  const { callback, calls } = setup({
    db: {
      findUnique: () => null,
      findFirst: () => ({ id: "victim", email: "victim@example.com", discordUserId: null }),
    },
  });
  const res = await callback();

  assert.equal(calls.update.length, 1);
  assert.equal(calls.update[0].where.id, "victim");
  assert.ok(!/error=/.test(res.location ?? ""), res.location);
});

function FRONTEND_ERR(code) {
  return `${FRONT}/login?error=${code}`;
}
