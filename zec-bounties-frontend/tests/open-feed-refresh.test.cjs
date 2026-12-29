const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// Run the real BountyProvider under a tiny hook runtime: state, refs, memos
// and effects behave like React; fetch, WebSocket and storage are stubbed.
// The Classic Home page's default "Open" tab renders `openBounties`, so every
// refresh that changes who can see what must reach that list too.

function load(file, dependencies) {
  const filename = path.resolve(__dirname, "..", file);
  const result = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
    reportDiagnostics: true,
  });
  assert.deepEqual(result.diagnostics, []);
  const module = { exports: {} };
  vm.runInNewContext(
    result.outputText,
    {
      ...dependencies.globals,
      module,
      exports: module.exports,
      console: { ...console, error() {} },
      require(id) {
        if (Object.hasOwn(dependencies.modules, id))
          return dependencies.modules[id];
        if (id.startsWith("./"))
          return load(
            path.join("workspace/lib", `${id.slice(2)}.ts`),
            dependencies,
          );
        throw new Error(`Unexpected dependency: ${id}`);
      },
    },
    { filename },
  );
  return module.exports;
}

function hookRuntime() {
  const slots = [];
  let index = 0;
  let pending = [];
  let dirty = false;
  const changed = (a, b) =>
    !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
  return {
    react: {
      createContext: () => ({ Provider: "Provider" }),
      useContext: () => undefined,
      useState(initial) {
        const i = index++;
        if (!slots[i]) {
          const slot = {
            value: typeof initial === "function" ? initial() : initial,
          };
          slot.set = (next) => {
            const value = typeof next === "function" ? next(slot.value) : next;
            if (!Object.is(value, slot.value)) {
              slot.value = value;
              dirty = true;
            }
          };
          slots[i] = slot;
        }
        return [slots[i].value, slots[i].set];
      },
      useRef(initial) {
        const i = index++;
        if (!slots[i]) slots[i] = { current: initial };
        return slots[i];
      },
      useMemo(fn, deps) {
        const i = index++;
        if (!slots[i] || changed(slots[i].deps, deps))
          slots[i] = { value: fn(), deps };
        return slots[i].value;
      },
      useEffect(fn, deps) {
        const i = index++;
        if (!slots[i] || changed(slots[i].deps, deps)) {
          const prev = slots[i];
          slots[i] = { deps };
          pending.push(() => {
            if (typeof prev?.cleanup === "function") prev.cleanup();
            slots[i].cleanup = fn();
          });
        }
      },
    },
    render(component) {
      let output;
      for (let round = 0; round < 50; round++) {
        index = 0;
        dirty = false;
        output = component();
        const effects = pending;
        pending = [];
        effects.forEach((run) => run());
        if (!dirty) return output;
      }
      throw new Error("render did not settle");
    },
    get dirty() {
      return dirty;
    },
  };
}

const viewer = { id: "hunter-1", role: "HUNTER", name: "Hunter" };
const tick = () => new Promise((resolve) => setImmediate(resolve));

// A backend that answers like GET /api/bounties/open: a private community's
// bounty is listed only for a signed-in hunter who joined that community.
function mount() {
  const server = {
    joined: new Set(["private-team"]),
    teamName: "Old name",
    openRequests: 0,
  };
  const bountiesFor = (signedIn) =>
    [
      {
        id: "public",
        status: "TO_DO",
        chain: "MAIN",
        teamId: "named-team",
        team: { id: "named-team", name: server.teamName, logo: null },
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
      {
        id: "private",
        status: "TO_DO",
        chain: "MAIN",
        isPrivate: true,
        teamId: "private-team",
        team: { id: "private-team", name: "Private", logo: null },
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
    ].filter((b) => !b.isPrivate || (signedIn && server.joined.has(b.teamId)));

  const storage = new Map([
    ["authToken", "token"],
    ["currentUser", JSON.stringify(viewer)],
  ]);
  const sockets = [];
  const respond = (body, ok = true) => ({ ok, json: async () => body });
  const fetch = async (url, init = {}) => {
    const signedIn = Boolean(init.headers?.Authorization);
    const { pathname } = new URL(url, "http://api");
    if (pathname === "/auth/me")
      return signedIn ? respond({ user: viewer }) : respond({}, false);
    if (pathname === "/auth/login")
      return respond({ token: "token", user: viewer });
    if (pathname === "/api/bounties/open") {
      server.openRequests += 1;
      const data = bountiesFor(signedIn);
      return respond({ data, total: data.length });
    }
    return respond({}, false);
  };
  const runtime = hookRuntime();
  const globals = {
    fetch,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    },
    window: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} },
    CustomEvent: class {},
    Event: class {},
    WebSocket: class {
      constructor() {
        sockets.push(this);
      }
      close() {}
    },
  };
  const { BountyProvider } = load("workspace/lib/bounty-context.tsx", {
    globals,
    modules: {
      react: runtime.react,
      "react/jsx-runtime": {
        jsx: (type, props) => ({ type, props }),
        jsxs: (type, props) => ({ type, props }),
      },
      "./configENV": { backendUrl: "http://api", backendWebSpocketUrl: "ws://api" },
      "./payout-passkeys": {},
      "./recovery-passkeys": {},
      "./wallet-recovery-passkeys": {},
    },
  });

  let context;
  const render = () => {
    context = runtime.render(() => BountyProvider({ children: null })).props
      .value;
  };
  const settle = async () => {
    for (let i = 0; i < 20; i++) {
      await tick();
      render();
    }
  };
  return {
    server,
    settle,
    get context() {
      return context;
    },
    openIds: () => context.openBounties.map((b) => b.id).sort(),
    async send(type, payload) {
      sockets.at(-1).onmessage({ data: JSON.stringify({ type, payload }) });
      await settle();
    },
    async start() {
      render();
      await settle();
      assert.ok(sockets.length > 0, "the signed-in viewer opened a socket");
    },
  };
}

test("leaving a private community drops its bounties from the Open feed", async () => {
  const app = mount();
  await app.start();
  assert.deepEqual(app.openIds(), ["private", "public"]);

  app.server.joined.delete("private-team");
  await app.send("team_unfavorited", { teamId: "private-team" });
  assert.deepEqual(app.openIds(), ["public"]);
});

test("joining a private community adds its bounties to the Open feed", async () => {
  const app = mount();
  app.server.joined.clear();
  await app.start();
  assert.deepEqual(app.openIds(), ["public"]);

  app.server.joined.add("private-team");
  await app.send("team_favorited", { teamId: "private-team" });
  assert.deepEqual(app.openIds(), ["private", "public"]);
});

test("a community privacy change refreshes the Open feed", async () => {
  const app = mount();
  await app.start();
  const before = app.server.openRequests;
  await app.send("team_bounties_privacy_changed", { teamId: "private-team" });
  assert.ok(app.server.openRequests > before, "the Open feed was refetched");
});

test("renaming a team updates its name on Open feed cards", async () => {
  const app = mount();
  await app.start();
  await app.send("team_updated", {
    id: "named-team",
    name: "New name",
    logo: null,
  });
  const card = app.context.openBounties.find((b) => b.id === "public");
  assert.equal(card.team.name, "New name");
});

test("signing out drops private community bounties from the Open feed", async () => {
  const app = mount();
  await app.start();
  assert.deepEqual(app.openIds(), ["private", "public"]);

  app.context.logout();
  await app.settle();
  assert.deepEqual(app.openIds(), ["public"]);
});
