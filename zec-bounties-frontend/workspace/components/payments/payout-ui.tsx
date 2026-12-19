export const zec = (n: number) => `${n.toFixed(4)} ZEC`;

export type Tone = "green" | "amber" | "yellow" | "red" | "muted";

export const TONES: Record<Tone, { card: string; icon: string }> = {
  green: {
    card: "border-emerald-500/30 bg-emerald-500/5",
    icon: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  },
  amber: {
    card: "border-amber-500/40 bg-amber-500/5",
    icon: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  },
  yellow: {
    card: "border-yellow-500/40 bg-yellow-500/5",
    icon: "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400",
  },
  red: {
    card: "border-destructive/30 bg-destructive/5",
    icon: "bg-destructive/10 text-destructive",
  },
  muted: {
    card: "bg-card",
    icon: "bg-muted text-muted-foreground",
  },
};

// One of the three header cards (wallet / settlement / hidden).
export function ActivityCard({
  tone,
  icon: Icon,
  title,
  children,
  live,
}: {
  tone: Tone;
  icon: React.ElementType;
  title: React.ReactNode;
  children: React.ReactNode;
  live?: boolean;
}) {
  const t = TONES[tone];
  return (
    <div
      className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors duration-200 hover:border-foreground/20 ${t.card}`}
    >
      <span
        className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${t.icon}`}
      >
        <Icon className="h-3.5 w-3.5" />
        {live && (
          <span className="absolute -right-0.5 -top-0.5 flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full border border-background bg-emerald-500" />
          </span>
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-semibold leading-tight">
          {title}
        </p>
        <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
          {children}
        </div>
      </div>
    </div>
  );
}
