const rateLimit = require("express-rate-limit");

const make = (windowMs, limit) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many requests, please try again later." },
  });

module.exports = {
  globalLimiter: make(60 * 1000, 300), // every route, per IP
  authFlowLimiter: make(15 * 60 * 1000, 40), // /auth/github, /auth/discord (+callbacks)
  otpLimiter: make(15 * 60 * 1000, 10), // /auth/recovery/*
  heavyLimiter: make(60 * 1000, 20), // spawns zingo or creates wallet rows
  applyLimiter: make(60 * 60 * 1000, 30), // POST /api/bounties/apply
  publicReadLimiter: make(60 * 1000, 60), // unauthenticated profile and overview reads
};
