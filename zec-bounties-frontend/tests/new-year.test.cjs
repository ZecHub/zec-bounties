const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const vm = require("node:vm");

// Pure and import-free, so transpile the real source and run it in a sandbox.
// Date is this process's, so changing process.env.TZ moves the "visitor".
const filename = path.resolve(__dirname, "../lib/new-year.ts");
const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  },
});
const mod = { exports: {} };
vm.runInNewContext(outputText, { module: mod, exports: mod.exports, Date, Intl });
const ny = mod.exports;

test("each visitor counts to their own midnight", () => {
  const original = process.env.TZ;
  try {
    const now = new Date("2026-12-31T22:59:50Z");
    process.env.TZ = "Africa/Lagos"; // 23:59:50
    assert.equal(ny.newYearPhase(now), "countdown");
    assert.equal(ny.msToLocalNewYear(now), 10_000);
    process.env.TZ = "Asia/Tokyo"; // already Jan 1
    assert.equal(ny.newYearPhase(now), "celebrate");
    assert.equal(ny.newYearTarget(now), 2027);
    process.env.TZ = "America/Los_Angeles"; // 14:59:50
    assert.equal(ny.msToLocalNewYear(now), 9 * 3_600_000 + 10_000);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("phase boundaries", () => {
  assert.equal(ny.newYearPhase(new Date(2026, 11, 25, 23, 59, 59)), "off");
  assert.equal(ny.newYearPhase(new Date(2026, 11, 26)), "countdown");
  assert.equal(ny.newYearPhase(new Date(2027, 0, 1)), "celebrate");
  assert.equal(ny.newYearPhase(new Date(2027, 0, 2)), "off");
});

test("every active day has its own Zcash and ZecHub fact", () => {
  const days = [26, 27, 28, 29, 30, 31, 32].map((d) => new Date(2026, 11, d));
  for (const kind of ["zcash", "zechub"]) {
    const titles = days.map((d) => ny.factsForDate(d)?.[kind].title);
    assert.ok(titles.every(Boolean));
    assert.equal(new Set(titles).size, days.length);
  }
  assert.equal(ny.factsForDate(new Date(2026, 11, 25)), null);
});

test("cities are listed in the order they reach midnight", () => {
  const now = new Date("2026-12-30T00:00:00Z");
  const ms = ny.CITIES.map((c) => ny.msToNewYearIn(c.timeZone, 2027, now));
  assert.deepEqual([...ms], [...ms].sort((a, b) => a - b));
});

test("world progress", () => {
  const at = (iso) => ny.cityStatus(new Date(iso), 2027);
  assert.equal(at("2026-12-31T09:59:00Z").arrived.length, 0);
  const lagos = at("2026-12-31T23:00:00Z");
  assert.equal(lagos.arrived.at(-1), "Lagos");
  assert.equal(lagos.next.name, "London");
  assert.equal(lagos.next.ms, 3_600_000);
  assert.equal(at("2027-01-01T10:00:00Z").next, null);
});
