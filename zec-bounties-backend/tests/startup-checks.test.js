const test = require("node:test");
const assert = require("node:assert/strict");
const { checkEnv, assertEnv } = require("../config/startupChecks");

const GOOD = {
  JWT_SECRET: "x".repeat(40),
  REDIS_URL: "rediss://:pw@redis.internal:6380",
};

test("a strong secret and a protected Redis pass", () => {
  assert.deepEqual(checkEnv(GOOD), { fatal: [], warnings: [] });
  assert.deepEqual(
    checkEnv({ ...GOOD, REDIS_URL: "redis://localhost:6379" }),
    { fatal: [], warnings: [] },
  );
});

test("missing, short and well-known secrets are flagged", () => {
  assert.match(checkEnv({ ...GOOD, JWT_SECRET: "" }).fatal.join(), /not set/);
  assert.match(checkEnv({ ...GOOD, JWT_SECRET: "short" }).fatal.join(), /too short/);
  assert.match(checkEnv({ ...GOOD, JWT_SECRET: "changeme" }).fatal.join(), /too short/);
});

test("an off-machine Redis without TLS or password is flagged", () => {
  const out = checkEnv({ ...GOOD, REDIS_URL: "redis://cache.example.com:6379" }).warnings.join();
  assert.match(out, /TLS/);
  assert.match(out, /password/);
});

test("production refuses to start on a problem; development only warns", () => {
  assert.throws(() => assertEnv({ NODE_ENV: "production", JWT_SECRET: "x" }), /Unsafe production/);
  const seen = [];
  assertEnv({ JWT_SECRET: "x" }, (m) => seen.push(m));
  assert.ok(seen.length >= 1);
});

test("a Redis problem never stops production", () => {
  assert.doesNotThrow(() =>
    assertEnv({ NODE_ENV: "production", JWT_SECRET: "x".repeat(40) }, () => {}),
  );
});
