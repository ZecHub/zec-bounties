const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// Render the team page's TeamRecoveryGate with its real logic. Hooks,
// rendering, the bounty context and every UI import are stubbed.
// Since #784 the backend drops the requester's own signature and measures
// the threshold over the OTHER approvers; the gate must show the same thing.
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

test("the requester's own signature is not counted toward the threshold", () => {
  const approval = {
    id: "a1",
    teamId: "t1",
    requesterId: "owner",
    status: "OPEN",
    threshold: 2,
    expiresAt: new Date().toISOString(),
    approvers: [person("owner"), person("m1"), person("m2")],
    signedIds: ["owner", "m1"],
  };
  const out = render(
    { team: team(member("owner", "OWNER"), member("m1"), member("m2")), isOwner: true },
    ctx("owner", approval),
  );
  const s = flat(out);
  assert.match(s, /1 \/ 2 signed/, s);
  assert.doesNotMatch(s, /2 \/ 2 signed/, s);
});

test("the requester is not offered a passkey approval that never counts", () => {
  const approval = {
    id: "a1",
    teamId: "t1",
    requesterId: "owner",
    status: "OPEN",
    threshold: 2,
    expiresAt: new Date().toISOString(),
    approvers: [person("owner"), person("m1"), person("m2")],
    signedIds: [],
  };
  const out = render(
    { team: team(member("owner", "OWNER"), member("m1"), member("m2")), isOwner: true },
    ctx("owner", approval),
  );
  assert.doesNotMatch(flat(out), /Approve with passkey/);
  // The requester is not listed as a pending approver either.
  const row = (id) => find(out, (n) => n.type === "div" && n.key === id);
  assert.equal(row("owner").length, 0);
  assert.equal(row("m1").length, 1);

  const asMember = render(
    { team: team(member("owner", "OWNER"), member("m1"), member("m2")), isOwner: false },
    ctx("m1", approval),
  );
  assert.match(flat(asMember), /Approve with passkey/);
});

test("the request text matches the backend threshold over the other members", () => {
  // Owner + 2 others: backend needs 2 of the 2 others.
  const three = flat(
    render(
      { team: team(member("owner", "OWNER"), member("m1"), member("m2")), isOwner: true },
      ctx("owner", null),
    ),
  );
  assert.match(three, /2 of the 2 other team members/, three);

  // Owner + 4 others: backend needs 3.
  const five = flat(
    render(
      {
        team: team(
          member("owner", "OWNER"),
          member("m1", "ADMIN"),
          member("m2"),
          member("m3"),
          member("m4"),
        ),
        isOwner: true,
      },
      ctx("owner", null),
    ),
  );
  assert.match(five, /3 of the 4 other team members/, five);

  // Owner + 1 other: backend refuses every round (needs 2 others), so the
  // gate says so and does not offer the request.
  const out = render(
    { team: team(member("owner", "OWNER"), member("m1", "ADMIN")), isOwner: true },
    ctx("owner", null),
  );
  const two = flat(out);
  assert.match(two, /at least 2 other team members/, two);
  const [button] = find(out, (n) => n.type === "Button");
  assert.equal(button.props.disabled, true);
});
