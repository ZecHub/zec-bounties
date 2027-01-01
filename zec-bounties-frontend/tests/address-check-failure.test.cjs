const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

// A payment address check that could not run (server error, no connection) must
// not tell the user the address is wrong. Runs the real profile pages with the
// real check functions from both copies (Reader and Classic); only React's
// state, the timer and fetch are stand-ins.
const pages = ["profile", "teams/profile", "admin/profile"].flatMap((name) => [
  [`app/${name}/page.tsx`, "lib/bounty-context.tsx"],
  [`app/workspace/${name}/page.tsx`, "workspace/lib/bounty-context.tsx"],
]);

const ADDRESS = "u1exampleaddressthatislongenough";
const failures = {
  "server error": async () => ({ ok: false, status: 500, json: async () => ({ error: "Internal server error" }) }),
  "bad gateway page": async () => ({ ok: false, status: 502, json: async () => JSON.parse("<html>") }),
  "no connection": async () => {
    throw new TypeError("Failed to fetch");
  },
};
const answer = (isVerified) => async () => ({ ok: true, status: 200, json: async () => ({ isVerified }) });
const refused = async () => ({ ok: false, status: 400, json: async () => ({ error: "Invalid address" }) });

const read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const compile = (source) =>
  ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;

function checkFunctions(file, fetch) {
  const source = read(file);
  const start = source.indexOf("  const verifyZaddress = async");
  const end = source.indexOf("  const zAddressUpdate = async");
  assert.ok(start > 0 && end > start, `check functions not found in ${file}`);
  return new Function(
    "currentUser", "backendUrl", "getAuthHeaders", "fetch", "console",
    `${compile(source.slice(start, end))}\nreturn { verifyZaddress, verifyUaddress };`,
  )({ id: "u1" }, "", () => ({}), fetch, { error() {} });
}

function mount([page, contextFile]) {
  const net = { reply: answer(true) };
  const slots = [];
  const timers = [];
  let index = 0;
  let changed = false;
  let effects = [];
  let tree;
  const slot = (create) => {
    if (index === slots.length) slots.push(create());
    return slots[index++];
  };
  const react = {
    useState(initial) {
      const state = slot(() => {
        const box = { value: typeof initial === "function" ? initial() : initial };
        box.set = (next) => {
          const value = typeof next === "function" ? next(box.value) : next;
          if (!Object.is(value, box.value)) changed = true;
          box.value = value;
        };
        return box;
      });
      return [state.value, state.set];
    },
    useRef: (current) => slot(() => ({ current })),
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useEffect(run, deps) {
      const effect = slot(() => ({}));
      if (!effect.deps || deps.some((dep, i) => !Object.is(dep, effect.deps[i]))) effects.push(run);
      effect.deps = deps;
    },
  };
  const user = { id: "u1", name: "Olive", nickname: "olive", role: "HUNTER", z_address: "", UA_address: "" };
  const context = new Proxy(
    { currentUser: user, ...checkFunctions(contextFile, (...args) => net.reply(...args)) },
    { get: (target, key) => (key in target ? target[key] : () => {}) },
  );
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "next/navigation": { useRouter: () => ({ push() {}, replace() {} }) },
    "bounty-context": { useBounty: () => context },
    utils: { cn: () => "" },
    "address-utils": { isTransparentAddress: () => false, isShieldedAddress: () => true },
  };
  const component = new Proxy({}, { get: (_, name) => String(name) });
  const load = (id) => modules[id] ?? modules[id.split("/").pop()] ?? component;
  const exported = {};
  new Function("require", "exports", "localStorage", "fetch", "window", "setTimeout", "clearTimeout", compile(read(page)))(
    load,
    exported,
    { getItem: () => null },
    () => new Promise(() => {}),
    { location: { search: "", pathname: "/profile" }, history: { replaceState() {} } },
    (run) => timers.push(run),
    () => {},
  );

  const render = () => {
    do {
      index = 0;
      changed = false;
      effects = [];
      tree = exported.default();
      effects.forEach((run) => run());
    } while (changed);
  };
  const walk = (node, visit) => {
    if (Array.isArray(node)) return node.forEach((child) => walk(child, visit));
    visit(node);
    if (node?.props) walk(node.props.children, visit);
  };
  const text = (node = tree) => {
    let out = "";
    walk(node, (part) => {
      if (typeof part === "string") out += `${part} `;
    });
    return out;
  };
  const all = (match) => {
    const hits = [];
    walk(tree, (node) => node?.props && match(node) && hits.push(node.props));
    return hits;
  };
  const button = (label) => all((node) => /^button$/i.test(node.type) && text(node.props.children).includes(label));
  const settle = async () => {
    for (const run of timers.splice(0)) await run();
    render();
  };

  render();
  return {
    net,
    text,
    button,
    async type(id, value) {
      const [field] = all((node) => node.props.id === id);
      assert.ok(field, `no field "${id}" in ${page}`);
      field.onChange({ target: { value } });
      render();
      await settle();
    },
    async click(label) {
      const [target] = button(label);
      assert.ok(target, `no "${label}" button in ${page}`);
      await target.onClick();
      render();
      await settle();
    },
  };
}

for (const target of pages) {
  for (const [name, reply] of Object.entries(failures)) {
    test(`${target[0]}: ${name} is not reported as a wrong address`, async () => {
      const profile = mount(target);
      profile.net.reply = reply;
      await profile.type("ua-address", ADDRESS);
      assert.doesNotMatch(profile.text(), /could not be verified/);
      assert.match(profile.text(), /Could not check this address/);
      assert.equal(profile.button("Save address")[0].disabled, true);

      profile.net.reply = answer(true);
      await profile.click("Check again");
      assert.doesNotMatch(profile.text(), /Could not check this address/);
      assert.match(profile.text(), /Address is valid/);
      assert.equal(profile.button("Save address")[0].disabled, false);
    });
  }

  for (const [name, reply] of Object.entries({ "not valid": answer(false), refused })) {
    test(`${target[0]}: an address the server calls ${name} still says so`, async () => {
      const profile = mount(target);
      profile.net.reply = reply;
      await profile.type("ua-address", ADDRESS);
      assert.match(profile.text(), /could not be verified/);
      assert.doesNotMatch(profile.text(), /Could not check this address/);
      assert.equal(profile.button("Check again").length, 0);
      assert.equal(profile.button("Save address")[0].disabled, true);
    });
  }

  test(`${target[0]}: the testnet Verify button reports a failed check too`, async () => {
    const profile = mount(target);
    if (profile.button("Additional settings").length) await profile.click("Additional settings");
    await profile.type("z-address", "utestexampleaddress");
    profile.net.reply = failures["server error"];
    await profile.click("Verify");
    assert.doesNotMatch(profile.text(), /could not be verified/);
    assert.match(profile.text(), /Could not check this address/);

    profile.net.reply = answer(true);
    await profile.click("Verify");
    assert.match(profile.text(), /Address is valid/);
  });
}
