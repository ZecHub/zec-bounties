"use client";

import { ArrowUpRight, X } from "lucide-react";
import { LoginForm } from "@/components/auth/login-form";
import {
  Dialog,
  DialogClose,
  DialogContent,
} from "@/components/ui/dialog";
import { socialLinks } from "@/lib/social-links";

export function AuthDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        overlayClassName="bg-black/50"
        className="auth-dialog-classic w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-lg border-border bg-background p-6 shadow-lg sm:max-w-md"
      >
        <DialogClose className="absolute right-3 top-3 z-10 rounded-full p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-4 w-4" />
          <span className="sr-only">Close sign-in dialog</span>
        </DialogClose>

        <div className="mx-auto w-full max-w-sm">
          <LoginForm mode="modal" />

          <p className="mt-5 text-xs leading-5 text-muted-foreground">
            By using this website, you agree to our{" "}
            <a
              href="https://github.com/ZecHub/zec-bounties/blob/main/LICENSE"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-foreground underline decoration-primary/60 underline-offset-4 transition-colors hover:text-primary"
            >
              Terms of Use
            </a>{" "}
            and our{" "}
            <a
              href="/docs/privacy-payments"
              className="font-medium text-foreground underline decoration-primary/60 underline-offset-4 transition-colors hover:text-primary"
            >
              Privacy Policy
            </a>
            .
          </p>

          <div className="mt-5 flex flex-col items-start gap-2 border-t border-border/70 pt-4 min-[420px]:flex-row min-[420px]:items-center min-[420px]:justify-between">
            <span className="text-xs text-muted-foreground">Need help?</span>
            <a
              href={socialLinks.discord.href ?? "https://discord.gg/d4Dcn3GPGE"}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-foreground transition-colors hover:text-primary"
            >
              Reach out to us at Discord
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
