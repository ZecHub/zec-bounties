"use client";

import { useEffect, useState, type ImgHTMLAttributes } from "react";

export function useReaderChristmasSeason() {
  const [active, setActive] = useState(false);

  useEffect(() => {
    const updateSeason = () => {
      const now = new Date();
      const month = now.getMonth();
      setActive(month === 11 || (month === 0 && now.getDate() < 6));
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
