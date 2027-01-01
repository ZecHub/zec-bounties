// lib/payout-passkeys.ts
// Browser side of signed payout votes. Needs: npm i @simplewebauthn/browser (v11+).
import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { backendUrl } from "./configENV";

export interface PayoutKey {
  id: string;
  label: string | null;
  createdAt: string;
  activatesAt: string;
  revokedAt: string | null;
  user?: { id: string; name?: string; nickname?: string };
  /** A colleague's pending key that my passkey may approve. */
  canApprove?: boolean;
}

export interface VoteItem {
  bountyId: string;
  payeeId: string;
  recipient: string;
  amountZat: string;
}

// Fields of the canonical message the server asks the passkey to sign (a whole batch).
export interface VoteMessage {
  round: string;
  chain: string;
  totalZat: string;
  items: VoteItem[];
  executor: string;
  expiresAt: string;
}

export async function api(path: string, init?: RequestInit) {
  const token = localStorage.getItem("authToken");
  const res = await fetch(`${backendUrl}/api${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

export const b64url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export const listPayoutKeys = (): Promise<{
  mine: PayoutKey[];
  pending: PayoutKey[];
  /** Until when an admin lets me add one passkey without the usual checks. */
  relaxedUntil?: string | null;
  /** Colleagues' active passkeys that mine may remove. */
  colleagues?: PayoutKey[];
}> => api("/payout-keys");

// Browsers report "cancelled" and "that passkey isn't on this device" the same way.
async function signWithCurrent(
  optionsJSON: Parameters<typeof startAuthentication>[0]["optionsJSON"],
) {
  try {
    return await startAuthentication({ optionsJSON });
  } catch (e: any) {
    if (e?.name !== "NotAllowedError") throw e;
    throw new Error(
      "Not confirmed with your current passkey. If it isn't on this device, use the device or browser where you set it up. If it's lost, ask a site admin to relax your account in Settings, then try again.",
    );
  }
}

// With an active passkey already, the server also wants its signature: first the
// current passkey is asked for, then the new one is created.
export async function enrollPayoutKey(label?: string): Promise<PayoutKey> {
  const {
    challengeId,
    options,
    stepUp: confirm,
  } = await api("/payout-keys/register/options", { method: "POST" });
  const stepUp = confirm && {
    challengeId: confirm.challengeId,
    assertion: await signWithCurrent(confirm.options),
  };
  const response = await startRegistration({ optionsJSON: options });
  return api("/payout-keys/register/verify", {
    method: "POST",
    body: JSON.stringify({ challengeId, response, label, stepUp }),
  });
}

/** Makes a colleague's pending passkey active, signed with my own. */
export async function approvePayoutKey(id: string): Promise<PayoutKey> {
  const { challengeId, options } = await api(
    `/payout-keys/${id}/approve/options`,
    { method: "POST" },
  );
  const assertion = await signWithCurrent(options);
  return api(`/payout-keys/${id}/approve`, {
    method: "POST",
    body: JSON.stringify({ stepUp: { challengeId, assertion } }),
  });
}

// Removing an active passkey takes a passkey signature: the server sends nothing to
// sign when the key is still pending.
export async function revokePayoutKey(id: string) {
  const request = await api(`/payout-keys/${id}/revoke/options`, {
    method: "POST",
  });
  const stepUp = request && {
    challengeId: request.challengeId,
    assertion: await signWithCurrent(request.options),
  };
  return api(`/payout-keys/${id}/revoke`, {
    method: "POST",
    body: JSON.stringify({ stepUp }),
  });
}

export interface RelaxableAccount {
  id: string;
  name?: string;
  nickname?: string;
  role: string;
  teams: string[];
  hasPasskey: boolean;
  relaxedUntil: string | null;
}

/** Everyone who approves payouts, except me. Site admins only. */
export const listRelaxableAccounts = (): Promise<RelaxableAccount[]> =>
  api("/payout-keys/relaxed");

/** Lets an account add one passkey without the usual checks. I sign for it. */
export async function relaxAccount(
  userId: string,
): Promise<{ relaxedUntil: string }> {
  const { challengeId, options } = await api(
    `/payout-keys/relaxed/${userId}/options`,
    { method: "POST" },
  );
  const assertion = await signWithCurrent(options);
  return api(`/payout-keys/relaxed/${userId}`, {
    method: "POST",
    body: JSON.stringify({ stepUp: { challengeId, assertion } }),
  });
}

/** My passkey's signature for making a site admin or inviting team leaders. */
export async function confirmWithPasskey(
  action:
    | { action: "promote"; userId: string }
    | {
        action: "invite";
        teamId: string;
        userIds?: string[];
        emails?: string[];
      },
) {
  const { challengeId, options } = await api("/payout-keys/confirm/options", {
    method: "POST",
    body: JSON.stringify(action),
  });
  return { challengeId, assertion: await signWithCurrent(options) };
}

export const stopRelaxing = (userId: string) =>
  api(`/payout-keys/relaxed/${userId}`, { method: "DELETE" });

// Asks the server for the exact message to sign, checks that its hash is the passkey
// challenge, shows the details to the approver, then has the passkey sign it.
export async function signPayoutVote(
  roundId: string,
  candidateId: string,
  confirm: (m: VoteMessage) => boolean | Promise<boolean>,
): Promise<{ challengeId: string; assertion: unknown }> {
  const { challengeId, message, options } = await api(
    `/payout-proposals/${roundId}/vote/options`,
    { method: "POST", body: JSON.stringify({ candidateId }) },
  );

  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(message),
  );
  if (b64url(digest) !== options.challenge)
    throw new Error(
      "The server's challenge does not match the vote details. Vote aborted.",
    );

  const parsed: VoteMessage = JSON.parse(message);
  if (parsed.round !== roundId || parsed.executor !== candidateId)
    throw new Error("The vote details do not match your choice. Vote aborted.");

  if (!(await confirm(parsed))) throw new Error("Vote cancelled");

  const assertion = await startAuthentication({ optionsJSON: options });
  return { challengeId, assertion };
}
