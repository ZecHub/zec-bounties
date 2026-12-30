// Runs the real ZingoProcess against a fake zingo-cli that prints the v9
// transactions format in pieces, as a pipe delivers a long list.
const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zingo-tx-"));
const cli = path.join(dir, "zingo-cli");
fs.writeFileSync(
  cli,
  `#!/usr/bin/env node
const mode = require("path").basename(process.argv[process.argv.indexOf("--data-dir") + 1]);
const tx = (i) => \`
{
    txid: \${String(i).padStart(64, "0")}
    datetime: 2026-12-29 10:00:00 UTC
    status: confirmed
    blockheight: \${3700000 + i}
    kind: received
    value: \${i}
    fee: not available
    orchard notes: 
        {
            value: \${i}
            spend status: unspent
            memo: "kind": "x" } 🎉
        }
    transparent outputs: 
    op return data: None
}\`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function reply(line) {
  if (line === "wallet_kind") return console.log(JSON.stringify({ kind: "Loaded from mnemonic (seed or phrase)", orchard: true }, null, 4));
  if (line !== "transactions") return;
  if (mode === "empty") return console.log("");
  if (mode === "broken") return console.error("Error: wallet unavailable");
  console.error("Launching save task...");
  const out = Buffer.from(Array.from({ length: 60 }, (_, i) => tx(i + 1)).join("") + "\\n");
  for (let at = 0; at < out.length; at += 1001) {
    process.stdout.write(out.subarray(at, at + 1001));
    await sleep(2);
  }
}
let queue = Promise.resolve();
require("readline").createInterface({ input: process.stdin }).on("line", (l) => { queue = queue.then(() => reply(l)); });
`,
  { mode: 0o755 },
);
process.env.ZINGO_CLI = cli;

const { invalidateZingo } = require("../utils/zingo/getZingo");
const executeZingoCliTransactions = require("../utils/zingo/zingoLibTransactions");

const wallet = (mode) => ({
  chain: "mainnet",
  serverUrl: "https://x:443",
  dataDir: path.join(dir, mode),
});
afterEach(() => ["full", "empty", "broken"].forEach((m) => invalidateZingo(wallet(m))));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a list that arrives in many chunks is returned whole", async () => {
  const txs = await executeZingoCliTransactions(wallet("full"));
  assert.equal(txs.length, 60);
  assert.deepEqual(txs.map((t) => t.value), Array.from({ length: 60 }, (_, i) => i + 1));
  assert.ok(txs.every((t) => t["orchard notes"].at(-1).memo.endsWith("🎉")));

  // Nothing is left over to confuse the next command.
  assert.equal((await executeZingoCliTransactions(wallet("full"))).length, 60);
});

test("an empty wallet returns an empty list instead of timing out", async () => {
  assert.deepEqual(await executeZingoCliTransactions(wallet("empty")), []);
});

test("a failed command rejects with zingo-cli's reason", async () => {
  await assert.rejects(executeZingoCliTransactions(wallet("broken")), /wallet unavailable/);
});
