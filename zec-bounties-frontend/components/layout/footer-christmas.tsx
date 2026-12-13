"use client";

import {
  SantaHat,
  useChristmasSeason,
} from "@/components/layout/navbar-christmas";

const GOLD = "#f4b728";
const BULB_COLORS = ["#ef4444", GOLD, "#22c55e", "#60a5fa"];
const BULB_COUNT = 44;

function Styles() {
  return (
    <style>{`
      @keyframes ft-twinkle {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: .35; transform: scale(.82); }
      }
      @keyframes ft-star {
        0%, 100% { opacity: 1; filter: drop-shadow(0 0 3px ${GOLD}); }
        50% { opacity: .6; filter: drop-shadow(0 0 8px ${GOLD}); }
      }
      .ft-bulb { animation: ft-twinkle 1.8s ease-in-out infinite; }
      .ft-star { animation: ft-star 2.4s ease-in-out infinite; }
      @media (prefers-reduced-motion: reduce) {
        .ft-bulb, .ft-star { animation: none; }
      }
    `}</style>
  );
}

/** Snow drift sitting on the footer's top edge + lights hanging under it. */
export function FooterChristmasTop() {
  const on = useChristmasSeason();
  if (!on) return null;

  return (
    <>
      <Styles />

      {/* snow drift resting on the border */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1200 28"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-0 bottom-full h-3.5 w-full text-sky-200 dark:text-slate-100"
      >
        <path
          fill="currentColor"
          d="M0 28 V16 Q40 2 90 14 T200 12 T310 16 T420 8 T530 15 T640 7 T750 15 T860 9 T970 15 T1080 8 T1200 14 V28 Z"
        />
      </svg>

      {/* lights hanging from the top edge */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-6"
      >
        <div className="flex justify-between px-2">
          {Array.from({ length: BULB_COUNT }).map((_, i) => {
            const color = BULB_COLORS[i % BULB_COLORS.length];
            const cord = 2 + (i % 3) * 2;
            return (
              <span
                key={i}
                className={`flex-col items-center ${
                  i % 2 === 1 ? "hidden md:flex" : "flex"
                }`}
              >
                <span
                  className="block w-px bg-black/50 dark:bg-white/30"
                  style={{ height: cord }}
                />
                <span
                  className="ft-bulb block h-2.5 w-1.5 rounded-full"
                  style={{
                    backgroundColor: color,
                    boxShadow: `0 0 8px 1px ${color}`,
                    animationDelay: `${(i % 6) * 0.3}s`,
                  }}
                />
              </span>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** Santa hat for the footer logo. Wrap the <Image> in <span className="relative">. */
export function FooterLogoHat() {
  const on = useChristmasSeason();
  return on ? <SantaHat /> : null;
}

function Tree({ size = 28, delay = "0s" }: { size?: number; delay?: string }) {
  return (
    <svg
      width={size}
      height={size * 1.25}
      viewBox="0 0 32 40"
      aria-hidden="true"
      className="shrink-0"
    >
      <polygon
        className="ft-star"
        points="16,0 18,5 23,5 19,8.5 20.5,13.5 16,10.5 11.5,13.5 13,8.5 9,5 14,5"
        fill={GOLD}
        style={{ animationDelay: delay }}
      />
      <polygon points="16,8 26,22 6,22" fill="#15803d" />
      <polygon points="16,14 29,31 3,31" fill="#16a34a" />
      <rect x="14" y="31" width="4" height="6" fill="#7c4a1e" />
      <circle cx="12" cy="24" r="1.6" fill="#ef4444" />
      <circle cx="20" cy="27" r="1.6" fill={GOLD} />
      <circle cx="16" cy="19" r="1.4" fill="#60a5fa" />
    </svg>
  );
}

/** Greeting + little trees for the footer's bottom bar. */
export function FooterChristmasBottom() {
  const on = useChristmasSeason();
  if (!on) return null;

  return (
    <div className="flex items-center gap-3">
      <p className="text-sm font-medium text-muted-foreground">
        Happy holidays from the ZecHub family
      </p>
      <div className="flex items-end gap-1.5" aria-hidden="true">
        <Tree size={20} delay="0s" />
        <Tree size={28} delay="0.6s" />
        <Tree size={20} delay="1.2s" />
      </div>
    </div>
  );
}
