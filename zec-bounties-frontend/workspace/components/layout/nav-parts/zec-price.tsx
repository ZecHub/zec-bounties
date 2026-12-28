"use client";

import { useEffect } from "react";
import {
  PRICE_REFRESH_MS,
  refreshZecPrice,
  useZecPrice,
} from "@/workspace/hooks/useZecPrice";
import { cn } from "@/workspace/lib/utils";

const PRICE_TREND_URL = "https://zechub.wiki/dashboard?tab=price";

/** ZEC/USD price and 24h change, as in the ZecHub wiki header. */
export function ZecPrice({ className }: { className?: string }) {
  const { price, change24h } = useZecPrice();

  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) refreshZecPrice().catch(() => {});
    }, PRICE_REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  // Nothing to show while loading or if every price source is down
  if (price === null) return null;

  const up = (change24h ?? 0) >= 0;
  return (
    <a
      href={PRICE_TREND_URL}
      target="_blank"
      rel="noopener noreferrer"
      title="View ZEC price trend"
      className={cn(
        "flex items-center gap-2 whitespace-nowrap rounded-md px-2 py-1.5 font-mono text-sm transition-colors hover:bg-accent",
        className,
      )}
    >
      <span className="font-medium text-muted-foreground">ZEC</span>
      <span className="font-semibold tabular-nums">
        ${price.toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}
      </span>
      {change24h !== null && (
        <span
          className={cn(
            "tabular-nums",
            up
              ? "text-emerald-700 dark:text-emerald-400"
              : "text-red-700 dark:text-red-400",
          )}
        >
          {up ? "+" : ""}
          {change24h.toFixed(1)}%
          <span className="sr-only"> in 24 hours</span>
        </span>
      )}
      <span className="sr-only">View price trend</span>
    </a>
  );
}
