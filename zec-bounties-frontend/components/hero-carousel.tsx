"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RxDiscordLogo } from "react-icons/rx";
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Compass,
  Gift,
  PartyPopper,
  Pause,
  Play,
  Plus,
  Trophy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { COLOR_THEMES } from "@/lib/color-themes";
import { discordInviteUrl } from "@/lib/configENV";
import { useTaskCreationBlocked } from "@/hooks/use-task-creation-blocked";
import { useReaderChristmasSeason } from "@/components/christmas/reader-christmas";
import { NewYearCountdown, useNewYearPhase } from "@/components/new-year-slide";
import { replayNewYear } from "@/components/new-year-celebration";
import { holidayNow } from "@/lib/holiday-clock";
import { newYearTarget } from "@/lib/new-year";

interface HeroCarouselProps {
  onNewBounty: () => void;
}

const AUTOPLAY_INTERVAL = 6000;
const SWIPE_THRESHOLD = 48;

function getChristmasCountdown() {
  const now = new Date();
  if (now.getMonth() !== 11) return "Merry Christmas!";

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const christmas = new Date(now.getFullYear(), 11, 25);
  const days = Math.round((christmas.getTime() - today.getTime()) / 86_400_000);

  if (days < 0) return "Merry Christmas!";
  if (days === 0) return "It's Christmas Day!";
  return `${days} ${days === 1 ? "day" : "days"} until Christmas`;
}

