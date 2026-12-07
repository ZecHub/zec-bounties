export type ExternalLinkIgnoreReason =
  | "default-prevented"
  | "non-primary-button"
  | "modified-click"
  | "opted-out"
  | "download"
  | "no-href"
  | "invalid-url"
  | "non-http"
  | "same-origin"
  | "trusted-origin";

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

export const DEFAULT_TRUSTED_ORIGINS: readonly string[] = [
  "https://zechub.wiki",
  "https://www.zechub.wiki",
];

export function resolveTrustedOrigins(
  backendUrl?: string | null,
  extra: readonly string[] = [],
): string[] {
  const origins = new Set<string>(DEFAULT_TRUSTED_ORIGINS);
  for (const origin of extra) origins.add(origin);
  if (backendUrl) {
    try {
      origins.add(new URL(backendUrl).origin);
    } catch {
      // Ignore a malformed backend URL; it simply is not trusted.
    }
  }
  return [...origins];
}

export function classifyExternalLinkClick(
  click: ExternalLinkClick,
): ExternalLinkDecision {
  if (click.defaultPrevented)
    return { intercept: false, reason: "default-prevented" };
  if ((click.button ?? 0) !== 0)
    return { intercept: false, reason: "non-primary-button" };
  if (click.metaKey || click.ctrlKey || click.shiftKey)
    return { intercept: false, reason: "modified-click" };
  if (click.skipGuard) return { intercept: false, reason: "opted-out" };
  if (click.download) return { intercept: false, reason: "download" };
  if (!click.href) return { intercept: false, reason: "no-href" };

  let current: URL;
  try {
    current = new URL(click.currentHref);
  } catch {
    return { intercept: false, reason: "invalid-url" };
  }

  let url: URL;
  try {
    url = new URL(click.href, current.href);
  } catch {
    return { intercept: false, reason: "invalid-url" };
  }

  if (!HTTP_PROTOCOLS.has(url.protocol))
    return { intercept: false, reason: "non-http" };
  if (url.origin === current.origin)
    return { intercept: false, reason: "same-origin" };
  if (click.trustedOrigins?.includes(url.origin))
    return { intercept: false, reason: "trusted-origin" };

  return {
    intercept: true,
    url: url.href,
    hostname: url.hostname,
    target: click.target ?? "",
  };
}
