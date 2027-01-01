"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RxDiscordLogo } from "react-icons/rx";
import { discordInviteUrl } from "@/workspace/lib/configENV";
import { useRouter } from "next/navigation";
import { Button } from "@/workspace/components/ui/button";
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  Compass,
  Gift,
  PartyPopper,
  Pause,
  Play,
  Plus,
  Trophy,
} from "lucide-react";
import { useTaskCreationBlocked } from "@/workspace/hooks/use-task-creation-blocked";
import { useChristmasSeason } from "@/workspace/components/layout/navbar-christmas";
import {
  NewYearAroundTheWorld,
  NewYearCountdown,
  useNewYearPhase,
} from "@/components/new-year-slide";
import { replayNewYear } from "@/components/new-year-celebration";
import { newYearTarget } from "@/lib/new-year";
import { holidayNow } from "@/lib/holiday-clock";

interface Slide {
  id: string;
  eyebrow: string;
  title: string;
  description: string;
  gradient: string;
  theme?: "christmas" | "newyear";
  cta: {
    label: string;
    href?: string;
    onClick?: () => void;
    external?: boolean;
    icon: React.ReactNode;
  };
}

const AUTOPLAY_INTERVAL = 6000;
const CONTROL_CLASS =
  "flex h-8 w-8 items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const DRAG_START_THRESHOLD = 6;
const SWIPE_THRESHOLD = 120;
const SWIPE_MAX_FRACTION = 0.35;

const GOLD = "#f4b728";
const ZEC_GLYPH_PATH =
  "M636.3,455.9v-41.1h-73.7v-45.3h-45.3v45.3h-73.7v54.5h114.2l-114.2,155v41.1h73.7v45.2h45.3v-45.2h73.7v-54.5H522L636.3,455.9L636.3,455.9z";

const BULB_COLORS = ["#ef4444", GOLD, "#22c55e", "#60a5fa"];

/* ------------------------------------------------------------------ */
/* Christmas decorations                                               */
/* ------------------------------------------------------------------ */

function ChristmasStyles() {
  return (
    <style>{`
      @keyframes xmas-twinkle {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: .35; transform: scale(.85); }
      }
      @keyframes xmas-sway {
        0%, 100% { transform: rotate(-4deg); }
        50% { transform: rotate(4deg); }
      }
      @keyframes xmas-shine {
        0% { transform: translateX(-120%) skewX(-20deg); }
        60%, 100% { transform: translateX(260%) skewX(-20deg); }
      }
      .xmas-bulb { animation: xmas-twinkle 1.8s ease-in-out infinite; }
      .xmas-ornament { transform-origin: 50% 0; animation: xmas-sway 4.5s ease-in-out infinite; }
      .xmas-shine { animation: xmas-shine 4s ease-in-out infinite; }
      @media (prefers-reduced-motion: reduce) {
        .xmas-bulb, .xmas-ornament, .xmas-shine { animation: none; }
      }
    `}</style>
  );
}

