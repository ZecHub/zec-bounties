const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const jwt = require("jsonwebtoken");

const SECRET = "s".repeat(40);

function load(userRow) {
  const prisma = { user: { findUnique: async () => userRow && { ...userRow } } };
  const deps = { jsonwebtoken: jwt, "../prisma/client": prisma };
  const filename = path.join(__dirname, "../middleware/auth.js");
  const mod = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    { module: mod, exports: mod.exports, require: (n) => deps[n], process: { env: { JWT_SECRET: SECRET } }, console, Object },
    { filename },
  );
  return mod.exports;
}

async function run(auth, token) {
  const req = { headers: { authorization: `Bearer ${token}` } };
  const res = { code: 200, status(c) { this.code = c; return this; }, send() { return this; }, json() { return this; } };
  let passed = false;
  await auth.authenticate(req, res, () => (passed = true));
  return { passed, code: res.code, user: req.user };
}

const row = (tokenVersion) => ({ id: "u1", role: "HUNTER", name: "n", tokenVersion });

test("a token carries the user's token version", () => {
  const { signSessionToken } = load(row(2));
  assert.equal(jwt.verify(signSessionToken({ id: "u1", role: "HUNTER", tokenVersion: 2 }), SECRET).tv, 2);
  assert.equal(jwt.verify(signSessionToken({ id: "u1", role: "HUNTER" }), SECRET).tv, 0);
});

test("a token whose version still matches is accepted, and tokenVersion is not exposed", async () => {
  const auth = load(row(2));
  const token = jwt.sign({ id: "u1", tv: 2 }, SECRET);
  const r = await run(auth, token);
  assert.equal(r.passed, true);
  assert.equal("tokenVersion" in r.user, false);
});

test("logging out everywhere ends older tokens", async () => {
  const auth = load(row(3)); // bumped from 2
  const r = await run(auth, jwt.sign({ id: "u1", tv: 2 }, SECRET));
  assert.equal(r.passed, false);
  assert.equal(r.code, 401);
});

test("a token from before versions existed still works until the first bump", async () => {
  assert.equal((await run(load(row(0)), jwt.sign({ id: "u1" }, SECRET))).passed, true);
  assert.equal((await run(load(row(1)), jwt.sign({ id: "u1" }, SECRET))).passed, false);
});
