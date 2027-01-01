const { rateLimit } = require("express-rate-limit");

const make = (windowMs, limit, extra = {}) =>
  rateLimit({
    windowMs,
    limit,
    ...extra,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many requests, please try again later." },
  });

module.exports = {
  globalLimiter: make(60 * 1000, 300), // every route, per IP
  authFlowLimiter: make(15 * 60 * 1000, 40), // /auth/github, /auth/discord (+callbacks)
  // /auth/recovery/*: one recovery attempt uses about 3 calls (code, passkey
  // challenge, verify). Passkey management has its own limiter below.
  otpLimiter: make(15 * 60 * 1000, 30, {
    skip: (req) => req.path.startsWith("/passkeys"),
  }),
  passkeyLimiter: make(15 * 60 * 1000, 60), // /auth/recovery/passkeys*
  heavyLimiter: make(60 * 1000, 20), // spawns zingo or creates wallet rows
  // Each rename clears five shared caches, so it is the costly call here.
  nicknameLimiter: make(60 * 60 * 1000, 10), // PATCH /auth/update-nickname
  applyLimiter: make(60 * 60 * 1000, 30), // POST /api/bounties/apply
  publicReadLimiter: make(60 * 1000, 60), // profile, overview and contributor-list reads
};
