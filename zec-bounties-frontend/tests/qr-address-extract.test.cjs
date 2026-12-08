const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const vm = require("node:vm");

// The address utilities are pure functions with no imports, so transpile the
// real source and exercise it directly in a sandbox.
function loadAddressUtils() {
  const filename = path.resolve(__dirname, "../lib/address-utils.ts");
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
  vm.runInNewContext(outputText, { module, exports: module.exports }, {
    filename,
  });
  return module.exports;
}

const { extractZcashAddressFromQr, getZcashAddressKind } =
  loadAddressUtils();

const UA = `u1${"a".repeat(120)}`;
const TESTNET_UA = `utest1${"a".repeat(120)}`;
const SAPLING = `zs1${"a".repeat(80)}`;
const TRANSPARENT = `t1${"a".repeat(33)}`;

test("returns a raw Unified Address unchanged", () => {
  assert.equal(extractZcashAddressFromQr(UA), UA);
});

test("extracts the address from a zcash: payment URI with query params", () => {
  const payload = `zcash:${UA}?amount=0.5&memo=${encodeURIComponent("hi")}`;
  assert.equal(extractZcashAddressFromQr(payload), UA);
});

test("extracts an address embedded in free-form text", () => {
  assert.equal(
    extractZcashAddressFromQr(`Please pay to ${UA} thanks`),
    UA,
  );
});

test("accepts testnet, sapling and transparent address shapes", () => {
  assert.equal(extractZcashAddressFromQr(TESTNET_UA), TESTNET_UA);
  assert.equal(extractZcashAddressFromQr(SAPLING), SAPLING);
  assert.equal(extractZcashAddressFromQr(TRANSPARENT), TRANSPARENT);
  assert.equal(getZcashAddressKind(TESTNET_UA), "testnet");
});

test("rejects non-address payloads", () => {
  assert.equal(extractZcashAddressFromQr("https://example.com/pay"), null);
  assert.equal(extractZcashAddressFromQr("hello world"), null);
  assert.equal(extractZcashAddressFromQr(""), null);
});

test("bounds oversized payloads before parsing", () => {
  const huge = `u1${"a".repeat(5000)}`;
  assert.equal(extractZcashAddressFromQr(huge), null);
});
