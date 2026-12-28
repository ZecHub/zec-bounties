// Runs the real ZingoProcess against a fake zingo-cli whose sync has died:
// status stays at 0% until `sync run` is sent.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zingo-sync-"));
const cli = path.join(dir, "zingo-cli");
fs.writeFileSync(
  cli,
  `#!/usr/bin/env node
let running = false;
let scanned = 0;
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  if (line === "sync run") { running = true; return console.log("Launching sync task..."); }
  if (line !== "sync status") return;
  if (running) scanned = Math.min(100, scanned + 50);
  console.log(JSON.stringify({
    sync_start_height: running ? 1 : 0,
    total_blocks_scanned: scanned,
    percentage_total_blocks_scanned: scanned,
    percentage_total_outputs_scanned: scanned,
  }, null, 2));
});
`,
  { mode: 0o755 },
);
process.env.ZINGO_CLI = cli;

const { getZingo, invalidateZingo } = require("../utils/zingo/getZingo");
const executeZingoCliSync = require("../utils/zingo/zingoLibSync");
const params = { chain: "mainnet", serverUrl: "https://x:443", dataDir: dir };

after(() => {
  invalidateZingo(params);
  fs.rmSync(dir, { recursive: true, force: true });
});

const pct = async () =>
  (await executeZingoCliSync("sync status", params))
    .percentage_total_blocks_scanned;

test("a sync that stopped at 0% is restarted once it has stalled", async () => {
  const zingo = getZingo(params);
  assert.equal(await pct(), 0);
  assert.equal(await pct(), 0, "not restarted before the stall window");

  zingo.progressAt -= 3 * 60 * 1000;
  assert.equal(await pct(), 0, "this check notices the stall");
  assert.equal(await pct(), 50);
  assert.equal(await pct(), 100);
  assert.equal(
    zingo.syncState(await executeZingoCliSync("sync status", params)),
    "done",
  );
});
