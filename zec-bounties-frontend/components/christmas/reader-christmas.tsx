"use client";

import { useEffect, useState, type ImgHTMLAttributes } from "react";
import { holidayNow } from "@/lib/holiday-clock";

const CHRISTMAS_LIGHT_COLORS = ["#ef4444", "#f4b728", "#22c55e", "#60a5fa"];
const CHRISTMAS_LIGHT_COUNT = 28;

export function useReaderChristmasSeason() {
  const [active, setActive] = useState(false);

  useEffect(() => {
    const updateSeason = () => {
      // Same end date as isChristmasSeason in the Classic design
      const now = holidayNow();
      setActive(now.getMonth() === 11 && now.getDate() <= 26);
    };

    updateSeason();
    window.addEventListener("focus", updateSeason);
    const intervalId = window.setInterval(updateSeason, 60_000);

    return () => {
      window.removeEventListener("focus", updateSeason);
      window.clearInterval(intervalId);
    };
  }, []);

  return active;
}

function ChristmasLights({ className }: { className: string }) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-x-0 ${className}`}
    >
      <div className="flex justify-between px-3">
        {Array.from({ length: CHRISTMAS_LIGHT_COUNT }, (_, index) => {
          const color = CHRISTMAS_LIGHT_COLORS[index % CHRISTMAS_LIGHT_COLORS.length];

          return (
            <span key={index} className="flex flex-col items-center">
              <span
                className="block w-px bg-foreground/30"
                style={{ height: 2 + (index % 3) * 2 }}
              />
              <span
                className="block h-1.5 w-1.5 rounded-full"
                style={{
                  backgroundColor: color,
                  boxShadow: `0 0 5px 1px ${color}`,
                }}
              />
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function ReaderNavbarChristmasDecor() {
  if (!useReaderChristmasSeason()) return null;

  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[3px]"
        style={{
          background:
            "repeating-linear-gradient(45deg, #d7263d 0 8px, #ffffff 8px 16px)",
        }}
      />
      <ChristmasLights className="top-full z-10 h-4" />
    </>
  );
}

export function ReaderFooterChristmasLights({
  active,
}: {
  active: boolean;
}) {
  return active ? <ChristmasLights className="top-0 h-5" /> : null;
}

function HolidayTree({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size * 1.25}
      viewBox="0 0 32 40"
      aria-hidden="true"
      className="shrink-0"
    >
      <polygon
        points="16,0 18,5 23,5 19,8.5 20.5,13.5 16,10.5 11.5,13.5 13,8.5 9,5 14,5"
        fill="#f4b728"
      />
      <polygon points="16,8 26,22 6,22" fill="#15803d" />
      <polygon points="16,14 29,31 3,31" fill="#16a34a" />
      <rect x="14" y="31" width="4" height="6" fill="#7c4a1e" />
      <circle cx="12" cy="24" r="1.6" fill="#ef4444" />
      <circle cx="20" cy="27" r="1.6" fill="#f4b728" />
      <circle cx="16" cy="19" r="1.4" fill="#60a5fa" />
    </svg>
  );
}

export function ReaderHolidayTrees() {
  return (
    <span aria-hidden="true" className="flex shrink-0 items-end gap-1">
      <HolidayTree size={16} />
      <HolidayTree size={22} />
      <HolidayTree size={16} />
    </span>
  );
}

export function ZecHubLogo(props: ImgHTMLAttributes<HTMLImageElement>) {
  const christmasActive = useReaderChristmasSeason();

  return (
    <span className="relative inline-flex">
      <img {...props} />
      {christmasActive && (
        <svg
          viewBox="0 0 40 34"
          aria-hidden="true"
          className="pointer-events-none absolute left-3 -top-2.5 z-10 h-5 w-6 rotate-18 drop-shadow"
        >
          <path d="M6 24 Q8 2 28 4 Q36 6 33 12 Q24 11 30 24 Z" fill="#d7263d" />
          <rect x="2" y="20" width="32" height="8" rx="4" fill="#fff" />
          <circle cx="33" cy="9" r="5" fill="#fff" />
        </svg>
      )}
    </span>
  );
}
