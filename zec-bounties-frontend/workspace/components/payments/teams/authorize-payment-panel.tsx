import { useEffect, useRef, useState } from "react";
import { useBounty } from "@/workspace/lib/bounty-context";
import { displayName } from "@/workspace/lib/displayName";
import {
  listPayoutKeys,
  type PayoutKey,
} from "@/workspace/lib/payout-passkeys";
import { confirmedTotal } from "@/workspace/components/layout/nav-parts/wallet-utils";
import { Button } from "@/workspace/components/ui/button";
import { Checkbox } from "@/workspace/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/workspace/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/workspace/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/workspace/components/ui/sheet";
import {
  Check,
  Download,
  KeyRound,
  Loader2,
  Send,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { setNymSending } from "@/workspace/components/nym-sending-indicator";
import { PayoutKeysCard } from "@/workspace/components/payout-keys-card";
import { addressKnown } from "@/workspace/components/payout-round-row";
import type { Bounty, Team } from "@/workspace/lib/types";

// Same look as the admin Payments Due panel. The difference is the approval:
// team leaders vote on who sends each round, so open rounds get their own tab.

// The backend refuses a round with more bounties than this (MAX_BATCH).
const MAX_BATCH = 50;

const zec = (n: number) => n.toFixed(4);
const count = (n: number) => `${n} bount${n === 1 ? "y" : "ies"}`;
const canBePaid = (b: Bounty) => addressKnown(b) !== false;

const NOTICE =
  "order-first flex flex-col gap-x-4 gap-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 imd:flex-row imd:items-center imd:justify-between lg:order-none dark:text-amber-200";
const NOTICE_ACTION =
  "h-auto shrink-0 self-start p-0 text-amber-900 underline underline-offset-4 imd:self-auto dark:text-amber-200";

function timeUntil(iso: string, now: number) {
  const minutes = Math.max(
    1,
    Math.ceil((new Date(iso).getTime() - now) / 60000),
  );
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.ceil(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.ceil(hours / 24)} days`;
}

export function TeamAuthorizePaymentPanel({
  team,
  teamBounties,
  onPaid,
  onExport,
  onOpenTransactions,
  bountiesLoading = false,
}: {
  team: Team;
  teamBounties: Bounty[];
  onPaid?: (bountyIds: string[]) => void;
  onExport?: () => void;
  onOpenTransactions?: () => void;
  /** True while the team's bounty list itself is still being fetched. */
  bountiesLoading?: boolean;
}) {
  const {
    authorizeTeamDuePayment,
    teamBalances,
    payoutRounds = {},
    fetchPayoutRounds,
    openPayoutRound,
    votePayoutRound,
    cancelPayoutRound,
    isLoading,
    currentUser,
  } = useBounty();

  // Both track what's UNticked, so anything that turns up later is included.
  const [excludedBounties, setExcludedBounties] = useState<Set<string>>(
    new Set(),
  );
  const [excludedRounds, setExcludedRounds] = useState<Set<string>>(new Set());
  const [keys, setKeys] = useState<{
    mine: PayoutKey[];
    pending: PayoutKey[];
  } | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  const [opening, setOpening] = useState(false);
  const [busyRound, setBusyRound] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showReady, setShowReady] = useState(false); // mobile sheet
  const [roundsLoading, setRoundsLoading] = useState(true);
  // Read on every render; the timer only keeps the countdowns moving.
  const now = Date.now();
  const [, setTick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  // Same stable-key-per-selection pattern as the admin panel, so a double
  // submit of the same payout is caught by the backend's replay guard.
  const attemptKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const keyForSelection = (ids: string[]) => {
    const fingerprint = [...ids].sort().join(",");
    if (attemptKey.current?.fingerprint !== fingerprint) {
      attemptKey.current = {
        fingerprint,
        key:
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
    }
    return attemptKey.current.key;
  };

  const walletChainToBountyChain = (
    walletChain?: string,
  ): "TEST" | "MAIN" | null => {
    if (walletChain === "testnet") return "TEST";
    if (walletChain === "mainnet") return "MAIN";
    return null;
  };

  const activeChain = walletChainToBountyChain(team.wallet?.chain);

  // Exported bounties are paid outside the app (Export Completed).
  const payableBounties = teamBounties.filter(
    (b) =>
      b.status === "DONE" &&
      b.isApproved &&
      !b.isPaid &&
      !b.paymentInFlight &&
      !b.exportedAt &&
      b.chain === activeChain,
  );

  const blockedBounties = teamBounties.filter(
    (b) =>
      b.status === "DONE" &&
      b.isApproved &&
      !b.isPaid &&
      !b.paymentInFlight &&
      !b.exportedAt &&
      b.chain !== activeChain,
  );

  const inFlightBounties = teamBounties.filter(
    (b) => b.status === "DONE" && !b.isPaid && b.paymentInFlight,
  );

  // isLoading from context is the auth guard; no timeouts
  const payableKey = payableBounties
    .map((b) => b.id)
    .sort()
    .join(",");
  useEffect(() => {
    if (isLoading || !currentUser) return;
    if (!payableKey) {
      setRoundsLoading(false);
      return;
    }
    const keys = new Set(payableKey.split(","));
    // Rounds already in context for these bounties? Show them straight away
    // and just refresh in the background; only show the skeleton on a cold load.
    const cached = Object.values(payoutRounds).some((r) =>
      r.bountyIds.some((id) => keys.has(id)),
    );
    setRoundsLoading(!cached);
    let cancelled = false;
    (async () => {
      try {
        await fetchPayoutRounds(payableKey.split(","));
      } catch {
        /* fall back to whatever we have */
      }
      if (!cancelled) setRoundsLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [isLoading, currentUser?.id, payableKey]);

  // Re-read when the passkey dialog closes, since it adds, revokes and vetoes.
  useEffect(() => {
    if (isLoading || !currentUser || showKeys) return;
    let cancelled = false;
    listPayoutKeys()
      .then((data) => {
        if (!cancelled) setKeys(data);
      })
      .catch(() => {}); // unknown: leave approving open, the backend decides
    return () => {
      cancelled = true;
    };
  }, [isLoading, currentUser?.id, showKeys]);

  const bountyById = new Map(teamBounties.map((b) => [b.id, b]));
  const payableIds = new Set(payableBounties.map((b) => b.id));
  const rounds = Object.values(payoutRounds).filter((r) =>
    r.bountyIds.some((id) => payableIds.has(id)),
  );
  type Round = (typeof rounds)[number];

  // Amounts come from the round: they were locked when it opened.
  const linesOf = (r: Round) =>
    r.items.map((item) => {
      const bounty = bountyById.get(item.bountyId);
      return {
        id: item.bountyId,
        title: bounty?.title ?? "Untitled bounty",
        payee: bounty?.assigneeUser
          ? displayName(bounty.assigneeUser)
          : `${item.recipient.slice(0, 12)}…`,
        amount: Number(item.amountZat) / 1e8,
      };
    });
  const nameOf = (r: Round, id: string | null) => {
    const person = r.candidates.find((c) => c.id === id);
    return person ? displayName(person) : "Another leader";
  };

  const coveredIds = new Set(rounds.flatMap((r) => r.bountyIds));
  const toApprove = payableBounties.filter((b) => !coveredIds.has(b.id));
  const eligible = toApprove.filter(canBePaid);
  const selected = eligible.filter((b) => !excludedBounties.has(b.id));
  const batch = selected.slice(0, MAX_BATCH);
  const batchTotal = batch.reduce((sum, b) => sum + b.bountyAmount, 0);

  // Until the rounds have loaded, a bounty that is already in one would look
  // like it still needs approving.
  const checking = bountiesLoading || roundsLoading;

  // Ready: decided for ME as the executor, and past the lock delay.
  const isReady = (r: Round) =>
    r.status === "DECIDED" &&
    r.executorId === currentUser?.id &&
    (!r.executableAt || new Date(r.executableAt).getTime() <= now);
  const readyRounds = rounds.filter(isReady);
  const waitingRounds = rounds.filter((r) => !isReady(r));

  const sendRounds = readyRounds.filter((r) => !excludedRounds.has(r.id));
  const sendLines = sendRounds.flatMap(linesOf);
  const sendTotal = sendRounds.reduce((sum, r) => sum + r.totalZat / 1e8, 0);

  const statusOf = (r: Round) => {
    if (r.status === "EXECUTED") return "Payment in progress";
    if (r.status === "OPEN")
      return r.canVote
        ? `Choose who sends this. ${r.threshold} matching vote${r.threshold === 1 ? " is" : "s are"} needed.`
        : "You can't vote on this: you had no active passkey when it was opened.";
    if (r.executorId !== currentUser?.id)
      return `${nameOf(r, r.executorId)} was chosen and will send it`;
    return `You were chosen. You can send in ${timeUntil(r.executableAt!, now)}`;
  };

  // --- Passkey ---------------------------------------------------------------

  const activeKey = keys?.mine.some(
    (k) => new Date(k.activatesAt).getTime() <= now,
  );
  const nextKey = keys?.mine
    .map((k) => k.activatesAt)
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0];
  const keyText = !keys
    ? "Passkey"
    : activeKey
      ? "Active"
      : nextKey
        ? "Waiting for approval"
        : "None yet";
  const needsKey = !!keys && !activeKey;
  const keysToReview = keys?.pending.length ?? 0;

  // --- Actions ---------------------------------------------------------------

  const toggle = (
    set: React.Dispatch<React.SetStateAction<Set<string>>>,
    id: string,
  ) =>
    set((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const allSelected =
    eligible.length > 0 && selected.length === eligible.length;
  const toggleAll = () =>
    setExcludedBounties(
      allSelected ? new Set(eligible.map((b) => b.id)) : new Set(),
    );

  // Opens one round for the ticked bounties; leaders then vote on who sends it.
  const openRound = async () => {
    setOpening(true);
    try {
      const { skipped } = await openPayoutRound(batch.map((b) => b.id));
      if (skipped.length > 0)
        toast.message(`${count(skipped.length)} left out`, {
          description: skipped
            .map((s) => `${s.title ?? s.id} (${s.reason})`)
            .join("; "),
          duration: 10000,
        });
    } catch (e: any) {
      const skipped = e?.skipped as
        { id: string; title?: string; reason: string }[] | undefined;
      toast.error(e?.message || "Couldn't start the payout", {
        description: skipped
          ?.map((s) => `${s.title ?? s.id} (${s.reason})`)
          .join("; "),
      });
    } finally {
      setOpening(false);
    }
  };

  const vote = async (round: Round, candidateId: string) => {
    setBusyRound(round.id);
    try {
      await votePayoutRound(round.id, candidateId);
    } catch (e: any) {
      const dismissed =
        e?.message === "Vote cancelled" || e?.name === "NotAllowedError";
      if (dismissed)
        toast.message("Not voted yet", {
          description: "The round is waiting for your passkey.",
        });
      else toast.error(e?.message || "Couldn't save your vote");
    } finally {
      setBusyRound(null);
    }
  };

  const cancel = async (round: Round) => {
    const mine = round.createdById === currentUser?.id;
    const amount = `${zec(round.totalZat / 1e8)} ZEC`;
    // A round leaders have already voted through always asks first.
    const question = !mine
      ? `Cancel ${nameOf(round, round.createdById)}'s payout of ${amount}?`
      : round.status === "DECIDED"
        ? `Cancel this payout of ${amount}? Nothing is sent, and its ${count(round.bountyIds.length)} go${round.bountyIds.length === 1 ? "es" : ""} back to "To approve".`
        : null;
    if (question && !confirm(question)) return;
    setBusyRound(round.id);
    try {
      await cancelPayoutRound(round.id);
      toast.success("Payout cancelled", { description: "Nothing was sent." });
    } catch (e: any) {
      toast.error(
        e?.message === "Round is EXECUTED"
          ? "Too late to cancel: this payout is already being sent"
          : e?.message || "Couldn't cancel the payout",
      );
    } finally {
      setBusyRound(null);
    }
  };

  const handleConfirmAuthorize = async () => {
    setShowConfirm(false);
    setIsProcessing(true);
    setNymSending(true);
    const ids = sendRounds.flatMap((r) => r.bountyIds);
    const startedAt = Date.now();
    try {
      const result = await authorizeTeamDuePayment(
        team.id,
        ids,
        keyForSelection(ids),
      );
      const txid = result.txids[0];
      toast.success("Payment sent", {
        description:
          `${result.paidCount} bounty payment(s) sent in ${Math.round((Date.now() - startedAt) / 1000)}s` +
          (txid ? ` — tx ${txid.slice(0, 12)}…` : "") +
          (result.skipped.length > 0
            ? ` ${result.skipped.length} skipped: ${result.skipped
                .map((s) => `${s.title} (${s.reason})`)
                .join("; ")}`
            : ""),
        duration: 12000,
      });
      attemptKey.current = null;
      setExcludedRounds(new Set());

      // Report only bounties that were actually paid. `skipped` entries are
      // matched by title, since that's what the toast shows.
      const skippedTitles = new Set(result.skipped.map((s) => s.title));
      const paidIds = ids.filter((id) => {
        const b = bountyById.get(id);
        return !!b && !skippedTitles.has(b.title);
      });
      if (paidIds.length > 0) onPaid?.(paidIds);
    } catch (error: any) {
      const [title, ...rest] = error.message?.split(": ") ?? [];
      const description =
        rest.join(": ") || error.message || "Failed to authorize payment";
      toast.error(title || "Payment failed", { description, duration: 8000 });

      setExcludedRounds(new Set());
      fetchPayoutRounds(ids).catch(() => {});
    } finally {
      setIsProcessing(false);
      setNymSending(false);
    }
  };

  // Keep a freshly opened round in focus: scroll to it and ring it briefly.
  const roundEls = useRef<Map<string, HTMLLIElement>>(new Map());
  const seenRoundIds = useRef<Set<string> | null>(null);
  const [focusRoundId, setFocusRoundId] = useState<string | null>(null);
  // null = default: Rounds while any are open, so nobody starts a second one
  // by accident. Select only when there are none, or when it's clicked.
  const [awaitingView, setAwaitingView] = useState<"rounds" | "select" | null>(
    null,
  );
  const view =
    waitingRounds.length === 0 ? "select" : (awaitingView ?? "rounds");
  const waitingKey = waitingRounds
    .map((r) => r.id)
    .sort()
    .join(",");
  useEffect(() => {
    if (roundsLoading) return;
    const ids = new Set(waitingKey ? waitingKey.split(",") : []);
    const prev = seenRoundIds.current;
    seenRoundIds.current = ids;
    if (prev === null) return; // first load: don't animate existing rounds
    const fresh = [...ids].find((id) => !prev.has(id));
    if (!fresh) return;
    setAwaitingView("rounds");
    setFocusRoundId(fresh);
    // Wait a tick so the Rounds list has mounted before scrolling.
    setTimeout(() => {
      roundEls.current
        .get(fresh)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 50);
    setTimeout(() => setFocusRoundId(null), 2500);
  }, [roundsLoading, waitingKey]);

  // --- View ------------------------------------------------------------------

  const teamBalance = teamBalances[team.id];
  const available = teamBalance ? confirmedTotal(teamBalance) : null;
  // Soonest payout of mine still in its lock period.
  const nextUnlock = waitingRounds
    .filter((r) => r.status === "DECIDED" && r.executorId === currentUser?.id)
    .map((r) => r.executableAt!)
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0];

  // Otherwise the mobile sheet would open by itself when the next payout unlocks.
  const nothingReady = readyRounds.length === 0;
  useEffect(() => {
    if (nothingReady) setShowReady(false);
  }, [nothingReady]);

  const cancelReady = (r: Round, label: string) => (
    <Button
      variant="ghost"
      className="h-11 shrink-0 text-red-700 hover:text-red-700 lg:h-9 dark:text-red-300 dark:hover:text-red-300"
      disabled={isProcessing || busyRound !== null}
      onClick={() => cancel(r)}
    >
      {label}
    </Button>
  );

  // Shared by the desktop card and the mobile sheet; `where` keeps ids unique.
  const readyDetails = (where: "card" | "sheet") => (
    <>
      <p className="mt-3 font-mono text-[28px] font-semibold leading-tight tracking-tight tabular-nums">
        {zec(sendTotal)} ZEC
      </p>

      <div
        className={`mt-3.5 space-y-4 overflow-y-auto ${
          where === "card"
            ? "max-h-[clamp(6rem,calc(100dvh-34rem),20rem)]"
            : "max-h-[50dvh]"
        }`}
      >
        {readyRounds.map((r) => (
          <div key={r.id}>
            {readyRounds.length > 1 && (
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor={`${where}-${r.id}`}
                  className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium lg:min-h-9"
                >
                  <Checkbox
                    id={`${where}-${r.id}`}
                    checked={!excludedRounds.has(r.id)}
                    onCheckedChange={() => toggle(setExcludedRounds, r.id)}
                    disabled={isProcessing}
                  />
                  Payout of {count(r.bountyIds.length)}
                </label>
                {cancelReady(r, "Cancel")}
              </div>
            )}
            <ul className="space-y-2.5">
              {linesOf(r).map((line) => (
                <li
                  key={line.id}
                  className="flex justify-between gap-3 text-sm"
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {line.title}
                    <span className="block text-xs text-muted-foreground">
                      to {line.payee}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono tabular-nums">
                    {zec(line.amount)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <Button
        className="mt-4 h-11 w-full gap-2 bg-emerald-700 text-white hover:bg-emerald-800 dark:bg-emerald-400 dark:text-emerald-950 dark:hover:bg-emerald-300"
        onClick={() => {
          setShowReady(false);
          setShowConfirm(true);
        }}
        disabled={sendRounds.length === 0 || isProcessing || !team.wallet}
        aria-busy={isProcessing}
      >
        {isProcessing && <Loader2 className="h-4 w-4 animate-spin" />}
        {isProcessing ? "Sending…" : "Review and send"}
      </Button>
      {readyRounds.length === 1 && (
        <div className="mt-2 flex justify-center">
          {cancelReady(readyRounds[0], "Cancel payout")}
        </div>
      )}
    </>
  );
  const readyCount = readyRounds.reduce((n, r) => n + r.bountyIds.length, 0);

  return (
    <div className="space-y-5">
      <h2 className="sr-only">Payments due</h2>

      {/* Wallet, passkey and export on one line */}
      <div className="flex flex-wrap items-center gap-x-7 gap-y-3">
        <div className="min-w-0 grow basis-full imd:basis-0">
          <p className="text-xs text-muted-foreground">Paying from</p>
          {team.wallet ? (
            <p className="truncate text-lg font-semibold">
              {team.wallet.accountName}{" "}
              <span className="text-sm font-normal text-muted-foreground">
                {team.wallet.chain}
              </span>
            </p>
          ) : (
            <p className="text-sm font-medium text-amber-700 dark:text-amber-300">
              No wallet connected. Add one in the Wallet tab.
            </p>
          )}
        </div>
        {team.wallet && available !== null && (
          <div>
            <p className="text-xs text-muted-foreground">Available</p>
            <p className="font-mono text-lg font-semibold tabular-nums">
              {zec(available)} ZEC
            </p>
          </div>
        )}
        <div>
          <p className="text-xs text-muted-foreground">Your passkey</p>
          <p className="flex h-7 items-center gap-1.5 text-sm font-medium">
            {activeKey ? (
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <KeyRound className="h-4 w-4 text-muted-foreground" />
            )}
            {keyText}
            <Button
              variant="link"
              className="h-auto p-0 pl-1 font-normal text-muted-foreground underline"
              onClick={() => setShowKeys(true)}
            >
              Manage
            </Button>
          </p>
        </div>
        {onExport && (
          <Button variant="outline" className="gap-2" onClick={onExport}>
            <Download className="h-4 w-4" />
            Export completed
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-5">
          {/* Warnings: shown whether or not anything is payable */}
          {inFlightBounties.length > 0 && (
            <div className={NOTICE}>
              <p>
                <span className="font-semibold">
                  {inFlightBounties.length} payment
                  {inFlightBounties.length > 1 ? "s" : ""} awaiting settlement.
                </span>{" "}
                The wallet didn't confirm{" "}
                {inFlightBounties.length > 1 ? "them, so they" : "it, so it"}{" "}
                can't be sent again yet.
              </p>
              {onOpenTransactions && (
                <Button
                  variant="link"
                  className={NOTICE_ACTION}
                  onClick={onOpenTransactions}
                >
                  Resolve in Transactions
                </Button>
              )}
            </div>
          )}

          {team.wallet && blockedBounties.length > 0 && (
            <div className={NOTICE}>
              <p>
                <span className="font-semibold">
                  {count(blockedBounties.length)} hidden.
                </span>{" "}
                {blockedBounties.length > 1 ? "They're" : "It's"} on{" "}
                {activeChain === "TEST" ? "mainnet" : "testnet"}, but the team
                wallet is on {team.wallet.chain}.
              </p>
            </div>
          )}

          {keysToReview > 0 && (
            <div className={NOTICE}>
              <p>
                <span className="font-semibold">
                  {keysToReview} new passkey{keysToReview > 1 ? "s" : ""} to
                  review.
                </span>{" "}
                Approve
                {keysToReview > 1 ? " them" : " it"} if you've checked with the
                person, or veto.
              </p>
              <Button
                variant="link"
                className={NOTICE_ACTION}
                onClick={() => setShowKeys(true)}
              >
                Review
              </Button>
            </div>
          )}

          {/* To approve */}
          <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
            <header className="flex min-h-[3.75rem] items-center justify-between gap-3 px-5 py-2.5">
              <h3 className="text-base font-semibold">
                {view === "rounds" ? "Open rounds" : "To approve"}
              </h3>
              {checking ? null : waitingRounds.length > 0 ? (
                <div className="flex shrink-0 items-center gap-1 rounded-lg border bg-muted/40 p-1">
                  {(
                    [
                      ["rounds", "Rounds", waitingRounds.length],
                      ["select", "Select", toApprove.length],
                    ] as const
                  ).map(([key, label, n]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={view === key}
                      onClick={() => setAwaitingView(key)}
                      className={`min-h-9 rounded-md px-2.5 text-xs font-medium tabular-nums lg:min-h-7 ${
                        view === key
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground"
                      }`}
                    >
                      {label} ({n})
                    </button>
                  ))}
                </div>
              ) : (
                toApprove.length > 0 && (
                  <p className="text-sm text-muted-foreground">
                    {count(eligible.length)} payable
                  </p>
                )
              )}
            </header>

            {checking ? (
              <div
                className="flex items-center justify-center gap-2 border-t px-5 py-14 text-sm text-muted-foreground"
                role="status"
              >
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading due payments…
              </div>
            ) : view === "rounds" ? (
              <ul className="divide-y border-t">
                {waitingRounds.map((r) => (
                  <li
                    key={r.id}
                    ref={(el) => {
                      if (el) roundEls.current.set(r.id, el);
                      else roundEls.current.delete(r.id);
                    }}
                    className={`px-5 py-4 transition-colors duration-500 ${
                      focusRoundId === r.id ? "bg-primary/10" : ""
                    }`}
                  >
                    <div className="flex justify-between gap-3 text-sm font-medium">
                      <span>{count(r.bountyIds.length)}</span>
                      <span className="shrink-0 font-mono tabular-nums">
                        {zec(r.totalZat / 1e8)} ZEC
                      </span>
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {linesOf(r).map((line) => (
                        <li
                          key={line.id}
                          className="flex justify-between gap-3 text-xs text-muted-foreground"
                        >
                          <span className="min-w-0 [overflow-wrap:anywhere]">
                            {line.title}, to {line.payee}
                          </span>
                          <span className="shrink-0 font-mono tabular-nums">
                            {zec(line.amount)}
                          </span>
                        </li>
                      ))}
                    </ul>

                    <p className="mt-3 text-sm">{statusOf(r)}</p>
                    {r.status === "OPEN" && (
                      <div className="mt-2 divide-y overflow-hidden rounded-lg border">
                        {r.candidates.map((c) => {
                          const mine = r.myVote === c.id;
                          const votes =
                            r.tally.find((t) => t.candidateId === c.id)
                              ?.votes ?? 0;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              aria-pressed={mine}
                              disabled={
                                busyRound !== null || mine || !r.canVote
                              }
                              onClick={() => vote(r, c.id)}
                              className={`flex min-h-11 w-full items-center justify-between gap-3 px-3.5 text-left text-sm transition-colors ${
                                mine
                                  ? "bg-emerald-500/10"
                                  : "hover:bg-muted/50 disabled:opacity-60"
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                {mine && (
                                  <Check className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                )}
                                <span className="truncate">
                                  {displayName(c)}
                                  {c.id === currentUser?.id && " (you)"}
                                </span>
                                {mine && (
                                  <span className="shrink-0 text-xs text-muted-foreground">
                                    Your vote
                                  </span>
                                )}
                              </span>
                              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                                {votes} of {r.threshold}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {/* Same people the backend lets cancel */}
                    {(r.canVote || r.createdById === currentUser?.id) &&
                      (r.status === "OPEN" || r.status === "DECIDED") && (
                        <div className="mt-2 flex justify-end">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="-mr-3 text-red-700 hover:text-red-700 dark:text-red-300 dark:hover:text-red-300"
                            disabled={busyRound !== null}
                            onClick={() => cancel(r)}
                          >
                            Cancel round
                          </Button>
                        </div>
                      )}
                  </li>
                ))}
              </ul>
            ) : toApprove.length === 0 ? (
              <div className="border-t px-5 py-14 text-center">
                <p className="text-sm font-semibold">Nothing left to approve</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {waitingRounds.length > 0
                    ? "Every due bounty is already in a round."
                    : "Bounties appear here once they're marked done."}
                </p>
              </div>
            ) : (
              <>
                <div className="flex min-h-11 items-center gap-3.5 border-t px-5">
                  <Checkbox
                    id="approve-all"
                    checked={allSelected}
                    onCheckedChange={toggleAll}
                    disabled={eligible.length === 0 || opening}
                  />
                  <label
                    htmlFor="approve-all"
                    className="flex-1 cursor-pointer py-2 text-xs text-muted-foreground"
                  >
                    Select all ({eligible.length})
                  </label>
                  <span className="text-xs text-muted-foreground">ZEC</span>
                </div>

                <ul>
                  {toApprove.map((b) => {
                    const payable = canBePaid(b);
                    const who = b.assigneeUser && displayName(b.assigneeUser);
                    return (
                      <li
                        key={b.id}
                        className="flex items-center gap-3.5 border-t px-5"
                      >
                        <Checkbox
                          id={`approve-${b.id}`}
                          checked={payable && !excludedBounties.has(b.id)}
                          onCheckedChange={() =>
                            toggle(setExcludedBounties, b.id)
                          }
                          disabled={!payable || opening}
                        />
                        <label
                          htmlFor={`approve-${b.id}`}
                          className={`min-w-0 flex-1 py-3 ${
                            payable ? "cursor-pointer" : "text-muted-foreground"
                          }`}
                        >
                          <span className="block text-sm font-medium [overflow-wrap:anywhere]">
                            {b.title}
                          </span>
                          {payable ? (
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              {who}
                              {b.completedAt &&
                                `, done ${new Date(
                                  b.completedAt,
                                ).toLocaleDateString(undefined, {
                                  day: "numeric",
                                  month: "short",
                                })}`}
                            </span>
                          ) : (
                            <span className="mt-0.5 block text-xs text-amber-700 dark:text-amber-300">
                              {who
                                ? `${who} hasn't added a payout address`
                                : "No assignee to pay"}
                            </span>
                          )}
                        </label>
                        <span
                          className={`shrink-0 font-mono text-sm font-medium tabular-nums ${
                            payable ? "" : "text-muted-foreground"
                          }`}
                        >
                          {zec(b.bountyAmount)}
                        </span>
                      </li>
                    );
                  })}
                </ul>

                <footer className="flex flex-col gap-3 border-t px-5 py-4 imd:flex-row imd:items-center imd:justify-between">
                  <div>
                    <p className="font-mono text-xl font-semibold tabular-nums">
                      {zec(batchTotal)} ZEC
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {selected.length > MAX_BATCH
                        ? `Up to ${MAX_BATCH} at a time. Start another for the rest.`
                        : needsKey && nextKey
                          ? "Your new passkey is waiting for approval"
                          : "Team leaders then vote on who sends it"}
                    </p>
                  </div>
                  {needsKey && !nextKey ? (
                    <Button className="h-11" onClick={() => setShowKeys(true)}>
                      Add a passkey to approve
                    </Button>
                  ) : (
                    <Button
                      className="h-11 gap-2"
                      onClick={openRound}
                      disabled={batch.length === 0 || opening || needsKey}
                      aria-busy={opening}
                    >
                      {opening && <Loader2 className="h-4 w-4 animate-spin" />}
                      {opening
                        ? "Starting…"
                        : batch.length > 0
                          ? `Start payout for ${batch.length}`
                          : "Select bounties to pay"}
                    </Button>
                  )}
                </footer>
              </>
            )}
          </section>
        </div>

        {/* Side column. On small screens its cards join the main stack. */}
        <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-5 lg:self-stretch">
          {/* Desktop only: always on screen, under the sticky navbar
              (56px tall). Small screens get the round button below. */}
          <div className="sticky top-14 z-20 -mt-4 hidden bg-background pt-4 lg:block">
            {readyRounds.length > 0 ? (
              <div className="rounded-xl border border-emerald-600/40 bg-emerald-500/[0.07] p-5">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="text-base font-semibold">Ready to send</h3>
                  <p className="text-sm text-emerald-700 dark:text-emerald-300">
                    Unlocked
                  </p>
                </div>
                {readyDetails("card")}
              </div>
            ) : (
              <div className="rounded-xl border bg-card p-5">
                <h3 className="text-base font-semibold">Ready to send</h3>
                <p className="mt-3 text-sm">
                  {checking
                    ? "Checking for payments…"
                    : "No payments to process"}
                </p>
                {!checking && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {nextUnlock
                      ? `The next payout unlocks in ${timeUntil(nextUnlock, now)}`
                      : "Approved payouts appear here once they unlock."}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile: a round button that opens the payouts, only when there are any */}
      {readyRounds.length > 0 && (
        <>
          <Button
            className="fixed bottom-5 right-5 z-40 h-14 w-14 rounded-full bg-emerald-700 p-0 text-white shadow-lg hover:bg-emerald-800 lg:hidden dark:bg-emerald-400 dark:text-emerald-950 dark:hover:bg-emerald-300"
            onClick={() => setShowReady(true)}
            aria-label={`Ready to send: ${count(readyCount)}, ${zec(sendTotal)} ZEC`}
            aria-haspopup="dialog"
          >
            {isProcessing ? (
              <Loader2 className="size-6 animate-spin" />
            ) : (
              <Send className="size-6" />
            )}
            <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-background bg-foreground px-1 text-xs font-semibold tabular-nums text-background">
              {readyCount}
            </span>
          </Button>
          <Sheet open={showReady} onOpenChange={setShowReady}>
            <SheetContent
              side="bottom"
              className="block rounded-t-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] lg:hidden"
            >
              <SheetTitle>Ready to send</SheetTitle>
              <SheetDescription className="sr-only">
                Approved payouts that have unlocked
              </SheetDescription>
              {readyDetails("sheet")}
            </SheetContent>
          </Sheet>
        </>
      )}

      <Dialog open={showKeys} onOpenChange={setShowKeys}>
        <DialogContent className="max-h-[85vh] overflow-y-auto imd:max-w-xl">
          <DialogHeader>
            <DialogTitle>Manage passkeys</DialogTitle>
            <DialogDescription>
              Add or remove yours, and review new ones from other leaders.
            </DialogDescription>
          </DialogHeader>
          <PayoutKeysCard />
        </DialogContent>
      </Dialog>

      <AlertDialog open={showConfirm} onOpenChange={setShowConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Send {zec(sendTotal)} ZEC for {count(sendLines.length)}?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3">
                <p>
                  From {team.wallet?.accountName} on {team.wallet?.chain}
                  {available !== null && available >= sendTotal
                    ? `, leaving ${zec(available - sendTotal)} ZEC before fees`
                    : ""}
                  .{" "}
                  <span className="font-medium text-foreground">
                    This can't be undone.
                  </span>
                </p>
                <ul className="max-h-48 divide-y overflow-y-auto rounded-lg border bg-muted/40">
                  {sendLines.map((line) => (
                    <li
                      key={line.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                    >
                      <span className="min-w-0 text-left">
                        <span className="block truncate font-medium text-foreground">
                          {line.title}
                        </span>
                        <span className="block text-xs">to {line.payee}</span>
                      </span>
                      <span className="shrink-0 font-mono text-xs font-semibold text-foreground">
                        {zec(line.amount)} ZEC
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmAuthorize}
              disabled={sendRounds.length === 0}
            >
              Send {zec(sendTotal)} ZEC
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
