"use client";

import { Clock, Lock } from "lucide-react";
import type { Bounty } from "@/workspace/lib/types";
import { Avatar, AvatarFallback, AvatarImage } from "@/workspace/components/ui/avatar";
import { Badge } from "@/workspace/components/ui/badge";
import {
  bountyCreatorName,
  bountyCreatorInitial,
  bountyCreatorAvatarSrc,
} from "@/workspace/lib/displayName";
import { BountyRepoMark } from "@/workspace/components/repo-filter";
import { ZecIcon, ZCASH_YELLOW } from "@/workspace/components/zec-icon";
import { isSuggestedTask } from "@/workspace/lib/bounty-filters";
import { STATUS_STRIP_COLORS } from "@/workspace/lib/bounty-status-colors";
import { formatStatus } from "@/workspace/lib/utils";
import { categoryEmoji } from "@/workspace/lib/categoryEmoji";
import { formatDistanceToNowStrict, isPast } from "date-fns";
import {
  SantaHat,
  useChristmasSeason,
} from "@/workspace/components/layout/navbar-christmas";

const difficultyColors: Record<string, string> = {
  EASY: "text-green-500 border-green-500/30 bg-green-500/10",
  MEDIUM: "text-yellow-500 border-yellow-500/30 bg-yellow-500/10",
  HARD: "text-red-500 border-red-500/30 bg-red-500/10",
};

function isNewBounty(dateCreated: Date | string) {
  return (Date.now() - new Date(dateCreated).getTime()) / 3_600_000 <= 24;
}

/** Snow resting on the top edge of the card. */
function SnowCap() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 300 12"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-x-4 -top-[6px] z-10 h-2.5 w-[calc(100%-2rem)] text-sky-200 drop-shadow-sm dark:text-slate-100"
    >
      <path
        fill="currentColor"
        d="M0 12 Q4 4 14 6 Q22 0 34 5 Q46 1 58 6 Q70 0 84 5 Q96 2 110 6 Q124 0 138 5 Q150 1 164 6 Q178 0 192 5 Q204 2 218 6 Q232 0 246 5 Q260 2 272 6 Q286 2 296 6 Q300 8 300 12 Z"
      />
    </svg>
  );
}

