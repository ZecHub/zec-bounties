// Shared public-profile redaction.
// profileVisibility is the source of truth. Missing keys default false
// except showAvatar and showDisplayName, which default true (same as users.js).

const { isSuggestedTask } = require("./userSelects");

const DEFAULT_VISIBILITY = {
  showAvatar: true,
  showDisplayName: true,
  showBio: false,
  showBadges: false,
  showCompleted: false,
  showCreated: false,
  showEarnings: false,
  showCompletionRate: false,
  showAddressType: false,
  showMemberSince: false,
  showRecentBounties: false,
  showRole: false,
  showGithub: false,
  showDiscord: false,
};

function mergeVisibility(raw) {
  const incoming =
    raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const out = { ...DEFAULT_VISIBILITY };
  for (const key of Object.keys(DEFAULT_VISIBILITY)) {
    if (typeof incoming[key] === "boolean") {
      out[key] = incoming[key];
    }
  }
  return out;
}

// Minimal identity object for cards and lists. forceFull skips redaction
// (admin or owner viewing their own data).
function redactPublicUser(user, { forceFull = false } = {}) {
  if (!user) return null;
  if (forceFull) {
    // Admin-only: addresses are selected solely for admins (USER_SELECT_FULL).
    // Non-admin path below never includes them.
    return {
      id: user.id,
      name: user.name ?? null,
      nickname: user.nickname ?? null,
      avatar: user.avatar ?? null,
      z_address: user.z_address ?? null,
      UA_address: user.UA_address ?? null,
    };
  }

  const vis = mergeVisibility(user.profileVisibility);
  const out = { id: user.id };

  if (vis.showDisplayName) {
    out.name = user.name ?? null;
    out.nickname = user.nickname ?? null;
  } else {
    out.name = "Anonymous contributor";
    out.nickname = null;
  }

  if (vis.showAvatar) {
    out.avatar = user.avatar ?? null;
  } else {
    out.avatar = null;
  }

  return out;
}

const ANONYMOUS_NAME = "Anonymous contributor";

// An account id would still tell who an anonymous row belongs to, so only its
// owner gets it; others get a placeholder that is unique in the list. The cached rows are shared by all viewers: call this per
// request, after the cache.
function hideAnonymousIds(rows, viewerId) {
  return rows.map((row, i) =>
    row.name === ANONYMOUS_NAME && row.id !== viewerId
      ? { ...row, id: `anonymous-${i + 1}` }
      : row,
  );
}

// Leaderboard row. Numeric fields are null when the corresponding flag is off
// so the client can distinguish "hidden" from zero. points is withheld unless
// both completed and earned are visible (points is derived from both).
function redactLeaderboardRow(row, user, { forceFull = false } = {}) {
  if (forceFull) {
    return {
      id: row.id,
      rank: row.rank,
      name: user?.name ?? row.name ?? "Unknown",
      nickname: user?.nickname ?? null,
      avatar: user?.avatar ?? null,
      completed: row.completed,
      earned: row.earned,
      points: row.points,
    };
  }

  const vis = mergeVisibility(user?.profileVisibility);
  const showName = vis.showDisplayName;
  const showAvatar = vis.showAvatar;
  const showCompleted = vis.showCompleted;
  const showEarnings = vis.showEarnings;

  return {
    id: row.id,
    rank: row.rank,
    name: showName
      ? (user?.name ?? row.name ?? "Unknown")
      : ANONYMOUS_NAME,
    nickname: showName ? (user?.nickname ?? null) : null,
    avatar: showAvatar ? (user?.avatar ?? null) : null,
    completed: showCompleted ? row.completed : null,
    earned: showEarnings ? row.earned : null,
    points: showCompleted && showEarnings ? row.points : null,
  };
}

// The one list of User columns nobody but their owner (or an admin, over REST)
// may receive. The websocket layer and hideOtherUsersEmails both use it, and
// tests/private-user-fields.test.js fails when a User column is in neither
// list below, so a new column has to be sorted before it can ship.
const PRIVATE_USER_FIELDS = new Set([
  "email",
  "password",
  "tokenVersion",
  "z_address",
  "UA_address",
  "githubId",
  "discordUserId",
  "discordUsername",
  "discordGlobalName",
  "discordConnectedAt",
  "emailNotifications",
  "pushNotifications",
  "ofacVerified",
  "canCreateTasks",
  "blockedAt",
  "isRobin",
  "isManOfSteel",
  "bio",
  "badges",
  "profileVisibility",
]);

// Not dropped by name: other models use the same keys (Team.name,
// TeamMember.role, Bounty.createdAt ...). name, nickname, avatar and role are
// handled by redactPublicUser wherever a public audience is involved.
const UNSTRIPPED_USER_FIELDS = new Set([
  "id",
  "name",
  "nickname",
  "avatar",
  "role",
  "createdAt",
]);

// Applied at every broadcast boundary so a FULL select on an HTTP response
// cannot leak through the websocket payload. sendToUser is not redacted.
const BROADCAST_PRIVATE_FIELDS = PRIVATE_USER_FIELDS;

function redactBroadcastPayload(value) {
  if (Array.isArray(value)) return value.map(redactBroadcastPayload);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      if (BROADCAST_PRIVATE_FIELDS.has(key)) continue;
      out[key] = redactBroadcastPayload(child);
    }
    return out;
  }
  return value;
}

// Keys that hold a user row: createdByUser, assigneeUser, assignees[].user ...
const isUserKey = (key) => /^(user|actor)$|User$/.test(key);

function collectUserIds(value, ids = new Set()) {
  if (!value || typeof value !== "object" || value instanceof Date) return ids;
  for (const [key, child] of Object.entries(value)) {
    if (isUserKey(key) && child?.id) ids.add(child.id);
    else collectUserIds(child, ids);
  }
  return ids;
}

function redactUserRows(value, visibilityById) {
  if (Array.isArray(value)) {
    return value.map((item) => redactUserRows(item, visibilityById));
  }
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    out[key] =
      isUserKey(key) && child?.id
        ? redactPublicUser({
            ...child,
            profileVisibility: visibilityById.get(child.id),
          })
        : redactUserRows(child, visibilityById);
  }
  return out;
}

// A bounty event as the bounty read routes would show it to a non-admin: names
// and avatars follow each person's visibility settings, the creator's role
// becomes the isSuggestedTask flag, and a pending review reason is left out.
function publicBountyView(payload, visibilityById) {
  const out = redactUserRows(payload, visibilityById);
  if (payload?.createdByUser?.role && out.isSuggestedTask === undefined) {
    out.isSuggestedTask = isSuggestedTask(payload);
  }
  if (out?.suggestionReviewStatus === "PENDING") {
    delete out.suggestionReviewReason;
  }
  return out;
}

module.exports = {
  PRIVATE_USER_FIELDS,
  UNSTRIPPED_USER_FIELDS,
  collectUserIds,
  publicBountyView,
  DEFAULT_VISIBILITY,
  mergeVisibility,
  redactPublicUser,
  redactLeaderboardRow,
  hideAnonymousIds,
  redactBroadcastPayload,
  BROADCAST_PRIVATE_FIELDS,
};
