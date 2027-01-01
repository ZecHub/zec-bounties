const prisma = require("../prisma/client");

const DEFAULT_MODE = "threshold";
const DEFAULT_THRESHOLD = 5;
const VALID_MODES = new Set(["closed", "open", "threshold"]);

let cache = null;
let cacheAt = 0;
const CACHE_MS = 10_000;

async function loadSettings() {
  const now = Date.now();
  if (cache && now - cacheAt < CACHE_MS) return cache;

  const rows = await prisma.platformSetting.findMany({
    where: { key: { in: ["suggestionMode", "suggestionThreshold"] } },
  });
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));

  const mode = VALID_MODES.has(map.suggestionMode)
    ? map.suggestionMode
    : DEFAULT_MODE;
  const stored = parseInt(map.suggestionThreshold, 10);
  // Saving "closed" or "open" stores 0 as a placeholder, not as a choice.
  const threshold =
    Number.isNaN(stored) || (mode !== "threshold" && stored === 0)
      ? DEFAULT_THRESHOLD
      : Math.max(0, stored);

  cache = { mode, threshold };
  cacheAt = now;
  return cache;
}

function invalidateSuggestionSettingsCache() {
  cache = null;
  cacheAt = 0;
}

async function getSuggestionSettings() {
  return loadSettings();
}

async function setSuggestionSettings({ mode, threshold }) {
  if (!VALID_MODES.has(mode)) {
    throw new Error("Invalid suggestion mode");
  }
  const t = Math.max(0, Math.floor(Number(threshold) || 0));

  await prisma.$transaction([
    prisma.platformSetting.upsert({
      where: { key: "suggestionMode" },
      update: { value: mode },
      create: { key: "suggestionMode", value: mode },
    }),
    prisma.platformSetting.upsert({
      where: { key: "suggestionThreshold" },
      update: { value: String(t) },
      create: { key: "suggestionThreshold", value: String(t) },
    }),
  ]);

  invalidateSuggestionSettingsCache();
  return { mode, threshold: t };
}

module.exports = {
  getSuggestionSettings,
  setSuggestionSettings,
  invalidateSuggestionSettingsCache,
  VALID_MODES,
};
