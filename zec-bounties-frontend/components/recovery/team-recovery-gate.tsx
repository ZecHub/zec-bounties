"use client";

import type React from "react";
import { useEffect, useState } from "react";
import { CheckCircle2, Clock, Loader2 } from "lucide-react";
import { RecoveryPanel } from "@/workspace/components/recovery/recovery-panel";
import type { RecoveryApproval } from "@/lib/bounty-context";
import type { RecoveryData } from "@/lib/types";

type RecoveryGateProps = {
  team: { id: string; members: { userId: string; role: string }[] };
  isOwner: boolean;
  currentUserId?: string;
  approval: RecoveryApproval | null;
  fetchApproval: () => Promise<void>;
  requestApproval: () => Promise<void>;
  approveWithPasskey: () => Promise<void>;
  cancelApproval: (approvalId: string) => Promise<void>;
  requestOtp: (approvalId: string) => Promise<{ message: string; email: string }>;
  verifyOtp: (otp: string, approvalId: string) => Promise<RecoveryData>;
  approverName: (approver: { id: string; name?: string; nickname?: string }) => string;
};

export function TeamRecoveryGate({
  team,
  isOwner,
  currentUserId,
  approval,
  fetchApproval,
  requestApproval,
  approveWithPasskey,
  cancelApproval,
  requestOtp,
  verifyOtp,
  approverName,
}: RecoveryGateProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchApproval().catch((e) =>
      setError(e?.message ?? "Failed to load recovery status"),
    );
  }, [team.id]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      setError(e?.message ?? "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const wrap = (children: React.ReactNode) => (
    <div className="space-y-3 rounded-xl border bg-card p-5">
      <h3 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
        Recovery information
      </h3>
      {children}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );

  if (!approval) {
    if (!isOwner)
      return wrap(
        <p className="text-xs text-muted-foreground">
          The owner can request access to the seed phrase. You'll be asked to
          approve with your passkey.
        </p>,
      );
    // Mirrors planRound in the backend: the requester signs, and so do 2 other
    // team owners/admins.
    const othersNeeded = 2;
    const others = team.members.filter(
      (m) =>
        m.userId !== currentUserId &&
        (m.role === "OWNER" || m.role === "ADMIN"),
    ).length;
    return wrap(
      <>
        <p className="text-xs text-muted-foreground">
          {others < othersNeeded
            ? `Viewing the seed phrase needs passkey approval from you and at least ${othersNeeded} other owners/admins. Invite more team leaders first.`
            : `Viewing the seed phrase needs passkey approval from you and ${othersNeeded} of the ${others} other owners/admins.`}
        </p>
        <button
          disabled={busy || others < othersNeeded}
          onClick={() => run(requestApproval)}
          className="rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground disabled:opacity-50"
        >
          {busy && <Loader2 className="mr-1.5 inline h-4 w-4 animate-spin" />}
          Request approval
        </button>
      </>,
    );
  }

  const isRequester = approval.requesterId === currentUserId;
  const iSigned = !!currentUserId && approval.signedIds.includes(currentUserId);
  const canSign =
    !!currentUserId && approval.approvers.some((a) => a.id === currentUserId);

  if (approval.status === "APPROVED" && isRequester)
    return wrap(
      <>
        <p className="text-xs text-muted-foreground">
          Approved. Verify by email to reveal. This expires shortly and works once.
        </p>
        <RecoveryPanel
          key={approval.id}
          requestOtp={() => requestOtp(approval.id)}
          verifyOtp={(otp) => verifyOtp(otp, approval.id)}
        />
      </>,
    );

  return wrap(
    <>
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">
          {approval.status === "APPROVED"
            ? "Approved, waiting for the requester"
            : `${Math.min(approval.signedCount ?? approval.signedIds.length, approval.threshold)} / ${approval.threshold} signed`}
        </span>
        <span className="text-[11px] text-muted-foreground">
          Expires {new Date(approval.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </span>
      </div>
      <div className="divide-y rounded-lg border">
        {approval.approvers.map((a) => (
          <div key={a.id} className="flex items-center justify-between px-3 py-2">
            <span className="text-sm">{approverName(a)}</span>
            {approval.signedIds.includes(a.id) ? (
              <CheckCircle2 className="h-4 w-4 text-green-600" />
            ) : (
              <Clock className="h-4 w-4 text-muted-foreground" />
            )}
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        {approval.status === "OPEN" && canSign && !iSigned && (
          <button
            disabled={busy}
            onClick={() => run(approveWithPasskey)}
            className="rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground disabled:opacity-50"
          >
            {busy && <Loader2 className="mr-1.5 inline h-4 w-4 animate-spin" />}
            Approve with passkey
          </button>
        )}
        {isRequester && (
          <button
            disabled={busy}
            onClick={() => run(() => cancelApproval(approval.id))}
            className="rounded-md border px-3 py-1.5 text-xs disabled:opacity-50"
          >
            Cancel request
          </button>
        )}
      </div>
    </>,
  );
}
