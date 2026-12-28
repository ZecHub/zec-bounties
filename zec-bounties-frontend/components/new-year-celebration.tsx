"use client";

import { useEffect, useRef, useState } from "react";
import { msToLocalNewYear, newYearPhase, newYearTarget } from "@/lib/new-year";
import { holidayNow, isHolidayPreview } from "@/lib/holiday-clock";

/**
 * The midnight moment: a 10-second countdown, then ZEC coin fireworks.
 * - Runs at the visitor's own local midnight, on whatever page they're on.
 * - Anyone who missed it gets the fireworks once on their first visit on Jan 1.
 * - Never intercepts clicks (only the Skip button does), so it can't get in the
 *   way of a payment or form.
 * - Reduced motion: greeting only, no fireworks.
 *
 * To test early, see NEXT_PUBLIC_HOLIDAY_NOW in lib/holiday-clock.ts.
 */

const REPLAY_EVENT = "zec:new-year-replay";
const COUNT_FROM = 10;
const SHOW_MS = 12_000;

export function replayNewYear() {
  window.dispatchEvent(new Event(REPLAY_EVENT));
}

// Preview runs keep this in memory, so testing never uses up the real one
let seenInPreview = false;
const seenKey = (year: number) => `newYearSeen:${year}`;
function wasSeen(year: number) {
  if (isHolidayPreview) return seenInPreview;
  try {
    return localStorage.getItem(seenKey(year)) !== null;
  } catch {
    return true; // storage blocked: don't replay on every page load
  }
}
function markSeen(year: number) {
  if (isHolidayPreview) {
    seenInPreview = true;
    return;
  }
  try {
    localStorage.setItem(seenKey(year), "1");
  } catch {}
}

// Lets other pop-ups wait until the countdown and fireworks are over
let onScreen = false;
export const isNewYearShowing = () => onScreen;

type Show =
  | { step: "count"; n: number; year: number }
  | { step: "party"; year: number }
  | null;

export function NewYearCelebration() {
  const [show, setShow] = useState<Show>(null);
  const skipped = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let midnight: number | null = null; // set while a countdown is running

    const party = (year: number) => {
      midnight = null;
      markSeen(year);
      if (skipped.current) return;
      setShow({ step: "party", year });
      clearTimeout(timer);
      timer = setTimeout(() => setShow(null), SHOW_MS);
    };

    const tick = (year: number) => {
      if (midnight === null) return;
      const ms = midnight - holidayNow().getTime();
      if (ms <= 0) return party(year);
      const n = Math.ceil(ms / 1000);
      if (!skipped.current) setShow({ step: "count", n, year });
      // wake just after the next whole second
      timer = setTimeout(() => tick(year), ms - (n - 1) * 1000 + 5);
    };

    const start = (at: number, year: number) => {
      clearTimeout(timer);
      midnight = at;
      tick(year);
    };

    const check = () => {
      if (midnight !== null) return;
      const now = holidayNow();
      const year = newYearTarget(now);
      const phase = newYearPhase(now);
      if (phase === "celebrate" && !wasSeen(year)) party(year);
      if (phase !== "countdown") return;
      const wait = msToLocalNewYear(now) - COUNT_FROM * 1000;
      clearTimeout(timer);
      if (wait <= 0) start(now.getTime() + msToLocalNewYear(now), year);
      else timer = setTimeout(check, wait);
    };

    // Timers are throttled in background tabs and stop during sleep
    const onVisible = () => {
      if (!document.hidden) check();
    };
    const onReplay = () => {
      skipped.current = false;
      party(newYearTarget(holidayNow()));
    };

    check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(REPLAY_EVENT, onReplay);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(REPLAY_EVENT, onReplay);
    };
  }, []);

  useEffect(() => {
    onScreen = show !== null;
  }, [show]);

  if (!show) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-black/75">
      <style>{`
        @keyframes ny-pop {
          0% { transform: scale(1.7); opacity: 0; }
          25% { transform: scale(1); opacity: 1; }
          100% { transform: scale(.92); opacity: 1; }
        }
        .ny-pop { animation: ny-pop 1s ease-out both; }
        @media (prefers-reduced-motion: reduce) { .ny-pop { animation: none; } }
      `}</style>

      {show.step === "count" ? (
        <div
          key={show.n}
          aria-hidden="true"
          className="ny-pop text-[11rem] font-black leading-none tabular-nums text-[#f4b728] drop-shadow-[0_0_40px_rgba(244,183,40,.6)] imd:text-[18rem]"
        >
          {show.n}
        </div>
      ) : (
        <>
          <Fireworks />
          <div className="ny-pop relative px-6 text-center" role="status">
            <p className="text-4xl font-black text-white drop-shadow-lg imd:text-7xl">
              Happy New Year!
            </p>
            <p className="mt-2 text-6xl font-black text-[#f4b728] drop-shadow-[0_0_30px_rgba(244,183,40,.6)] imd:text-9xl">
              {show.year}
            </p>
            <p className="mt-4 text-base font-medium text-white/90 imd:text-xl">
              Here&apos;s to a private, shielded year from ZecHub
            </p>
          </div>
        </>
      )}

      <button
        type="button"
        onClick={() => {
          skipped.current = true;
          setShow(null);
        }}
        className="pointer-events-auto absolute bottom-6 right-6 rounded-full bg-white/15 px-4 py-2 text-sm font-medium text-white ring-1 ring-white/25 hover:bg-white/25"
      >
        Skip
      </button>
    </div>
  );
}

