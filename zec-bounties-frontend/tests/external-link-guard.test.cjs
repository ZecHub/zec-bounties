const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const vm = require("node:vm");

// ExternalLinkGuard listens for clicks on the document in the capture phase,
// before React sees them. These tests run the real component and policy with
// React, the dialog and the DOM replaced, then let a click travel on to the
// link's own React onClick the way the browser would.
function load(relative, requireStub, globals = {}) {
  const filename = path.resolve(__dirname, "..", relative);
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const module = { exports: {} };
  vm.runInNewContext(
    outputText,
    { module, exports: module.exports, require: requireStub, URL, console, ...globals },
    { filename },
  );
  return module.exports;
}

const policy = load("lib/external-link-policy.ts", () => ({}));

function mountGuard() {
  const listeners = [];
  const state = { pending: null };
  const document = {
    addEventListener: (type, handler, capture) => listeners.push({ type, handler, capture }),
    removeEventListener: () => {},
  };
  const window = { location: { href: "https://bounties.zechub.wiki/admin/teams" } };
  const stubs = {
    react: {
      useEffect: (effect) => effect(),
      useState: () => [state.pending, (value) => (state.pending = value)],
    },
    "react/jsx-runtime": { jsx: () => null, jsxs: () => null },
    "@/components/ui/alert-dialog": new Proxy({}, { get: () => () => null }),
    "lucide-react": { ExternalLink: () => null },
    "@/lib/configENV": { backendUrl: "https://api.bounties.zechub.wiki" },
    "@/lib/external-link-policy": policy,
  };
  const { ExternalLinkGuard } = load("components/ui/external-link-guard.tsx", (name) => stubs[name], {
    document,
    window,
  });
  ExternalLinkGuard();
  const capture = listeners.filter((l) => l.type === "click" && l.capture);
  assert.equal(capture.length, 1, "guard registers one capture-phase click listener");
  return { state, captureListener: capture[0].handler };
}

// A primary click on <a href={href} target="_blank" onClick={onClick}>:
// document capture listeners first, then React's handler unless propagation
// was stopped on the way down.
function click(guard, { href, onClick }) {
  const anchor = {
    getAttribute: (name) => (name === "href" ? href : null),
    hasAttribute: () => false,
    dataset: {},
    target: "_blank",
  };
  const event = {
    target: { closest: () => anchor },
    button: 0,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
  };
  guard.captureListener(event);
  if (!event.propagationStopped) onClick(event);
  return event;
}

test("an external link still runs its own onClick (admin team verification)", () => {
  // app/admin/teams/page.tsx counts a team link as reviewed in onClick and
  // keeps "Verify team" disabled until every link was clicked.
  const guard = mountGuard();
  const reviewed = new Set();
  const event = click(guard, {
    href: "https://x.com/someteam",
    onClick: () => reviewed.add("twitter"),
  });
  assert.equal(event.defaultPrevented, true, "the guard holds the navigation");
  assert.equal(guard.state.pending?.url, "https://x.com/someteam", "the confirm dialog opens");
  assert.deepEqual([...reviewed], ["twitter"], "the link's own click handler ran");
});

test("internal links are left alone", () => {
  const guard = mountGuard();
  let ran = false;
  const event = click(guard, { href: "/admin/teams/t1", onClick: () => (ran = true) });
  assert.equal(event.defaultPrevented, false);
  assert.equal(guard.state.pending, null);
  assert.equal(ran, true);
});
