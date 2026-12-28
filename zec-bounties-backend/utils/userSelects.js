const USER_SELECT = { id: true, name: true, nickname: true, avatar: true };

const USER_SELECT_PUBLIC = USER_SELECT;

// Public fields plus the role. The bounty cards read createdByUser.role to
// label hunter-suggested tasks, so signed-in users get it without the email.
const USER_SELECT_PUBLIC_WITH_ROLE = { ...USER_SELECT, role: true };

const USER_SELECT_FULL = {
  id: true,
  name: true,
  nickname: true,
  email: true,
  avatar: true,
  z_address: true,
  UA_address: true,
};

const USER_SELECT_WITH_ROLE = {
  id: true,
  name: true,
  nickname: true,
  email: true,
  role: true,
  avatar: true,
};

const USER_SELECT_BASIC = {
  id: true,
  name: true,
  nickname: true,
  email: true,
  avatar: true,
};

const USER_SELECT_MINIMAL = {
  id: true,
  name: true,
  nickname: true,
  email: true,
  discordUsername: true,
};

const USER_SELECT_EXPORT = {
  id: true,
  name: true,
  nickname: true,
  email: true,
  z_address: true,
  UA_address: true,
  ofacVerified: true,
};

// Which user fields a viewer gets on the bounty read routes. Email and payout
// addresses (z_address, UA_address) are for admins only; being signed in is
// not enough to see another user's.
function bountyUserSelects({ isAuthed, isAdmin }) {
  if (isAdmin) {
    return { user: USER_SELECT_FULL, createdByUser: USER_SELECT_WITH_ROLE };
  }
  return {
    user: USER_SELECT_PUBLIC,
    createdByUser: isAuthed ? USER_SELECT_PUBLIC_WITH_ROLE : USER_SELECT_PUBLIC,
  };
}

// Who posts a suggestion instead of a live bounty: hunters always, and team
// accounts when they post for themselves rather than for a team.
const postsSuggestion = (role, teamId) =>
  role === "HUNTER" || (role === "TEAM" && !teamId);

// Who can join a team's community by following it. Outside their own team,
// team accounts have the same access as hunters.
const canJoinCommunity = (role) => role === "HUNTER" || role === "TEAM";

// A suggested task, read back from its row. redactPublicUser drops the
// creator's role, so list routes send this flag instead. Call it on the row
// before redaction, with createdByUser.role selected. A team account's own
// suggestion is assigned to them; that tells it apart from a team bounty whose
// team was removed later.
function isSuggestedTask(bounty) {
  const role = bounty?.createdByUser?.role;
  if (role !== "TEAM") return role === "HUNTER";
  return !bounty.teamId && bounty.assignee === bounty.createdBy;
}

module.exports = {
  USER_SELECT,
  USER_SELECT_PUBLIC,
  USER_SELECT_PUBLIC_WITH_ROLE,
  bountyUserSelects,
  postsSuggestion,
  canJoinCommunity,
  isSuggestedTask,
  USER_SELECT_FULL,
  USER_SELECT_WITH_ROLE,
  USER_SELECT_BASIC,
  USER_SELECT_MINIMAL,
  USER_SELECT_EXPORT,
};
