import { confirmWithPasskey } from "./payout-passkeys";
import { backendUrl } from "@/workspace/lib/configENV";

export interface InvitePerson {
  id: string;
  name: string;
  nickname?: string | null;
  avatar?: string | null;
}

/** An invite as the team's leaders see it. */
export interface TeamInvite {
  id: string;
  invitedEmail: string | null;
  invitee: InvitePerson | null;
  invitedBy: InvitePerson | null;
  createdAt: string;
  expiresAt: string;
}

/** An invite as the invited person sees it. */
export interface MyInvite {
  id: string;
  team: {
    id: string;
    name: string;
    logo: string | null;
    description: string | null;
    isVerified: boolean;
  };
  invitedBy: InvitePerson | null;
  expiresAt: string;
}

/** Accounts are invited by id, emailed links by their token. */
export type InviteKey = { inviteId: string } | { token: string };

async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const auth = localStorage.getItem("authToken");
  const res = await fetch(`${backendUrl}/api/teams${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(auth && { Authorization: `Bearer ${auth}` }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

export const fetchTeamInvites = (teamId: string) =>
  api<{ invites: TeamInvite[] }>(`/${teamId}/invites`).then((r) => r.invites);

// Leaders can approve payouts, so inviting one is confirmed with a passkey.
export async function sendTeamInvites(
  teamId: string,
  body: { userIds: string[]; emails: string[] },
) {
  const stepUp = await confirmWithPasskey({
    action: "invite",
    teamId,
    ...body,
  });
  const { invites } = await api<{ invites: TeamInvite[] }>(
    `/${teamId}/invites`,
    "POST",
    { ...body, stepUp },
  );
  return invites;
}

export const cancelTeamInvite = (teamId: string, inviteId: string) =>
  api(`/${teamId}/invites/${inviteId}`, "DELETE");

export const fetchMyInvites = () =>
  api<{ invites: MyInvite[] }>("/invites/mine").then((r) => r.invites);

export const lookupInvite = (token: string) =>
  api<{ invite: MyInvite }>("/invites/lookup", "POST", { token }).then(
    (r) => r.invite,
  );

export const acceptInvite = (key: InviteKey) =>
  api<{ teamId: string; becameTeam: boolean }>("/invites/accept", "POST", key);

export const declineInvite = (key: InviteKey) =>
  api("/invites/decline", "POST", key);

// An emailed link's token, kept in this tab while the person signs in.
const TOKEN_KEY = "teamInviteToken";

export const saveInviteToken = (token: string) =>
  sessionStorage.setItem(TOKEN_KEY, token);
export const readInviteToken = () => sessionStorage.getItem(TOKEN_KEY);
export const clearInviteToken = () => sessionStorage.removeItem(TOKEN_KEY);
