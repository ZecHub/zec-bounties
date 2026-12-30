const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Anything a test does not care about resolves to a do-nothing stub.
const anything = new Proxy(function () {}, {
  get: (_, key) => (key === "then" ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});

const ZADDR = "zs1" + "q".repeat(75);
const ZADDR2 = "zs1" + "p".repeat(75);

function load({ user = {}, updateError } = {}) {
  const routes = {};
  const mails = [];
  const wipes = [];
  const row = { id: "u1", email: "me@example.com", z_address: ZADDR, nickname: "hunter1", ...user };
  const prisma = {
    user: {
      findUnique: async ({ where }) => {
        if (where.nickname) return where.nickname === row.nickname ? { ...row } : null;
        return { ...row };
      },
      update: async ({ data }) => {
        if (updateError) throw updateError;
        return { ...row, ...data };
      },
    },
  };
  const dependencies = {
    express: {
      Router: () =>
        new Proxy({}, { get: (_, m) => (url, ...h) => { routes[`${m} ${url}`] = h; } }),
    },
    "../prisma/client": prisma,
    "../helpers/db-query.js": { verifyZaddress: async () => true, verifyUaddress: async () => true },
    "../utils/sendMail": async (m) => { mails.push(m); },
    "../utils/cache": {
      delCache: async () => {},
      invalidateUserDirectory: async () => wipes.push("directory"),
      deleteCacheByPattern: async (p) => wipes.push(p),
    },
  };
  const filename = path.join(__dirname, "../routes/auth.js");
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module: { exports: {} },
      exports: {},
      require: (n) => (Object.hasOwn(dependencies, n) ? dependencies[n] : anything),
      console: { log() {}, error() {} },
      process: { env: { FRONTEND_URL: "https://app.test" } },
    },
    { filename },
  );
  return {
    mails,
    wipes,
    async call(route, body) {
      const res = {
        statusCode: 200,
        status(c) { this.statusCode = c; return this; },
        json(b) { this.body = b; return this; },
      };
      await routes[route].at(-1)({ body, user: { id: "u1" }, params: {} }, res);
      await new Promise((r) => setImmediate(r));
      return res;
    },
  };
}

test("changing the payout address emails the account owner", async () => {
  const app = load();
  const res = await app.call("patch /update-zaddress", { z_address: ZADDR2 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(app.mails.length, 1);
  assert.equal(app.mails[0].to, "me@example.com");
  assert.match(app.mails[0].subject, /payout address was changed/i);
  // Only a shortened form of each address goes in the mail.
  assert.ok(!app.mails[0].text.includes(ZADDR2));
});

test("saving the same payout address again sends nothing", async () => {
  const app = load();
  await app.call("patch /update-zaddress", { z_address: ZADDR });
  assert.equal(app.mails.length, 0);
});

test("a nickname the user already has does not wipe the shared caches", async () => {
  const app = load();
  const res = await app.call("patch /update-nickname", { nickname: "hunter1" });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(app.wipes, []);
});

test("a new nickname still clears the caches that carry it", async () => {
  const app = load();
  const res = await app.call("patch /update-nickname", { nickname: "fresh" });
  assert.equal(res.statusCode, 200);
  assert.ok(app.wipes.includes("bounties:*") && app.wipes.includes("submissions:*"));
});

test("losing a nickname race answers 409, not 500", async () => {
  const app = load({ updateError: Object.assign(new Error("dup"), { code: "P2002" }) });
  const res = await app.call("patch /update-nickname", { nickname: "fresh" });
  assert.equal(res.statusCode, 409);
});
