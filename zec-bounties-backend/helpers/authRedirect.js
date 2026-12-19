// Build the post-login redirect to the SPA auth callback.
//
// The session token MUST go in the URL FRAGMENT (#...), never the query string.
// A fragment is not sent to any server (so the 7-day bearer can't land in
// access/proxy logs) and is not included in the Referer header when the callback
// page loads third-party resources. The CSRF `state` nonce is not secret and
// stays in the query, where the SPA reads it.
//
// @param {string} frontendUrl
// @param {string} token
// @param {string|null|undefined} state
// @param {string|null|undefined} provider
// @returns {string}
function buildCallbackRedirect(
  frontendUrl,
  token,
  state,
  provider,
  interfaceStyle,
) {
  const params = new URLSearchParams();
  if (state) params.set("state", state);
  if (provider) params.set("provider", provider);
  const query = params.toString();
  const callbackPath =
    interfaceStyle === "classic" ? "/workspace/auth/callback" : "/auth/callback";
  return `${frontendUrl}${callbackPath}${query ? `?${query}` : ""}#token=${token}`;
}

module.exports = { buildCallbackRedirect };
