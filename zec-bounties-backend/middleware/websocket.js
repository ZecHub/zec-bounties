const {
  redactBroadcastPayload,
  redactPublicUser,
} = require("../utils/privacy");

const clients = new Map(); // userId -> { ws, userId, userName }

// Clone-and-strip, so the same object can still be returned on the HTTP
// response. sendToUser() is exempt, since it mostly delivers people their own
// data. A caller sending someone else's must redact it first.
function serializeForBroadcast(data) {
  return JSON.stringify(redactBroadcastPayload(data));
}

// Sends to userIds, or to everyone when it is null.
// publicView = { payload, fullAccessIds }: only fullAccessIds get `payload`
// as given; everyone else gets publicView.payload instead.
function broadcast(data, userIds, excludeWs, publicView) {
  const full = serializeForBroadcast(data);
  const limited = publicView
    ? serializeForBroadcast({ ...data, payload: publicView.payload })
    : full;
  const recipients = userIds && new Set(userIds);
  const fullAccess = new Set(publicView?.fullAccessIds);
  clients.forEach((client, userId) => {
    if (recipients && !recipients.has(userId)) return;
    if (client.ws !== excludeWs && client.ws.readyState === 1) {
      client.ws.send(fullAccess.has(userId) ? full : limited);
    }
  });
}

// Get WebSocket connection by userId
function getClientByUserId(userId) {
  const client = clients.get(userId);
  return client ? client.ws : null;
}

// Send a message to a specific user only (no broadcast)
function sendToUser(userId, type, payload) {
  const ws = getClientByUserId(userId);
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify({ type, payload }));
  }
}

// Close and evict a user's active WebSocket (for example, on logout-all).
// Close code 4001 tells the client not to auto-reconnect with a revoked token.
function disconnectUser(userId, reason = "Session revoked") {
  const existing = clients.get(userId);
  if (!existing) return false;
  clients.delete(userId);
  if (existing.ws.readyState === 1) {
    existing.ws.close(4001, reason);
  }
  return true;
}

const MAX_CHAT_LENGTH = 2000;
const CHAT_WINDOW_MS = 10_000;
const CHAT_MAX_PER_WINDOW = 10;

function handleWebSocket(ws, prisma, user) {
  // If this user already has a live connection, close the old one so a
  // stale/duplicate/hijacked socket can't keep receiving sendToUser events.
  const existing = clients.get(user.id);
  if (existing && existing.ws.readyState === 1) {
    existing.ws.close(4001, "Replaced by new connection");
  }

  const currentClient = { ws, userId: user.id, userName: user.name };
  clients.set(user.id, currentClient);
  let chatTimes = [];

  ws.send(
    JSON.stringify({
      type: "joined",
      content: `Welcome, ${user.name}!`,
    }),
  );

  console.log(`User ${user.name} connected. Total clients: ${clients.size}`);

  ws.on("message", async (data) => {
    // Ignore frames arriving on a socket that was revoked or replaced.
    if (clients.get(user.id)?.ws !== ws) return;

    try {
      const message = JSON.parse(data.toString());

      switch (message.type) {
        case "message": {
          const content =
            typeof message.content === "string" ? message.content.trim() : "";
          if (!content || content.length > MAX_CHAT_LENGTH) {
            ws.send(
              JSON.stringify({
                type: "error",
                content: "Invalid message format",
              }),
            );
            break;
          }

          const now = Date.now();
          chatTimes = chatTimes.filter((t) => now - t < CHAT_WINDOW_MS);
          if (chatTimes.length >= CHAT_MAX_PER_WINDOW) {
            ws.send(JSON.stringify({ type: "error", content: "Slow down" }));
            break;
          }
          chatTimes.push(now);

          // userId comes from the authenticated `user`, never from the
          // client-sent message.
          const savedMessage = await prisma.message.create({
            data: {
              content,
              userId: user.id,
            },
            include: {
              user: { select: { id: true, name: true, profileVisibility: true } },
            },
          });

          const responseData = {
            type: "message",
            id: savedMessage.id,
            content: savedMessage.content,
            userName: redactPublicUser(savedMessage.user).name,
            userId: savedMessage.userId,
            createdAt: savedMessage.createdAt,
          };

          broadcast(responseData);
          break;
        }

        case "ping":
          ws.send(JSON.stringify({ type: "pong" }));
          break;
      }
    } catch (error) {
      console.error("WebSocket error:", error);
      ws.send(
        JSON.stringify({
          type: "error",
          content: "Server error",
        }),
      );
    }
  });

  ws.on("close", () => {
    // Only remove the map entry if it's still this socket — avoids a race
    // where an old socket's close event deletes a newer replacement client.
    if (clients.get(user.id)?.ws === ws) {
      clients.delete(user.id);
      console.log(
        `User ${user.name} disconnected. Total clients: ${clients.size}`,
      );
    }
  });

  ws.on("error", (error) => {
    console.error("WebSocket error:", error);
    if (clients.get(user.id)?.ws === ws) {
      clients.delete(user.id);
    }
  });
}

// Sends to recipientUserIds, or to everyone when null, except the sender.
// publicView is described on broadcast().
function sendRealtimeUpdate(
  type,
  payload,
  excludeUserId = null,
  recipientUserIds = null,
  publicView = null,
) {
  const excludeWs = excludeUserId ? getClientByUserId(excludeUserId) : null;
  broadcast({ type, payload }, recipientUserIds, excludeWs, publicView);
}

// The owner gets the full row. Everyone else only learns that this user
// changed: their clients refetch, and those routes apply the visibility flags.
function sendUserUpdated(userId, user) {
  sendToUser(userId, "user_updated", user);
  sendRealtimeUpdate("user_updated", { id: userId }, userId);
}

module.exports = {
  handleWebSocket,
  sendRealtimeUpdate,
  sendToUser,
  sendUserUpdated,
  disconnectUser,
  getClientByUserId,
};
