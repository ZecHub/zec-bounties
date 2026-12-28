"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Button } from "@/workspace/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/workspace/components/ui/dialog";
import { isNewYearShowing } from "@/components/new-year-celebration";
import { useBounty } from "@/workspace/lib/bounty-context";
import { holidayNow, isHolidayPreview } from "@/lib/holiday-clock";
import { factsForDate } from "@/lib/new-year";

/**
 * Today's Zcash and ZecHub facts, in a pop-up on the page people land on:
 * / when signed out, or /home, /admin or /teams depending on the account.
 *
 * NEXT_PUBLIC_DAILY_FACTS_LIMIT sets how many times it shows per local
 * day on this device: a whole number, default 1, 0 turns it off. It opens at
 * most once per page load. Restart/rebuild after changing it.
 */
const DEFAULT_LIMIT = 1;

function readLimit() {
  const raw = process.env.NEXT_PUBLIC_DAILY_FACTS_LIMIT?.trim();
  if (!raw) return DEFAULT_LIMIT;
  if (/^\d+$/.test(raw)) return Number(raw);
  console.warn(`Ignoring invalid NEXT_PUBLIC_DAILY_FACTS_LIMIT: ${raw}`);
  return DEFAULT_LIMIT;
}

const LIMIT = readLimit();

/** Where each account ends up; anywhere else may be about to redirect. */
function landingPage(role?: string) {
  if (!role) return "/";
  if (role === "ADMIN") return "/admin";
  if (role === "TEAM") return "/teams";
  if (role === "CLIENT") return null; // still has to finish onboarding
  return "/home";
}

let shownThisLoad = ""; // the day it opened

const SEEN_KEY = "dailyFactsSeen";

/** Times shown today. Stored as "YYYY-MM-DD:count"; a bare date means once. */
function timesSeen(day: string) {
  if (isHolidayPreview) return 0; // testing never uses up the real ones
  try {
    const [savedDay, count] = (localStorage.getItem(SEEN_KEY) ?? "").split(":");
    return savedDay === day ? Number(count ?? 1) || 1 : 0;
  } catch {
    return Infinity; // storage blocked: don't reopen on every page load
  }
}

function markSeen(day: string) {
  shownThisLoad = day;
  if (isHolidayPreview) return;
  try {
    const count = timesSeen(day) + 1;
    localStorage.setItem(SEEN_KEY, `${day}:${count}`);
  } catch {}
}

const FACT_TABS = [
  { id: "zcash", label: "Zcash" },
  { id: "zechub", label: "ZecHub" },
] as const;

type Facts = NonNullable<ReturnType<typeof factsForDate>>;

export function DailyFactsDialog() {
  const { currentUser, isLoading, zcashParams, zcashParamsLoading } =
    useBounty();
  const role = currentUser?.role;
  const pathname = usePathname();
  // AdminGuard shows a required wallet import dialog until this is true
  const adminReady =
    !zcashParamsLoading && !!zcashParams?.some((p) => !p.isTeam && !p.teamId);
  const [open, setOpen] = useState(false);
  const [facts, setFacts] = useState<Facts | null>(null);
  const [tab, setTab] = useState<"zcash" | "zechub">("zcash");

  useEffect(() => {
    if (isLoading || pathname !== landingPage(role)) return;
    if (pathname === "/admin" && !adminReady) return;
    // A shared bounty link opens its own dialog; wait for the next plain visit
    if (new URLSearchParams(window.location.search).has("bounty")) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const now = holidayNow();
      const today = factsForDate(now);
      const day = now.toLocaleDateString("en-CA"); // local YYYY-MM-DD
      if (!today || shownThisLoad === day) return;
      if (timesSeen(day) >= LIMIT) return;
      // Let the New Year fireworks finish first
      if (isNewYearShowing()) {
        timer = setTimeout(check, 500);
        return;
      }
      markSeen(day);
      setFacts(today);
      setOpen(true);
    };
    check();
    return () => clearTimeout(timer);
  }, [isLoading, role, pathname, adminReady]);

  if (!facts) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-3 overflow-y-auto border-white/15 bg-gradient-to-br from-[#0b1026] via-[#1e1b4b] to-[#3b0764] p-4 text-white sm:max-w-[min(20rem,calc(100%-2rem))]">
        <DialogTitle className="pr-6 text-base font-bold">
          Today&apos;s fun-size facts
        </DialogTitle>
        <DialogDescription className="sr-only">
          One fact about Zcash and one about ZecHub.
        </DialogDescription>

        <div className="flex gap-1">
          {FACT_TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                tab === id
                  ? "bg-[#f4b728] text-black"
                  : "bg-white/10 text-white/80 hover:bg-white/20"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Both share one grid cell so switching never changes the height */}
        <div className="grid">
          {FACT_TABS.map(({ id }) => (
            <div
              key={id}
              className={`[grid-area:1/1] ${tab === id ? "" : "invisible"}`}
            >
              <p className="text-sm font-semibold">
                <span aria-hidden="true">{facts[id].emoji}</span>{" "}
                {facts[id].title}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-white/80">
                {facts[id].text}
              </p>
            </div>
          ))}
        </div>

        <DialogClose asChild>
          <Button
            size="sm"
            className="rounded-full bg-[#f4b728] font-semibold text-black hover:bg-[#f7c54f]"
          >
            Got it
          </Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
