/**
 * The clock used by the Christmas and New Year features.
 *
 * To test them early, set a pretend local start time and restart/rebuild:
 *   NEXT_PUBLIC_HOLIDAY_NOW=2026-12-31T23:59:30
 * Time runs on from there and starts over on every page reload. Nothing else in
 * the app uses this clock. Ignored on the live site, even if set there.
 */
const LIVE_HOST = "bounties.zechub.wiki";

function previewOffset(): number | null {
  const raw = process.env.NEXT_PUBLIC_HOLIDAY_NOW;
  if (!raw || typeof window === "undefined") return null;
  if (window.location.hostname === LIVE_HOST) return null;
  const start = new Date(raw).getTime();
  if (Number.isNaN(start)) {
    console.warn(`Ignoring invalid NEXT_PUBLIC_HOLIDAY_NOW: ${raw}`);
    return null;
  }
  return start - Date.now();
}

const offset = previewOffset();

export const isHolidayPreview = offset !== null;

export function holidayNow(): Date {
  return new Date(Date.now() + (offset ?? 0));
}
