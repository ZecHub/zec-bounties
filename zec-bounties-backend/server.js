require("dotenv").config();
const cron = require("node-cron");
const express = require("express");
const grpc = require("@grpc/grpc-js");
const protoLoader = require("@grpc/proto-loader");
const { createServer } = require("http");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const { handleWebSocket } = require("./middleware/websocket");
const { hideOtherUsersEmails } = require("./middleware/hideOtherUsersEmails");
const { WebSocketServer } = require("ws");
const prisma = require("./prisma/client");
const { connectRedis } = require("./config/redis");
const { assertEnv } = require("./config/startupChecks");
const { startDeadlineReminderJob } = require("./utils/deadlineReminders");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const {
  globalLimiter,
  authFlowLimiter,
  otpLimiter,
  passkeyLimiter,
  heavyLimiter,
  nicknameLimiter,
  applyLimiter,
  publicReadLimiter,
} = require("./middleware/rateLimits");

const app = express();
const server = createServer(app);
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:3000";

const allowedOrigins = [FRONTEND_URL];

// Behind nginx, Cloudflare, Render etc. every request shares the proxy's IP
// unless Express is told how many proxy hops to trust.
const hops = Number(process.env.TRUST_PROXY_HOPS);
if (hops > 0) app.set("trust proxy", hops);

app.use(helmet());
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(globalLimiter);
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

app.get("/", (req, res) => {
  res.json({
    status: "Server is running",
    endpoints: ["/auth", "/api/bounties", "/api/transactions"],
  });
});

// ── Rate limits for expensive or abusable endpoints ──
app.use(["/auth/github", "/auth/discord"], authFlowLimiter);
app.use("/auth/recovery/passkeys", passkeyLimiter);
app.use("/auth/recovery", otpLimiter);
app.use(["/auth/verify-zaddress", "/auth/verify-uaddress"], heavyLimiter);
// The update routes verify the address on the same shared system wallet.
app.use(["/auth/update-zaddress", "/auth/update-ua-address"], heavyLimiter);
app.patch("/auth/update-nickname", nicknameLimiter);
app.post(["/api/transactions/accounts", "/api/zcash/params"], heavyLimiter);
app.post("/api/zcash/params/upsert", heavyLimiter);
app.use("/api/zcash/test-connection", heavyLimiter);
app.use("/api/bounties/apply", applyLimiter);
app.get("/api/users/:idOrNickname/public", publicReadLimiter);
app.get("/api/teams/:teamId/overview", publicReadLimiter);
// Lists of people: slow down bulk collection.
app.get(["/api/leaderboard", "/api/kpis/top-contributors"], publicReadLimiter);

app.use("/auth", require("./routes/auth"));
app.use("/api/bounties", hideOtherUsersEmails);
app.use("/api/bounties", require("./routes/bounties"));
app.use("/api/bounties", require("./routes/bountyChat"));
app.use("/api/transactions", require("./routes/transactions"));
app.use("/api/zcash", require("./routes/zcash"));
app.use("/api/teams", hideOtherUsersEmails, require("./routes/teams"));
app.use("/api/kpis", require("./routes/kpis"));
app.use("/api/users", require("./routes/users"));
app.use("/api/notifications", require("./routes/notifications"));
app.use("/api/leaderboard", require("./routes/leaderboard"));
app.use("/api/admin", require("./routes/versions"));
app.use("/api/admin", require("./routes/adminSettings"));
app.use("/api/payout-proposals", require("./routes/payoutProposals.routes"));
app.use("/api/payout-keys", require("./routes/payoutKeys.routes"));

// WebSocket server
// SECURITY FIX (S2): reject the upgrade before a socket is ever handed to
// handleWebSocket unless the caller presents a valid JWT for a real user.
// Identity is derived here, server-side, from the verified token — the
// client can no longer just claim a userId.
const wss = new WebSocketServer({
  server,
  maxPayload: 16 * 1024, // ws default is 100 MiB
  verifyClient: async (info, done) => {
    try {
      // The token rides in the Sec-WebSocket-Protocol header, never the URL,
      // so the 7-day bearer does not land in access logs.
      const token = info.req.headers["sec-websocket-protocol"];

      if (!token) {
        return done(false, 401, "Unauthorized");
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET, {
        algorithms: ["HS256"],
      });
      const user = await prisma.user.findUnique({
        where: { id: decoded.id },
      });

      if (!user || (user.tokenVersion ?? 0) !== (decoded.tv ?? 0)) {
        return done(false, 401, "Unauthorized");
      }

      // Stash the verified user on the upgrade request so the
      // 'connection' handler can trust it without re-parsing anything
      // the client sent.
      info.req.authenticatedUser = user;
      done(true);
    } catch (err) {
      done(false, 401, "Unauthorized");
    }
  },
});

wss.on("connection", (ws, req) => {
  handleWebSocket(ws, prisma, req.authenticatedUser);
});

// Middleware to attach wss to request object
app.use((req, res, next) => {
  req.wss = wss;
  next();
});

// Start server
const PORT = process.env.PORT || 9001;
assertEnv();

server.listen(PORT, async () => {
  await connectRedis();
  startDeadlineReminderJob();
  console.log(`Server running on port ${PORT}`);
  console.log(`WebSocket endpoint: ws://localhost:${PORT}`);
});

// Graceful shutdown
process.on("SIGINT", async () => {
  console.log("\nShutting down gracefully...");
  wss.close();
  await prisma.$disconnect();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  console.log("\nShutting down gracefully...");
  wss.close();
  await prisma.$disconnect();
  process.exit(0);
});
