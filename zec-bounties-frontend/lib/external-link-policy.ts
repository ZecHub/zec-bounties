export type ExternalLinkIgnoreReason =
  | "default-prevented" | "non-primary-button" | "modified-click" | "opted-out"
  | "download" | "no-href" | "invalid-url" | "non-http" | "same-origin" | "trusted-origin";
export type ExternalLinkDecision =
  | { intercept: false; reason: ExternalLinkIgnoreReason }
  | { intercept: true; url: string; hostname: string; target: string };
export interface ExternalLinkClick {
  href: string | null | undefined;
  currentHref: string;
  skipGuard?: boolean;
  download?: boolean;
  target?: string | null;
  button?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  defaultPrevented?: boolean;
  trustedOrigins?: readonly string[];
}
const HTTP_PROTOCOLS = new Set(["http:", "https:"]);
export const DEFAULT_TRUSTED_ORIGINS: readonly string[] = ["https://zechub.wiki", "https://www.zechub.wiki"];
export function resolveTrustedOrigins(backendUrl?: string | null, extra: readonly string[] = []): string[] {
  const origins = new Set<string>(DEFAULT_TRUSTED_ORIGINS);
  for (const origin of extra) origins.add(origin);
  if (backendUrl) {
    try { origins.add(new URL(backendUrl).origin); } catch {}
  }
  return Array.from(origins);
}
export function classifyExternalLinkClick(input: ExternalLinkClick): ExternalLinkDecision {
  if (input.defaultPrevented) return { intercept: false, reason: "default-prevented" };
  if (input.button && input.button !== 0) return { intercept: false, reason: "non-primary-button" };
  if (input.metaKey || input.ctrlKey || input.shiftKey) return { intercept: false, reason: "modified-click" };
  if (input.skipGuard) return { intercept: false, reason: "opted-out" };
  if (input.download) return { intercept: false, reason: "download" };
  if (!input.href) return { intercept: false, reason: "no-href" };
  let url: URL;
  let current: URL;
  try { url = new URL(input.href, input.currentHref); current = new URL(input.currentHref); }
  catch { return { intercept: false, reason: "invalid-url" }; }
  if (!HTTP_PROTOCOLS.has(url.protocol)) return { intercept: false, reason: "non-http" };
  if (url.origin === current.origin) return { intercept: false, reason: "same-origin" };
  if ((input.trustedOrigins ?? DEFAULT_TRUSTED_ORIGINS).includes(url.origin)) return { intercept: false, reason: "trusted-origin" };
  return { intercept: true, url: url.toString(), hostname: url.hostname, target: input.target ?? "" };
}
