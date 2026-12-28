const test = require("node:test");
const assert = require("node:assert/strict");
const {
  isHttpUrl,
  normalizeDeliverableLinks,
  normalizeHttpUrl,
  MAX_LINKS,
} = require("../utils/urls");

// ─── isHttpUrl ───────────────────────────────────────────────────────────────

test("isHttpUrl accepts http and https only", () => {
  assert.equal(isHttpUrl("https://example.com/path?q=1"), true);
  assert.equal(isHttpUrl("http://example.com"), true);
  assert.equal(isHttpUrl("HTTPS://EXAMPLE.COM"), true);
});

test("isHttpUrl rejects script and data schemes", () => {
  for (const bad of [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "ftp://example.com",
    "//example.com",
    "example.com",
    "",
  ]) {
    assert.equal(isHttpUrl(bad), false, bad);
  }
});

test("isHttpUrl rejects non-strings and over-long values", () => {
  assert.equal(isHttpUrl(null), false);
  assert.equal(isHttpUrl(undefined), false);
  assert.equal(isHttpUrl(42), false);
  assert.equal(isHttpUrl({ toString: () => "https://example.com" }), false);
  assert.equal(isHttpUrl(`https://example.com/${"a".repeat(2100)}`), false);
});

// ─── normalizeDeliverableLinks ───────────────────────────────────────────────

test("empty or missing deliverables are stored as null", () => {
  for (const empty of [null, undefined, "", "   ", "\n,\n"]) {
    assert.deepEqual(normalizeDeliverableLinks(empty), { ok: true, value: null });
  }
});

test("deliverable links split on whitespace and commas, dedupe, and store one per line", () => {
  const result = normalizeDeliverableLinks(
    "https://a.example/x, https://b.example/y\nhttps://a.example/x   https://c.example",
  );
  assert.equal(result.ok, true);
  assert.equal(
    result.value,
    "https://a.example/x\nhttps://b.example/y\nhttps://c.example",
  );
});

test("a single javascript: link rejects the whole deliverable", () => {
  const result = normalizeDeliverableLinks("https://ok.example javascript:alert(1)");
  assert.equal(result.ok, false);
  assert.match(result.error, /http\(s\)/);
});

test("free text that is not a URL is rejected", () => {
  assert.equal(normalizeDeliverableLinks("my PR is done").ok, false);
});

test(`more than ${MAX_LINKS} links is rejected, exactly ${MAX_LINKS} is accepted`, () => {
  const links = (n) =>
    Array.from({ length: n }, (_, i) => `https://example.com/${i}`).join(" ");
  assert.equal(normalizeDeliverableLinks(links(MAX_LINKS)).ok, true);
  const over = normalizeDeliverableLinks(links(MAX_LINKS + 1));
  assert.equal(over.ok, false);
  assert.match(over.error, new RegExp(String(MAX_LINKS)));
});

test("duplicates do not count towards the link limit", () => {
  const same = Array.from({ length: MAX_LINKS + 3 }, () => "https://example.com/a").join(" ");
  assert.deepEqual(normalizeDeliverableLinks(same), {
    ok: true,
    value: "https://example.com/a",
  });
});

// ─── normalizeHttpUrl (team social links) ────────────────────────────────────

test("a bare domain gets https:// prepended", () => {
  assert.deepEqual(normalizeHttpUrl("x.com/zechub"), {
    ok: true,
    value: "https://x.com/zechub",
  });
});

test("whitespace is trimmed and existing schemes are kept", () => {
  assert.deepEqual(normalizeHttpUrl("  http://example.com  "), {
    ok: true,
    value: "http://example.com",
  });
});

test("empty social links clear the field instead of failing", () => {
  for (const empty of ["", "   ", null, undefined, 5]) {
    assert.deepEqual(normalizeHttpUrl(empty), { ok: true, value: null });
  }
});

test("dangerous schemes are rejected for social links", () => {
  for (const bad of [
    "javascript:alert(1)",
    "data:text/html;base64,PHNjcmlwdD4=",
    "vbscript:x",
    "file:///etc/passwd",
  ]) {
    const result = normalizeHttpUrl(bad);
    assert.equal(result.ok, false, bad);
    assert.equal(result.value, undefined, bad);
  }
});
