import { backendUrl } from "@/lib/configENV";
import { resolveInterfaceStyle } from "@/lib/interface-styles";

// The callback page accepts a token only together with the state this tab
// sent, so a link that carries someone else's token cannot sign a user in.
// Both providers share one state key: the callback check is provider-agnostic.
const STATE_KEY = "githubLoginState";

// 32 random bytes as hex, matching the backend's LOGIN_STATE format check.
function makeLoginState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function startGithubLogin() {
  const state = makeLoginState();
  sessionStorage.setItem(STATE_KEY, state);
  const interfaceStyle = resolveInterfaceStyle(
    localStorage.getItem("interfaceStyle"),
  );
  window.location.assign(
    `${backendUrl}/auth/github?state=${encodeURIComponent(state)}&interfaceStyle=${interfaceStyle}`,
  );
}

export function startDiscordLogin() {
  const state = makeLoginState();
  sessionStorage.setItem(STATE_KEY, state);
  window.location.assign(`${backendUrl}/auth/discord?state=${state}`);
}

export function readGithubLoginState(): string | null {
  return sessionStorage.getItem(STATE_KEY);
}

export function clearGithubLoginState() {
  sessionStorage.removeItem(STATE_KEY);
}

/**
 * Map OAuth / callback error codes (from ?error=) to user-facing messages.
 * Used by the login form so failures are not silent.
 */
export function getGithubOAuthErrorMessage(code: string | null): string | null {
  if (!code) return null;
  switch (code) {
    case "missing_token":
      return "Sign-in did not complete. Please try again.";
    case "invalid_state":
      return "Sign-in state did not match. Please try again.";
    case "invalid_token":
      return "Session verification failed. Please try again.";
    case "oauth_failed":
    case "oauth_cancelled":
      return "GitHub sign-in was cancelled or failed.";
    case "no_email":
      return "A verified GitHub email is required.";
    case "account_mismatch":
    case "account_exists":
      return "This GitHub account cannot be linked.";
    default:
      return "Sign-in failed. Please try again.";
  }
}
