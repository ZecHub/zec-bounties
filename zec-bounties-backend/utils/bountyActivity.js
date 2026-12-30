const prisma = require("../prisma/client");
const { sendToUser } = require("../middleware/websocket");
const { USER_SELECT } = require("./userSelects");
const { redactBroadcastPayload } = require("./privacy");
const { bountyManagerIds } = require("./bountyHelpers");

// Same audience as GET /:id/activity, see bountyManagerIds.
// The actor is included so their own open modal updates too.
async function publishActivity(row) {
  if (!row) return;
  try {
    const bounty = await prisma.bounty.findUnique({
      where: { id: row.bountyId },
      select: { createdBy: true, teamId: true },
    });
    if (!bounty) return;

    // sendToUser doesn't redact, and these rows describe someone else
    const payload = redactBroadcastPayload(row);
    const audience = await bountyManagerIds(bounty);
    audience.forEach((userId) => sendToUser(userId, "bounty_activity", payload));
  } catch (err) {
    console.error("Failed to publish bounty activity:", err);
  }
}

// Outside a transaction (client == null) this publishes immediately.
// Inside a transaction, it returns the row and the caller must call
// publishActivity(row) AFTER the transaction commits, so a rollback
// never emits a phantom event.
async function logActivity(client, { bountyId, actorId, type, meta }) {
  const row = await (client ?? prisma).bountyActivity.create({
    data: { bountyId, actorId: actorId ?? null, type, ...(meta && { meta }) },
    include: { actor: { select: USER_SELECT } },
  });
  if (!client) publishActivity(row);
  return row;
}

module.exports = { logActivity, publishActivity };