function LightString() {
  const bulbs = Array.from({ length: 30 });
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 z-10 h-7"
    >
      <div className="absolute inset-x-0 top-1 h-px bg-black/60" />
      <div className="flex justify-between px-3">
        {bulbs.map((_, i) => {
          const color = BULB_COLORS[i % BULB_COLORS.length];
          return (
            <span key={i} className="flex flex-col items-center">
              <span className="h-1.5 w-1 rounded-sm bg-black/70" />
              <span
                className="xmas-bulb block h-3 w-2 rounded-full"
                style={{
                  backgroundColor: color,
                  boxShadow: `0 0 10px 2px ${color}`,
                  animationDelay: `${(i % 5) * 0.35}s`,
                }}
              />
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** Hanging gold ZEC bauble wearing a Santa hat. */
function ZecBauble({ className = "" }: { className?: string }) {
  return (
    <div className={`xmas-ornament ${className}`} aria-hidden="true">
      <svg
        viewBox="0 0 200 250"
        className="h-full w-full drop-shadow-[0_12px_24px_rgba(0,0,0,0.45)]"
      >
        <defs>
          <radialGradient id="zec-gold" cx="35%" cy="30%" r="80%">
            <stop offset="0%" stopColor="#ffe28a" />
            <stop offset="55%" stopColor={GOLD} />
            <stop offset="100%" stopColor="#b8820c" />
          </radialGradient>
        </defs>

        {/* string */}
        <line
          x1="152"
          y1="0"
          x2="152"
          y2="30"
          stroke="#e5e7eb"
          strokeWidth="2"
        />

        {/* coin */}
        <circle cx="100" cy="150" r="68" fill="url(#zec-gold)" />
        <circle
          cx="100"
          cy="150"
          r="70"
          fill="none"
          stroke="#b8820c"
          strokeOpacity=".45"
          strokeWidth="2"
        />
        <g transform="translate(100 156) scale(0.25) translate(-540 -540)">
          <path d={ZEC_GLYPH_PATH} fill="#111" />
        </g>

        {/* santa hat */}
        <g transform="translate(15 -10) rotate(12 100 90) translate(100 80) scale(1) translate(-100 -80)">
          {/* red hat */}
          <path
            d="M40 112 Q54 28 132 22 Q152 24 152 40 Q134 50 160 112 Q100 92 40 112 Z"
            fill="#d7263d"
          />

          {/* white trim */}
          <path
            d="M30 114 Q100 88 170 114 Q176 134 164 138 Q100 116 36 138 Q24 134 30 114 Z"
            fill="#fff"
          />

          {/* pom-pom */}
          <circle cx="152" cy="38" r="13" fill="#fff" />
        </g>
      </svg>
    </div>
  );
}

function useDaysToChristmas() {
  const [days, setDays] = useState<number | null>(null);
  useEffect(() => {
    const now = holidayNow();
    let target = new Date(now.getFullYear(), 11, 25);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (today.getTime() > target.getTime()) {
      target = new Date(now.getFullYear() + 1, 11, 25);
    }
    setDays(Math.round((target.getTime() - today.getTime()) / 86_400_000));
  }, []);
  return days;
}

/* ------------------------------------------------------------------ */

export function HeroCarousel({ onNewBounty }: { onNewBounty: () => void }) {
  const taskCreationBlocked = useTaskCreationBlocked();
  const router = useRouter();
  const daysToChristmas = useDaysToChristmas();
  const showChristmas = useChristmasSeason();
  const newYear = useNewYearPhase();
  const [isPaused, setIsPaused] = useState(false);
  const [stopped, setStopped] = useState(false); // by the pause button
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // pos is the track position: 0..N-1 are real slides, -1 and N are clones
  const [pos, setPos] = useState(0);
  const [animate, setAnimate] = useState(true);

  // --- swipe / drag state ---
  const containerRef = useRef<HTMLDivElement>(null);
  const startX = useRef(0);
  const pointerDown = useRef(false);
  const didDrag = useRef(false);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const baseSlides: Slide[] = [
    {
      id: "earn",
      eyebrow: "Get paid in ZEC",
      title: "Complete bounties, earn Zcash",
      description:
        "Browse open tasks across the ecosystem and get paid directly to your shielded wallet on completion.",
      gradient: "from-primary/15 via-primary/5 to-transparent",
      cta: {
        label: "Browse bounties",
        href: "#bounties",
        icon: <Trophy className="h-4 w-4" />,
      },
    },
    {
      id: "explore",
      eyebrow: "Find your people",
      title: "Explore teams building on Zcash",
      description:
        "Discover active teams, star your favorites, and filter bounties down to just the ones that matter to you.",
      gradient: "from-chart-4/20 via-chart-4/5 to-transparent",
      cta: {
        label: "Explore teams",
        href: "/explore",
        icon: <Compass className="h-4 w-4" />,
      },
    },
    {
      id: "create",
      eyebrow: "Have work to hand off?",
      title: taskCreationBlocked
        ? "Task creation is disabled"
        : "Post a bounty in minutes",
      description:
        "Set a reward, describe the task, and let hunters apply. Payment settles automatically once work is approved.",
      gradient: "from-chart-2/20 via-chart-2/5 to-transparent",
      cta: {
        label: "New bounty",
        onClick: onNewBounty,
        icon: taskCreationBlocked ? (
          <Ban className="h-4 w-4" />
        ) : (
          <Plus className="h-4 w-4" />
        ),
      },
    },
    {
      id: "discord",
      eyebrow: "New on Discord",
      title: "A new server for bounties",
      description: "Join the server and get support from the team.",
      gradient: "from-chart-1/20 via-chart-1/5 to-transparent",
      cta: {
        label: "Join the server",
        href: discordInviteUrl,
        external: true,
        icon: <RxDiscordLogo className="h-4 w-4" />,
      },
    },
  ];

  const christmasSlide: Slide = {
    id: "christmas",
    eyebrow: "Happy Holidays, Zcashers",
    title: "Unwrap ZEC this Christmas",
    description:
      "Pick up a bounty, ship something great, and get paid in shielded ZEC. The best gift is a fuller wallet and a stronger ecosystem.",
    gradient: "from-[#8f1226] via-[#4a1a22] to-[#0f3d22]",
    theme: "christmas",
    cta: {
      label: "Browse bounties",
      href: "#bounties",
      icon: <Gift className="h-4 w-4" />,
    },
  };

  const newYearSlide = (): Slide => {
    const year = newYearTarget(holidayNow());
    const celebrating = newYear === "celebrate";
    return {
      id: "newyear",
      eyebrow: celebrating ? "Happy New Year, Zcashers" : "New Year countdown",
      title: celebrating ? `Welcome to ${year}!` : `Counting down to ${year}`,
      description: celebrating
        ? "Thank you for building with us. Start the year with a fresh bounty."
        : "Wherever you are, we're counting to your midnight. Be here for the fireworks.",
      gradient: "from-[#0b1026] via-[#1e1b4b] to-[#3b0764]",
      theme: "newyear",
      cta: celebrating
        ? {
            label: "Replay the fireworks",
            onClick: replayNewYear,
            icon: <PartyPopper className="h-4 w-4" />,
          }
        : {
            label: "Browse bounties",
            href: "#bounties",
            icon: <Trophy className="h-4 w-4" />,
          },
    };
  };

  const slides: Slide[] = [
    ...(newYear !== "off" ? [newYearSlide()] : []),
    ...(showChristmas ? [christmasSlide] : []),
    ...baseSlides,
  ];

  const count = slides.length;
  // [last clone, ...real slides, first clone]
  const extended = [slides[count - 1], ...slides, slides[0]];
  const active = ((pos % count) + count) % count; // for the dots
  const onClone = pos < 0 || pos >= count; // waiting for the snap
  const activeIsFestive = slides[active]?.theme !== undefined;

  const next = useCallback(() => {
    if (onClone) return;
    setPos(pos + 1);
  }, [pos, onClone]);

  const prev = useCallback(() => {
    if (onClone) return;
    setPos(pos - 1);
  }, [pos, onClone]);

  const goTo = useCallback(
    (index: number) => {
      if (onClone) return;
      setPos(index);
    },
    [onClone],
  );

  // After sliding onto a clone, jump (no transition) to the matching real slide
  const handleTransitionEnd = (e: React.TransitionEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.propertyName !== "transform") return;
    if (pos < 0 || pos >= count) {
      setAnimate(false);
      setPos(pos < 0 ? count - 1 : 0);
    }
  };

  // Seasonal slides come and go; restart so pos never points past the end
  useEffect(() => {
    setAnimate(false);
    setPos(0);
  }, [count]);

  // Re-enable the transition shortly after a snap
  useEffect(() => {
    if (animate) return;
    const id = setTimeout(() => setAnimate(true), 50);
    return () => clearTimeout(id);
  }, [animate]);

  useEffect(() => {
    if (isPaused || stopped || isDragging) return;
    timeoutRef.current = setTimeout(next, AUTOPLAY_INTERVAL);
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [pos, isPaused, stopped, isDragging, next]);

  const handleCtaClick = (slide: Slide) => {
    if (slide.cta.onClick) {
      slide.cta.onClick();
    } else if (slide.cta.href) {
      router.push(slide.cta.href);
    }
  };

  // --- pointer handlers (work for touch, mouse and pen) ---
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (onClone) return;
    pointerDown.current = true;
    didDrag.current = false;
    startX.current = e.clientX;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerDown.current) return;
    const dx = e.clientX - startX.current;

    if (!didDrag.current) {
      if (Math.abs(dx) < DRAG_START_THRESHOLD) return;
      didDrag.current = true;
      setIsDragging(true);
      // capture only once it's a real drag so plain taps still hit the CTA
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    setDragX(dx);
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerDown.current) return;
    pointerDown.current = false;

    if (didDrag.current) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      const width = containerRef.current?.offsetWidth ?? 0;
      const threshold = Math.min(SWIPE_THRESHOLD, width * SWIPE_MAX_FRACTION);
      if (dragX <= -threshold) next();
      else if (dragX >= threshold) prev();
    }

    setDragX(0);
    setIsDragging(false);
  };

  // swallow the click that fires right after a drag so CTAs don't trigger
  const handleClickCapture = (e: React.MouseEvent) => {
    if (didDrag.current) {
      e.preventDefault();
      e.stopPropagation();
      didDrag.current = false;
    }
  };

  const trackCount = count + 2;

  return (
    <div
      ref={containerRef}
      className={`hero-banner relative mb-12 overflow-hidden rounded-2xl border touch-pan-y ${
        isDragging ? "cursor-grabbing select-none" : "cursor-grab"
      }`}
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClickCapture={handleClickCapture}
      onDragStart={(e) => e.preventDefault()}
    >
      {showChristmas && <ChristmasStyles />}

      {/* Sliding track — includes one clone slide at each end */}
      <div
        onTransitionEnd={handleTransitionEnd}
        className={`flex ${
          isDragging || !animate
            ? ""
            : "transition-transform duration-700 ease-out"
        }`}
        style={{
          width: `${trackCount * 100}%`,
          transform: `translateX(calc(-${((pos + 1) * 100) / trackCount}% + ${dragX}px))`,
        }}
      >
        {extended.map((slide, i) => {
          const xmas = slide.theme === "christmas";
          const festive = slide.theme !== undefined;
          const ctaClass = festive
            ? "rounded-full bg-[#f4b728] font-semibold text-black shadow-lg shadow-[#f4b728]/30 hover:bg-[#f7c54f]"
            : "rounded-full shadow-lg shadow-primary/20";

          return (
            <div
              key={`${slide.id}-${i}`}
              className={`relative overflow-hidden bg-gradient-to-br ${slide.gradient} ${
                festive ? "" : "hero-slide"
              }`}
              style={{ width: `${100 / trackCount}%` }}
            >
              {xmas && (
                <>
                  <LightString />
                  {/* warm glow + sheen */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-[#f4b728]/20 blur-3xl"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 w-1/4 bg-gradient-to-r from-transparent via-white/10 to-transparent xmas-shine"
                  />
                  <ZecBauble className="pointer-events-none absolute right-[17rem] top-0 hidden h-[240px] w-[190px] lg:block" />
                </>
              )}

              <div
                className={`hero-content relative flex flex-col gap-4 px-6 py-6 imd:flex-row imd:items-center imd:justify-between imd:px-10 imd:py-14 ${
                  xmas ? "pt-10 imd:pt-16" : ""
                }`}
              >
                <div className="max-w-xl space-y-3">
                  <span
                    className={`inline-block rounded-full border px-3 py-1 text-xs font-semibold ${
                      festive
                        ? "border-[#f4b728]/40 bg-[#f4b728]/15 text-[#f4b728]"
                        : "border-primary/20 bg-primary/10 text-primary"
                    }`}
                  >
                    {slide.eyebrow}
                  </span>
                  <h2
                    className={`text-2xl font-extrabold tracking-tight imd:text-4xl ${
                      festive ? "text-white" : "imd:text-3xl"
                    }`}
                  >
                    {slide.title}
                  </h2>
                  <p
                    className={`text-sm imd:text-lg ${
                      festive ? "text-white/80" : "text-muted-foreground"
                    } ${
                      // the countdown takes this space on phones
                      slide.theme === "newyear" && newYear === "countdown"
                        ? "hidden imd:block"
                        : ""
                    }`}
                  >
                    {slide.description}
                  </p>
                  {xmas && daysToChristmas !== null && daysToChristmas <= 24 && (
                    <span className="inline-flex items-center gap-2 rounded-full bg-black/30 px-3 py-1.5 text-xs font-semibold text-white ring-1 ring-white/15">
                      <span className="text-sm">🎄</span>
                      {daysToChristmas === 0
                        ? "It's Christmas Day!"
                        : `${daysToChristmas} ${
                            daysToChristmas === 1 ? "day" : "days"
                          } until Christmas`}
                    </span>
                  )}
                  {slide.theme === "newyear" && <NewYearAroundTheWorld />}
                </div>

                <div
                  className={`flex shrink-0 gap-3 pb-2 imd:pb-0 ${
                    slide.theme === "newyear"
                      ? "flex-col items-start imd:items-end"
                      : "items-center"
                  }`}
                >
                  {slide.theme === "newyear" && <NewYearCountdown />}
                  {slide.cta.href && !slide.cta.onClick ? (
                    slide.cta.external ? (
                      <a
                        href={slide.cta.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        draggable={false}
                      >
                        <Button className={ctaClass}>
                          {slide.cta.icon}
                          <span className="ml-2">{slide.cta.label}</span>
                        </Button>
                      </a>
                    ) : (
                      <Link href={slide.cta.href} draggable={false}>
                        <Button className={ctaClass}>
                          {slide.cta.icon}
                          <span className="ml-2">{slide.cta.label}</span>
                        </Button>
                      </Link>
                    )
                  ) : (
                    <Button
                      onClick={() => handleCtaClick(slide)}
                      title={
                        slide.id === "create" && taskCreationBlocked
                          ? "An admin has disabled task creation for your account"
                          : undefined
                      }
                      className={`${ctaClass} ${
                        slide.id === "create" && taskCreationBlocked
                          ? "opacity-50"
                          : ""
                      }`}
                    >
                      {slide.cta.icon}
                      <span className="ml-2">{slide.cta.label}</span>
                    </Button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Dots */}
      <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1.5">
        {slides.map((s, i) => (
          <button
            key={s.id}
            type="button"
            onClick={() => goTo(i)}
            aria-label={`Go to slide ${i + 1}`}
            className={`h-1.5 rounded-full transition-all ${
              i === active
                ? activeIsFestive
                  ? "w-6 bg-[#f4b728]"
                  : "w-6 bg-primary"
                : activeIsFestive
                  ? "w-1.5 bg-white/40 hover:bg-white/70"
                  : "w-1.5 bg-primary/25 hover:bg-primary/40"
            }`}
          />
        ))}
      </div>

      {/* On phones these share a row with the slide's button */}
      <div className="absolute bottom-[2.125rem] right-4 flex items-center gap-1.5 imd:bottom-2">
        {[
          { label: "Previous slide", onClick: prev, Icon: ChevronLeft },
          {
            label: stopped ? "Play slides" : "Pause slides",
            onClick: () => setStopped(!stopped),
            Icon: stopped ? Play : Pause,
          },
          { label: "Next slide", onClick: next, Icon: ChevronRight },
        ].map(({ label, onClick, Icon }, i) => (
          <button
            key={i}
            type="button"
            onClick={onClick}
            aria-label={label}
            title={label}
            className={`${CONTROL_CLASS} ${
              activeIsFestive
                ? "border-white/25 bg-black/30 text-white hover:bg-black/50"
                : "border-border bg-background/70 text-foreground hover:bg-accent"
            }`}
          >
            <Icon className="h-4 w-4" />
          </button>
        ))}
      </div>
    </div>
  );
}
