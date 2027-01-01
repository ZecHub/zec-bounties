const { PRIVATE_USER_FIELDS } = require("../utils/privacy");

// Many bounty and team routes select private user fields (email, payout
// addresses, Discord identity ...) on nested user rows: creators, assignees,
// applicants, team members, activity actors. Only admins, or the user
// themselves, may see another user's; for everyone else the JSON response
// drops these from every user object except the caller's own row. The fields
// come from the shared list in utils/privacy.js. (Export name kept for import
// compatibility.)
//
// ofacVerified stays: team leaders need it for the export of completed bounties.
const HIDDEN_FIELDS = new Set(PRIVATE_USER_FIELDS);
HIDDEN_FIELDS.delete("ofacVerified");
const HIDDEN_EXCEPT_PAYOUT = new Set(HIDDEN_FIELDS);
HIDDEN_EXCEPT_PAYOUT.delete("z_address");
HIDDEN_EXCEPT_PAYOUT.delete("UA_address");

function withoutOtherUsersEmails(body, viewerId, hidden = HIDDEN_FIELDS) {
  if (body === null || typeof body !== "object") return body;
  return JSON.parse(
    JSON.stringify(body, function (key, value) {
      if (hidden.has(key) && (!viewerId || this.id !== viewerId)) {
        return undefined;
      }
      return value;
    }),
  );
}

// Runs before the router, so it wraps res.json and checks the role only when
// the response is sent, after the route's own authenticate has set req.user.
// A route whose callers pay the listed users (the team export) sets
// res.locals.showPayoutAddresses to keep the addresses; everything else stays hidden.
function hideOtherUsersEmails(req, res, next) {
  const json = res.json.bind(res);
  res.json = (body) =>
    req.user?.role === "ADMIN"
      ? json(body)
      : json(
          withoutOtherUsersEmails(
            body,
            req.user?.id,
            res.locals.showPayoutAddresses
              ? HIDDEN_EXCEPT_PAYOUT
              : HIDDEN_FIELDS,
          ),
        );
  next();
}

module.exports = { hideOtherUsersEmails, withoutOtherUsersEmails };
