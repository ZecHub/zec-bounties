import { startAuthentication } from "@simplewebauthn/browser";
import { backendUrl } from "./configENV";

export interface RecoveryMessage {
  approval: string;
  team: string;
  requester: string;
  threshold: number;
  approvers: string[];
}

async function api(path: string, init?: RequestInit) {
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

const b64url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export async function signRecoveryApproval(
  teamId: string,
  approvalId: string,
  confirm: (m: RecoveryMessage) => boolean | Promise<boolean>,
): Promise<{ challengeId: string; assertion: unknown }> {
  const { challengeId, message, options } = await api(
    `/teams/${teamId}/wallet/recovery/requests/${approvalId}/challenge`,
    { method: "POST" },
  );
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(message),
  );
  if (b64url(digest) !== options.challenge)
    throw new Error("The server's challenge does not match. Aborted.");
  const parsed: RecoveryMessage = JSON.parse(message);
  if (parsed.approval !== approvalId || parsed.team !== teamId)
    throw new Error("The request details do not match. Aborted.");
  if (!(await confirm(parsed))) throw new Error("Approval cancelled");
  const assertion = await startAuthentication({ optionsJSON: options });
  return { challengeId, assertion };
}
