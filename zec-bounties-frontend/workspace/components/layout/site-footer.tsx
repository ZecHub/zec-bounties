import Image from "next/image";
import Link from "next/link";
import { Github, Mail } from "lucide-react";
import {
  FooterChristmasTop,
  FooterChristmasBottom,
  FooterLogoHat,
} from "@/workspace/components/layout/footer-christmas";

type FooterLink = {
  label: string;
  href: string;
  external?: boolean;
};

type FooterColumn = {
  title: string;
  links: FooterLink[];
};

const columns: FooterColumn[] = [
  {
    title: "Opportunities",
    links: [
      { label: "Bounties", href: "/" },
      { label: "Leaderboard", href: "/leaderboard" },
    ],
  },
  {
    title: "Categories",
    links: [
      { label: "Development", href: "/home/?category=Web+Development" },
      { label: "Design", href: "/home/?category=Design+and+Videos" },
      { label: "Writing", href: "/home/?category=Writing+and+Docs" },
      // { label: "Others", href: "/home/?category=other" },
    ],
  },
  {
    title: "About",
    links: [
      { label: "ZecHub", href: "https://zechub.wiki", external: true },
      // { label: "FAQ", href: "/faq" },
      // { label: "Terms", href: "/terms" },
      // { label: "Privacy Policy", href: "/privacy" },
    ],
  },
];

const iconClass =
  "text-muted-foreground transition-opacity duration-200 hover:opacity-80";

export function SiteFooter() {
  return (
    <footer
      data-site-footer
      className="relative mt-auto border-t border-border bg-background"
    >
      <FooterChristmasTop />
      <div className="mx-auto max-w-7xl px-4 py-8">
        <div className="flex flex-col items-start justify-between md:flex-row">
          {/* Brand */}
          <div className="mb-8 flex max-w-[540px] flex-col md:mb-0">
            <div className="mb-4 flex items-center gap-2">
              <span className="relative">
                <FooterLogoHat />
                <Image
                  src="/ZecHubBlue.png"
                  alt="ZEC Bounties"
                  width={24}
                  height={24}
                />
              </span>
              <span className="font-mono font-semibold">ZEC Bounties</span>
            </div>
            <p className="mb-6 text-sm text-muted-foreground">
              Discover bounties and grants across the Zcash ecosystem, earn
              shielded ZEC for your contributions, and keep your privacy while
              you do it.
            </p>
            <div className="flex items-center gap-4">
              <a
                href="https://github.com/ZecHub"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="GitHub"
                className={iconClass}
              >
                <Github className="size-5" />
              </a>
              <a
                href="https://x.com/ZecHub"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="X"
                className={iconClass}
              >
                <svg
                  viewBox="0 0 512 512"
                  fill="currentColor"
                  className="size-5"
                  aria-hidden="true"
                >
                  <path d="M389.2 48h70.6L305.6 224.2 487 464H345L233.7 318.6 106.5 464H35.8L200.7 275.5 26.8 48H172.4L272.9 180.9 389.2 48zM364.4 421.8h39.1L151.1 88h-42L364.4 421.8z" />
                </svg>
              </a>
              {/* <a
                href="mailto:hello@zechub.wiki"
                aria-label="Email"
                className={iconClass}
              >
                <Mail className="size-5" />
              </a> */}
            </div>
            {/* <p className="mt-6 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Powered by Zcash
            </p> */}
          </div>

          {/* Link columns */}
          <div className="flex w-full flex-wrap justify-start gap-6 md:w-auto md:justify-end md:gap-16">
            {columns.map((col) => (
              <div key={col.title} className="flex flex-col items-start">
                <p className="mb-2 text-xs font-medium uppercase text-muted-foreground/70">
                  {col.title}
                </p>
                <div className="flex flex-col space-y-2">
                  {col.links.map((l) => (
                    <Link
                      key={l.label}
                      href={l.href}
                      className="text-sm text-muted-foreground hover:text-foreground"
                      {...(l.external && {
                        target: "_blank",
                        rel: "noopener noreferrer",
                      })}
                    >
                      {l.label}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom bar */}
      <div className="bg-muted py-4">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            © {new Date().getFullYear()} ZecHub. All rights reserved.
          </p>
          <FooterChristmasBottom />
        </div>
      </div>
    </footer>
  );
}
