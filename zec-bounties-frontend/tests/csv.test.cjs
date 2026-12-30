const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const vm = require("node:vm");

function loadCsv() {
  const filename = path.resolve(__dirname, "../lib/csv.ts");
  const { outputText, diagnostics } = ts.transpileModule(
    fs.readFileSync(filename, "utf8"),
    {
      fileName: filename,
      reportDiagnostics: true,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
    },
  );
  assert.deepEqual(diagnostics, []);
  const module = { exports: {} };
  vm.runInNewContext(outputText, { module, exports: module.exports }, { filename });
  return module.exports;
}

test("CSV values beginning with spreadsheet formula triggers are neutralized", () => {
  const { escapeCsvValue } = loadCsv();
  for (const value of [
    "=1+1",
    "+cmd",
    "-1+1",
    "@SUM(A1:A2)",
    "  =1+1",
    "\t=1+1",
    "\r=1+1",
    "\n=1+1",
  ]) {
    assert.ok(
      escapeCsvValue(value).startsWith("'") || escapeCsvValue(value).startsWith("\"'"),
      `${JSON.stringify(value)} was not neutralized`,
    );
  }
});

test("CSV quoting and embedded quotes are preserved", () => {
  const { escapeCsvValue } = loadCsv();
  assert.equal(escapeCsvValue("plain"), "plain");
  assert.equal(escapeCsvValue("one,two"), '"one,two"');
  assert.equal(escapeCsvValue('say "hello"'), '"say ""hello"""');
});
