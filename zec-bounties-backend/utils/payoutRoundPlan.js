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
function planRound({ teamId, eligibleCount, snap, openerId, thresholdFor }) {
  if (!snap[openerId])
    throw refusal(403, "You need an active payout passkey to open a round");

  if (!teamId) {
    return { threshold: 1, approverKeys: { [openerId]: snap[openerId] } };
  }

  const threshold = thresholdFor(eligibleCount);
  const holders = Object.keys(snap).length;
  if (holders < threshold)
    throw refusal(
      400,
      `${threshold} team leader${threshold === 1 ? "" : "s"} need an active passkey; only ${holders} ${holders === 1 ? "has" : "have"} one`,
    );
  return { threshold, approverKeys: snap };
}

module.exports = { planRound };
