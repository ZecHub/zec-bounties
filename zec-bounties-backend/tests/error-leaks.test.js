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

function zcashRoute(route, dbError) {
  const routes = {};
  const db = {
    zcashParams: { findMany: async () => { throw dbError; } },
  };
  const deps = {
    express: {
      Router: () =>
        new Proxy({}, { get: (_, m) => (url, ...h) => { routes[`${m} ${url}`] = h; } }),
    },
    "../prisma/client": db,
  };
  const filename = path.join(__dirname, "../routes/zcash.js");
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module: { exports: {} },
      exports: {},
      require: (n) => (Object.hasOwn(deps, n) ? deps[n] : anything),
      console: { log() {}, error() {} },
      process: { env: {} },
    },
    { filename },
  );
  return async () => {
    const res = {
      statusCode: 200,
      status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; return this; },
    };
    await routes[route].at(-1)({ user: { id: "u1" }, params: {}, body: {} }, res);
    return res;
  };
}

test("an unexpected failure does not hand its message to the client", async () => {
  const res = await zcashRoute(
    "get /params",
    new Error("connect ECONNREFUSED 10.0.3.7:5432 user=admin"),
  )();
  assert.equal(res.statusCode, 500);
  assert.ok(!JSON.stringify(res.body).includes("10.0.3.7"));
});

test("a deliberate error that carries a status keeps its message", async () => {
  const res = await zcashRoute(
    "get /params",
    Object.assign(new Error("Wallet service is at capacity, try again shortly"), { status: 503 }),
  )();
  assert.match(res.body.error, /at capacity/);
});

test("no route answers a 500 with a raw error message", () => {
  const dir = path.join(__dirname, "../routes");
  const offenders = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".js"))) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of src.matchAll(/status\(500\)[\s\S]{0,320}?\}\);/g)) {
      if (/(?:error|details): \w+\.message\b(?! :)/.test(m[0]) && !/\.status \?/.test(m[0])) {
        offenders.push(`${f}: ${m[0].split("\n")[0].trim()}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});
