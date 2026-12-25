"use client";

import { useEffect, useState } from "react";

type Quote = {
  price: number;
  /** Percent change over the last 24 hours, or null if the source lacks it. */
  change24h: number | null;
};

type PriceSource = {
  name: string;
  url: string;
  parse: (data: any) => Quote;
};

// Tried in order; first valid price wins.
const PRICE_SOURCES: PriceSource[] = [
  {
    name: "coinbase",
    url: "https://api.exchange.coinbase.com/products/ZEC-USD/stats",
    parse: (d) => {
      const price = parseFloat(d?.last);
      const open = parseFloat(d?.open); // price 24 hours ago
      return { price, change24h: ((price - open) / open) * 100 };
    },
  },
  {
    name: "kraken",
    url: "https://api.kraken.com/0/public/Ticker?pair=ZECUSD",
    // Kraken's open is since midnight UTC, not 24h ago, so no change here
    parse: (d) => ({
      price: parseFloat(Object.values<any>(d?.result ?? {})[0]?.c?.[0]),
      change24h: null,
    }),
  },
  {
    name: "binance", // USDT, not true USD; blocked in some regions
    url: "https://api.binance.com/api/v3/ticker/24hr?symbol=ZECUSDT",
    parse: (d) => ({
      price: parseFloat(d?.lastPrice),
      change24h: parseFloat(d?.priceChangePercent),
    }),
  },
];

const CACHE_TTL_MS = 60_000;
/** Just over the cache time, so each refresh really refetches. */
export const PRICE_REFRESH_MS = CACHE_TTL_MS + 5_000;
const REQUEST_TIMEOUT_MS = 5_000;

type PriceState = {
  price: number | null;
  change24h: number | null;
  isLoading: boolean;
  error: string | null;
};

// Module-level cache so every card on the page shares one fetch.
let cachedQuote: Quote | null = null;
let cachedAt = 0;
let inFlight: Promise<Quote> | null = null;
const subscribers = new Set<(quote: Quote) => void>();

async function fetchFromSources(): Promise<Quote> {
  for (const source of PRICE_SOURCES) {
    try {
      const res = await fetch(source.url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) continue;
      const { price, change24h } = source.parse(await res.json());
      if (!Number.isFinite(price) || price <= 0) continue;
      return {
        price,
        change24h: Number.isFinite(change24h) ? change24h : null,
      };
    } catch {
      // network/CORS/timeout: try the next source
    }
  }
  throw new Error("All ZEC price sources failed");
}

/** Fetches a new price if the cached one is stale, and updates every user of it. */
export async function refreshZecPrice(): Promise<Quote> {
  const now = Date.now();

  if (cachedQuote !== null && now - cachedAt < CACHE_TTL_MS) {
    return cachedQuote;
  }

  if (inFlight) return inFlight;

  inFlight = fetchFromSources()
    .then((quote) => {
      cachedQuote = quote;
      cachedAt = Date.now();
      subscribers.forEach((cb) => cb(quote));
      return quote;
    })
    .catch((err) => {
      // A stale price is better than an error in the UI.
      if (cachedQuote !== null) return cachedQuote;
      throw err;
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}

export function useZecPrice(): PriceState {
  const [quote, setQuote] = useState<Quote | null>(cachedQuote);
  const [isLoading, setIsLoading] = useState(cachedQuote === null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const onUpdate = (q: Quote) => {
      if (!cancelled) setQuote(q);
    };
    subscribers.add(onUpdate);

    refreshZecPrice()
      .then((q) => {
        if (!cancelled) {
          setQuote(q);
          setIsLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to fetch ZEC price",
          );
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
      subscribers.delete(onUpdate);
    };
  }, []);

  return {
    price: quote?.price ?? null,
    change24h: quote?.change24h ?? null,
    isLoading,
    error,
  };
}
