import type React from "react";
import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { BountyProvider } from "@/lib/bounty-context";
import { ZAddressProvider } from "@/components/address/zaddress-integration-hook";
import { ThemeProvider } from "@/components/theme-provider";
import { Suspense } from "react";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";
import { ColorThemeProvider } from "@/components/theme/color-theme-provider";
import { PushNotificationInit } from "@/components/push-notification-init";
import { ExternalLinkGuard } from "@/components/ui/external-link-guard";
import { ChristmasBackground } from "@/components/christmas-background";
import { DailyFactsDialog } from "@/components/daily-facts-dialog";
import { NewYearCelebration } from "@/components/new-year-celebration";
import { SiteFooter } from "@/components/layout/site-footer";

// Same fonts as the ZecHub wiki: Inter for text, JetBrains Mono for headings
const inter = Inter({ subsets: ["latin"], variable: "--font-body" });
const headingFont = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-heading",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://bounties.zechub.wiki"),
  title: "ZEC Bounties | Bounty Platform",
  description:
    "ZEC Bounties is a privacy-first bounty platform for the Zcash cryptocurrency (ZEC). Zcash is a digital currency providing censorship-resistant, secure, and private payments. ZEC Bounties enables bug bounties, community rewards, development incentives, and contributor programs designed to support innovation and growth across the Zcash ecosystem. It is a great way to earn Zcash (ZEC)",
  manifest: "/manifest.json",
  openGraph: {
    title: "ZEC Bounties | Bounty Platform",
    description:
      "Privacy-first bounty platform for the Zcash ecosystem. Earn ZEC for open source contributions, bug bounties, and development grants.",
    url: "https://bounties.zechub.wiki",
    siteName: "ZEC Bounties",
    images: [
      {
        url: "/og/og-card-dark.png",
        width: 1200,
        height: 630,
        alt: "ZEC Bounties - Privacy-First Bounties for the Zcash Ecosystem",
      },
      {
        url: "/og/og-card-light.png",
        width: 1200,
        height: 630,
        alt: "ZEC Bounties - Light Theme Preview",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "ZEC Bounties | Privacy-First Bounty Platform",
    description:
      "Contribute to open source tasks and earn shielded ZEC payouts on the ZEC Bounties platform.",
    images: ["/og/og-card-dark.png"],
    creator: "@ZecHub",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
                      try {
                        var t = localStorage.getItem('colorTheme');
                        if (t) document.documentElement.setAttribute('data-color-theme', t);
                      } catch (e) {}
                    `,
          }}
        />
        {/* Structured Data for SEO */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "WebSite",
              name: "ZEC Bounties",
              url: "https://bounties.zechub.wiki",
              description:
                "ZEC Bounties is a privacy-first platform for Zcash bug bounties, crypto rewards, and community contributions.",
            }),
          }}
        />
        {/* Optional: Meta robots */}
        <meta name="robots" content="index, follow" />
        <meta name="theme-color" content="#0a0a0a" />
        <link rel="apple-touch-icon" href="/icon-192.png" />
      </head>
      <body
        className={`${inter.variable} ${headingFont.variable} font-sans antialiased`}
      >
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
          <ColorThemeProvider>
            <ChristmasBackground />
            <NewYearCelebration />
            <Suspense fallback={<div>Loading...</div>}>
              <BountyProvider>
                {/* <ZAddressProvider> */}
                <PushNotificationInit />
                <ExternalLinkGuard />
                <DailyFactsDialog />
                <div className="flex min-h-screen flex-col">
                  <div className="flex-1">{children}</div>
                  <SiteFooter />
                </div>
                {/* </ZAddressProvider> */}
                <Toaster position="top-right" />
              </BountyProvider>
            </Suspense>
          </ColorThemeProvider>
          <Analytics />
        </ThemeProvider>
      </body>
    </html>
  );
}
