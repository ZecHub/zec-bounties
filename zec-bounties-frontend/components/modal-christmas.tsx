"use client";

const GOLD = "#f4b728";
const BULB_COLORS = ["#ef4444", GOLD, "#22c55e", "#60a5fa"];
const BULB_COUNT = 24;

function Styles() {
  return (
    <style>{`
      @keyframes md-twinkle {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: .35; transform: scale(.82); }
      }
      .md-bulb { animation: md-twinkle 1.8s ease-in-out infinite; }
      @media (prefers-reduced-motion: reduce) {
        .md-bulb { animation: none; }
      }
    `}</style>
  );
}

/**
 * Candy-cane stripe + hanging lights along the top of the dialog.
 * Render as the FIRST child of <DialogContent>, only during the season.
 * The trailing spacer pushes the content down so the bulbs don't overlap it.
 */
export function ModalChristmasDecor({ spacer = true }: { spacer?: boolean }) {
  return (
    <>
      <Styles />

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[3px]"
        style={{
          background:
            "repeating-linear-gradient(45deg, #d7263d 0 8px, #ffffff 8px 16px)",
        }}
      />

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-[3px] z-10 h-5"
      >
        <div className="flex justify-between px-3">
          {Array.from({ length: BULB_COUNT }).map((_, i) => {
            const color = BULB_COLORS[i % BULB_COLORS.length];
            const cord = 1 + (i % 3) * 2;
            return (
              <span
                key={i}
                className={`flex-col items-center ${
                  i % 2 === 1 ? "hidden sam:flex" : "flex"
                }`}
              >
                <span
                  className="block w-px bg-black/50 dark:bg-white/30"
                  style={{ height: cord }}
                />
                <span
                  className="md-bulb block h-2 w-1.5 rounded-full"
                  style={{
                    backgroundColor: color,
                    boxShadow: `0 0 7px 1px ${color}`,
                    animationDelay: `${(i % 6) * 0.3}s`,
                  }}
                />
              </span>
            );
          })}
        </div>
      </div>

      {/* spacer so content starts below the lights */}
      {spacer && <div aria-hidden="true" className="h-3" />}
    </>
  );
}
