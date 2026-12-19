import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/workspace/components/ui/badge";
import {
  ArrowRight,
  Coins,
  DollarSign,
  ListChecks,
  RefreshCw,
} from "lucide-react";

export const metadata: Metadata = {
  title: "Bounty amounts | ZEC Bounties Docs",
  description:
    "Guide for suggesting bounty rewards. The form takes ZEC only; use implicit USD intervals to pick a fair amount.",
};

const INTERVALS = [
  {
    band: "XS",
    usd: "$3–$6",
    work: "Typos, broken links, one-line data/chart fixes, trivial copy",
    card: "border-emerald-300/80 bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-950/40",
    badge: "bg-emerald-500 text-white",
    usdColor: "text-emerald-700 dark:text-emerald-300",
  },
  {
    band: "S",
    usd: "$6–$12",
    work: "Short wiki pages, translations, small docs PRs, simple helper + tests",
    card: "border-sky-300/80 bg-sky-50 dark:border-sky-500/40 dark:bg-sky-950/40",
    badge: "bg-sky-500 text-white",
    usdColor: "text-sky-700 dark:text-sky-300",
  },
  {
    band: "M",
    usd: "$12–$25",
    work: "Medium app changes, multi-section wiki, non-trivial chart/data fixes with tests",
    card: "border-amber-300/80 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-950/40",
    badge: "bg-amber-500 text-white",
    usdColor: "text-amber-700 dark:text-amber-300",
  },
  {
    band: "L",
    usd: "$50–$120",
    work: "Multi-file features, tooling, sustained research",
    card: "border-orange-300/80 bg-orange-50 dark:border-orange-500/40 dark:bg-orange-950/40",
    badge: "bg-orange-500 text-white",
    usdColor: "text-orange-700 dark:text-orange-300",
  },
  {
    band: "XL",
    usd: "$120–$220",
    work: "Large approved PRs, multi-day engineering, high-impact protocol-adjacent work",
    card: "border-violet-300/80 bg-violet-50 dark:border-violet-500/40 dark:bg-violet-950/40",
    badge: "bg-violet-500 text-white",
    usdColor: "text-violet-700 dark:text-violet-300",
  },
];

