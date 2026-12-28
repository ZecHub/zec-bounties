const ZingoProcess = require("./ZingoProcess");

/**
 * Generate a stable key for a zingo process
 */
function zingoKey({ chain, serverUrl, dataDir }) {
  return `${chain}::${serverUrl}::${dataDir}`;
}

/**
 * Zingo process pool
 * One warm process per unique (chain, serverUrl, dataDir)
 */
const pool = new Map();

// How many warm processes may exist, and how long an unused one may stay.
// Everything past the cap cold-starts on demand, so memory is bounded by
// MAX_WARM instead of by how many wallets have ever been read.
const envInt = (name, fallback) => {
  const n = Number.parseInt(process.env[name], 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const maxWarm = () => envInt("ZINGO_MAX_WARM", 50);
const idleMs = () => envInt("ZINGO_IDLE_MS", 5 * 60 * 1000);

// Take a process out of the pool, then ask it to quit so the wallet saves.
// If it will not quit quickly, kill it.
function retire(key, zingo) {
  if (pool.get(key) === zingo) pool.delete(key);
  if (zingo.exited || zingo.proc.killed) return;
  Promise.resolve()
    .then(() => zingo.quit("quit", 5000))
    .catch(() => {})
    .finally(() => zingo.destroy());
}

// Drop processes nobody has used for ZINGO_IDLE_MS. Never touches one that
// still has a command queued or running, or whose wallet is still syncing:
// the sync runs inside the process, so retiring it would stop the sync.
async function evictIdle(now = Date.now()) {
  const idle = [...pool].filter(
    ([, zingo]) => zingo.pending === 0 && now - zingo.lastUsed > idleMs(),
  );

  await Promise.all(
    idle.map(async ([key, zingo]) => {
      const status = await zingo.sync("sync status", 30000).catch(() => null);
      if (zingo.syncState(status) === "syncing") return;
      // Someone may have started using it while we asked.
      if (zingo.pending === 0) retire(key, zingo);
    }),
  );
}

// Make room for one more process: drop the least recently used idle one.
// If every warm process is busy, refuse rather than grow without limit.
function makeRoom() {
  while (pool.size >= maxWarm()) {
    let oldestKey = null;
    let oldest = null;
    for (const [key, zingo] of pool) {
      if (zingo.pending > 0) continue;
      if (!oldest || zingo.lastUsed < oldest.lastUsed) {
        oldestKey = key;
        oldest = zingo;
      }
    }
    if (!oldest) {
      const err = new Error("Wallet service is at capacity, try again shortly");
      err.status = 503;
      throw err;
    }
    retire(oldestKey, oldest);
  }
}

const sweeper = setInterval(() => evictIdle(), 60 * 1000);
sweeper.unref();

// Per-key lock so only one forSend can be active for a given wallet.
// A second payout waits for the first to finish instead of destroying
// the process the first is still using.
const sendLocks = new Map();

function withSendLock(key, fn) {
  const prev = sendLocks.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  // Keep the chain alive even if fn rejects, so later callers are not stuck.
  sendLocks.set(
    key,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

// `forSend`: a send needs an output window nobody else can write into.
// Always hand it a fresh process. A prior read may have timed out and
// left output pending (ZingoProcess#tainted), or may still be printing;
// either way a send must not share that window. Reads keep reusing the
// warm process; the worst they see is a garbled display.
function getZingo(params = {}, { forSend = false } = {}) {
  const normalized = {
    chain: params.chain || "testnet",
    serverUrl: params.serverUrl || "https://testnet.zec.rocks:443",
    dataDir: params.dataDir || "./backup/trash",
  };

  const key = zingoKey(normalized);

  // Reuse only for reads, and only if the process is still alive.
  // Sends always get a new process.
  const existing = pool.get(key);
  const dead = existing && (existing.exited || existing.proc.killed);
  if (existing && !dead && !forSend) {
    return existing;
  }
  if (existing) {
    existing.destroy();
    pool.delete(key);
  }

  // Spawn new warm process (after making room under the cap)
  makeRoom();
  const zingo = new ZingoProcess(normalized);

  pool.set(key, zingo);

  // Auto-cleanup if process exits — but not if it was already replaced.
  zingo.proc.on("exit", () => {
    if (pool.get(key) === zingo) pool.delete(key);
  });

  return zingo;
}

function invalidateZingo(params) {
  const key = zingoKey(params);
  const proc = pool.get(key);

  if (proc) {
    proc.destroy();
    pool.delete(key);
  }
}

module.exports = {
  getZingo,
  evictIdle,
  poolSize: () => pool.size,
  invalidateZingo,
  withSendLock,
  zingoKey,
};
