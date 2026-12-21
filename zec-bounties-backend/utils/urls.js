const MAX_LINKS = 5; // matches MAX_LINKS in the frontend lib/links.ts
const MAX_URL_LENGTH = 2048;

function isHttpUrl(value) {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) return false;
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

// Deliverables: one or more links separated by whitespace or commas.
// Stored one per line, the same format as the frontend's joinLinks().
function normalizeDeliverableLinks(raw) {
  if (raw == null) return { ok: true, value: null };
  const tokens = [
    ...new Set(
      String(raw)
        .split(/[\s,]+/)
        .filter(Boolean),
    ),
  ];
  if (tokens.length === 0) return { ok: true, value: null };
  if (tokens.length > MAX_LINKS) {
    return { ok: false, error: `At most ${MAX_LINKS} links are allowed` };
  }
  if (!tokens.every(isHttpUrl)) {
    return { ok: false, error: "Deliverable links must be valid http(s) URLs" };
  }
  return { ok: true, value: tokens.join("\n") };
}

// Single social link. A bare "x.com/team" gets https://, any other scheme
// (javascript:, data:, ...) is rejected. Returns null for empty input.
function normalizeHttpUrl(raw) {
  const v = typeof raw === "string" ? raw.trim() : "";
  if (!v) return { ok: true, value: null };
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
  return isHttpUrl(withScheme)
    ? { ok: true, value: withScheme }
    : { ok: false, error: "Links must be valid http(s) URLs" };
}

module.exports = {
  isHttpUrl,
  normalizeDeliverableLinks,
  normalizeHttpUrl,
  MAX_LINKS,
};
