"use client";

import { useEffect, useState } from "react";
import { Globe2 } from "lucide-react";
import {
  cityStatus,
  msToLocalNewYear,
  newYearPhase,
  newYearTarget,
  splitDuration,
  type NewYearPhase,
} from "@/lib/new-year";
import { holidayNow } from "@/lib/holiday-clock";

/** Phase for the visitor's local date, kept current across midnight. */
export function useNewYearPhase(): NewYearPhase {
  const [phase, setPhase] = useState<NewYearPhase>("off");
  useEffect(() => {
    const update = () => setPhase(newYearPhase(holidayNow()));
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, []);
  return phase;
}

function Tile({ value, label }: { value: number; label: string }) {
  return (
    <div className="min-w-0 max-w-14 flex-1 rounded-xl bg-black/35 px-1 py-1 text-center ring-1 ring-white/15 imd:min-w-16 imd:py-2">
      <div className="text-xl font-extrabold tabular-nums text-[#f4b728] imd:text-3xl">
        {String(value).padStart(2, "0")}
      </div>
      <div className="text-[10px] font-medium uppercase tracking-wider text-white/70">
        {label}
      </div>
    </div>
  );
}

function shortDuration(ms: number) {
  const { days, hours, minutes, seconds } = splitDuration(ms);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m`;
  return `${seconds}s`;
}

function useNow(): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(holidayNow());
    const id = setInterval(() => setNow(holidayNow()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** Live countdown to the visitor's midnight. */
export function NewYearCountdown() {
  const now = useNow();
  if (!now || newYearPhase(now) !== "countdown") return null;

  const left = splitDuration(msToLocalNewYear(now));

  return (
    <div
      role="timer"
      aria-label={`Time left until ${newYearTarget(now)} where you are`}
      className="flex w-full gap-2 imd:w-auto"
    >
      <Tile value={left.days} label="days" />
      <Tile value={left.hours} label="hours" />
      <Tile value={left.minutes} label="mins" />
      <Tile value={left.seconds} label="secs" />
    </div>
  );
}

/** Which cities have already reached the new year, and which is next. */
export function NewYearAroundTheWorld() {
  const now = useNow();
  if (!now) return null;

  const year = newYearTarget(now);
  const { arrived, next } = cityStatus(now, year);

  return (
    <p className="flex items-start gap-1.5 text-xs text-white/80">
      <Globe2 className="mt-px h-3.5 w-3.5 shrink-0 text-[#f4b728]" />
      <span>
        {arrived.length > 0 &&
          `Already ${year} in ${arrived.slice(-3).reverse().join(", ")}. `}
        {next
          ? `${arrived.length ? "Next" : "First"} up: ${next.name} in ${shortDuration(next.ms)}`
          : `It's ${year} all around the world!`}
      </span>
    </p>
  );
}
