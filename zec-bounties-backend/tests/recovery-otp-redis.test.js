const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { fakeRedis } = require("./helpers/fakeRedis");
const { RedisOtpStore } = require("../helpers/recoveryOtpRedis");
const {
  takeDailySlot,
  releaseDailySlot,
  DAY_MS,
} = require("../helpers/recoveryGuard");

const store = (redis, opts) => new RedisOtpStore(redis, opts);

describe("RedisOtpStore.issue", () => {
  it("issues a six digit code and enforces the resend cooldown", async () => {
    const redis = fakeRedis();
    const s = store(redis);
    const first = await s.issue("u1", redis.t);
    assert.match(first.otp, /^[0-9]{6}$/);

    const again = await s.issue("u1", redis.t);
    assert.equal(again.error, "cooldown");
    assert.ok(again.retryAfterMs > 0);

    redis.advance(31_000);
    const later = await s.issue("u1", redis.t);
    assert.match(later.otp, /^[0-9]{6}$/);
  });

  it("keeps different users apart", async () => {
    const redis = fakeRedis();
    const s = store(redis);
    await s.issue("u1", redis.t);
    assert.ok((await s.issue("u2", redis.t)).otp);
  });
});

describe("RedisOtpStore.verify", () => {
  it("accepts the right code once and only once", async () => {
    const redis = fakeRedis();
    const s = store(redis);
    const { otp } = await s.issue("u1", redis.t);
    assert.equal((await s.verify("u1", otp, redis.t)).status, "ok");
    assert.equal((await s.verify("u1", otp, redis.t)).status, "none");
  });

  it("lets only one of two concurrent correct submissions win", async () => {
    const redis = fakeRedis();
    const s = store(redis);
    const { otp } = await s.issue("u1", redis.t);
    const results = await Promise.all([
      s.verify("u1", otp, redis.t),
      s.verify("u1", otp, redis.t),
    ]);
    assert.equal(results.filter((r) => r.status === "ok").length, 1);
  });

  it("reports none, expired and incorrect distinctly", async () => {
    const redis = fakeRedis();
    const s = store(redis);
    assert.equal((await s.verify("u1", "000000", redis.t)).status, "none");

    const { otp } = await s.issue("u1", redis.t);
    const wrong = otp === "000000" ? "000001" : "000000";
    const bad = await s.verify("u1", wrong, redis.t);
    assert.equal(bad.status, "incorrect");
    assert.equal(bad.attemptsLeft, 4);

    redis.advance(5 * 60 * 1000 + 1);
    assert.equal((await s.verify("u1", otp, redis.t)).status, "expired");
  });

  it("locks after five wrong guesses and refuses even the right code", async () => {
    const redis = fakeRedis();
    const s = store(redis);
    const { otp } = await s.issue("u1", redis.t);
    const wrong = otp === "000000" ? "000001" : "000000";
    let last;
    for (let i = 0; i < 5; i++) last = await s.verify("u1", wrong, redis.t);
    assert.equal(last.status, "locked");

    assert.equal((await s.verify("u1", otp, redis.t)).status, "locked");
    assert.equal((await s.issue("u1", redis.t)).error, "locked");

    redis.advance(15 * 60 * 1000 + 1);
    assert.ok((await s.issue("u1", redis.t)).otp);
  });

  it("counts wrong guesses across new codes (a resend does not reset them)", async () => {
    const redis = fakeRedis();
    const s = store(redis, { resendCooldownMs: 0 });
    let otp = (await s.issue("u1", redis.t)).otp;
    let wrong = otp === "000000" ? "000001" : "000000";
    for (let i = 0; i < 4; i++) await s.verify("u1", wrong, redis.t);
    otp = (await s.issue("u1", redis.t)).otp;
    wrong = otp === "000000" ? "000001" : "000000";
    assert.equal((await s.verify("u1", wrong, redis.t)).status, "locked");
  });

  it("shares state between two store instances on one Redis", async () => {
    const redis = fakeRedis();
    const a = store(redis);
    const b = store(redis);
    const { otp } = await a.issue("u1", redis.t);
    // A code requested on instance A verifies on instance B.
    assert.equal((await b.verify("u1", otp, redis.t)).status, "ok");

    // Wrong guesses made on different instances add up to one lockout.
    const { otp: next } = await a.issue("u2", redis.t);
    const wrong = next === "000000" ? "000001" : "000000";
    for (let i = 0; i < 2; i++) await a.verify("u2", wrong, redis.t);
    for (let i = 0; i < 3; i++) await b.verify("u2", wrong, redis.t);
    assert.equal((await a.verify("u2", next, redis.t)).status, "locked");
  });

  it("throws when Redis is down so callers can fail closed", async () => {
    const redis = fakeRedis();
    const s = store(redis);
    redis.down = true;
    await assert.rejects(() => s.issue("u1", redis.t));
    await assert.rejects(() => s.verify("u1", "123456", redis.t));
  });
});

describe("daily recovery cap", () => {
  it("allows the limit and then refuses until the window passes", async () => {
    const redis = fakeRedis();
    for (let i = 1; i <= 3; i++) {
      assert.deepEqual(
        (await takeDailySlot(redis, "u1", 3)).ok,
        true,
        `attempt ${i}`,
      );
    }
    const blocked = await takeDailySlot(redis, "u1", 3);
    assert.equal(blocked.ok, false);
    assert.ok(blocked.retryAfterMs > 0 && blocked.retryAfterMs <= DAY_MS);

    redis.advance(DAY_MS + 1);
    assert.equal((await takeDailySlot(redis, "u1", 3)).ok, true);
  });

  it("counts each account separately", async () => {
    const redis = fakeRedis();
    await takeDailySlot(redis, "u1", 1);
    assert.equal((await takeDailySlot(redis, "u1", 1)).ok, false);
    assert.equal((await takeDailySlot(redis, "u2", 1)).ok, true);
  });

  it("gives a slot back with releaseDailySlot", async () => {
    const redis = fakeRedis();
    await takeDailySlot(redis, "u1", 1);
    await releaseDailySlot(redis, "u1");
    assert.equal((await takeDailySlot(redis, "u1", 1)).ok, true);
  });
});
