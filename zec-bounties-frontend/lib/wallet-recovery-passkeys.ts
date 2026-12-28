// lib/wallet-recovery-passkeys.ts
// Browser side of the passkey step-up for wallet seed recovery. Revealing a seed
// needs the emailed code AND a fresh signature from a recovery passkey the owner
// enrolled earlier. Needs @simplewebauthn/browser (already used by payout-passkeys).
import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { backendUrl } from "./configENV";
import { b64url } from "./payout-passkeys";

export interface RecoveryPasskey {
  id: string;
  label: string | null;
  createdAt: string;
  activatesAt: string;
  active: boolean;
}

// Thrown when the account has no usable recovery passkey yet.
export class PasskeyRequiredError extends Error {
  pendingActivatesAt: string | null;
  constructor(message: string, pendingActivatesAt: string | null = null) {
    super(message);
    this.name = "PasskeyRequiredError";
    this.pendingActivatesAt = pendingActivatesAt;
  }
}

async function recoveryApi(path: string, init?: RequestInit) {
  const token = localStorage.getItem("authToken");
  const res = await fetch(`${backendUrl}/auth/recovery${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (json.code === "PASSKEY_REQUIRED")
      throw new PasskeyRequiredError(json.error, json.pendingActivatesAt);
    throw new Error(json.error || `Request failed (${res.status})`);
  }
  return json;
}

export type StepUpPurpose =
  | { purpose: "recover"; accountName: string }
  | { purpose: "request" }
  | { purpose: "enroll" }
  | { purpose: "revoke"; keyId: string }
  | { purpose: "address"; field: PayoutAddressField; address: string };

export type PayoutAddressField = "z_address" | "UA_address";

const contextOf = (p: StepUpPurpose) =>
  p.purpose === "recover"
    ? `recover:${p.accountName}`
    : p.purpose === "revoke"
      ? `revoke:${p.keyId}`
      : p.purpose === "address"
        ? `address:${p.field}:${p.address}`
        : p.purpose === "request"
          ? "request-otp"
          : "enroll";

// Asks the server for a challenge, checks it really is the hash of a message for
// THIS action (so a hostile or buggy server cannot get a signature for another
// one), then has the passkey sign it.
export async function signRecoveryStepUp(
  p: StepUpPurpose,
): Promise<{ challengeId: string; assertion: unknown }> {
  const { challengeId, message, options } = await recoveryApi(
    "/passkey/challenge",
    { method: "POST", body: JSON.stringify(p) },
  );

  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(message),
  );
  if (b64url(digest) !== options.challenge)
    throw new Error("The server's challenge does not match. Aborted.");
  if (JSON.parse(message).context !== contextOf(p))
    throw new Error("The request does not match your action. Aborted.");

  const assertion = await startAuthentication({ optionsJSON: options });
  return { challengeId, assertion };
}

// Changing a payout address needs a signature for that exact address once the
// account has a recovery passkey. No passkey yet: returns undefined and the
// change goes through as before (the owner still gets the email alert).
export async function signAddressStepUp(
  field: PayoutAddressField,
  address: string,
): Promise<{ challengeId: string; assertion: unknown } | undefined> {
  try {
    return await signRecoveryStepUp({ purpose: "address", field, address });
  } catch (e) {
    if (e instanceof PasskeyRequiredError) return undefined;
    throw e;
  }
}

export const listRecoveryPasskeys = async (): Promise<RecoveryPasskey[]> =>
  (await recoveryApi("/passkeys")).keys;

// `hasActiveKey` is true when the user already has a usable key: then adding
// another needs a signature from an existing one.
export async function enrollRecoveryPasskey(
  label: string | undefined,
  hasActiveKey: boolean,
): Promise<RecoveryPasskey> {
  const stepUp = hasActiveKey
    ? await signRecoveryStepUp({ purpose: "enroll" })
    : undefined;
  const { challengeId, options } = await recoveryApi(
    "/passkeys/register/options",
    { method: "POST" },
  );
  const response = await startRegistration({ optionsJSON: options });
  return recoveryApi("/passkeys/register/verify", {
    method: "POST",
    body: JSON.stringify({ challengeId, response, label, stepUp }),
  });
}

// An active key needs a signature to remove; a pending one does not.
export async function removeRecoveryPasskey(key: RecoveryPasskey) {
  const stepUp = key.active
    ? await signRecoveryStepUp({ purpose: "revoke", keyId: key.id })
    : undefined;
  return recoveryApi(`/passkeys/${key.id}/revoke`, {
    method: "POST",
    body: JSON.stringify({ stepUp }),
  });
}
