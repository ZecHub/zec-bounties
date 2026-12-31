const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

// A refused save must not throw away what the creator typed while editing their
// suggested bounty. Runs the real dialog and the real updateBounty from both
// copies (Reader and Classic); React's state, the toasts and fetch are stand-ins.
const copies = ["", "workspace/"];

const creator = { id: "u1", name: "Olive", role: "HUNTER" };
const saved = { title: "Old title", description: "Old description", amount: "1", date: "2099-12-01" };
const typed = { title: "New title", description: "A long new description", amount: "2", date: "2099-12-24" };

const read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const compile = (source) =>
  ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;

function mount(copy) {
  const file = `${copy}components/bounty-detail-modal.tsx`;
  const saves = [];
  const toasts = [];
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
      if (!effect.deps || deps.some((dep, i) => !Object.is(dep, effect.deps[i]))) effects.push(run);
      effect.deps = deps;
    },
  };
  const props = {
    open: true,
    onOpenChange() {},
    bounty: {
      id: "b1",
      title: saved.title,
      description: saved.description,
      createdBy: "u1",
      assignees: [],
      bountyAmount: 1,
      status: "TO_DO",
      isApproved: false,
      dateCreated: new Date().toISOString(),
      timeToComplete: "2099-12-01T12:00:00",
      difficulty: "EASY",
      categoryId: "Development",
      chain: "MAIN",
    },
  };
  const context = {
    currentUser: creator,
    teams: [],
    favoriteTeamIds: [],
    getUserApplicationForBounty: () => null,
    fetchWorkSubmissions: async () => [],
    // Each save stays open until the test answers it.
    updateBounty: (id, data) => new Promise((resolve, reject) => saves.push({ id, data, resolve, reject })),
  };
  const errors = {};
  new Function("exports", compile(read(`${copy}lib/errors.ts`)))(errors);
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    sonner: {
      toast: {
        success: (title) => toasts.push(title),
        error: (title, options) => toasts.push([title, options?.description].filter(Boolean).join(": ")),
      },
    },
    "date-fns": require("date-fns"),
    errors,
    "bounty-context": { useBounty: () => context },
    "bounty-filters": { isSuggestedTask: () => true },
    displayName: new Proxy({}, { get: () => () => "Olive" }),
    categoryEmoji: { categoryEmoji: () => undefined },
    "navbar-christmas": { useChristmasSeason: () => false },
    links: { MAX_LINKS: 5, hasInvalidLinks: () => false, joinLinks: () => "", parseLinks: () => [], splitLinks: () => [""] },
  };
  // Everything else is a component: its name is enough to find it in the tree.
  const component = new Proxy({}, { get: (_, name) => String(name) });
  const exported = {};
  new Function("require", "exports", "setInterval", "clearInterval", "console", compile(read(file)))(
    (id) => modules[id] ?? modules[id.split("/").pop()] ?? component,
    exported,
    () => 0,
    () => {},
    { error() {} },
  );

  let tree;
  const render = () => {
    do {
      index = 0;
      changed = false;
      effects = [];
      tree = exported.BountyDetailModal(props);
      effects.forEach((run) => run());
    } while (changed);
  };
  const settle = async () => {
    await new Promise((done) => setImmediate(done));
    render();
  };
  const nodes = (node) => {
    if (Array.isArray(node)) return node.flatMap(nodes);
    return node?.props ? [node, ...nodes(node.props.children)] : [];
  };
  const text = (node) => {
    if (Array.isArray(node)) return node.map(text).join("");
    if (node?.props) return node.props.content ?? text(node.props.children);
    return typeof node === "string" ? node : "";
  };
  const find = (match) => nodes(tree).find((node) => match(node.props))?.props;
  const button = (label) => find((props) => props["aria-label"] === label);
  const fields = () => ({
    title: find((props) => props.placeholder === "Title"),
    description: find((props) => props["aria-label"] === "Description" || props.id === "bounty-desc-inline"),
    amount: find((props) => props["aria-label"] === "Reward in ZEC"),
    date: find((props) => props.type === "date"),
  });
  const click = async (label) => {
    assert.ok(button(label), `no "${label}" button in ${file}`);
    button(label).onClick();
    await settle();
  };

  const fill = async (values) => {
    for (const [name, value] of Object.entries(values)) {
      const { onChange, id } = fields()[name];
      // The Classic description editor passes the text itself.
      onChange(id === "bounty-desc-inline" ? value : { target: { value } });
    }
    await settle();
  };

  render();
  return {
    saves,
    toasts,
    button,
    click,
    fields,
    fill,
    shows: (words) => text(tree).includes(words),
    form() {
      if (!fields().title) return null;
      return Object.fromEntries(Object.entries(fields()).map(([name, field]) => [name, field.value]));
    },
    async edit(values) {
      await click("Edit bounty");
      await fill(values);
    },
    async answer(error) {
      if (error) saves.at(-1).reject(error);
      else saves.at(-1).resolve();
      await settle();
    },
  };
}

