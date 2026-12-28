"use client";

import { useEffect, useState } from "react";
import { holidayNow } from "@/lib/holiday-clock";

/* ------------------------------------------------------------------ */
/* Season                                                              */
/* ------------------------------------------------------------------ */

/** Set to false to force the regular loader all year. */
const ENABLE_CHRISTMAS_LOADER = true;

/** Dec 1 – Dec 31 (local time): Christmas hands over to New Year at midnight. */
export function isChristmasSeason(date = holidayNow()): boolean {
  return date.getMonth() === 11 && date.getDate() <= 26;
}

const GOLD = "#f4b728";
const CORE = "#fff4cc";

/**
 * Lightning-bolt "Z": top bar, a jagged lightning diagonal, bottom bar.
 * Drawn as one stroke so a spark can travel along it.
 */
const BOLT_PATH = "M22 22 H98 L58 60 H78 L22 98 H100";

const SIZES = { sm: 56, md: 96, lg: 140 } as const;
type LoaderSize = keyof typeof SIZES;

/* ------------------------------------------------------------------ */
/* Styles (scoped by the ld- prefix)                                   */
/* ------------------------------------------------------------------ */

function LoaderStyles() {
  return (
    <style>{`
      /* A spark races along the Z, then the whole bolt strikes. */
      @keyframes ld-streak {
        0%   { stroke-dashoffset: 30; opacity: 1; }
        70%  { stroke-dashoffset: -100; opacity: 1; }
        71%, 100% { stroke-dashoffset: -100; opacity: 0; }
      }
      @keyframes ld-strike {
        0%, 70% { opacity: 0; }
        74%     { opacity: 1; }
        80%     { opacity: .25; }
        86%     { opacity: .9; }
        100%    { opacity: 0; }
      }
      @keyframes ld-glow {
        0%, 70% { opacity: 0; transform: scale(.8); }
        76%     { opacity: .55; transform: scale(1.05); }
        100%    { opacity: 0; transform: scale(1.2); }
      }
      @keyframes ld-sheen {
        0%   { background-position: 160% 0; }
        100% { background-position: -60% 0; }
      }
      @keyframes ld-snow {
        0% { transform: translateY(-12%); opacity: 0; }
        15% { opacity: .9; }
        100% { transform: translateY(115%); opacity: 0; }
      }
      @keyframes ld-twinkle {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: .3; transform: scale(.8); }
      }

      .ld-base   { opacity: .2; }
      .ld-streak {
        stroke-dasharray: 30 100;
        animation: ld-streak 1.6s cubic-bezier(.4,0,.6,1) infinite;
        filter: drop-shadow(0 0 5px ${GOLD}) drop-shadow(0 0 12px ${GOLD});
      }
      .ld-strike {
        opacity: 0;
        animation: ld-strike 1.6s linear infinite;
        filter: drop-shadow(0 0 6px ${GOLD}) drop-shadow(0 0 16px ${GOLD});
      }
      .ld-glow {
        transform-origin: 50% 50%;
        animation: ld-glow 1.6s ease-out infinite;
      }
      .ld-word {
        background: linear-gradient(
          100deg,
          rgba(140,140,140,.55) 38%,
          ${GOLD} 50%,
          rgba(140,140,140,.55) 62%
        );
        background-size: 250% 100%;
        -webkit-background-clip: text;
        background-clip: text;
        color: transparent;
        animation: ld-sheen 1.6s linear infinite;
      }
      .ld-flake { animation: ld-snow 2.6s linear infinite; }
      .ld-bulb  { animation: ld-twinkle 1.5s ease-in-out infinite; }

      @media (prefers-reduced-motion: reduce) {
        .ld-streak, .ld-glow, .ld-flake, .ld-bulb { animation: none; }
        .ld-streak { opacity: 0; }
        .ld-strike { animation: none; opacity: 1; }
        .ld-glow { opacity: .3; }
        .ld-word { animation: none; background: none; color: ${GOLD}; }
        .ld-flake { opacity: .7; }
      }
    `}</style>
  );
}

/* ------------------------------------------------------------------ */
/* Lightning Z                                                         */
/* ------------------------------------------------------------------ */

