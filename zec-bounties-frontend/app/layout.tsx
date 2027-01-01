import type React from "react";
import type { Metadata } from "next";
import { Geist, Geist_Mono, Inter, JetBrains_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { AppPreloader } from "@/components/app-preloader";
import { ThemeProvider } from "@/components/theme-provider";
import { Suspense } from "react";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";
import { ColorThemeProvider } from "@/components/theme/color-theme-provider";
import { DEFAULT_INTERFACE_STYLE } from "@/lib/interface-styles";
import { NewYearCelebration } from "@/components/new-year-celebration";

const jetBrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
});
const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-classic-sans",
});
const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-classic-mono",
});
const inter = Inter({
  subsets: ["latin"],
  variable: "--font-body",
});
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

// The unused Reader pages outside app/workspace can't be prerendered. Remove
// this line once they are deleted.
export const dynamic = "force-dynamic";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-interface={DEFAULT_INTERFACE_STYLE}
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
                      try {
                        var t = localStorage.getItem('colorTheme');
                        if (t) document.documentElement.setAttribute('data-color-theme', t);
                        var i = localStorage.getItem('interfaceStyle');
                        if (i === 'classic' || i === 'reader') document.documentElement.setAttribute('data-interface', i);
                        if (localStorage.getItem('bannerStyle') === 'compact') document.documentElement.setAttribute('data-banner', 'compact');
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
        className={`${jetBrainsMono.variable} ${geistMono.variable} ${geistSans.variable} ${inter.variable} ${headingFont.variable} font-sans antialiased`}
      >
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
          <ColorThemeProvider>
            <NewYearCelebration />
            <Suspense fallback={<AppPreloader />}>
              {children}
              <Toaster position="top-right" />
            </Suspense>
          </ColorThemeProvider>
          <Analytics />
        </ThemeProvider>
      </body>
    </html>
  );
}
