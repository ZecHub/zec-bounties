// Who must approve a payout round, and whose passkeys are pinned to it.
// No imports on purpose: this is the rule, kept apart so it can be tested alone.

function refusal(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// A platform round (no team) is the opening admin's own payout: it needs that
// admin's passkey and nobody else's. Other admins are still told about it and
// can still cancel it, but they are not asked to approve. A team round keeps
// the pool-wide threshold.
//
// snap: { userId: [keys] } for everyone eligible who holds an active key.
function planRound({ teamId, eligible, snap, openerId, thresholdFor }) {
  // eligible: ids with payout control here (platform admins, or a team's
  // owners and admins). Opening a round is part of that control.
  if (!eligible.includes(openerId))
    throw refusal(
      403,
      teamId
        ? "Only team owners and admins can open a payout round"
        : "Only platform admins can open a platform payout round",
    );
  if (!snap[openerId])
    throw refusal(403, "You need an active payout passkey to open a round");

  if (!teamId) {
    return { threshold: 1, approverKeys: { [openerId]: snap[openerId] } };
  }

  const threshold = thresholdFor(eligible.length);
  const holders = Object.keys(snap).length;
  if (holders < threshold)
    throw refusal(
      400,
      `${threshold} team leader${threshold === 1 ? "" : "s"} need an active passkey; only ${holders} ${holders === 1 ? "has" : "have"} one`,
    );
  return { threshold, approverKeys: snap };
}

module.exports = { planRound };