function BoltZ({ px, christmas = false }: { px: number; christmas?: boolean }) {
  const stroke = {
    fill: "none",
    strokeLinecap: "square" as const,
    strokeLinejoin: "miter" as const,
    pathLength: 100,
  };

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 120 120"
      aria-hidden="true"
      className="overflow-visible"
    >
      {/* energy halo behind the bolt */}
      <circle
        className="ld-glow"
        cx="60"
        cy="60"
        r="52"
        fill={GOLD}
        fillOpacity=".35"
      />

      {/* dim outline so the shape is always readable */}
      <path
        className="ld-base"
        d={BOLT_PATH}
        stroke={GOLD}
        strokeWidth="11"
        {...stroke}
      />

      {/* the strike: whole Z lights up */}
      <g className="ld-strike">
        <path d={BOLT_PATH} stroke={GOLD} strokeWidth="11" {...stroke} />
        <path d={BOLT_PATH} stroke={CORE} strokeWidth="4" {...stroke} />
      </g>

      {/* the spark racing along the Z */}
      <g className="ld-streak">
        <path d={BOLT_PATH} stroke={GOLD} strokeWidth="11" {...stroke} />
        <path d={BOLT_PATH} stroke={CORE} strokeWidth="4" {...stroke} />
      </g>

      {/* Santa hat perched on the top-left corner of the Z */}
      {christmas && (
        <g transform="rotate(-18 22 20)">
          <path
            d="M6 20 Q10 -8 40 -4 Q50 -2 48 6 Q34 6 40 20 Z"
            fill="#d7263d"
          />
          <rect x="2" y="16" width="42" height="9" rx="4.5" fill="#fff" />
          <circle cx="48" cy="5" r="6.5" fill="#fff" />
        </g>
      )}
    </svg>
  );
}

function Wordmark({ px }: { px: number }) {
  return (
    <span
      className="ld-word select-none font-semibold lowercase"
      style={{
        fontSize: Math.max(14, px * 0.2),
        letterSpacing: "0.32em",
        paddingLeft: "0.32em", // balance the trailing letter-spacing
      }}
    >
      zcash
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Christmas extras                                                    */
/* ------------------------------------------------------------------ */

const FLAKES = [
  { left: "-6%", size: 4, delay: "0s" },
  { left: "10%", size: 3, delay: "0.9s" },
  { left: "30%", size: 5, delay: "0.4s" },
  { left: "55%", size: 3, delay: "1.6s" },
  { left: "74%", size: 4, delay: "0.2s" },
  { left: "92%", size: 5, delay: "1.2s" },
  { left: "106%", size: 3, delay: "0.7s" },
];

const BULBS = [
  "#ef4444",
  GOLD,
  "#22c55e",
  "#60a5fa",
  "#ef4444",
  GOLD,
  "#22c55e",
];

function Snow() {
  return (
    <>
      {FLAKES.map((f, i) => (
        <span
          key={i}
          aria-hidden="true"
          className="ld-flake pointer-events-none absolute top-0 rounded-full bg-sky-200 dark:bg-white"
          style={{
            left: f.left,
            width: f.size,
            height: f.size,
            animationDelay: f.delay,
          }}
        />
      ))}
    </>
  );
}

function BulbRow() {
  return (
    <div className="flex items-center gap-2" aria-hidden="true">
      {BULBS.map((c, i) => (
        <span
          key={i}
          className="ld-bulb block h-2 w-1.5 rounded-full"
          style={{
            backgroundColor: c,
            boxShadow: `0 0 8px 1px ${c}`,
            animationDelay: `${i * 0.18}s`,
          }}
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Public component                                                    */
/* ------------------------------------------------------------------ */

export interface LoaderProps {
  /** Text under the animation. Pass "" to hide it. */
  label?: string;
  size?: LoaderSize;
  /** Cover the whole viewport (e.g. route / Suspense fallbacks). */
  fullScreen?: boolean;
  /** Force a variant instead of picking by date. */
  variant?: "auto" | "default" | "christmas";
  /** Show the streaking "zcash" wordmark (hidden automatically at size "sm"). */
  wordmark?: boolean;
  className?: string;
}

export function Loader({
  label = "Loading...",
  size = "md",
  fullScreen = false,
  variant = "auto",
  wordmark = true,
  className = "",
}: LoaderProps) {
  // Decide after mount so server and client markup always match.
  const [christmas, setChristmas] = useState(false);
  useEffect(() => {
    setChristmas(
      variant === "christmas" ||
        (variant === "auto" && ENABLE_CHRISTMAS_LOADER && isChristmasSeason()),
    );
  }, [variant]);

  const px = SIZES[size];
  const showWordmark = wordmark && size !== "sm";

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center gap-4 ${
        fullScreen ? "fixed inset-0 z-[60] bg-background" : "py-12 sm:py-20"
      } ${className}`}
    >
      <LoaderStyles />

      <div
        className="relative"
        style={{ paddingTop: christmas ? px * 0.12 : 0 }}
      >
        {christmas && <Snow />}
        <BoltZ px={px} christmas={christmas} />
      </div>

      {showWordmark && <Wordmark px={px} />}

      {christmas && size !== "sm" && <BulbRow />}

      {label ? (
        <p className="text-sm text-muted-foreground">{label}</p>
      ) : (
        <span className="sr-only">Loading</span>
      )}
    </div>
  );
}
