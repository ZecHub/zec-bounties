import type React from "react";
import { Suspense } from "react";
import { BountyProvider } from "@/workspace/lib/bounty-context";
import { PushNotificationInit } from "@/workspace/components/push-notification-init";
import { ExternalLinkGuard } from "@/workspace/components/ui/external-link-guard";
import { ChristmasBackground } from "@/workspace/components/christmas-background";
import { DailyFactsDialog } from "@/workspace/components/daily-facts-dialog";
import { SiteFooter } from "@/workspace/components/layout/site-footer";

export default function WorkspaceLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <>
      <ChristmasBackground />
      <Suspense fallback={<div>Loading...</div>}>
        <BountyProvider>
          <PushNotificationInit />
          <ExternalLinkGuard />
          <DailyFactsDialog />
          <div className="flex min-h-screen flex-col">
            <div className="flex-1">{children}</div>
            <SiteFooter />
          </div>
        </BountyProvider>
      </Suspense>
    </>
  );
}