export default function BountyAmountsPage() {
  return (
    <div className="space-y-10">
      <div>
        <Badge
          variant="outline"
          className="mb-4 border-yellow-400/50 bg-yellow-50 text-yellow-800 dark:border-yellow-500/40 dark:bg-yellow-950/50 dark:text-yellow-200"
        >
          <ListChecks className="mr-1.5 h-3.5 w-3.5" />
          Suggestion guide
        </Badge>
        <h1 className="text-3xl font-extrabold tracking-tight">
          Bounty amounts
        </h1>
        <p className="mt-3 text-muted-foreground text-lg leading-relaxed">
          Guide for anyone creating or suggesting a bounty. The form only asks
          for a ZEC reward. There is no USD field.
        </p>
        <p className="mt-3 text-muted-foreground leading-relaxed">
          Use a USD interval when you pick that ZEC number so the reward stays
          fair as the rate moves. Payouts are always shielded ZEC. USD is only
          a planning unit.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-yellow-400/70 bg-gradient-to-br from-yellow-100 to-yellow-300 p-4 dark:border-yellow-400/40 dark:from-yellow-900/40 dark:to-yellow-700/20">
          <p className="flex items-center gap-2 text-sm font-semibold text-yellow-950 dark:text-yellow-100">
            <Coins className="h-4 w-4" />
            What you enter
          </p>
          <p className="mt-1 text-sm text-yellow-900/90 dark:text-yellow-100/80">
            Reward (ZEC) — the only amount field on the form.
          </p>
        </div>
        <div className="rounded-xl border border-yellow-300/70 bg-gradient-to-br from-yellow-50 to-amber-100 p-4 dark:border-yellow-500/30 dark:from-yellow-950/50 dark:to-amber-950/30">
          <p className="flex items-center gap-2 text-sm font-semibold text-yellow-900 dark:text-yellow-200">
            <DollarSign className="h-4 w-4" />
            What you use to choose it
          </p>
          <p className="mt-1 text-sm text-yellow-800/90 dark:text-yellow-200/80">
            Implicit USD band ÷ current ZEC/USD spot.
          </p>
        </div>
      </div>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Suggesting an amount</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
          <li>Match the work to an interval below.</li>
          <li>
            Pick a USD target inside that band — not automatically the top.
            Prefer the lower half.
          </li>
          <li>
            Look up a public ZEC/USD spot (CoinGecko, Coinbase, Kraken, or
            Binance).
          </li>
          <li>
            Convert with{" "}
            <code className="text-foreground">usd_target / zec_usd_spot</code>.
          </li>
          <li>
            Type that ZEC value into <strong>Reward (ZEC)</strong>. Round to 4
            decimal places.
          </li>
          <li>
            Optional but useful: mention the USD band and the spot you used in
            the description so reviewers can check the conversion.
          </li>
        </ol>
        <div className="rounded-xl border border-primary/30 bg-gradient-to-r from-primary/10 via-sky-500/10 to-violet-500/10 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">
            Example
          </p>
          <p className="mt-2 text-sm text-foreground">
            Short wiki page, S band, $8 target, spot $750 / ZEC → enter{" "}
            <strong>0.0107 ZEC</strong>.
          </p>
        </div>
        <p className="text-sm text-muted-foreground leading-relaxed">
          If you only remember old frozen tips (0.05 ZEC newsletter, 0.08 ZEC
          wiki), those were snapshots at an older rate. Convert from the USD
          interval instead.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Suggested intervals</h2>
        <p className="text-sm text-muted-foreground leading-relaxed">
          These are what you should propose. Admins can still adjust before the
          bounty goes live. Default to the lower half of the band.
        </p>
        <div className="grid gap-3">
          {INTERVALS.map((row) => (
            <div
              key={row.band}
              className={`rounded-xl border p-4 ${row.card}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex h-7 min-w-10 items-center justify-center rounded-full px-2 text-xs font-bold ${row.badge}`}
                >
                  {row.band}
                </span>
                <span className={`text-lg font-extrabold ${row.usdColor}`}>
                  {row.usd}
                </span>
                <span className="text-xs text-muted-foreground">
                  implicit USD
                </span>
              </div>
              <p className="mt-2 text-sm text-foreground/90">{row.work}</p>
            </div>
          ))}
        </div>
        <p className="text-sm text-muted-foreground leading-relaxed">
          Stay inside the band. Pure AI-scaffolded or near-mechanical PRs
          should land in XS or be merged unpaid.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">The form only stores ZEC</h2>
        <p className="text-sm text-muted-foreground leading-relaxed">
          zec-bounties does not price in dollars and does not refresh the
          reward by itself. Whatever you enter in Reward (ZEC) is what the
          board shows and what a payout sends.
        </p>
        <p className="text-sm text-muted-foreground leading-relaxed">
          If the dollar rate has moved a lot between listing and pay, edit the
          ZEC field before authorizing payment so the implicit USD value is
          still in the same band.
        </p>
        <div className="rounded-xl border bg-muted/40 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <RefreshCw className="h-4 w-4" />
            Recompute when any of these is true
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Spot has moved ≥ 20% from the rate you used</li>
            <li>More than 7 days since you set the amount</li>
            <li>Payment is about to run</li>
          </ul>
        </div>
        <div className="rounded-xl border p-4 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">Worked example</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Suggested: $8 (S) at $500 / ZEC → listed 0.0160 ZEC</li>
            <li>Payout week: spot $750 / ZEC → change the reward to 0.0107 ZEC</li>
            <li>Same implied dollar value; different ZEC quantity</li>
          </ul>
        </div>
        <p className="text-sm text-muted-foreground leading-relaxed">
          If ZEC falls, the ZEC number should go up. Fund the paying wallet for
          that case. Do not change the implied USD band after assignment unless
          scope changed.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Rounding</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Enter ZEC to 4 decimal places.</li>
          <li>
            Prefer rounding so the implied USD value does not sit more than
            about $1 under the target you chose.
          </li>
          <li>Do not post dust below 0.0001 ZEC.</li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Hunters</h2>
        <p className="text-sm text-muted-foreground leading-relaxed">
          You will see a ZEC amount on the card, not a dollar amount. That ZEC
          number was chosen with the intervals above. If the listing looks off
          relative to the work, ask the creator or an admin which band they
          meant.
        </p>
      </section>

      <div className="flex flex-wrap gap-4 border-t pt-6">
        <Link
          href="/docs/creators"
          className="inline-flex items-center text-sm font-medium text-primary hover:underline"
        >
          Creators
          <ArrowRight className="ml-1 h-4 w-4" />
        </Link>
        <Link
          href="/docs/faq"
          className="inline-flex items-center text-sm font-medium text-primary hover:underline"
        >
          FAQ
          <ArrowRight className="ml-1 h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}
