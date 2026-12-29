// Invitations to lead a team. Everyone on a team is a leader (OWNER or ADMIN)
// with payout votes and the team wallet, so nobody is added until they accept.
const crypto = require("crypto");
const { redactPublicUser } = require("./privacy");

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Anyone can create a team, so this also limits mail to strangers.
const MAX_INVITES_PER_DAY = 20;
const LEADER_ROLES = ["OWNER", "ADMIN"];
const INVITABLE_ROLES = ["TEAM", "ADMIN"];

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

const hashToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

const isEmail = (s) => s.length <= 254 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(s);

const strings = (value, name) => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string"))
    throw httpError(400, `${name} must be a list`);
  return [...new Set(value.map((v) => v.trim()).filter(Boolean))];
};

const isPending = () => ({ status: "PENDING", expiresAt: { gt: new Date() } });

// Creates one invite per person and replaces any earlier pending one. An invite
// is bound to an account when there is one. Otherwise it carries a one-time
// token, returned here for the email and stored only as a hash.
async function createInvites(db, { teamId, inviter, userIds, emails }) {
  const ids = strings(userIds, "userIds");
  const addresses = [
    ...new Set(strings(emails, "emails").map((e) => e.toLowerCase())),
  ];
  const total = ids.length + addresses.length;
  if (total === 0) throw httpError(400, "Choose someone to invite");
  if (total > MAX_INVITES_PER_DAY)
    throw httpError(400, `Invite up to ${MAX_INVITES_PER_DAY} people at a time`);
  const badEmail = addresses.find((e) => !isEmail(e));
  if (badEmail) throw httpError(400, `"${badEmail}" is not a valid email`);

  const select = { id: true, email: true, role: true, emailNotifications: true };
  const [picked, byEmail, existing, recent] = await Promise.all([
    db.user.findMany({ where: { id: { in: ids } }, select }),
    db.user.findMany({
      where: { email: { in: addresses, mode: "insensitive" } },
      select,
    }),
    db.teamMember.findMany({
      where: { teamId, userId: { in: ids }, role: { in: LEADER_ROLES } },
      select: { userId: true },
    }),
    inviter.role === "ADMIN"
      ? 0
      : db.teamInvite.count({
          where: {
            createdAt: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
            OR: [{ teamId }, { invitedById: inviter.id }],
          },
        }),
  ]);
  if (
    picked.length !== ids.length ||
    picked.some((u) => !INVITABLE_ROLES.includes(u.role))
  )
    throw httpError(400, "Only team accounts and site admins can be invited");
  if (existing.length) throw httpError(409, "They already lead this team");
  if (recent + total > MAX_INVITES_PER_DAY)
    throw httpError(
      429,
      `A team can send ${MAX_INVITES_PER_DAY} invites a day. Try again tomorrow.`,
    );

  // Whether an email has an account is not told to the inviter.
  const accountFor = new Map(byEmail.map((u) => [u.email.toLowerCase(), u]));
  const targets = [
    ...picked.map((user) => ({ user, email: null })),
    ...addresses.map((email) => ({ user: accountFor.get(email) ?? null, email })),
  ];

  return db.$transaction(async (tx) => {
    const created = [];
    for (const { user, email } of targets) {
      const same = [user && { userId: user.id }, email && { email }].filter(
        Boolean,
      );
      await tx.teamInvite.updateMany({
        where: { teamId, status: "PENDING", OR: same },
        data: { status: "REVOKED", respondedAt: new Date() },
      });
      const token = user ? null : crypto.randomBytes(32).toString("base64url");
      const invite = await tx.teamInvite.create({
        data: {
          teamId,
          invitedById: inviter.id,
          userId: user?.id ?? null,
          email,
          tokenHash: token && hashToken(token),
          expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        },
      });
      created.push({ invite, user, email, token });
    }
    return created;
  });
}

const PERSON = {
  id: true,
  name: true,
  nickname: true,
  avatar: true,
  profileVisibility: true,
};
const person = (u) => {
  if (!u) return null;
  const { id, name, nickname, avatar } = redactPublicUser(u);
  return { id, name, nickname, avatar };
};

// For the team's leaders. `invitedEmail` is what a leader typed; if it matched
// an account, that is not shown.
async function listTeamInvites(db, teamId) {
  const invites = await db.teamInvite.findMany({
    where: { teamId, ...isPending() },
    orderBy: { createdAt: "desc" },
    include: { user: { select: PERSON }, invitedBy: { select: PERSON } },
  });
  return invites.map((i) => ({
    id: i.id,
    invitedEmail: i.email,
    invitee: i.email ? null : person(i.user),
    invitedBy: person(i.invitedBy),
    createdAt: i.createdAt,
    expiresAt: i.expiresAt,
  }));
}