export function HeroCarousel({
  onNewBounty,
}: HeroCarouselProps) {
  const taskCreationBlocked = useTaskCreationBlocked();
  const christmasActive = useReaderChristmasSeason();
  const newYear = useNewYearPhase();
  const [active, setActive] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const pointerStart = useRef<number | null>(null);

  const baseSlides = [
    {
      id: "bounties",
      themeId: "ocean",
      eyebrow: "Get paid in ZEC",
      title: "Complete bounties, earn ZEC",
      subtitle:
        "Find meaningful work across the Zcash ecosystem and earn ZEC for approved contributions.",
      cta: { label: "Browse bounties", href: "#opportunities", icon: Trophy },
    },
    {
      id: "create",
      themeId: "sunset",
      eyebrow: "Create opportunities",
      title: "Create a bounty, get work done",
      subtitle:
        "Set a clear reward, describe the task, and find contributors ready to deliver.",
      cta: { label: "New Bounty", action: "new", icon: taskCreationBlocked ? Ban : Plus },
    },
    {
      id: "grants",
      themeId: "forest",
      eyebrow: "ZecHub community funding",
      title: "Fund the ecosystem",
      subtitle:
        "Review DAO Grants and explore proposals supporting Zcash ecosystem growth.",
      cta: { label: "View proposals", href: "https://daodao.zone/dao/juno1nktrulhakwm0n3wlyajpwxyg54n39xx4y8hdaqlty7mymf85vweq7m6t0y/proposals", external: true, icon: Compass },
    },
    {
      id: "community",
      themeId: "ledger",
      eyebrow: "Join the community",
      title: "Build alongside Zcash contributors",
      subtitle:
        "Get help, find collaborators, and hear about new bounties as soon as they launch.",
      cta: { label: "Join Discord", href: discordInviteUrl, external: true, icon: RxDiscordLogo },
    },
  ] as const;
  const christmasSlide = {
    id: "christmas",
    themeId: "forest",
    eyebrow: "Happy Holidays, Zcashers",
    title: "Unwrap ZEC this Christmas",
    subtitle:
      "Pick up a bounty, ship something great, and get paid in shielded ZEC. The best gift is a fuller wallet and a stronger ecosystem.",
    cta: { label: "Browse bounties", href: "#opportunities", icon: Gift },
  } as const;
  const newYearSlide = () => {
    const year = newYearTarget(holidayNow());
    const celebrating = newYear === "celebrate";
    return {
      id: "newyear",
      themeId: "ledger",
      eyebrow: celebrating ? "Happy New Year, Zcashers" : "New Year countdown",
      title: celebrating ? `Welcome to ${year}!` : `Counting down to ${year}`,
      subtitle: celebrating
        ? "Thank you for building with us. Start the year with a fresh bounty."
        : "Wherever you are, we're counting to your midnight. Be here for the fireworks.",
      cta: celebrating
        ? { label: "Replay the fireworks", onClick: replayNewYear, icon: PartyPopper }
        : { label: "Browse bounties", href: "#opportunities", icon: Trophy },
    };
  };
  const slides = [
    ...(newYear !== "off" ? [newYearSlide()] : []),
    ...(christmasActive ? [christmasSlide] : []),
    ...baseSlides,
  ];

  useEffect(() => {
    setActive((current) => (current < slides.length ? current : 0));
  }, [slides.length]);

  const next = useCallback(() => {
    setActive((current) => (current + 1) % slides.length);
  }, [slides.length]);
  const previous = useCallback(() => {
    setActive((current) => (current - 1 + slides.length) % slides.length);
  }, [slides.length]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const update = () => setHidden(document.hidden);
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  useEffect(() => {
    if (
      reducedMotion ||
      paused ||
      hovered ||
      focused ||
      hidden
    )
      return;
    const timer = window.setTimeout(next, AUTOPLAY_INTERVAL);
    return () => window.clearTimeout(timer);
  }, [active, focused, hidden, hovered, next, paused, reducedMotion]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      previous();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      next();
    }
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    pointerStart.current = event.clientX;
  };
  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pointerStart.current == null) return;
    const distance = event.clientX - pointerStart.current;
    pointerStart.current = null;
    if (distance <= -SWIPE_THRESHOLD) next();
    if (distance >= SWIPE_THRESHOLD) previous();
  };

  return (
    <div
      role="region"
      aria-roledescription="carousel"
      aria-label="Featured"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setFocused(false);
        }
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        pointerStart.current = null;
      }}
      className="group relative mb-5 h-[190px] touch-pan-y overflow-hidden rounded-xl border border-ledger-border bg-ledger-bg imd:h-[180px]"
    >
      {christmasActive && (
        <style>{`
          @keyframes reader-christmas-snowfall {
            to { transform: translate3d(14px, 210px, 0); }
          }
          .reader-christmas-snowflake {
            animation: reader-christmas-snowfall 9s linear infinite;
          }
          @media (prefers-reduced-motion: reduce) {
            .reader-christmas-snowflake {
              display: none !important;
              animation: none !important;
            }
          }
        `}</style>
      )}
      {slides.map((slide, index) => {
        const theme = COLOR_THEMES.find((item) => item.id === slide.themeId);
        const accent = theme?.swatch.accentDark ?? theme?.swatch.accent;
        const activeSlide = index === active;
        const Icon = slide.cta.icon;

        return (
          <div
            key={slide.id}
            role="group"
            aria-roledescription="slide"
            aria-label={`${index + 1} of ${slides.length}`}
            aria-hidden={!activeSlide}
            style={{
              "--slide-accent": accent ?? "var(--ledger-gold)",
              borderColor:
                slide.id === "christmas" || slide.id === "newyear"
                  ? "rgba(255,255,255,0.22)"
                  : `color-mix(in oklab, ${accent ?? "var(--ledger-gold)"} 25%, transparent)`,
              backgroundImage:
                slide.id === "christmas"
                  ? "linear-gradient(115deg, rgba(127,29,29,0.96), rgba(74,26,34,0.94) 50%, rgba(20,83,45,0.96))"
                  : slide.id === "newyear"
                    ? "linear-gradient(115deg, #0b1026, #1e1b4b 50%, #3b0764)"
                  : `radial-gradient(680px circle at 82% 0%, color-mix(in oklab, ${accent ?? "var(--ledger-gold)"} 16%, transparent), transparent 68%)`,
              opacity: activeSlide ? 1 : 0,
              pointerEvents: activeSlide ? "auto" : "none",
              transition: reducedMotion ? "none" : "opacity 700ms ease",
            } as React.CSSProperties}
            className="absolute inset-0 flex h-full flex-col justify-between border px-4 pt-4 pb-8 imd:flex-row imd:items-center imd:px-7 imd:py-5"
          >
            {christmasActive && activeSlide && !reducedMotion && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
              >
                {Array.from({ length: 16 }, (_, index) => (
                  <span
                    key={index}
                    className="reader-christmas-snowflake absolute -top-1 rounded-full bg-white/75"
                    style={{
                      left: `${(index * 37) % 100}%`,
                      width: `${2 + (index % 2)}px`,
                      height: `${2 + (index % 2)}px`,
                      animationDuration: `${8 + (index % 6)}s`,
                      animationDelay: `-${index % 9}s`,
                    }}
                  />
                ))}
              </div>
            )}
            <div className="relative z-10 max-w-2xl">
              <p
                className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-white"
              >
                {slide.eyebrow}
              </p>
              <h1 className="mt-2 font-mono text-xl font-bold tracking-tight text-white imd:text-2xl">
                {slide.title}
              </h1>
              {slide.id === "christmas" && (
                <p className="mt-2 inline-flex items-center gap-2 rounded-full border border-white/20 bg-black/20 px-3 py-1 text-xs font-medium text-white">
                  <span aria-hidden="true">🎄</span>
                  {getChristmasCountdown()}
                </p>
              )}
              <p className="mt-2 hidden max-w-xl text-sm leading-6 text-white/75 imd:block">
                {slide.subtitle}
              </p>
            </div>
            <div className="relative z-10 flex shrink-0 gap-2 imd:ml-6">
              {slide.id === "newyear" && newYear === "countdown" ? (
                // The countdown takes the button's place; the board is just below
                <div className="w-[14.5rem] imd:w-auto">
                  <NewYearCountdown />
                </div>
              ) : "onClick" in slide.cta ? (
                <Button
                  tabIndex={activeSlide ? 0 : -1}
                  onClick={slide.cta.onClick}
                  className="h-11 border border-ledger-gold/60 bg-ledger-gold text-ledger-bg hover:bg-ledger-gold/90 focus-visible:ring-ledger-gold"
                >
                  <Icon className="mr-2 h-4 w-4" />
                  {slide.cta.label}
                </Button>
              ) : "action" in slide.cta ? (
                <Button
                  tabIndex={activeSlide ? 0 : -1}
                  onClick={onNewBounty}
                  disabled={taskCreationBlocked}
                  className="h-11 border border-ledger-gold/60 bg-ledger-gold text-ledger-bg hover:bg-ledger-gold/90 focus-visible:ring-ledger-gold"
                >
                  <Icon className="mr-2 h-4 w-4" />
                  {slide.cta.label}
                </Button>
              ) : "external" in slide.cta && slide.cta.external ? (
                <a
                  href={slide.cta.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  tabIndex={activeSlide ? 0 : -1}
                  className="inline-flex h-11 items-center rounded-md border border-ledger-gold/60 px-4 text-sm font-medium text-ledger-text hover:bg-ledger-gold/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ledger-gold"
                >
                  <Icon className="mr-2 h-4 w-4" />
                  {slide.cta.label}
                </a>
              ) : (
                <Link
                  href={slide.cta.href}
                  tabIndex={activeSlide ? 0 : -1}
                  className="inline-flex h-11 items-center rounded-md border border-ledger-gold/60 px-4 text-sm font-medium text-ledger-text hover:bg-ledger-gold/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ledger-gold"
                >
                  <Icon className="mr-2 h-4 w-4" />
                  {slide.cta.label}
                </Link>
              )}
            </div>
          </div>
        );
      })}

      <button
        type="button"
        onClick={() => setPaused((value) => !value)}
        aria-label={paused ? "Play carousel" : "Pause carousel"}
        aria-pressed={paused}
        className="absolute bottom-3 right-3 z-20 flex h-11 w-11 items-center justify-center rounded-md border border-ledger-border bg-ledger-panel/80 text-ledger-text-muted opacity-100 transition-opacity duration-200 hover:text-ledger-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ledger-gold imd:bottom-auto imd:top-3 imd:opacity-0 group-hover:opacity-100 focus:opacity-100"
      >
        {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
      </button>
      <button
        type="button"
        onClick={previous}
        aria-label="Previous slide"
        className="absolute left-3 top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md border border-ledger-border bg-ledger-panel/80 text-ledger-text-muted opacity-0 transition-opacity duration-200 hover:text-ledger-gold focus:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ledger-gold group-hover:opacity-100"
      >
        <ArrowLeft className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={next}
        aria-label="Next slide"
        className="absolute right-14 top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md border border-ledger-border bg-ledger-panel/80 text-ledger-text-muted opacity-0 transition-opacity duration-200 hover:text-ledger-gold focus:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ledger-gold group-hover:opacity-100"
      >
        <ArrowRight className="h-4 w-4" />
      </button>

      <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5">
        {slides.map((slide, index) => {
          const theme = COLOR_THEMES.find((item) => item.id === slide.themeId);
          const accent = theme?.swatch.accentDark ?? theme?.swatch.accent;
          return (
          <button
            key={slide.id}
            type="button"
            onClick={() => setActive(index)}
            aria-label={`Go to slide ${index + 1}`}
            aria-current={index === active ? "true" : undefined}
            className={`h-2 rounded-full transition-all duration-200 ${
              index === active
                ? "w-6"
                : "w-2 bg-ledger-text-muted/45 hover:bg-ledger-text-muted"
            }`}
            style={
              index === active
                ? { backgroundColor: accent ?? "var(--ledger-gold)" }
                : undefined
            }
          />
          );
        })}
      </div>
    </div>
  );
}
