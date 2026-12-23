// Refuse to run production with a secret or Redis setup that is obviously
// unsafe. Outside production the same problems are only warned about, so a
// local checkout still starts.
const WEAK_SECRETS = new Set([
  "secret",
  "changeme",
  "change-me",
  "password",
  "jwt_secret",
  "your-secret-key",
  "your_jwt_secret",
  "supersecret",
  "test",
  "dev",
]);

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

// Returns { fatal, warnings }. A weak signing secret lets anyone mint
// sessions, so it stops production. Redis setup depends on where it runs, so
// it is reported loudly but never stops the server.
function checkEnv(env = process.env) {
  const problems = [];
  const warnings = [];

  const secret = env.JWT_SECRET;
  if (!secret) {
    problems.push("JWT_SECRET is not set");
  } else if (secret.length < 32 || WEAK_SECRETS.has(secret.toLowerCase())) {
    problems.push(
      "JWT_SECRET is too short or a well-known value (use 32+ random characters)",
    );
  }

  const redis = env.REDIS_URL;
  if (!redis) {
    warnings.push(
      "REDIS_URL is not set, so redis://localhost:6379 (no password, no TLS) is used",
    );
  } else {
    let url;
    try {
      url = new URL(redis);
    } catch {
      warnings.push("REDIS_URL is not a valid URL");
    }
    if (url && !LOOPBACK.has(url.hostname)) {
      if (url.protocol !== "rediss:") {
        warnings.push("REDIS_URL points off this machine without TLS (use rediss://)");
      }
      if (!url.password) {
        warnings.push("REDIS_URL points off this machine without a password");
      }
    }
  }

  return { fatal: problems, warnings };
}

// Throws in production for fatal problems; everything else is a warning.
function assertEnv(env = process.env, log = console.warn) {
  const { fatal, warnings } = checkEnv(env);
  for (const w of warnings) log(`[config] ${w}`);
  if (!fatal.length) return;
  if (env.NODE_ENV === "production") {
    throw new Error(`Unsafe production configuration:\n- ${fatal.join("\n- ")}`);
  }
  for (const p of fatal) log(`[config] ${p}`);
}

module.exports = { checkEnv, assertEnv };
