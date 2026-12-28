"use client";

import { useEffect, useState } from "react";
import { Globe2 } from "lucide-react";
import {
  cityStatus,
  factsForDate,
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
    <div className="min-w-0 max-w-14 flex-1 rounded-xl bg-black/35 px-1 py-2 text-center ring-1 ring-white/15 imd:max-w-20 imd:py-3">
      <div className="text-2xl font-extrabold tabular-nums text-[#f4b728] imd:text-4xl">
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

/** Live countdown to the visitor's midnight, plus progress around the world. */
export function NewYearCountdown() {
  const now = useNow();
  if (!now) return null;

  const year = newYearTarget(now);
  const counting = newYearPhase(now) === "countdown";
  const left = splitDuration(msToLocalNewYear(now));
  const { arrived, next } = cityStatus(now, year);

  return (
    <div className="space-y-3">
      {counting && (
        <div
          role="timer"
          aria-label={`Time left until ${year} where you are`}
          className="flex gap-2"
        >
          <Tile value={left.days} label="days" />
          <Tile value={left.hours} label="hours" />
          <Tile value={left.minutes} label="mins" />
          <Tile value={left.seconds} label="secs" />
        </div>
      )}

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
    </div>
  );
}

const FACT_TABS = [
  { id: "zcash", label: "Zcash" },
  { id: "zechub", label: "ZecHub" },
] as const;

/** Today's Zcash and ZecHub facts, by the visitor's local date. */
export function NewYearFact() {
  const now = useNow();
  const [tab, setTab] = useState<"zcash" | "zechub">("zcash");
  const facts = now && factsForDate(now);
  if (!facts) return null;

  return (
    <div className="w-full rounded-xl bg-white/10 p-3 ring-1 ring-white/15 imd:w-64 imd:p-4 lg:w-80">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-[#f4b728]">
          Today&apos;s facts
        </p>
        <div className="flex gap-1">
          {FACT_TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                tab === id
                  ? "bg-[#f4b728] text-black"
                  : "bg-white/10 text-white/80 hover:bg-white/20"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {/* Both share one grid cell so switching never changes the height */}
      <div className="mt-2 grid">
        {FACT_TABS.map(({ id }) => (
          <div
            key={id}
            className={`[grid-area:1/1] ${tab === id ? "" : "invisible"}`}
          >
            <p className="text-sm font-semibold text-white imd:text-base">
              <span aria-hidden="true">{facts[id].emoji}</span>{" "}
              {facts[id].title}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-white/80 imd:text-sm">
              {facts[id].text}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