for (const copy of copies) {
  const name = copy ? "Classic" : "Reader";

  test(`${name}: a refused save keeps the form open with the typed text`, async () => {
    const dialog = mount(copy);
    await dialog.edit(typed);
    await dialog.click("Save changes");
    await dialog.answer(new Error("Only admins can change the assignee or reward amount"));
    assert.deepEqual(dialog.form(), typed);
  });

  test(`${name}: a refused save shows the server's reason`, async () => {
    const dialog = mount(copy);
    await dialog.edit(typed);
    await dialog.click("Save changes");
    await dialog.answer(new Error("Edit window has expired"));
    assert.deepEqual(dialog.toasts, ["Failed to update bounty: Edit window has expired"]);
  });

  test(`${name}: the form is locked while saving and unlocked after a refusal`, async () => {
    const dialog = mount(copy);
    await dialog.edit(typed);
    const locked = () => ({
      save: Boolean(dialog.button("Save changes")?.disabled),
      cancel: Boolean(dialog.button("Cancel editing")?.disabled),
      ...Object.fromEntries(Object.entries(dialog.fields()).map(([field, props]) => [field, Boolean(props?.disabled)])),
    });
    const every = (value) => ({ save: value, cancel: value, title: value, description: value, amount: value, date: value });
    assert.deepEqual(locked(), every(false));
    await dialog.click("Save changes");
    assert.deepEqual(locked(), every(true));
    await dialog.answer(new Error("Edit window has expired"));
    assert.deepEqual(locked(), every(false));
  });

  test(`${name}: a corrected form can be saved after a refusal`, async () => {
    const dialog = mount(copy);
    await dialog.edit(typed);
    await dialog.click("Save changes");
    await dialog.answer(new Error("Only admins can change the assignee or reward amount"));
    await dialog.fill({ amount: "1" });
    await dialog.click("Save changes");
    assert.equal(dialog.saves.length, 2);
    assert.equal(dialog.saves[1].data.bountyAmount, 1);
    assert.equal(dialog.saves[1].data.description, typed.description);
    await dialog.answer();
    assert.equal(dialog.form(), null);
    assert.ok(dialog.shows(typed.description));
  });

  test(`${name}: a successful save closes the form and shows the new text`, async () => {
    const dialog = mount(copy);
    await dialog.edit(typed);
    await dialog.click("Save changes");
    await dialog.answer();
    assert.equal(dialog.form(), null);
    assert.ok(dialog.shows(typed.title) && dialog.shows(typed.description));
    assert.deepEqual(dialog.toasts, ["Bounty updated"]);
  });

  test(`${name}: Cancel after a refusal shows the saved bounty`, async () => {
    const dialog = mount(copy);
    await dialog.edit(typed);
    await dialog.click("Save changes");
    await dialog.answer(new Error("Edit window has expired"));
    await dialog.click("Cancel editing");
    assert.equal(dialog.form(), null);
    assert.ok(dialog.shows(saved.title) && dialog.shows(saved.description));
  });

  // The real updateBounty, cut out of the bounty context.
  const update = (fetch) => {
    const source = read(`${copy}lib/bounty-context.tsx`);
    const start = source.indexOf("  const updateBounty = async (");
    const end = source.indexOf("  const updateBountyStatus = async (");
    assert.ok(start > 0 && end > start);
    return new Function(
      "fetch", "currentUser", "backendUrl", "getAuthHeaders", "fetchBountyById", "applyBountyUpdate", "console",
      `${compile(source.slice(start, end))}; return updateBounty;`,
    )(fetch, creator, "", () => ({}), async () => null, () => {}, { error() {} });
  };

  test(`${name}: updateBounty passes on the server's reason`, async () => {
    const refuse = update(async () => ({ ok: false, json: async () => ({ error: "Title must be at most 200 characters" }) }));
    await assert.rejects(refuse("b1", { title: "x" }), { message: "Title must be at most 200 characters" });
  });

  test(`${name}: updateBounty still fails clearly without a readable reason`, async () => {
    const broken = update(async () => ({ ok: false, json: async () => JSON.parse("<html>") }));
    await assert.rejects(broken("b1", { title: "x" }), { message: "Failed to update bounty" });
    await update(async () => ({ ok: true }))("b1", { title: "x" });
  });
}

test("Classic: the description editor passes disabled on to its text field", () => {
  const jsx = (type, props) => ({ type, props });
  const component = new Proxy({}, { get: (_, name) => String(name) });
  const modules = { "react/jsx-runtime": { jsx, jsxs: jsx }, "@/workspace/lib/utils": { cn: () => "" } };
  const exported = {};
  new Function("require", "exports", compile(read("workspace/components/ui/markdown.tsx")))(
    (id) => modules[id] ?? component,
    exported,
  );
  const find = (node) =>
    node?.type === "Textarea" ? node : [node?.props?.children].flat().filter(Boolean).map(find).find(Boolean);
  const field = (disabled) => find(exported.MarkdownEditor({ id: "d", value: "", onChange() {}, disabled }));
  assert.equal(field(true).props.disabled, true);
  assert.ok(!field(undefined).props.disabled);
});
