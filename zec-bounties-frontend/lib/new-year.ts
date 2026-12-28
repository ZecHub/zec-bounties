/**
 * New Year countdown: pure date logic and content, no React.
 *
 * Everything for the visitor uses their device's local time, so each person
 * counts down to their own midnight. `cityStatus` adds the rest of the world.
 */

export type NewYearPhase = "off" | "countdown" | "celebrate";

/** First December day the countdown slide shows (the day after Christmas). */
export const COUNTDOWN_START_DAY = 26;

/** countdown: Dec 26 – Dec 31, celebrate: Jan 1, all in local time. */
export function newYearPhase(now: Date): NewYearPhase {
  const m = now.getMonth(); // 0 = Jan
  const d = now.getDate();
  if (m === 11 && d >= COUNTDOWN_START_DAY) return "countdown";
  if (m === 0 && d === 1) return "celebrate";
  return "off";
}

/** The year being counted down to, or the one just started in January. */
export function newYearTarget(now: Date): number {
  return now.getMonth() === 0 ? now.getFullYear() : now.getFullYear() + 1;
}

/** Milliseconds until the visitor's own midnight. */
export function msToLocalNewYear(now: Date): number {
  return new Date(newYearTarget(now), 0, 1).getTime() - now.getTime();
}

export function splitDuration(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return {
    days: Math.floor(s / 86_400),
    hours: Math.floor((s % 86_400) / 3600),
    minutes: Math.floor((s % 3600) / 60),
    seconds: s % 60,
  };
}

/* ---- daily facts ---- */

export interface Fact {
  emoji: string;
  title: string;
  text: string;
}

/** Both lists are keyed by local "month-day". */
const ZCASH_FACTS: Record<string, Fact> = {
  "12-26": {
    emoji: "🎂",
    title: "An October baby",
    text: "The Zcash network went live on October 28, 2016.",
  },
  "12-27": {
    emoji: "🪙",
    title: "Only 21 million",
    text: "There will never be more than 21 million ZEC—the exact same supply cap as Bitcoin.",
  },
  "12-28": {
    emoji: "💌",
    title: "Secret notes",
    text: "Shielded ZEC payments can carry an encrypted memo, letting you send a private note with your money.",
  },
  "12-29": {
    emoji: "⚡",
    title: "Blink and it's a block",
    text: "Zcash targets a new block every 25 seconds—three times faster than its 75-second pace before November 2026's NU7 upgrade.",
  },
  "12-30": {
    emoji: "🕵️",
    title: "A guest in disguise",
    text: "Edward Snowden was one of six people in Zcash's 2016 launch ceremony, joining under the alias John Dobbertin.",
  },
  "12-31": {
    emoji: "🛡️",
    title: "Proof without peeking",
    text: "Zero-knowledge proofs let the network verify a shielded payment without seeing the sender, recipient, or amount.",
  },
  "1-1": {
    emoji: "✨",
    title: "No ceremony needed",
    text: "Halo 2 proofs let Zcash launch its Orchard shielded pool in 2022 with zero trusted setup.",
  },
};

const ZECHUB_FACTS: Record<string, Fact> = {
  "12-26": {
    emoji: "🌱",
    title: "One simple idea",
    text: "ZecHub launched in 2022 to make Zcash easier to learn—and open for anyone to help build.",
  },
  "12-27": {
    emoji: "📓",
    title: "Humble beginnings",
    text: "The first ZecHub wiki lived on a few Notion pages before launching its own site in November 2023.",
  },
  "12-28": {
    emoji: "🍴",
    title: "A friendly fork",
    text: "ZecHub began as an open-source fork of EthHub, and grew into an independent, community-run hub for Zcash.",
  },
  "12-29": {
    emoji: "✍️",
    title: "You can edit this wiki",
    text: "Every ZecHub guide is open source on GitHub, so anyone can fix a typo or contribute a new page.",
  },
  "12-30": {
    emoji: "🗳️",
    title: "Run by a DAO",
    text: "Community members pitch ideas, and the ZecHub DAO votes directly on which bounties and projects to fund.",
  },
  "12-31": {
    emoji: "🗺️",
    title: "Spend it tonight",
    text: "ZecMap, hosted on the ZecHub wiki, maps out real-world shops and ATMs that accept ZEC.",
  },
  "1-1": {
    emoji: "🤝",
    title: "Many hands",
    text: "More than 70 contributors helped build the 2023 ZecHub wiki, earning ZEC for every merged guide.",
  },
};

export function factsForDate(now: Date): { zcash: Fact; zechub: Fact } | null {
  const key = `${now.getMonth() + 1}-${now.getDate()}`;
  const zcash = ZCASH_FACTS[key];
  const zechub = ZECHUB_FACTS[key];
  return zcash && zechub ? { zcash, zechub } : null;
}

/* ---- around the world ---- */

/** East to west, i.e. in the order they reach midnight. */
export const CITIES: readonly { name: string; timeZone: string }[] = [
  { name: "Kiritimati", timeZone: "Pacific/Kiritimati" },
  { name: "Auckland", timeZone: "Pacific/Auckland" },
  { name: "Sydney", timeZone: "Australia/Sydney" },
  { name: "Tokyo", timeZone: "Asia/Tokyo" },
  { name: "Singapore", timeZone: "Asia/Singapore" },
  { name: "Jakarta", timeZone: "Asia/Jakarta" },
  { name: "Dhaka", timeZone: "Asia/Dhaka" },
  { name: "Mumbai", timeZone: "Asia/Kolkata" },
  { name: "Dubai", timeZone: "Asia/Dubai" },
  { name: "Nairobi", timeZone: "Africa/Nairobi" },
  { name: "Cairo", timeZone: "Africa/Cairo" },
  { name: "Lagos", timeZone: "Africa/Lagos" },
  { name: "London", timeZone: "Europe/London" },
  { name: "São Paulo", timeZone: "America/Sao_Paulo" },
  { name: "New York", timeZone: "America/New_York" },
  { name: "Mexico City", timeZone: "America/Mexico_City" },
  { name: "Denver", timeZone: "America/Denver" },
  { name: "Los Angeles", timeZone: "America/Los_Angeles" },
  { name: "Honolulu", timeZone: "Pacific/Honolulu" },
];

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Milliseconds until `year` starts in a time zone; zero or less once it has. */
export function msToNewYearIn(timeZone: string, year: number, now: Date) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, f);
  }
  const p: Record<string, number> = {};
  for (const { type, value } of f.formatToParts(now)) p[type] = Number(value);
  // Compare wall-clock times, both expressed as if they were UTC
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Date.UTC(year, 0, 1) - wall;
}

/** Which cities are already in `year`, and which one gets there next. */
export function cityStatus(now: Date, year = newYearTarget(now)) {
  const all = CITIES.map((c) => ({
    name: c.name,
    ms: msToNewYearIn(c.timeZone, year, now),
  }));
  return {
    arrived: all.filter((c) => c.ms <= 0).map((c) => c.name),
    next: all.find((c) => c.ms > 0) ?? null,
  };
}
