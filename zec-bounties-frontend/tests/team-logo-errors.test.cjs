const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

// When the server refuses a logo change, team settings must show the reason.
// Runs the real handlers from both copies of the team page (Reader and Classic).
const pages = ["app/teams/[teamId]/page.tsx", "app/workspace/teams/[teamId]/page.tsx"];

function mount(page, error) {
  const source = fs.readFileSync(path.resolve(__dirname, "..", page), "utf8");
  const start = source.indexOf("const handleLogoSelect = async");
  const end = source.indexOf("const handleSave = async", start);
  assert.ok(start >= 0 && end > start, `cannot find the logo handlers in ${page}`);
  const { outputText } = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
  });
  const toasts = [];
  const request = async () => {
    if (error) throw error;
  };
  const scope = {
    team: { id: "t1" },
    setLogoUploading: () => {},
    uploadTeamLogo: request,
    removeTeamLogo: request,
    toast: { error: (title, options) => toasts.push([title, options?.description]) },
    console: { error: () => {} },
  };
  const handlers = new Function(
    ...Object.keys(scope),
    `${outputText}; return { handleLogoSelect, handleLogoRemove };`,
  )(...Object.values(scope));
  return { ...handlers, toasts };
}

const pick = () => ({ target: { files: [{ name: "logo.png" }], value: "logo.png" } });

for (const page of pages) {
  test(`${page}: a refused logo upload shows the server's reason`, async () => {
    const settings = mount(page, new Error("Image is too large."));
    await settings.handleLogoSelect(pick());
    assert.deepEqual(settings.toasts, [["Failed to upload logo", "Image is too large."]]);
  });

  test(`${page}: a refused logo removal shows the server's reason`, async () => {
    const settings = mount(page, new Error("Team not found"));
    await settings.handleLogoRemove();
    assert.deepEqual(settings.toasts, [["Failed to remove logo", "Team not found"]]);
  });

  test(`${page}: a successful logo change shows no error`, async () => {
    const settings = mount(page);
    await settings.handleLogoSelect(pick());
    await settings.handleLogoRemove();
    assert.deepEqual(settings.toasts, []);
  });
}