const FOR_INVITEE = {
  team: {
    select: {
      id: true,
      name: true,
      logo: true,
      description: true,
      isVerified: true,
    },
  },
  invitedBy: { select: PERSON },
};
const forInvitee = (i) => ({
  id: i.id,
  team: i.team,
  invitedBy: person(i.invitedBy),
  expiresAt: i.expiresAt,
});

async function listMyInvites(db, userId) {
  const invites = await db.teamInvite.findMany({
    where: { userId, ...isPending() },
    orderBy: { createdAt: "desc" },
    include: FOR_INVITEE,
  });
  return invites.map(forInvitee);
}

// An account's invite is found by id and owner, an emailed one by its token.
function inviteKey({ inviteId, token }, userId) {
  if (typeof token === "string" && token) return { tokenHash: hashToken(token) };
  if (typeof inviteId === "string" && inviteId && userId)
    return { id: inviteId, userId };
  throw httpError(400, "Invite required");
}

const GONE = "This invite has expired or was already used";

async function lookupInvite(db, body) {
  const invite = await db.teamInvite.findFirst({
    where: { ...inviteKey({ token: body?.token }), ...isPending() },
    include: FOR_INVITEE,
  });
  if (!invite) throw httpError(404, GONE);
  return forInvitee(invite);
}

async function acceptInvite(db, body, userId) {
  const key = inviteKey(body ?? {}, userId);
  return db.$transaction(async (tx) => {
    const invite = await tx.teamInvite.findFirst({
      where: { ...key, ...isPending() },
    });
    if (!invite) throw httpError(404, GONE);
    const { teamId } = invite;

    // Claimed first, so the same invite can't be used twice at once. Anything
    // thrown below undoes it.
    const { count } = await tx.teamInvite.updateMany({
      where: { id: invite.id, ...isPending() },
      data: {
        status: "ACCEPTED",
        acceptedById: userId,
        respondedAt: new Date(),
      },
    });
    if (count !== 1) throw httpError(404, GONE);

    // Someone removed from the team can't still let people in
    const [inviter, inviterMember, me, mine] = await Promise.all([
      tx.user.findUnique({
        where: { id: invite.invitedById ?? "" },
        select: { role: true },
      }),
      tx.teamMember.findUnique({
        where: {
          teamId_userId: { teamId, userId: invite.invitedById ?? "" },
        },
        select: { role: true },
      }),
      tx.user.findUnique({ where: { id: userId }, select: { role: true } }),
      tx.teamMember.findUnique({
        where: { teamId_userId: { teamId, userId } },
        select: { role: true },
      }),
    ]);
    if (inviter?.role !== "ADMIN" && !LEADER_ROLES.includes(inviterMember?.role))
      throw httpError(
        410,
        "The person who sent this invite no longer leads the team. Ask for a new one.",
      );
    if (LEADER_ROLES.includes(mine?.role))
      throw httpError(409, "You already lead this team");

    // A new account has no role yet and becomes a team account. A hunter's
    // account is never converted: they'd lose their hunter access.
    const isNewAccount = me?.role === "CLIENT";
    if (!isNewAccount && !INVITABLE_ROLES.includes(me?.role))
      throw httpError(
        403,
        "Hunter accounts can't join a team. Sign in with a team account instead, or ask a site admin to convert this one.",
      );
    if (isNewAccount)
      await tx.user.update({ where: { id: userId }, data: { role: "TEAM" } });

    const member = await tx.teamMember.upsert({
      where: { teamId_userId: { teamId, userId } },
      update: { role: "ADMIN" },
      create: { teamId, userId, role: "ADMIN" },
      include: {
        user: { select: { id: true, name: true, email: true, avatar: true } },
      },
    });
    await tx.teamInvite.updateMany({
      where: { teamId, userId, status: "PENDING" },
      data: { status: "REVOKED", respondedAt: new Date() },
    });
    return { teamId, member, becameTeam: isNewAccount };
  });
}

async function declineInvite(db, body, userId) {
  const { count } = await db.teamInvite.updateMany({
    where: { ...inviteKey(body ?? {}, userId), ...isPending() },
    data: { status: "DECLINED", respondedAt: new Date() },
  });
  if (count === 0) throw httpError(404, GONE);
}

async function revokeInvite(db, teamId, inviteId) {
  const { count } = await db.teamInvite.updateMany({
    where: { id: inviteId, teamId, status: "PENDING" },
    data: { status: "REVOKED", respondedAt: new Date() },
  });
  if (count === 0) throw httpError(404, GONE);
}

module.exports = {
  MAX_INVITES_PER_DAY,
  LEADER_ROLES,
  createInvites,
  listTeamInvites,
  listMyInvites,
  lookupInvite,
  acceptInvite,
  declineInvite,
  revokeInvite,
};
