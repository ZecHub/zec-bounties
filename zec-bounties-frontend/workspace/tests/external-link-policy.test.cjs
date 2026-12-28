const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const vm = require("node:vm");

// The policy is pure and import-free, so transpile the real source and run it
// in a sandbox — the same approach as tests/qr-address-extract.test.cjs.
function loadExternalLinkPolicy() {
  const filename = path.resolve(__dirname, "../lib/external-link-policy.ts");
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
  vm.runInNewContext(
    outputText,
    { module, exports: module.exports, URL, console },
    { filename },
  );
  return module.exports;
}

const {
  classifyExternalLinkClick,
  resolveTrustedOrigins,
  DEFAULT_TRUSTED_ORIGINS,
} = loadExternalLinkPolicy();

const CURRENT = "https://bounties.zechub.wiki/login";

function classify(overrides) {
  return classifyExternalLinkClick({
    href: "https://example.com/",
    currentHref: CURRENT,
    button: 0,
    target: "",
    trustedOrigins: resolveTrustedOrigins("https://zechub.zone"),
    ...overrides,
  });
}

// ── Regression for the GitHub OAuth bug ─────────────────────────────────────

test("OAuth start link is not intercepted (trusted backend origin)", () => {
  const decision = classify({ href: "https://zechub.zone/auth/github" });
  assert.equal(decision.intercept, false);
  assert.equal(decision.reason, "trusted-origin");
});

test("OAuth start link is not intercepted even without an allowlist when opted out", () => {
  const decision = classify({
    href: "https://zechub.zone/auth/github",
    skipGuard: true,
    trustedOrigins: [],
  });
  assert.equal(decision.intercept, false);
  assert.equal(decision.reason, "opted-out");
});

test("a third-party auth-looking link is still guarded", () => {
  const decision = classify({
    href: "https://evil.example/auth/github",
    trustedOrigins: [],
  });
  assert.equal(decision.intercept, true);
});

test("the GitHub login anchor opts out of the external-link guard", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../components/auth/login-form.tsx"),
    "utf8",
  );
  assert.match(source, /\/auth\/github/);
  assert.match(source, /data-skip-external-guard/);
});

// ── Focused cases ───────────────────────────────────────────────────────────

test("same-origin and hash links are never intercepted", () => {
  assert.equal(classify({ href: "/home" }).reason, "same-origin");
  assert.equal(classify({ href: "#top" }).reason, "same-origin");
  assert.equal(classify({ href: "?q=1" }).reason, "same-origin");
});

test("non-http(s) schemes are never intercepted", () => {
  for (const href of [
    "mailto:a@b.c",
    "tel:+15551234",
    "blob:https://example.com/1",
    "data:text/plain,hi",
    "javascript:alert(1)",
    "zcash:u1abc",
  ]) {
    assert.equal(classify({ href }).intercept, false, href);
  }
});

test("downloads, modifiers, non-primary buttons and handled clicks are never intercepted", () => {
  assert.equal(
    classify({ href: "https://example.com/f.csv", download: true }).reason,
    "download",
  );
  assert.equal(classify({ href: "https://example.com/", metaKey: true }).reason, "modified-click");
  assert.equal(classify({ href: "https://example.com/", ctrlKey: true }).reason, "modified-click");
  assert.equal(classify({ href: "https://example.com/", shiftKey: true }).reason, "modified-click");
  assert.equal(classify({ href: "https://example.com/", button: 1 }).reason, "non-primary-button");
  assert.equal(classify({ href: "https://example.com/", button: 2 }).reason, "non-primary-button");
  assert.equal(
    classify({ href: "https://example.com/", defaultPrevented: true }).reason,
    "default-prevented",
  );
});

test("trusted origin resolution handles backend URL and malformed input", () => {
  const origins = resolveTrustedOrigins("https://zechub.zone");
  assert.ok(origins.includes("https://zechub.zone"));
  for (const origin of DEFAULT_TRUSTED_ORIGINS) {
    assert.ok(origins.includes(origin));
  }
  assert.doesNotThrow(() => resolveTrustedOrigins("not a url"));
  assert.ok(resolveTrustedOrigins("not a url").includes("https://zechub.wiki"));
});

test("intercept decision exposes the resolved URL and hostname", () => {
  const decision = classify({ href: "https://GitHub.com/ZecHub/zec-bounties" });
  assert.equal(decision.intercept, true);
  assert.equal(decision.url, "https://github.com/ZecHub/zec-bounties");
  assert.equal(decision.hostname, "github.com");
});

// ── Property test: classification matches an independent model ──────────────

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function model(click) {
  if (click.defaultPrevented) return false;
  if ((click.button ?? 0) !== 0) return false;
  if (click.metaKey || click.ctrlKey || click.shiftKey) return false;
  if (click.skipGuard) return false;
  if (click.download) return false;
  if (!click.href) return false;

  let current;
  let url;
  try {
    current = new URL(click.currentHref);
    url = new URL(click.href, current.href);
  } catch {
    return false;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.origin === current.origin) return false;
  if ((click.trustedOrigins ?? []).includes(url.origin)) return false;
  return true;
}

test("property: classification matches the model across generated clicks", () => {
  const rand = mulberry32(0x5eed1234);
  const pick = (values) => values[Math.floor(rand() * values.length)];
  const chance = (p) => rand() < p;

  const currentHrefs = [
    "https://bounties.zechub.wiki/login",
    "http://localhost:3100/login",
    "https://bounties.zechub.wiki/bounty/42?x=1#top",
  ];
  const hrefs = [
    "/home",
    "#top",
    "?q=1",
    "",
    null,
    undefined,
    "mailto:a@b.c",
    "tel:+15551234",
    "blob:https://example.com/1",
    "data:text/plain,hi",
    "javascript:alert(1)",
    "zcash:u1abc",
    "//example.com/x",
    "%%%not-a-url%%%",
    "https://example.com/",
    "http://example.com:8080/x",
    "https://bounties.zechub.wiki/bounty/1",
    "https://zechub.zone/auth/github",
    "https://zechub.wiki/using-zcash",
    "https://github.com/ZecHub/zec-bounties",
    "https://evil.example/auth/github",
  ];
  const targets = ["", "_self", "_blank", "_parent", "_top"];
  const buttons = [0, 0, 0, 0, 1, 2];
  const trustedSets = [
    [],
    resolveTrustedOrigins("https://zechub.zone"),
    resolveTrustedOrigins(null, ["https://example.com"]),
  ];

  let intercepted = 0;
  for (let i = 0; i < 2000; i++) {
    const click = {
      href: pick(hrefs),
      currentHref: pick(currentHrefs),
      skipGuard: chance(0.15),
      download: chance(0.1),
      target: pick(targets),
      button: pick(buttons),
      metaKey: chance(0.05),
      ctrlKey: chance(0.05),
      shiftKey: chance(0.05),
      defaultPrevented: chance(0.05),
      trustedOrigins: pick(trustedSets),
    };

    const decision = classifyExternalLinkClick(click);
    assert.equal(
      decision.intercept,
      model(click),
      `case ${i}: ${JSON.stringify(click)}`,
    );

    if (decision.intercept) {
      intercepted += 1;
      const url = new URL(click.href, new URL(click.currentHref).href);
      assert.equal(decision.url, url.href);
      assert.equal(decision.hostname, url.hostname);
      assert.equal(decision.target, click.target ?? "");
    } else {
      assert.equal(typeof decision.reason, "string");
    }
  }

  assert.ok(intercepted > 0, "generator should exercise intercepting cases");
});
