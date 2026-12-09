const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

// Runs the real lib/profileHref.ts. Nicknames made of [a-zA-Z0-9_-] get a
// readable /users/<nickname> link; anything else falls back to the id.
const filename = path.resolve(__dirname, "..", "lib", "profileHref.ts");
const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
});
const mod = { exports: {} };
new Function("module", "exports", outputText)(mod, mod.exports);
const { profileHref } = mod.exports;

test("multi-character nicknames keep their readable link", () => {
  assert.equal(profileHref({ id: "cuid1", nickname: "dismad" }), "/users/dismad");
  assert.equal(profileHref({ id: "cuid2", nickname: "OG-CHUDI" }), "/users/OG-CHUDI");
  assert.equal(profileHref({ id: "cuid3", nickname: " tidelit4 " }), "/users/tidelit4");
});

test("unsafe or missing nicknames fall back to the id", () => {
  assert.equal(profileHref({ id: "cuid4", nickname: "a b" }), "/users/cuid4");
  assert.equal(profileHref({ id: "cuid5", nickname: "x/y" }), "/users/cuid5");
  assert.equal(profileHref({ id: "cuid6", nickname: "" }), "/users/cuid6");
  assert.equal(profileHref({ id: "cuid7", nickname: null }), "/users/cuid7");
});
