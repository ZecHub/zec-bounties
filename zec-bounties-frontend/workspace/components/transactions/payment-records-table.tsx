"use client";

import { useState } from "react";
import { Button } from "@/workspace/components/ui/button";
import { Badge } from "@/workspace/components/ui/badge";
import { Input } from "@/workspace/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/workspace/components/ui/dialog";
import { Copy, ExternalLink, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import type { PaymentRecord } from "@/workspace/lib/types";
import { useBounty } from "@/workspace/lib/bounty-context";
import { getExplorerUrl } from "@/workspace/lib/explorer";

const STATUS_STYLES: Record<PaymentRecord["status"], string> = {
  BROADCAST:
    "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300",
  PENDING:
    "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300",
  UNKNOWN:
    "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  FAILED: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
};

const STALE_MS = 10 * 60 * 1000;

// The durable, bounty-linked payout ledger. The wallet-history table below it
// on the Transactions tab shows what the wallet saw; this shows what the app
// did and to whom. UNKNOWN/PENDING rows carry a Resolve action.
export function PaymentRecordsTable({
  records,
  teamId,
}: {
  records: PaymentRecord[];
  teamId?: string;
}) {
  const { resolvePaymentRecord, resolveTeamPaymentRecord } = useBounty();
  const [resolving, setResolving] = useState<PaymentRecord | null>(null);
  const [resolveTxid, setResolveTxid] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    toast.success("Copied");
  };

  const submitResolve = async (outcome: "broadcast" | "failed") => {
    if (!resolving) return;
    setIsSubmitting(true);
    try {
      const txid = outcome === "broadcast" ? resolveTxid.trim() : undefined;
      if (teamId) {
        await resolveTeamPaymentRecord(teamId, resolving.id, outcome, txid);
      } else {
        await resolvePaymentRecord(resolving.id, outcome, txid);
      }
      toast.success(
        outcome === "broadcast"
          ? "Recorded as broadcast — bounty marked paid"
          : "Recorded as failed — bounty unlocked for payment",
      );
      setResolving(null);
      setResolveTxid("");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to resolve record",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const canResolve = (record: PaymentRecord) =>
    record.status === "UNKNOWN" ||
    (record.status === "PENDING" &&
      Date.now() - new Date(record.createdAt).getTime() > STALE_MS);

  if (records.length === 0) {
    return (
      <p className="text-sm text-muted-foreground py-4">
        No payout records yet. Records appear here when payments are sent
        through the app.
      </p>
    );
  }

  return (
    <>
      {/* Phones: one row per payout, nothing to scroll sideways */}
      <ul className="divide-y rounded-lg border imd:hidden">
        {records.map((record) => (
          <li key={record.id} className="space-y-1.5 px-3 py-3">
            <div className="flex items-start justify-between gap-3">
              <span className="line-clamp-2 min-w-0 break-words text-sm font-medium">
                {record.bounty?.title ?? record.bountyId}
              </span>
              <span className="shrink-0 font-mono text-sm font-semibold">
                {(record.amountZat / 1e8).toFixed(4)} ZEC
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
              <span className="truncate">
                {record.bounty?.assigneeUser?.nickname ??
                  record.bounty?.assigneeUser?.name ??
                  "—"}
              </span>
              <Badge className={`shrink-0 ${STATUS_STYLES[record.status]}`}>
                {record.status}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{new Date(record.createdAt).toLocaleString()}</span>
              {record.txid && (
                <span className="flex shrink-0">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9"
                    aria-label="Copy transaction ID"
                    onClick={() => copy(record.txid!)}
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9"
                    aria-label="View on explorer"
                    onClick={() =>
                      window.open(
                        getExplorerUrl(record.txid!, { chain: record.chain }),
                        "_blank",
                        "noopener,noreferrer",
                      )
                    }
                  >
                    <ExternalLink className="h-4 w-4" />
                  </Button>
                </span>
              )}
            </div>
            {canResolve(record) && (
              <Button
                size="sm"
                variant="outline"
                className="w-full gap-1.5"
                onClick={() => setResolving(record)}
              >
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                Resolve
              </Button>
            )}
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto rounded-lg border imd:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50 text-left">
              <th className="px-3 py-2 font-medium">Bounty</th>
              <th className="px-3 py-2 font-medium">Recipient</th>
              <th className="px-3 py-2 font-medium">Amount</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Transaction</th>
              <th className="px-3 py-2 font-medium">Date</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {records.map((record) => {
              return (
                <tr key={record.id} className="border-b last:border-0">
                  <td className="px-3 py-2 max-w-[200px]">
                    <span className="block truncate font-medium">
                      {record.bounty?.title ?? record.bountyId}
                    </span>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {record.bounty?.assigneeUser?.nickname ??
                      record.bounty?.assigneeUser?.name ??
                      "—"}
                  </td>
                  <td className="px-3 py-2 font-mono whitespace-nowrap">
                    {(record.amountZat / 1e8).toFixed(4)} ZEC
                  </td>
                  <td className="px-3 py-2">
                    <Badge className={STATUS_STYLES[record.status]}>
                      {record.status}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 font-mono whitespace-nowrap">
                    {record.txid ? (
                      <span className="inline-flex items-center gap-1">
                        {record.txid.slice(0, 8)}…{record.txid.slice(-8)}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6"
                          onClick={() => copy(record.txid!)}
                        >
                          <Copy className="h-3 w-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6"
                          onClick={() =>
                            window.open(
                              getExplorerUrl(record.txid!, {
                                chain: record.chain,
                              }),
                              "_blank",
                              "noopener,noreferrer",
                            )
                          }
                        >
                          <ExternalLink className="h-3 w-3" />
                        </Button>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                    {new Date(record.createdAt).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {canResolve(record) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        onClick={() => setResolving(record)}
                      >
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                        Resolve
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Dialog
        open={resolving !== null}
        onOpenChange={(open) => !open && setResolving(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Resolve unconfirmed payment</DialogTitle>
            <DialogDescription>
              The wallet never confirmed this send. Check the wallet's
              transaction history for a payment of{" "}
              <span className="font-mono">
                {resolving ? (resolving.amountZat / 1e8).toFixed(4) : ""} ZEC
              </span>{" "}
              around{" "}
              {resolving && new Date(resolving.createdAt).toLocaleString()},
              then record what you found.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="resolve-txid">
              Transaction ID (if the payment went through)
            </label>
            <Input
              id="resolve-txid"
              placeholder="Paste txid from wallet history"
              value={resolveTxid}
              onChange={(e) => setResolveTxid(e.target.value)}
              className="font-mono"
            />
          </div>

          <DialogFooter className="gap-2 max-imd:flex-col-reverse">
            <Button
              variant="destructive"
              disabled={isSubmitting}
              onClick={() => submitResolve("failed")}
            >
              It never sent — unlock bounty
            </Button>
            <Button
              disabled={isSubmitting || resolveTxid.trim() === ""}
              onClick={() => submitResolve("broadcast")}
            >
              It sent — mark paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
