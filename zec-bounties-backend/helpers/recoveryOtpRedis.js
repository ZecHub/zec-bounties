const { generateOtp, safeEqual } = require("./recoveryOtp");

const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 30 * 1000;
const LOCKOUT_MS = 15 * 60 * 1000;
const EXPIRED_GRACE_MS = 60 * 1000; // keep past expiry so "expired" differs from "none"

class RedisOtpStore {
  constructor(client, options = {}) {
    this.client = client;
    this.prefix = options.prefix ?? "rec:otp";
    this.ttlMs = options.ttlMs ?? OTP_TTL_MS;
    this.maxAttempts = options.maxAttempts ?? MAX_ATTEMPTS;
    this.resendCooldownMs = options.resendCooldownMs ?? RESEND_COOLDOWN_MS;
    this.lockoutMs = options.lockoutMs ?? LOCKOUT_MS;
  }

  k(kind, key) {
    return `${this.prefix}:${kind}:${key}`;
  }

  async lockedFor(key) {
    const ttl = await this.client.pTTL(this.k("lock", key));
    return ttl > 0 ? ttl : 0;
  }

  async lock(key) {
    await this.client.pSetEx(this.k("lock", key), this.lockoutMs, "1");
    await this.client.del([this.k("otp", key), this.k("fail", key)]);
  }

  // Window starts at the first wrong guess, so a resend never resets the count.
  async recordFailure(key) {
    const failKey = this.k("fail", key);
    const count = await this.client.incr(failKey);
    if (count === 1 || (await this.client.pTTL(failKey)) < 0) {
      await this.client.pExpire(failKey, this.lockoutMs);
    }
    return count;
  }

  async issue(key, now = Date.now()) {
    const lockedMs = await this.lockedFor(key);
    if (lockedMs > 0) return { error: "locked", retryAfterMs: lockedMs };

    const raw = await this.client.get(this.k("otp", key));
    if (raw) {
      const existing = JSON.parse(raw);
      if (now - existing.issuedAt < this.resendCooldownMs) {
        return {
          error: "cooldown",
          retryAfterMs: this.resendCooldownMs - (now - existing.issuedAt),
        };
      }
    }

    const otp = generateOtp();
    await this.client.pSetEx(
      this.k("otp", key),
      this.ttlMs + EXPIRED_GRACE_MS,
      JSON.stringify({ otp, issuedAt: now, expiresAt: now + this.ttlMs }),
    );
    return { otp };
  }

  async verify(key, candidate, now = Date.now()) {
    const lockedMs = await this.lockedFor(key);
    if (lockedMs > 0) return { status: "locked", retryAfterMs: lockedMs };

    const raw = await this.client.get(this.k("otp", key));
    if (!raw) return { status: "none" };
    const record = JSON.parse(raw);

    if (now > record.expiresAt) {
      await this.client.del(this.k("otp", key));
      return { status: "expired" };
    }

    if (
      !safeEqual(record.otp, typeof candidate === "string" ? candidate : "")
    ) {
      const failures = await this.recordFailure(key);
      if (failures >= this.maxAttempts) {
        await this.lock(key);
        return { status: "locked", retryAfterMs: this.lockoutMs };
      }
      return { status: "incorrect", attemptsLeft: this.maxAttempts - failures };
    }

    // DEL returns how many keys it removed, so only one of two simultaneous
    // correct submissions can win.
    const removed = await this.client.del(this.k("otp", key));
    if (removed !== 1) return { status: "none" };
    await this.client.del(this.k("fail", key));
    return { status: "ok" };
  }
}

module.exports = {
  RedisOtpStore,
  OTP_TTL_MS,
  MAX_ATTEMPTS,
  RESEND_COOLDOWN_MS,
  LOCKOUT_MS,
};