/* ---- fireworks ---- */

const COLORS = ["#f4b728", "#ffe28a", "#ef4444", "#22c55e", "#60a5fa", "#fff"];
const ZEC_GLYPH_PATH =
  "M636.3,455.9v-41.1h-73.7v-45.3h-45.3v45.3h-73.7v54.5h114.2l-114.2,155v41.1h73.7v45.2h45.3v-45.2h73.7v-54.5H522L636.3,455.9L636.3,455.9z";

function coinSprite(px: number) {
  const c = document.createElement("canvas");
  c.width = c.height = px;
  const g = c.getContext("2d")!;
  g.fillStyle = "#f4b728";
  g.beginPath();
  g.arc(px / 2, px / 2, px / 2 - 1, 0, Math.PI * 2);
  g.fill();
  const scale = (px * 0.56) / 341;
  g.translate(px / 2, px / 2);
  g.scale(scale, scale);
  g.translate(-540, -540);
  g.fillStyle = "#000";
  g.fill(new Path2D(ZEC_GLYPH_PATH));
  return c;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number; // 1 -> 0
  fade: number;
  size: number;
  color: string;
  coin: boolean;
}

function Fireworks() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const sprite = coinSprite(64);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0;
    let h = 0;
    let raf = 0;
    let last = performance.now();
    let nextBurst = 0;
    const began = last;
    let sparks: Spark[] = [];

    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const burst = () => {
      const x = w * (0.12 + Math.random() * 0.76);
      const y = h * (0.12 + Math.random() * 0.45);
      const color = COLORS[Math.floor(Math.random() * COLORS.length)];
      const n = w < 640 ? 44 : 80;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
        const v = 1.5 + Math.random() * 5.5;
        const coin = i % 9 === 0;
        sparks.push({
          x,
          y,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v,
          life: 1,
          fade: coin ? 0.008 : 0.011 + Math.random() * 0.01,
          size: coin ? 14 + Math.random() * 12 : 1.5 + Math.random() * 2,
          color,
          coin,
        });
      }
    };

    const frame = (t: number) => {
      const dt = Math.min((t - last) / 16.667, 3);
      last = t;
      // stop launching near the end so the last sparks can fall
      if (t > nextBurst && t - began < SHOW_MS - 2500) {
        burst();
        nextBurst = t + 260 + Math.random() * 420;
      }
      ctx.clearRect(0, 0, w, h);
      sparks = sparks.filter((s) => s.life > 0 && s.y < h + 40);
      for (const s of sparks) {
        s.vx *= Math.pow(0.985, dt);
        s.vy = s.vy * Math.pow(0.985, dt) + 0.055 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.life -= s.fade * dt;
        ctx.globalAlpha = Math.max(0, Math.min(1, s.life * 1.4));
        if (s.coin) {
          ctx.drawImage(sprite, s.x - s.size / 2, s.y - s.size / 2, s.size, s.size);
        } else {
          ctx.fillStyle = s.color;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    };

    resize();
    raf = requestAnimationFrame(frame);
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <canvas ref={ref} aria-hidden="true" className="absolute inset-0 h-full w-full" />
  );
}
