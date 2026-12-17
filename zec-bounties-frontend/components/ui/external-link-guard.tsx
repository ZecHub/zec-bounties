"use client";

import { useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ExternalLink } from "lucide-react";
import { backendUrl } from "@/lib/configENV";
import {
  classifyExternalLinkClick,
  resolveTrustedOrigins,
} from "@/lib/external-link-policy";

const trustedOrigins = resolveTrustedOrigins(backendUrl);

type PendingNavigation = {
  url: string;
  hostname: string;
  target: string;
};

/**
 * Intercepts clicks on external (cross-origin http/https) links anywhere in the
 * app and asks the user to confirm before navigating away. Internal links,
 * hash links, mailto/tel, downloads and trusted first-party origins are left
 * untouched.
 *
 * Links can opt out with `data-skip-external-guard`.
 */
export function ExternalLinkGuard() {
  const [pending, setPending] = useState<PendingNavigation | null>(null);

  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;

      const decision = classifyExternalLinkClick({
        href: anchor.getAttribute("href"),
        currentHref: window.location.href,
        skipGuard: anchor.dataset.skipExternalGuard !== undefined,
        download: anchor.hasAttribute("download"),
        target: anchor.target,
        button: event.button,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        defaultPrevented: event.defaultPrevented,
        trustedOrigins,
      });

      if (!decision.intercept) return;

      // Hold the navigation only. Stopping propagation here (capture phase,
      // on the document) would also stop the link's own React onClick, e.g.
      // the admin team-verification dialog counting reviewed links.
      event.preventDefault();

      setPending({
        url: decision.url,
        hostname: decision.hostname,
        target: decision.target,
      });
    };

    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, []);

  const handleContinue = () => {
    const destination = pending;
    setPending(null);
    if (!destination) return;
    if (destination.target === "_self") {
      window.location.href = destination.url;
      return;
    }
    window.open(destination.url, destination.target || "_blank", "noopener,noreferrer");
  };

  return (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) setPending(null);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <ExternalLink className="h-4 w-4" />
            Leaving ZEC Bounties
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>You&apos;re about to open an external website:</p>
              <p className="break-all rounded-md bg-muted px-2 py-1.5 font-mono text-xs text-foreground">
                {pending?.url}
              </p>
              <p className="text-xs">
                Only continue if you trust <strong>{pending?.hostname}</strong>.
                Never enter your seed phrase or spending key on another site.
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={handleContinue}>
            Continue
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
