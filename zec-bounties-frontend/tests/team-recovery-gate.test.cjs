const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// Render the team page's TeamRecoveryGate with its real logic. Hooks,
// rendering, the bounty context and every UI import are stubbed.
// The backend (planRound in utils/recoveryApprovals.js) needs the requester's
// signature plus 2 other team owners/admins'; the gate must say the same thing.
function loadGate() {
  const filename = path.resolve(__dirname, "../app/teams/[teamId]/page.tsx");
  const result = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
    reportDiagnostics: true,
  });
  assert.deepEqual(result.diagnostics, []);
  let context = {};
  const stub = new Proxy({}, { get: (_, name) => name });
  const dependencies = {
    react: {
      useState: (initial) => [initial, () => {}],
      useRef: (initial) => ({ current: initial }),
      useEffect: () => {},
      useMemo: (fn) => fn(),
    },
    "react/jsx-runtime": {
      jsx: (type, props, key) => ({ type, props, key }),
      jsxs: (type, props, key) => ({ type, props, key }),
    },
    "@/lib/bounty-context": { useBounty: () => context },
    "@/lib/displayName": { displayName: (u) => u.name },
    "date-fns": { format: () => "12:00" },
  };
  const module = { exports: {} };
  const sandbox = {
    module,
    exports: module.exports,
    console,
    require: (id) =>
      Object.hasOwn(dependencies, id) ? dependencies[id] : stub,
  };
  vm.runInNewContext(result.outputText, sandbox, { filename });
  return (props, ctx) => {
    context = ctx;
    return sandbox.TeamRecoveryGate(props);
  };
}

function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (!node || typeof node === "boolean") return "";
  if (typeof node === "object") return text(node.props?.children);
  return String(node);
}

// Collapse JSX whitespace so assertions read like the rendered sentence.
const flat = (node) => text(node).replace(/\s+/g, " ");

function find(node, predicate) {
  if (Array.isArray(node)) return node.flatMap((n) => find(n, predicate));
  if (!node || typeof node !== "object") return [];
  return [
    ...(predicate(node) ? [node] : []),
    ...find(node.props?.children, predicate),
  ];
}

const member = (userId, role = "MEMBER") => ({
  id: `tm-${userId}`,
  userId,
  role,
  user: { id: userId, name: userId },
});
const team = (...members) => ({ id: "t1", members });
const ctx = (currentUserId, approval) => ({
  currentUser: { id: currentUserId },
  recoveryApprovals: approval ? { t1: approval } : {},
  fetchRecoveryApproval() {},
});
const person = (id) => ({ id, name: id });

const render = loadGate();

const gate = (...others) =>
  render(
    { team: team(member("owner", "OWNER"), ...others), isOwner: true },
    ctx("owner"),
  );
const requestButton = (out) =>
  find(out, (n) => n.type === "Button" && /Request approval/.test(text(n)))[0];

test("the request text counts the other owners/admins, not plain members", () => {
  const out = gate(
    member("a1", "ADMIN"),
    member("a2", "ADMIN"),
    member("a3", "ADMIN"),
    member("m1"),
  );
  assert.match(flat(out), /from you and 2 of the 3 other owners\/admins\./);
  assert.equal(requestButton(out).props.disabled, false);
});

test("a team without 2 other owners/admins is told to add more", () => {
  for (const others of [
    [],
    [member("a1", "ADMIN")],
    [member("m1"), member("m2"), member("m3")],
  ]) {
    const out = gate(...others);
    assert.match(flat(out), /you and at least 2 other owners\/admins\. Add more/);
    assert.equal(requestButton(out).props.disabled, true);
  }
});

test("the requester can still sign, because their signature is required", () => {
  const approval = {
    id: "a1",
    teamId: "t1",
    requesterId: "owner",
    status: "OPEN",
    threshold: 3,
    expiresAt: new Date().toISOString(),
    approvers: [person("owner"), person("a1"), person("a2")],
    signedIds: ["a1"],
    signedCount: 1,
  };
  const out = render(
    {
      team: team(
        member("owner", "OWNER"),
        member("a1", "ADMIN"),
        member("a2", "ADMIN"),
      ),
      isOwner: true,
    },
    ctx("owner", approval),
  );
  assert.match(flat(out), /1 \/ 3 signed/);
  assert.match(flat(out), /Approve with passkey/);
});
