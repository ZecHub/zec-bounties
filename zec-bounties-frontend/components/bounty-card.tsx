"use client";

import { isSuggestedTask as isSuggested } from "@/lib/bounty-filters";
import { Bounty } from "@/lib/types";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Clock,
  Users,
  ArrowUpRight,
  UserCheck,
  ClipboardList,
  Upload,
  Send,
  Lock,
  Coins,
} from "lucide-react";
import { formatStatus } from "@/lib/utils";
import { useBounty } from "@/lib/bounty-context";
import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  formatDistanceToNow,
  isPast,
  isWithinInterval,
  addDays,
  format,
} from "date-fns";
import { toast } from "sonner";
import {
  bountyCreatorName,
  bountyCreatorInitial,
  bountyCreatorAvatarSrc,
} from "@/lib/displayName";
import { ProfileLink } from "@/components/profile-link";
import { BountyRepoMark } from "@/components/repo-filter";

function isNewBounty(dateCreated: Date | string): boolean {
  const created = new Date(dateCreated);
  const now = new Date();
  const diffHours = (now.getTime() - created.getTime()) / (1000 * 60 * 60);
  return diffHours <= 24;
}

function teamInitial(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function deterministicTeamColor(name: string): string {
  const colors = [
    "bg-blue-700 text-white",
    "bg-cyan-800 text-white",
    "bg-slate-700 text-white",
    "bg-emerald-800 text-white",
  ];
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return colors[hash % colors.length];
}

function formatZecAmount(amount: number): string {
  const digits = amount >= 1 ? 3 : 4;
  return `${amount.toFixed(digits)} ZEC`;
}

function BountyOwnerLink({
  bounty,
  className,
  ariaLabel,
  teamOnly = false,
  children,
}: {
  bounty: Bounty;
  className?: string;
  ariaLabel?: string;
  teamOnly?: boolean;
  children: React.ReactNode;
}) {
  if (bounty.team) {
    return (
      <Link
        href={`/teams/${bounty.team.id}`}
        className={className ?? "hover:underline hover:text-primary"}
        aria-label={ariaLabel}
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </Link>
    );
  }

  if (teamOnly) return <>{children}</>;

  return (
    <ProfileLink user={bounty.createdByUser} className={className}>
      {children}
    </ProfileLink>
  );
}

export function BountyCard({
  bounty,
  viewMode = "grid",
  onClick,
}: {
  bounty: Bounty;
  viewMode?: "grid" | "list" | "kanban";
  onClick?: () => void;
}) {
  const {
    currentUser,
    applyToBounty,
    getUserApplicationForBounty,
    getAllApplicationForBounty,
    submitWork,
  } = useBounty();

  const [applicationMessage, setApplicationMessage] = useState("");
  const [isApplicationDialogOpen, setIsApplicationDialogOpen] = useState(false);

  const [isSubmissionDialogOpen, setIsSubmissionDialogOpen] = useState(false);
  const [submissionDescription, setSubmissionDescription] = useState("");
  const [deliverableUrl, setDeliverableUrl] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const userApplication = currentUser
    ? getUserApplicationForBounty(bounty.id)
    : null;

  const currentUserRole = currentUser ? currentUser.role : null;
  const allApplications = currentUserRole
    ? getAllApplicationForBounty(bounty.id)
    : null;

  const isAssignedToCurrentUser =
    currentUser &&
    (bounty.assignees?.some((a) => a.userId === currentUser.id) ||
      bounty.assignee === currentUser.id);

  const canSubmitWork =
    isAssignedToCurrentUser && bounty.status === "IN_PROGRESS";

  const canApply =
    currentUser &&
    bounty.createdBy !== currentUser.id &&
    !userApplication &&
    !isAssignedToCurrentUser;

  const isSuggestedTask = isSuggested(bounty);

  const hasApplied = !!userApplication;

  const statusColors = {
    TO_DO: "bg-slate-500/10 text-slate-700 dark:text-slate-200 border-slate-500/30",
    IN_PROGRESS: "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30",
    IN_REVIEW: "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30",
    DONE: "bg-green-600/10 text-green-800 dark:text-green-300 border-green-600/30",
    CANCELLED: "bg-red-600/10 text-red-800 dark:text-red-300 border-red-600/30",
  };

  const difficultyColors: Record<string, string> = {
    EASY: "bg-green-600/10 text-green-800 dark:text-green-300 border-green-600/30",
    MEDIUM: "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30",
    HARD: "bg-red-600/10 text-red-800 dark:text-red-300 border-red-600/30",
  };

  const dueDate = bounty.timeToComplete
    ? new Date(bounty.timeToComplete)
    : null;
  const isOverdue = dueDate
    ? isPast(dueDate) && bounty.status !== "DONE"
    : false;
  const isDueSoon =
    dueDate && !isOverdue
      ? isWithinInterval(new Date(), {
        start: new Date(),
        end: addDays(dueDate, 0),
      }) && dueDate <= addDays(new Date(), 3)
      : false;

  const dueDateLabel =
    dueDate && bounty.status !== "DONE" && bounty.status !== "CANCELLED"
      ? format(dueDate, "MMM d")
      : null;
  const dueDateDetail =
    dueDate && bounty.status !== "DONE" && bounty.status !== "CANCELLED"
      ? isOverdue
        ? `Ended ${formatDistanceToNow(dueDate, { addSuffix: true }).replace(/^about /, "")}`
        : `Due ${formatDistanceToNow(dueDate, { addSuffix: true })}`
      : null;

  const shouldShowUrgentRed = isOverdue && !!isAssignedToCurrentUser;
  const dueDateColor = shouldShowUrgentRed
    ? "text-red-800 dark:text-red-300 border-red-600/30 bg-red-600/10"
    : isDueSoon
      ? "text-yellow-500 border-yellow-500/30 bg-yellow-500/10"
      : "text-muted-foreground border-border bg-muted/30";
  const footerMark =
    bounty.status === "DONE"
      ? { label: "Done", className: "text-green-600 border-green-500/30 bg-green-500/10" }
      : bounty.status === "CANCELLED"
        ? { label: "Cancelled", className: "text-muted-foreground border-border bg-muted/30" }
        : dueDateLabel
          ? {
            label: `${isOverdue ? "⚠ " : ""}${dueDateLabel}`,
            className: dueDateColor,
          }
          : null;

  const isNew = isNewBounty(bounty.dateCreated);

  const handleApply = async () => {
    if (!applicationMessage.trim()) {
      toast.error("Message required", {
        description: "Please write an application message.",
      });
      return;
    }
    try {
      await applyToBounty(bounty.id, applicationMessage);
      toast.success("Application submitted!");
      setApplicationMessage("");
      setIsApplicationDialogOpen(false);
    } catch (error: any) {
      toast.error("Failed to apply", { description: error?.message });
    }
  };

  const handleSubmitWork = async () => {
    if (!submissionDescription.trim()) {
      toast.error("Description required", {
        description: "Please describe the work you completed.",
      });
      return;
    }
    if (!deliverableUrl.trim()) {
      toast.error("Deliverable URL required", {
        description: "Please provide a link to your work.",
      });
      return;
    }
    setIsSubmitting(true);
    try {
      await submitWork(bounty.id, {
        description: submissionDescription,
        deliverableUrl,
      });
      toast.success("Work submitted successfully!");
      setSubmissionDescription("");
      setDeliverableUrl("");
      setIsSubmissionDialogOpen(false);
    } catch (error: any) {
      toast.error("Failed to submit work", { description: error?.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCardClick = (e: React.MouseEvent) => {
    const interactiveTarget = (e.target as HTMLElement).closest(
      'button, a, [role="button"]',
    );
    if (interactiveTarget && interactiveTarget !== e.currentTarget) return;
    onClick?.();
  };
  const handleCardKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onClick?.();
    }
  };

  // ── KANBAN CARD (compact) ──────────────────────────────────────────────────
  if (viewMode === "kanban") {
    return (
      <>
        <Card
          className="relative overflow-visible p-0.5 group transition-all hover:border-primary/50 hover:shadow-md bg-card/80 backdrop-blur-sm cursor-pointer"
          onClick={handleCardClick}
          onKeyDown={handleCardKeyDown}
          role="button"
          tabIndex={0}
        >
          {isNew && (
            <span className="absolute -top-2 -right-2 z-10 inline-flex items-center text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-red-500 text-white border-2 border-background shadow-sm">
              NEW
            </span>
          )}
          <div className="p-2 space-y-2">
            <h3 className="font-sans text-sm font-semibold leading-snug line-clamp-2 h-10 overflow-hidden group-hover:text-primary transition-colors">
              {bounty.title}
            </h3>
            <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed h-10 overflow-hidden">
              {bounty.description}
            </p>
            <div className="flex flex-nowrap items-center gap-1 h-4">
              <Badge variant="secondary" className="text-[10px] h-4 px-1.5">
                {bounty.categoryId}
              </Badge>
              <BountyRepoMark bounty={bounty} />
              <Badge
                variant="secondary"
                className={`text-[10px] h-4 px-1.5 ${difficultyColors[bounty.difficulty] ?? ""}`}
              >
                {bounty.difficulty}
              </Badge>
              {isSuggestedTask && (
                <Badge
                  variant="outline"
                  className="text-[10px] h-4 w-4 px-0 border-sky-500/40 text-sky-600 bg-sky-500/5 justify-center"
                  title="Suggested by a hunter — no other applicants permitted"
                >
                  <Lock className="h-2.5 w-2.5" />
                </Badge>
              )}
              {hasApplied && (
                <Badge
                  variant="outline"
                  className="text-[10px] h-4 px-1.5 border-yellow-500/40 text-yellow-600 bg-yellow-500/5"
                >
                  Applied
                </Badge>
              )}
              {isAssignedToCurrentUser && (
                <Badge
                  variant="outline"
                  className="text-[10px] h-4 px-1.5 border-blue-500/40 text-blue-700 dark:text-blue-300 bg-blue-500/10"
                >
                  Yours
                </Badge>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/50 h-6">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <BountyOwnerLink
                  bounty={bounty}
                  className="shrink-0"
                  ariaLabel={`View ${bounty.team?.name} bounty board`}
                  teamOnly
                >
                  <Avatar className="h-5 w-5 border shrink-0">
                    <AvatarImage
                      src={
                        bountyCreatorAvatarSrc(bounty) || "/placeholder-user.jpg"
                      }
                    />
                    <AvatarFallback className="text-[9px]">?</AvatarFallback>
                  </Avatar>
                </BountyOwnerLink>
                <BountyOwnerLink
                  bounty={bounty}
                  className="min-w-0 hover:underline hover:text-primary"
                >
                  <span
                    className="block text-[10px] text-muted-foreground truncate"
                    title={bountyCreatorName(bounty)}
                  >
                    {bountyCreatorName(bounty)}
                  </span>
                </BountyOwnerLink>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {footerMark && (
                  <span
                    className={`text-[9px] px-1.5 py-0.5 rounded-full border font-medium ${footerMark.className}`}
                  >
                    {footerMark.label}
                  </span>
                )}
                <div className="flex items-center gap-0.5">
                  <span className="text-xs font-bold">
                    {bounty.bountyAmount}
                  </span>
                  <span className="text-[10px] text-muted-foreground">ZEC</span>
                </div>
                {canSubmitWork && (
                  <Button
                    size="icon"
                    className="h-6 w-6 bg-green-600 hover:bg-green-700 text-white rounded-full"
                  // onClick={(e) => {
                  //   e.stopPropagation();
                  //   setIsSubmissionDialogOpen(true);
                  // }}
                  >
                    <Upload className="h-3 w-3" />
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Card>

        <Dialog
          open={isSubmissionDialogOpen}
          onOpenChange={setIsSubmissionDialogOpen}
        >
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Submit Your Work</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg border">
                <h4 className="font-semibold text-blue-800 dark:text-blue-200 mb-1">
                  {bounty.title}
                </h4>
                <p className="text-sm text-blue-600 dark:text-blue-400">
                  Amount: {bounty.bountyAmount} ZEC
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="submission-description">
                  Work Description <span className="text-red-500">*</span>
                </Label>
                <Textarea
                  id="submission-description"
                  placeholder="Describe the work you've completed..."
                  value={submissionDescription}
                  onChange={(e) => setSubmissionDescription(e.target.value)}
                  className="min-h-[120px]"
                  rows={5}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="deliverable-url">
                  Deliverable URL <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="deliverable-url"
                  type="url"
                  placeholder="https://github.com/username/repo"
                  value={deliverableUrl}
                  onChange={(e) => setDeliverableUrl(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2 pt-4">
                <Button
                  variant="outline"
                  onClick={() => {
                    setIsSubmissionDialogOpen(false);
                    setSubmissionDescription("");
                    setDeliverableUrl("");
                  }}
                  disabled={isSubmitting}
                >
                  Cancel
                </Button>
                <Button
                  onClick={handleSubmitWork}
                  disabled={
                    !submissionDescription.trim() ||
                    !deliverableUrl.trim() ||
                    isSubmitting
                  }
                  className="bg-green-600 hover:bg-green-700 text-white"
                >
                  {isSubmitting ? (
                    <>
                      <Clock className="w-4 h-4 mr-1 animate-spin" />
                      Submitting...
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4 mr-1" />
                      Submit Work
                    </>
                  )}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  // ── LIST CARD ──────────────────────────────────────────────────────────────
  if (viewMode === "list") {
    return (
      <>
        <Card
          className="relative overflow-visible group transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/70 cursor-pointer"
          onClick={handleCardClick}
          onKeyDown={handleCardKeyDown}
          role="button"
          tabIndex={0}
        >
          {isNew && (
            <span className="absolute -top-2 -right-2 z-10 inline-flex items-center text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-red-500 text-white border-2 border-background shadow-sm">
              NEW
            </span>
          )}
          {isSuggestedTask && (
            <span
              className="imd:hidden absolute -top-2 -left-2 z-10 inline-flex items-center gap-0.5 text-[9px] font-bold px-1 py-1 rounded-full bg-sky-500 text-white border-2 border-background shadow-sm"
              title="Suggested by a hunter — no other applicants permitted"
            >
              <Lock className="h-2.5 w-2.5" />
            </span>
          )}
          <div className="flex items-center gap-2.5 p-2.5 sm:gap-3 sm:p-3">
            <BountyOwnerLink
              bounty={bounty}
              className="shrink-0"
              ariaLabel={`View ${bounty.team?.name} bounty board`}
              teamOnly
            >
              <Avatar className="h-11 w-11 shrink-0 rounded-xl border">
                <AvatarImage
                  src={bountyCreatorAvatarSrc(bounty)}
                  alt=""
                  className="rounded-xl object-cover"
                />
                <AvatarFallback
                  className={`rounded-xl font-mono font-semibold ${deterministicTeamColor(bounty.team?.name || bountyCreatorName(bounty))}`}
                >
                  {teamInitial(bounty.team?.name || bountyCreatorName(bounty)) || bountyCreatorInitial(bounty)}
                </AvatarFallback>
              </Avatar>
            </BountyOwnerLink>

            <div className="min-w-0 flex-1">
              <h3 className="flex items-center gap-1.5 font-sans line-clamp-2 text-sm font-semibold leading-snug transition-colors group-hover:text-primary sm:text-base">
                {bounty.title}
                {isSuggestedTask && (
                  <Badge
                    variant="outline"
                    className="hidden h-4 shrink-0 gap-0.5 border-sky-500/40 bg-sky-500/5 px-1 text-[9px] text-sky-600 sm:inline-flex"
                    title="Suggested by a hunter — no other applicants permitted"
                  >
                    <Lock className="h-2.5 w-2.5" /> Suggested
                  </Badge>
                )}
              </h3>
              <BountyOwnerLink bounty={bounty}>
                <p className="truncate text-xs text-muted-foreground">
                  {bounty.team?.name || bountyCreatorName(bounty)}
                </p>
              </BountyOwnerLink>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground imd:text-[11px]">
                {bounty.categoryId && (
                  <span className="hidden items-center gap-1 imd:inline-flex">
                    <ClipboardList className="h-3 w-3 shrink-0" />
                    {bounty.categoryId}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3 shrink-0" />
                  {dueDateDetail ||
                    `Posted ${formatDistanceToNow(new Date(bounty.dateCreated), { addSuffix: true })}`}
                </span>
                {bounty.applications && (
                  <span className="hidden items-center gap-1 imd:inline-flex">
                    <Users className="h-3 w-3 shrink-0" />
                    {bounty.applications.length} applicants
                  </span>
                )}
                <Badge
                  variant="outline"
                  className={`${statusColors[bounty.status]} h-4 px-1.5 text-[9px]`}
                >
                  {formatStatus(bounty.status)}
                </Badge>
                {bounty.difficulty && (
                  <Badge
                    variant="outline"
                    className={`hidden h-4 border px-1.5 text-[9px] imd:inline-flex ${difficultyColors[bounty.difficulty] ?? "border-border text-muted-foreground"}`}
                  >
                    {bounty.difficulty}
                  </Badge>
                )}
              </div>
            </div>

            <div className="shrink-0 text-right">
              <p className="flex items-center justify-end gap-1 whitespace-nowrap font-mono text-sm font-bold tabular-nums">
                <Coins className="h-4 w-4 text-[var(--zec-gold)]" aria-hidden="true" />
                {formatZecAmount(bounty.bountyAmount)}
              </p>
            </div>

            {canSubmitWork && (
              <Button
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsSubmissionDialogOpen(true);
                }}
                className="bg-green-600 hover:bg-green-700 text-white shrink-0"
              >
                <Upload className="h-4 w-4" />
              </Button>
            )}
          </div>
        </Card>

        <Dialog
          open={isSubmissionDialogOpen}
          onOpenChange={setIsSubmissionDialogOpen}
        >
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Submit Your Work</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg border">
                <h4 className="font-semibold text-blue-800 dark:text-blue-200 mb-1">
                  {bounty.title}
                </h4>
                <p className="text-sm text-blue-600 dark:text-blue-400">
                  Amount: {bounty.bountyAmount} ZEC
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="submission-description">
                  Work Description <span className="text-red-500">*</span>
                </Label>
                <Textarea
                  id="submission-description"
                  placeholder="Describe the work you've completed..."
                  value={submissionDescription}
                  onChange={(e) => setSubmissionDescription(e.target.value)}
                  className="min-h-[120px]"
                  rows={5}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="deliverable-url">
                  Deliverable URL <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="deliverable-url"
                  type="url"
                  placeholder="https://github.com/username/repo"
                  value={deliverableUrl}
                  onChange={(e) => setDeliverableUrl(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2 pt-4">
                <Button
                  variant="outline"
                  onClick={() => {
                    setIsSubmissionDialogOpen(false);
                    setSubmissionDescription("");
                    setDeliverableUrl("");
                  }}
                  disabled={isSubmitting}
                >
                  Cancel
                </Button>
                <Button
                  onClick={handleSubmitWork}
                  disabled={
                    !submissionDescription.trim() ||
                    !deliverableUrl.trim() ||
                    isSubmitting
                  }
                  className="bg-green-600 hover:bg-green-700 text-white"
                >
                  {isSubmitting ? (
                    <>
                      <Clock className="w-4 h-4 mr-1 animate-spin" />
                      Submitting...
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4 mr-1" />
                      Submit Work
                    </>
                  )}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  // ── GRID CARD (full size) ──────────────────────────────────────────────────
  return (
    <>
      <Card
        className="relative flex h-full cursor-pointer flex-col overflow-visible rounded-xl border bg-card shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/70"
        onClick={handleCardClick}
        onKeyDown={handleCardKeyDown}
        role="button"
        tabIndex={0}
      >
        {isNew && (
          <span className="absolute -top-2 -right-2 z-10 inline-flex items-center text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-red-500 text-white border-2 border-background shadow-sm">
            NEW
          </span>
        )}
        <CardHeader className="p-3 flex-row items-start justify-between space-y-0">
          <div className="flex gap-3 items-center">
            <BountyOwnerLink
              bounty={bounty}
              className="shrink-0"
              ariaLabel={`View ${bounty.team?.name} bounty board`}
              teamOnly
            >
              <Avatar className="h-11 w-11 border">
                <AvatarImage
                  src={bountyCreatorAvatarSrc(bounty) || "/placeholder-user.jpg"}
                  alt=""
                />
                <AvatarFallback
                  className={`font-mono ${deterministicTeamColor(bounty.team?.name || bountyCreatorName(bounty))}`}
                >
                  {teamInitial(bounty.team?.name || bountyCreatorName(bounty)) || bountyCreatorInitial(bounty)}
                </AvatarFallback>
              </Avatar>
            </BountyOwnerLink>
            <div>
              <BountyOwnerLink bounty={bounty}>
                <p className="text-xs text-muted-foreground font-medium">
                  {bountyCreatorName(bounty)}
                </p>
              </BountyOwnerLink>
              <h3 className="font-sans font-semibold line-clamp-2 min-h-10 leading-snug group-hover:text-primary transition-colors">
                {bounty.title}
              </h3>
            </div>
          </div>
          <Badge variant="outline" className={statusColors[bounty.status]}>
            {formatStatus(bounty.status)}
          </Badge>
        </CardHeader>
        <CardContent className="p-3 pt-0 flex-1">
          <p className="text-sm text-muted-foreground line-clamp-2 min-h-[40px]">
            {bounty.description}
          </p>
          <div className="flex flex-wrap gap-2 mt-3">
            <Badge
              variant="secondary"
              className="text-[10px] h-5 uppercase tracking-wider"
            >
              {bounty.categoryId}
            </Badge>
            <BountyRepoMark bounty={bounty} />
            <Badge
              variant="secondary"
              className="text-[10px] h-5 uppercase tracking-wider"
            >
              {bounty.difficulty}
            </Badge>
            {isSuggestedTask && (
              <Badge
                variant="outline"
                className="text-[10px] h-5 uppercase tracking-wider border-sky-500/50 text-sky-600 bg-sky-500/5 gap-1"
                title="Suggested by a hunter — no other applicants permitted"
              >
                <Lock className="h-3 w-3" /> Suggested
              </Badge>
            )}

            {bounty.assignees && bounty.assignees.length > 0 && (
              <Badge
                variant="outline"
                className="text-[10px] h-5 uppercase tracking-wider border-primary/50 text-primary bg-primary/5 gap-1"
              >
                <UserCheck className="h-3 w-3" /> {bounty.assignees.length}{" "}
                Assigned
              </Badge>
            )}
            {hasApplied && (
              <Badge
                variant="outline"
                className="text-[10px] h-5 uppercase tracking-wider border-yellow-500/50 text-yellow-600 bg-yellow-500/5 gap-1"
              >
                <Clock className="h-3 w-3" /> Applied
              </Badge>
            )}
            {isAssignedToCurrentUser && (
              <Badge
                variant="outline"
                className="text-[10px] h-5 uppercase tracking-wider border-blue-500/50 text-blue-800 dark:text-blue-300 bg-blue-500/10 gap-1"
              >
                Your Task
              </Badge>
            )}
          </div>
        </CardContent>
        <CardFooter className="p-3 pt-0 border-t bg-muted/30 flex items-center justify-between">
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            {bounty.assignees && bounty.assignees.length > 0 ? (
              <div className="flex items-center gap-1">
                {bounty.assignees.slice(0, 3).map((a) => (
                  <ProfileLink key={a.userId} user={a.user}>
                    <Avatar
                      className="h-5 w-5 border ring-1 ring-background -ml-1 first:ml-0"
                    >
                      <AvatarImage
                        src={a.user?.avatar || "/placeholder-user.jpg"}
                      />
                      <AvatarFallback className="text-[9px]">
                        {a.user?.name?.[0]}
                      </AvatarFallback>
                    </Avatar>
                  </ProfileLink>
                ))}
                {bounty.assignees.length > 3 && (
                  <span className="text-[10px] text-muted-foreground ml-1">
                    +{bounty.assignees.length - 3}
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1 px-2 py-1 rounded-full bg-green-500/10 border border-green-500/20">
                <ClipboardList className="h-3 w-3 text-green-600" />
                <span className="text-[10px] font-semibold text-green-600">
                  Apply
                </span>
              </div>
            )}
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-1 text-muted-foreground">
                <Clock className="h-3 w-3" />
                <span>{new Date(bounty.dateCreated).toLocaleDateString()}</span>
              </div>
              {dueDateLabel && (
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full border font-medium w-fit ${dueDateColor}`}
                >
                  {isOverdue ? "⚠ " : ""}
                  {dueDateLabel}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1 font-mono font-bold text-sm tabular-nums">
              <Coins className="h-4 w-4 text-[var(--zec-gold)]" aria-hidden="true" />
              {formatZecAmount(bounty.bountyAmount)}
            </span>
            {canSubmitWork && (
              <Button
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsSubmissionDialogOpen(true);
                }}
                className="bg-green-600 hover:bg-green-700 text-white h-8"
              >
                <Upload className="h-3 w-3" />
              </Button>
            )}
          </div>
        </CardFooter>
      </Card>

      <Dialog
        open={isSubmissionDialogOpen}
        onOpenChange={setIsSubmissionDialogOpen}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Submit Your Work</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg border">
              <h4 className="font-semibold text-blue-800 dark:text-blue-200 mb-1">
                {bounty.title}
              </h4>
              <p className="text-sm text-blue-600 dark:text-blue-400">
                Amount: {bounty.bountyAmount} ZEC
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="submission-description">
                Work Description <span className="text-red-500">*</span>
              </Label>
              <Textarea
                id="submission-description"
                placeholder="Describe the work you've completed, what you delivered, and any important notes..."
                value={submissionDescription}
                onChange={(e) => setSubmissionDescription(e.target.value)}
                className="min-h-[120px]"
                rows={5}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="deliverable-url">
                Deliverable URL <span className="text-red-500">*</span>
              </Label>
              <Input
                id="deliverable-url"
                type="url"
                placeholder="https://github.com/username/repo or https://drive.google.com/..."
                value={deliverableUrl}
                onChange={(e) => setDeliverableUrl(e.target.value)}
              />
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Link to your completed work (GitHub repo, Google Drive, deployed
                app, etc.)
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-4">
              <Button
                variant="outline"
                onClick={() => {
                  setIsSubmissionDialogOpen(false);
                  setSubmissionDescription("");
                  setDeliverableUrl("");
                }}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button
                onClick={handleSubmitWork}
                disabled={
                  !submissionDescription.trim() ||
                  !deliverableUrl.trim() ||
                  isSubmitting
                }
                className="bg-green-600 hover:bg-green-700 text-white"
              >
                {isSubmitting ? (
                  <>
                    <Clock className="w-4 h-4 mr-1 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4 mr-1" />
                    Submit Work
                  </>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
