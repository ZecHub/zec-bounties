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

const ZADDR = "zs1" + "q".repeat(75);
const ZNEW = "zs1" + "p".repeat(75);
const UANEW = "u1" + "a".repeat(40);

// A stand-in for utils/walletRecoveryKeys: same context shape, and the gate
// refuses when the account is "enrolled" and no step-up came with the request.
function load({ enrolled = false } = {}) {
  const routes = {};
  const updates = [];
  const mails = [];
  const seen = [];
  const issued = [];
  const row = { id: "u1", email: "me@example.com", z_address: ZADDR, UA_address: null };
  const walletKeys = {
    contexts: { address: (field, address) => `address:${field}:${address}` },
    async requireStepUpIfEnrolled(_p, _u, context, stepUp) {
      seen.push({ context, stepUp });
      if (!enrolled) return false;
      if (!stepUp) {
        throw Object.assign(new Error("Confirm with your passkey"), {
          status: 403,
          code: "STEP_UP_REQUIRED",
        });
      }
      return true;
    },
    async issueChallenge(_p, _u, context) {
      issued.push(context);
      return { challengeId: "c1" };
    },
  };
  const prisma = {
    user: {
      findUnique: async () => ({ ...row }),
      update: async ({ data }) => {
        updates.push(data);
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
    "../utils/walletRecoveryKeys": walletKeys,
    "../utils/sendMail": async (m) => { mails.push(m); },
    "../utils/cache": {
      delCache: async () => {},
      invalidateUserDirectory: async () => {},
      deleteCacheByPattern: async () => {},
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
    updates, mails, seen, issued,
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

test("an enrolled user cannot change the shielded address without a passkey", async () => {
  const app = load({ enrolled: true });
  const res = await app.call("patch /update-zaddress", { z_address: ZNEW });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, "STEP_UP_REQUIRED");
  assert.deepEqual(app.updates, []);
  assert.equal(app.mails.length, 0);
});

test("an enrolled user cannot change the unified address without a passkey", async () => {
  const app = load({ enrolled: true });
  const res = await app.call("patch /update-ua-address", { UA_address: UANEW });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, "STEP_UP_REQUIRED");
  assert.deepEqual(app.updates, []);
});

test("with a signature the change goes through, bound to that exact address", async () => {
  const app = load({ enrolled: true });
  const stepUp = { challengeId: "c1", assertion: { id: "cred" } };
  const z = await app.call("patch /update-zaddress", { z_address: ZNEW, stepUp });
  assert.equal(z.statusCode, 200, JSON.stringify(z.body));
  const ua = await app.call("patch /update-ua-address", { UA_address: UANEW, stepUp });
  assert.equal(ua.statusCode, 200, JSON.stringify(ua.body));
  assert.deepEqual(app.seen.map((s) => s.context), [
    `address:z_address:${ZNEW}`,
    `address:UA_address:${UANEW}`,
  ]);
  assert.equal(app.updates.length, 2);
});

test("a user with no passkey is unchanged: it still works and still sends the alert", async () => {
  const app = load({ enrolled: false });
  const res = await app.call("patch /update-zaddress", { z_address: ZNEW });
  assert.equal(res.statusCode, 200);
  assert.equal(app.mails.length, 1);
});

test("a malformed address is refused before any passkey is asked for", async () => {
  const app = load({ enrolled: true });
  const res = await app.call("patch /update-zaddress", { z_address: "bad address!" });
  assert.equal(res.statusCode, 400);
  assert.deepEqual(app.seen, []);
});

test("the challenge route signs for a validated address only", async () => {
  const app = load();
  const ok = await app.call("post /recovery/passkey/challenge", {
    purpose: "address", field: "z_address", address: ZNEW,
  });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.deepEqual(app.issued, [`address:z_address:${ZNEW}`]);

  for (const body of [
    { purpose: "address", field: "role", address: ZNEW },
    { purpose: "address", field: "z_address", address: "x y" },
    { purpose: "address", field: "UA_address", address: ZNEW },
    { purpose: "address", field: "z_address" },
  ]) {
    const res = await app.call("post /recovery/passkey/challenge", body);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }
  assert.equal(app.issued.length, 1);
});
