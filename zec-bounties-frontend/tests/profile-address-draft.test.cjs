const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

// A payment address that isn't saved yet must survive other profile updates.
// Runs the real page component from both copies (Reader and Classic) with a
// small stand-in for React's state and effects.
const pages = ["app/profile/page.tsx", "app/workspace/profile/page.tsx"];

const saved = {
  id: "u1",
  nickname: "olive",
  emailNotifications: true,
  z_address: "ztestsapling1old",
  UA_address: "u1old",
};

function mount(page) {
  const source = fs.readFileSync(path.resolve(__dirname, "..", page), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });

  const slots = [];
  let index = 0;
  let changed = false;
  let effects = [];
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
    useEffect(run, deps) {
      const effect = slot(() => ({}));
      if (!effect.deps || deps.some((dep, i) => !Object.is(dep, effect.deps[i]))) {
        effects.push(run);
      }
      effect.deps = deps;
    },
  };

  const context = {
    currentUser: saved,
    setCurrentUser: () => {},
    verifyUaddress: async () => true,
  };
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "next/navigation": { useRouter: () => ({ push() {}, replace() {} }) },
    "bounty-context": { useBounty: () => context },
    utils: { cn: () => "" },
    "address-utils": {
      isTransparentAddress: () => false,
      isShieldedAddress: () => true,
      isUnifiedAddress: () => true,
      isSaplingAddress: () => false,
    },
  };
  // Everything else is a component: its name is enough to find it in the tree.
  const component = new Proxy({}, { get: (_, name) => String(name) });
  const load = (id) => modules[id] ?? modules[id.split("/").pop()] ?? component;
  const exported = {};
  new Function("require", "exports", "localStorage", "fetch", "window", "setTimeout", outputText)(
    load,
    exported,
    { getItem: () => null },
    () => new Promise(() => {}),
    { location: { search: "", pathname: "/profile" }, history: { replaceState() {} } },
    () => 0,
  );

  let tree;
  const render = () => {
    do {
      index = 0;
      changed = false;
      effects = [];
      tree = exported.default();
      effects.forEach((run) => run());
    } while (changed);
  };
  const find = (node, match) => {
    if (Array.isArray(node)) {
      for (const child of node) {
        const hit = find(child, match);
        if (hit) return hit;
      }
      return undefined;
    }
    if (!node?.props) return undefined;
    return match(node.props) ? node : find(node.props.children, match);
  };
  const field = (id) => {
    const hit = find(tree, (props) => props.id === id);
    assert.ok(hit, `no field "${id}" in ${page}`);
    return hit.props;
  };

  render();
  return {
    field,
    type(id, value) {
      field(id).onChange({ target: { value } });
      render();
    },
    updateUser(fields) {
      context.currentUser = { ...context.currentUser, ...fields };
      render();
    },
  };
}

for (const page of pages) {
  test(`${page}: typing a nickname keeps an unsaved payment address`, () => {
    const profile = mount(page);
    profile.type("ua-address", "u1new");
    profile.type("nickname", "olive2");
    assert.equal(profile.field("ua-address").value, "u1new");
  });

  test(`${page}: another profile update keeps an unsaved payment address`, () => {
    const profile = mount(page);
    profile.type("ua-address", "u1new");
    profile.updateUser({ emailNotifications: false });
    assert.equal(profile.field("ua-address").value, "u1new");
  });

  test(`${page}: a changed saved address still reaches the field`, () => {
    const profile = mount(page);
    assert.equal(profile.field("ua-address").value, "u1old");
    profile.updateUser({ UA_address: "u1fromserver" });
    assert.equal(profile.field("ua-address").value, "u1fromserver");
  });
}
