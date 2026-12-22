// In-memory stand-in for the few node-redis commands the recovery code uses,
// with a clock the test controls. Several stores can share one client, which is
// how a test models "two server instances talking to the same Redis".
function fakeRedis() {
  const data = new Map(); // key -> { value, expiresAt|null }
  const redis = {
    t: 1_000_000,
    down: false,
    advance(ms) {
      redis.t += ms;
    },
    _live(key) {
      const e = data.get(key);
      if (!e) return undefined;
      if (e.expiresAt !== null && redis.t >= e.expiresAt) {
        data.delete(key);
        return undefined;
      }
      return e;
    },
    _check() {
      if (redis.down) throw new Error("redis unavailable");
    },
    async get(key) {
      redis._check();
      return redis._live(key)?.value ?? null;
    },
    async pSetEx(key, ms, value) {
      redis._check();
      data.set(key, { value: String(value), expiresAt: redis.t + ms });
      return "OK";
    },
    async del(keys) {
      redis._check();
      let n = 0;
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        if (redis._live(k)) {
          data.delete(k);
          n += 1;
        }
      }
      return n;
    },
    async incr(key) {
      redis._check();
      const e = redis._live(key);
      const next = Number(e?.value ?? 0) + 1;
      data.set(key, { value: String(next), expiresAt: e?.expiresAt ?? null });
      return next;
    },
    async decr(key) {
      redis._check();
      const e = redis._live(key);
      const next = Number(e?.value ?? 0) - 1;
      data.set(key, { value: String(next), expiresAt: e?.expiresAt ?? null });
      return next;
    },
    async pExpire(key, ms) {
      redis._check();
      const e = redis._live(key);
      if (!e) return 0;
      e.expiresAt = redis.t + ms;
      return 1;
    },
    async pTTL(key) {
      redis._check();
      const e = redis._live(key);
      if (!e) return -2;
      if (e.expiresAt === null) return -1;
      return e.expiresAt - redis.t;
    },
  };
  return redis;
}

module.exports = { fakeRedis };