export function RevisedBountyCard({
  bounty,
  onClick,
}: {
  bounty: Bounty;
  onClick?: () => void;
}) {
  const christmas = useChristmasSeason();

  const closedLabel =
    bounty.status === "DONE"
      ? "✅"
      : bounty.status === "CANCELLED"
        ? "Cancelled"
        : null;
  const dueDate =
    !closedLabel && bounty.timeToComplete
      ? new Date(bounty.timeToComplete)
      : null;
  const hasDue = !!dueDate && !isNaN(dueDate.getTime());
  const overdue = hasDue && isPast(dueDate!);
  const dueSoon =
    hasDue && !overdue && dueDate!.getTime() - Date.now() <= 3 * 86_400_000;
  const dueText = hasDue
    ? overdue
      ? "Overdue"
      : `Due in ${formatDistanceToNowStrict(dueDate!)}`
    : null;

  const amount = Number(bounty.bountyAmount).toFixed(4);
  const creator = bountyCreatorName(bounty);
  const dueColor = overdue
    ? "text-red-500"
    : dueSoon
      ? "text-yellow-500"
      : "text-muted-foreground";

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick?.();
        }
      }}
      className="group relative flex w-full cursor-pointer items-center gap-3 sm:gap-4 rounded-xl border bg-card px-3 py-3 sm:px-4 sm:py-4 text-left transition hover:border-[#F4B728]/60 hover:bg-muted/40 hover:shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F4B728]"
    >
      {christmas && (
        <>
          <SnowCap />
          {/* candy-cane stripe down the left edge */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-3 left-0 top-3 w-[3px] rounded-r-full"
            style={{
              background:
                "repeating-linear-gradient(45deg, #d7263d 0 5px, #ffffff 5px 10px)",
            }}
          />
        </>
      )}

      {/* Status color down the right edge */}
      <span
        role="img"
        aria-label={`Status: ${formatStatus(bounty.status)}`}
        title={formatStatus(bounty.status)}
        className={`absolute bottom-3 right-0 top-3 w-1.5 rounded-l-full ${STATUS_STRIP_COLORS[bounty.status]}`}
      />

      {isNewBounty(bounty.dateCreated) && (
        <span className="absolute -top-2 -right-2 z-10 rounded-full border-2 border-background bg-red-500 px-1.5 py-0.5 text-[9px] font-bold text-white shadow-sm">
          NEW
        </span>
      )}

      {/* Image (wrapper lets the Santa hat sit outside the avatar's clipping) */}
      <div className="relative shrink-0">
        {christmas && <SantaHat className="z-10" />}
        <Avatar className="h-12 w-12 sm:h-14 sm:w-14 rounded-lg border">
          <AvatarImage
            src={bountyCreatorAvatarSrc(bounty) || "/placeholder-user.jpg"}
            className="object-cover"
          />
          <AvatarFallback
            className="rounded-lg text-lg font-bold text-neutral-900"
            style={{ backgroundColor: `${ZCASH_YELLOW}40` }}
          >
            {bountyCreatorInitial(bounty)}
          </AvatarFallback>
        </Avatar>
      </div>

      {/* Mobile: 2 rows. Desktop (md+): info left, reward right */}
      <div className="flex min-w-0 flex-1 flex-col justify-between gap-2 md:flex-row md:items-center md:gap-4">
        {/* Row 1 (mobile) / info (desktop) */}
        <div className="flex min-w-0 flex-col md:flex-1">
          <h3 className="truncate text-sm sm:text-base font-semibold leading-tight">
            {bounty.title}
          </h3>
          <p className="mt-0.5 truncate text-xs sm:text-sm text-muted-foreground">
            {creator}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge
              variant="secondary"
              className="h-5 max-w-full text-[10px] uppercase tracking-wide"
            >
              {categoryEmoji(bounty.categoryId) && (
                <span aria-hidden="true" className="mr-1 shrink-0">
                  {categoryEmoji(bounty.categoryId)}
                </span>
              )}
              <span className="truncate">{bounty.categoryId}</span>
            </Badge>
            <BountyRepoMark bounty={bounty} />
            {bounty.difficulty && (
              <Badge
                variant="outline"
                className={`h-5 text-[10px] uppercase tracking-wide ${
                  difficultyColors[bounty.difficulty] ?? ""
                }`}
              >
                {bounty.difficulty}
              </Badge>
            )}
            {isSuggestedTask(bounty) && (
              <Badge
                variant="outline"
                className="h-5 gap-1 border-sky-500/40 bg-sky-500/5 text-[10px] uppercase tracking-wide text-sky-700 dark:text-sky-400"
                title="Suggested by a hunter — no other applicants permitted"
              >
                <Lock className="h-2.5 w-2.5" aria-hidden="true" /> Suggested
              </Badge>
            )}
            {/* Date: desktop only, in the badge row */}
            {closedLabel && (
              <span
                className={`hidden md:inline-flex ${
                  bounty.status === "DONE"
                    ? "text-xs text-green-600 dark:text-green-400"
                    : "text-xs text-muted-foreground"
                }`}
              >
                {closedLabel}
              </span>
            )}
            {dueText && (
              <span
                className={`hidden md:inline-flex items-center gap-1 text-xs ${dueColor}`}
              >
                <Clock className="h-3 w-3" />
                {dueText}
              </span>
            )}
          </div>
        </div>

        {/* Row 2 (mobile) / reward on the right (desktop) */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 md:shrink-0">
          <div className="bounty-amount flex items-center gap-1.5 text-xs imd:text-lg font-bold">
            <ZecIcon className="h-5 w-5 sm:h-6 sm:w-6" size={12} />
            {amount}
          </div>
          {/* Date: mobile only, next to the reward */}
          {closedLabel && (
            <span
              className={`inline-flex md:hidden ${
                bounty.status === "DONE"
                  ? "text-xs text-green-600 dark:text-green-400"
                  : "text-xs text-muted-foreground"
              }`}
            >
              {closedLabel}
            </span>
          )}
          {dueText && (
            <span
              className={`inline-flex md:hidden items-center gap-1 text-xs ${dueColor}`}
            >
              <Clock className="h-3 w-3" />
              {dueText}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
