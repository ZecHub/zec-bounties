const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const express = require("express");
const helmet = require("helmet");
const limiters = require("../middleware/rateLimits");

// Starts a throwaway app on an ephemeral port and returns a fetch helper.
async function serve(configure) {
  const app = express();
  configure(app);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    get: (route = "/") => fetch(base + route),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// Sends `count` requests one after another and returns their status codes.
async function hit(app, count, route) {
  const statuses = [];
  for (let i = 0; i < count; i++) statuses.push((await app.get(route)).status);
  return statuses;
}

// ─── Each limiter blocks at its configured limit ─────────────────────────────

for (const [name, limit] of [
  ["otpLimiter", 30],
  ["passkeyLimiter", 60],
  ["heavyLimiter", 20],
  ["publicReadLimiter", 60],
  ["authFlowLimiter", 40],
  ["applyLimiter", 30],
  ["globalLimiter", 300],
]) {
  test(`${name} allows ${limit} requests and blocks the next with a JSON 429`, async () => {
    const app = await serve((a) => {
      a.use(limiters[name]);
      a.get("/", (_req, res) => res.json({ ok: true }));
    });
    try {
      const allowed = await hit(app, limit, "/");
      assert.ok(allowed.every((s) => s === 200), `first ${limit} should pass`);

      const blocked = await app.get("/");
      assert.equal(blocked.status, 429);
      const body = await blocked.json();
      assert.match(body.error, /too many requests/i);
    } finally {
      await app.close();
    }
  });
}

test("otpLimiter does not count passkey management calls", async () => {
  // Fresh module: the shared limiters above keep their counters in memory.
  const modulePath = require.resolve("../middleware/rateLimits");
  delete require.cache[modulePath];
  const fresh = require("../middleware/rateLimits");
  const app = await serve((a) => {
    a.use("/auth/recovery", fresh.otpLimiter);
    a.get("/auth/recovery/passkeys", (_req, res) => res.json({ ok: true }));
    a.get("/auth/recovery/request-otp", (_req, res) => res.json({ ok: true }));
  });
  try {
    const list = await hit(app, 40, "/auth/recovery/passkeys");
    assert.ok(list.every((s) => s === 200), "passkey list never trips the OTP limit");
    const otp = await app.get("/auth/recovery/request-otp");
    assert.equal(otp.status, 200, "OTP route still has its full budget");
  } finally {
    await app.close();
  }
});

test("rate-limited responses advertise the limit to clients", async () => {
  const app = await serve((a) => {
    a.use(limiters.otpLimiter);
    a.get("/", (_req, res) => res.json({ ok: true }));
  });
  try {
    const res = await app.get("/");
    const headers = [...res.headers.keys()].join(",");
    assert.match(headers, /ratelimit/i);
    assert.ok(!headers.includes("x-ratelimit"), "legacy x-ratelimit headers are disabled");
  } finally {
    await app.close();
  }
});

// ─── Helmet headers ──────────────────────────────────────────────────────────

test("helmet adds the standard security headers and hides X-Powered-By", async () => {
  const app = await serve((a) => {
    a.use(helmet());
    a.get("/", (_req, res) => res.json({ ok: true }));
  });
  try {
    const res = await app.get("/");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.ok(res.headers.get("strict-transport-security"));
    assert.ok(res.headers.get("x-frame-options") || res.headers.get("content-security-policy"));
    assert.equal(res.headers.get("x-powered-by"), null);
  } finally {
    await app.close();
  }
});

// ─── server.js wiring (the limiters only help if they are mounted first) ─────

const source = fs.readFileSync(path.join(__dirname, "../server.js"), "utf8");
const position = (needle) => {
  const index = source.indexOf(needle);
  assert.notEqual(index, -1, `server.js should contain: ${needle}`);
  return index;
};

test("server.js applies helmet and the global limiter before any router", () => {
  const firstRouter = position('app.use("/auth", require("./routes/auth"))');
  assert.ok(position("app.use(helmet())") < firstRouter);
  assert.ok(position("app.use(globalLimiter)") < firstRouter);
});

test("server.js mounts each per-route limiter ahead of the router it protects", () => {
  const authRouter = position('app.use("/auth", require("./routes/auth"))');
  const bountiesRouter = position('app.use("/api/bounties", require("./routes/bounties"))');

  for (const mount of [
    'app.use(["/auth/github", "/auth/discord"], authFlowLimiter)',
    'app.use("/auth/recovery/passkeys", passkeyLimiter)',
    'app.use("/auth/recovery", otpLimiter)',
    'app.use(["/auth/verify-zaddress", "/auth/verify-uaddress"], heavyLimiter)',
    'app.use("/api/zcash/test-connection", heavyLimiter)',
  ]) {
    assert.ok(position(mount) < authRouter, mount);
  }
  assert.ok(position('app.use("/api/bounties/apply", applyLimiter)') < bountiesRouter);
});

test("server.js limits the wallet-creating and public read endpoints", () => {
  assert.match(source, /app\.post\(\s*\[\s*"\/api\/transactions\/accounts"\s*,\s*"\/api\/zcash\/params"\s*\]\s*,\s*heavyLimiter\s*\)/);
  assert.match(source, /app\.get\("\/api\/users\/:idOrNickname\/public",\s*publicReadLimiter\)/);
  assert.match(source, /app\.get\("\/api\/teams\/:teamId\/overview",\s*publicReadLimiter\)/);
});

test("server.js only trusts proxy hops when TRUST_PROXY_HOPS is configured", () => {
  assert.match(source, /TRUST_PROXY_HOPS/);
  assert.doesNotMatch(source, /app\.set\(\s*["']trust proxy["']\s*,\s*true\s*\)/);
});
