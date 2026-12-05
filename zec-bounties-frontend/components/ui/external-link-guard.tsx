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

type PendingNavigation = {
  url: string;
  hostname: string;
  target: string;
};

/**
 * Intercepts clicks on external (cross-origin http/https) links anywhere in the
 * app and asks the user to confirm before navigating away. Internal links,
 * hash links, mailto/tel and downloads are left untouched.
 *
 * Links can opt out with `data-skip-external-guard`.
 */
export function ExternalLinkGuard() {
  const [pending, setPending] = useState<PendingNavigation | null>(null);

  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;

      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;

      if (anchor.dataset.skipExternalGuard !== undefined) return;
      if (anchor.hasAttribute("download")) return;

      const href = anchor.getAttribute("href");
      if (!href) return;

      let url: URL;
      try {
        url = new URL(href, window.location.href);
      } catch {
        return;
      }

      if (url.protocol !== "http:" && url.protocol !== "https:") return;
      if (url.origin === window.location.origin) return;

      event.preventDefault();
      event.stopPropagation();

      setPending({
        url: url.href,
        hostname: url.hostname,
        target: anchor.target || "",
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
