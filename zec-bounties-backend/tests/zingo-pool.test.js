const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const path = require("node:path");
const Module = require("node:module");

const FILE = path.resolve(__dirname, "../utils/zingo/getZingo.js");
const made = [];

function freshPool() {
  made.length = 0;
  delete require.cache[FILE];
  class Fake {
    constructor(params) {
      this.params = params;
      this.pending = 0;
      this.lastUsed = Date.now();
      this.exited = false;
      this.quits = 0;
      this.destroyed = 0;
      this.proc = Object.assign(new EventEmitter(), { killed: false });
      made.push(this);
    }
    async quit() { this.quits += 1; }
    async sync() { return this.state; }
    syncState(status) { return status || "done"; }
    destroy() { this.destroyed += 1; this.proc.killed = true; }
  }
  const origLoad = Module._load;
  Module._load = function (req, ...rest) {
    if (req === "./ZingoProcess") return Fake;
    return origLoad.call(this, req, ...rest);
  };
  try { return require(FILE); } finally { Module._load = origLoad; }
}

const wallet = (n) => ({ chain: "main", serverUrl: "s", dataDir: `/d/${n}` });

beforeEach(() => {
  delete process.env.ZINGO_MAX_WARM;
  delete process.env.ZINGO_IDLE_MS;
});

test("pool never grows past ZINGO_MAX_WARM and evicts the least recently used", () => {
  process.env.ZINGO_MAX_WARM = "3";
  const z = freshPool();
  const a = z.getZingo(wallet(1));
  a.lastUsed = 1;
  const b = z.getZingo(wallet(2));
  b.lastUsed = 2;
  const c = z.getZingo(wallet(3));
  c.lastUsed = 3;
  z.getZingo(wallet(4));
  assert.equal(z.poolSize(), 3);
  assert.equal(z.getZingo(wallet(2)), b, "newer wallets stay warm");
  assert.equal(a.destroyed, 0);
  return new Promise((r) => setImmediate(r)).then(() => {
    assert.equal(a.quits, 1, "evicted process is asked to quit first");
    assert.equal(a.destroyed, 1);
  });
});

test("a busy process is never evicted; at capacity with all busy it refuses", () => {
  process.env.ZINGO_MAX_WARM = "2";
  const z = freshPool();
  z.getZingo(wallet(1)).pending = 1;
  z.getZingo(wallet(2)).pending = 1;
  assert.throws(() => z.getZingo(wallet(3)), (e) => e.status === 503);
  assert.equal(z.poolSize(), 2);
  assert.equal(made.filter((m) => m.destroyed).length, 0);
});

test("evictIdle drops only idle processes older than ZINGO_IDLE_MS", async () => {
  process.env.ZINGO_IDLE_MS = "1000";
  const z = freshPool();
  const old = z.getZingo(wallet(1));
  const busy = z.getZingo(wallet(2));
  const fresh = z.getZingo(wallet(3));
  old.lastUsed = 0;
  busy.lastUsed = 0;
  busy.pending = 1;
  fresh.lastUsed = 9_500;
  z.evictIdle(10_000);
  await new Promise((r) => setImmediate(r));
  assert.equal(z.poolSize(), 2);
  assert.equal(old.destroyed, 1);
  assert.equal(busy.destroyed, 0);
  assert.equal(fresh.destroyed, 0);
});

test("evictIdle keeps a wallet that is still syncing, drops a stalled one", async () => {
  process.env.ZINGO_IDLE_MS = "1000";
  const z = freshPool();
  const syncing = z.getZingo(wallet(1));
  const stalled = z.getZingo(wallet(2));
  syncing.state = "syncing";
  stalled.state = "stalled";
  syncing.lastUsed = stalled.lastUsed = 0;
  await z.evictIdle(10_000);
  await new Promise((r) => setImmediate(r));
  assert.equal(syncing.destroyed, 0);
  assert.equal(stalled.destroyed, 1);
});

test("a send still replaces its own wallet's process without growing the pool", () => {
  process.env.ZINGO_MAX_WARM = "2";
  const z = freshPool();
  z.getZingo(wallet(1));
  z.getZingo(wallet(2));
  z.getZingo(wallet(1), { forSend: true });
  assert.equal(z.poolSize(), 2);
});

test("ZingoProcess clears output after each command and tracks busy state", async () => {
  const cp = require("node:child_process");
  const fs = require("node:fs");
  const realSpawn = cp.spawn;
  const realExists = fs.existsSync;
  cp.spawn = () => ({
    stdout: new EventEmitter(), stderr: new EventEmitter(),
    stdin: { write() {}, on() {} }, on() {}, kill() {}, killed: false,
  });
  fs.existsSync = () => true;
  process.env.ZINGO_CLI = "/fake";
  const zpFile = path.resolve(__dirname, "../utils/zingo/ZingoProcess.js");
  delete require.cache[zpFile];
  const ZingoProcess = require(zpFile);
  const p = new ZingoProcess({});
  cp.spawn = realSpawn; fs.existsSync = realExists;

  p.buffer = "SEED WORDS OLD OUTPUT";
  let during;
  const done = p.exclusive(async () => { during = [p.pending, p.buffer]; return 1; }, "t");
  assert.equal(p.pending, 1);
  await done;
  await p.queue;
  assert.deepEqual(during, [1, ""], "old output dropped before the command runs");
  assert.equal(p.pending, 0);
  assert.equal(p.buffer, "");
  await p.exclusive(async () => { throw new Error("x"); }, "t").catch(() => {});
  await p.queue;
  assert.equal(p.pending, 0, "failed commands release busy state too");
});
