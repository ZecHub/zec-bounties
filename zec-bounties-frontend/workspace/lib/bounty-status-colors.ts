import type { BountyStatus } from "@/workspace/lib/types";

// One palette for the status badge and the active status tab.
export const STATUS_COLORS: Record<BountyStatus, string> = {
  TO_DO: "bg-slate-500/10 text-slate-500 border-slate-500/20",
  IN_PROGRESS: "bg-blue-500/10 text-blue-500 border-blue-500/20",
  IN_REVIEW: "bg-yellow-500/10 text-yellow-500 border-yellow-500/20",
  DONE: "bg-green-500/10 text-green-500 border-green-500/20",
  CANCELLED: "bg-red-500/10 text-red-500 border-red-500/20",
};

// The same hues at full strength; a 10% tint is invisible on a thin strip.
export const STATUS_STRIP_COLORS: Record<BountyStatus, string> = {
  TO_DO: "bg-slate-500",
  IN_PROGRESS: "bg-blue-500",
  IN_REVIEW: "bg-yellow-500",
  DONE: "bg-green-500",
  CANCELLED: "bg-red-500",
};
