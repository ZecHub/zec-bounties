const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

// When the hunter's own submissions fail to load, the bounty dialog must say so
// and offer a retry, not show the empty form as if nothing had been submitted.
// Runs the real dialog from both copies (Reader and Classic) with a small
// stand-in for React's state and effects.
const dialogs = [
  "components/bounty-detail-modal.tsx",
  "workspace/components/bounty-detail-modal.tsx",
];

const hunter = { id: "u1", name: "Olive", role: "HUNTER", UA_address: "u1x" };
const revision = {
  id: "s1",
  bountyId: "b1",
  submittedBy: "u1",
  description: "First version",
  deliverableUrl: "https://example.com/work",
  status: "needs_revision",
  reviewNotes: "Please translate chapter 4",
  submittedAt: "2026-12-20T10:00:00Z",
};

function mount(file, load) {
  const source = fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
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
    useEffect(run, deps) {
      const effect = slot(() => ({}));
      if (!effect.deps || deps.some((dep, i) => !Object.is(dep, effect.deps[i]))) {
        effects.push(() => {
          effect.cleanup?.();
          effect.cleanup = run();
        });
      }
      effect.deps = deps;
    },
  };

  const props = {
    open: true,
    onOpenChange() {},
    bounty: {
      id: "b1",
      title: "Task",
      description: "Do it",
      createdBy: "u0",
      assignee: "u1",
      assignees: [{ userId: "u1", user: hunter }],
      bountyAmount: 1,
      status: "IN_PROGRESS",
      isApproved: true,
      dateCreated: "2026-12-01T00:00:00Z",
      timeToComplete: "2099-12-01T00:00:00Z",
      difficulty: "EASY",
      categoryId: "Development",
      chain: "MAIN",
    },
  };
  const context = {
    currentUser: hunter,
    teams: [],
    favoriteTeamIds: [],
    getUserApplicationForBounty: () => null,
    fetchWorkSubmissions: load,
    submitWork: async () => {
      props.bounty = { ...props.bounty, status: "IN_REVIEW" };
    },
  };
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    sonner: { toast: { success() {}, error() {} } },
    "date-fns": require("date-fns"),
    "bounty-context": { useBounty: () => context },
    "bounty-filters": { isSuggestedTask: () => false },
    displayName: new Proxy({}, { get: () => () => "Olive" }),
    categoryEmoji: { categoryEmoji: () => undefined },
    "navbar-christmas": { useChristmasSeason: () => false },
    links: {
      MAX_LINKS: 5,
      hasInvalidLinks: () => false,
      joinLinks: (links) => links.join("\n"),
      parseLinks: (links) => (links ? links.split("\n") : []),
      splitLinks: (links) => (links ? links.split("\n") : [""]),
    },
  };
  // Everything else is a component: its name is enough to find it in the tree.
  const component = new Proxy({}, { get: (_, name) => String(name) });
  const resolve = (id) => modules[id] ?? modules[id.split("/").pop()] ?? component;
  const exported = {};
  new Function("require", "exports", "setInterval", "clearInterval", "console", outputText)(
    resolve,
    exported,
    () => 0,
    () => {},
    { error() {} },
  );
  const Dialog = Object.values(exported).find((value) => typeof value === "function");

  let tree;
  const render = () => {
    do {
      index = 0;
      changed = false;
      effects = [];
      tree = Dialog(props);
      effects.forEach((run) => run());
    } while (changed);
  };
  const settle = async () => {
    render();
    await new Promise((done) => setImmediate(done));
    render();
  };
  const nodes = (node) => {
    if (Array.isArray(node)) return node.flatMap(nodes);
    return node?.props ? [node, ...nodes(node.props.children)] : [];
  };
  const text = (node) => {
    if (Array.isArray(node)) return node.map(text).join("");
    if (node?.props) return text(node.props.children);
    return typeof node === "string" ? node : "";
  };
  const button = (label) =>
    nodes(tree).find((node) => node.type === "Button" && text(node).trim() === label);

  return {
    settle,
    button,
    setStatus(status) {
      props.bounty = { ...props.bounty, status };
    },
    shows: (words) => text(tree).includes(words),
    field: (id) => nodes(tree).find((node) => node.props.id === id)?.props,
    async click(label) {
      assert.ok(button(label), `no "${label}" button in ${file}`);
      await button(label).props.onClick();
      await settle();
    },
  };
}

const failed = async () => {
  throw new Error("Failed to fetch submissions");
};

for (const file of dialogs) {
  test(`${file}: a failed load shows a retry, then the revision request`, async () => {
    let load = failed;
    const dialog = mount(file, () => load());
    await dialog.settle();
    assert.ok(!dialog.button("Submit work"), "empty form shown after a failed load");
    assert.ok(dialog.shows("Could not load your submitted work"));

    load = async () => [revision];
    await dialog.click("Retry");
    assert.ok(dialog.shows(revision.reviewNotes));
    assert.ok(dialog.button("Edit"));
    assert.ok(!dialog.button("Retry"));
  });

  test(`${file}: work just submitted stays when reloading it fails`, async () => {
    let load = async () => [];
    const dialog = mount(file, () => load());
    await dialog.settle();
    dialog.field("submission-description").onChange({ target: { value: "My work" } });
    dialog.field("deliverable-url").onChange(["https://example.com/work"]);
    await dialog.settle();

    load = failed;
    await dialog.click("Submit work");
    assert.ok(dialog.shows("Work submitted"));
    assert.ok(dialog.shows("My work"));
    assert.ok(!dialog.button("Submit work"), "form shown again after submitting");
  });

  test(`${file}: typed text is still there after a failed reload and a retry`, async () => {
    let load = async () => [];
    const dialog = mount(file, () => load());
    await dialog.settle();
    dialog.field("submission-description").onChange({ target: { value: "Draft" } });

    load = failed;
    dialog.setStatus("IN_REVIEW");
    await dialog.settle();
    load = async () => [];
    await dialog.click("Retry");
    assert.equal(dialog.field("submission-description").value, "Draft");
  });
}
