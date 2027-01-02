const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const jwt = require("jsonwebtoken");
const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");

const SECRET = "s".repeat(40);

function load(userRow) {
  const prisma = { user: { findUnique: async () => userRow && { ...userRow } } };
  const deps = { jsonwebtoken: jwt, "../prisma/client": prisma };
  const filename = path.join(__dirname, "../middleware/auth.js");
  const mod = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    { module: mod, exports: mod.exports, require: (n) => deps[n], process: { env: { JWT_SECRET: SECRET } }, console, Object },
    { filename },
  );
  return mod.exports;
}

async function run(auth, token) {
  const req = { headers: { authorization: `Bearer ${token}` } };
  const res = { code: 200, status(c) { this.code = c; return this; }, send() { return this; }, json() { return this; } };
  let passed = false;
  await auth.authenticate(req, res, () => (passed = true));
  return { passed, code: res.code, user: req.user };
}

function createWsHarness({ updateError } = {}) {
  const savedMessages = [];
  const updateCalls = [];
  let tokenVersion = 2;

  const prisma = {
    user: {
      update: async (args) => {
        updateCalls.push(args);
        if (updateError) throw updateError;
        tokenVersion += args.data.tokenVersion.increment;
        return { id: args.where.id, role: "HUNTER", tokenVersion };
      },
    },
    message: {
      create: async (args) => {
        savedMessages.push(args);
        return {
          id: `m${savedMessages.length}`,
          content: args.data.content,
          userId: args.data.userId,
          createdAt: new Date(),
          user: { id: args.data.userId, name: "Alice" },
        };
      },
    },
  };

  const websocket = loadModule(
    "middleware/websocket.js",
    { "../utils/privacy": require("../utils/privacy") },
    { strict: true },
  );

  const { router, routes } = captureRouter();
  const authenticate = () => {};
  loadModule(
    "routes/auth.js",
    {
      express: { Router: () => router },
      jsonwebtoken: jwt,
      "../prisma/client": prisma,
      "../middleware/auth": {
        authenticate,
        isAdmin: () => {},
        signSessionToken: (user) =>
          jwt.sign({ id: user.id, role: user.role, tv: user.tokenVersion ?? 0 }, SECRET),
        loadAuthUser: async () => null,
      },
      "../middleware/websocket": websocket,
    },
    { env: { JWT_SECRET: SECRET } },
  );

  function connect(id, name = id) {
    const handlers = {};
    const closed = [];
    const ws = {
      readyState: 1,
      received: [],
      closed,
      send(message) {
        ws.received.push(JSON.parse(message));
      },
      on(event, fn) {
        handlers[event] = fn;
      },
      close(code, reason) {
        closed.push({ code, reason });
        ws.readyState = 3;
      },
      emitClose() {
        handlers.close?.();
      },
      emitError(err = new Error("reset")) {
        handlers.error?.(err);
      },
      async sendFrame(frame) {
        await handlers.message?.(Buffer.from(JSON.stringify(frame)));
      },
    };
    websocket.handleWebSocket(ws, prisma, { id, name });
    ws.received.length = 0;
    return ws;
  }

  async function logoutAll(userId = "u1") {
    const res = fakeRes();
    await routes["post /logout-all"].at(-1)({ user: { id: userId, role: "HUNTER" } }, res);
    return res;
  }

  return { websocket, routes, authenticate, savedMessages, updateCalls, connect, logoutAll };
}

const row = (tokenVersion) => ({ id: "u1", role: "HUNTER", name: "n", tokenVersion });

test("a token carries the user's token version", () => {
  const { signSessionToken } = load(row(2));
  assert.equal(jwt.verify(signSessionToken({ id: "u1", role: "HUNTER", tokenVersion: 2 }), SECRET).tv, 2);
  assert.equal(jwt.verify(signSessionToken({ id: "u1", role: "HUNTER" }), SECRET).tv, 0);
});

test("a token whose version still matches is accepted, and tokenVersion is not exposed", async () => {
  const auth = load(row(2));
  const token = jwt.sign({ id: "u1", tv: 2 }, SECRET);
  const r = await run(auth, token);
  assert.equal(r.passed, true);
  assert.equal("tokenVersion" in r.user, false);
});

test("logging out everywhere ends older tokens", async () => {
  const auth = load(row(3)); // bumped from 2
  const r = await run(auth, jwt.sign({ id: "u1", tv: 2 }, SECRET));
  assert.equal(r.passed, false);
  assert.equal(r.code, 401);
});

test("a token from before versions existed still works until the first bump", async () => {
  assert.equal((await run(load(row(0)), jwt.sign({ id: "u1" }, SECRET))).passed, true);
  assert.equal((await run(load(row(1)), jwt.sign({ id: "u1" }, SECRET))).passed, false);
});

test("POST /auth/logout-all stays behind authenticate, bumps tokenVersion, and closes the user's WebSocket", async () => {
  const h = createWsHarness();
  assert.equal(h.routes["post /logout-all"][0], h.authenticate);

  const victim = h.connect("u1", "Alice");
  const other = h.connect("u2", "Bob");

  const res = await h.logoutAll("u1");
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.message, "Signed out everywhere");
  assert.equal(jwt.verify(res.body.token, SECRET).tv, 3);

  assert.deepEqual(victim.closed, [{ code: 4001, reason: "Session revoked" }]);
  assert.equal(h.websocket.getClientByUserId("u1"), null);
  assert.deepEqual(other.closed, [], "other users' sockets stay open");

  // Private sends and broadcasts no longer reach the revoked socket even before
  // its asynchronous close event fires.
  h.websocket.sendToUser("u1", "user_updated", { id: "u1", email: "alice@example.com" });
  h.websocket.sendRealtimeUpdate("bounty_updated", { id: "b1" });
  assert.deepEqual(victim.received, []);
  assert.equal(other.received.length, 1);

  // Inbound frames on the revoked socket are dropped with no DB writes or replies.
  await victim.sendFrame({ type: "message", content: "spoofed after logout" });
  await victim.sendFrame({ type: "ping" });
  assert.deepEqual(h.savedMessages, []);
  assert.deepEqual(victim.received, []);
});

test("a delayed close or error on a revoked socket does not evict a reconnected session", async () => {
  const h = createWsHarness();
  const oldSocket = h.connect("u1", "Alice");

  await h.logoutAll("u1");
  assert.equal(oldSocket.closed.length, 1);

  const freshSocket = h.connect("u1", "Alice");
  oldSocket.emitClose();
  oldSocket.emitError();

  assert.equal(h.websocket.getClientByUserId("u1"), freshSocket);
  h.websocket.sendToUser("u1", "notification_new", { bountyId: "b1" });
  assert.equal(freshSocket.received.length, 1);
  await freshSocket.sendFrame({ type: "message", content: "valid after reconnect" });
  assert.equal(h.savedMessages.length, 1);
});

test("a superseded socket cannot send messages while closing", async () => {
  const h = createWsHarness();
  const first = h.connect("u1", "Alice");
  const second = h.connect("u1", "Alice");

  assert.deepEqual(first.closed, [{ code: 4001, reason: "Replaced by new connection" }]);
  await first.sendFrame({ type: "message", content: "stale socket write" });
  assert.deepEqual(h.savedMessages, []);
  assert.deepEqual(first.received, []);
  assert.deepEqual(second.received, []);
});

test("logout-all succeeds when the user has no active WebSocket", async () => {
  const h = createWsHarness();
  assert.equal(h.websocket.disconnectUser("u1"), false);
  const res = await h.logoutAll("u1");
  assert.equal(res.statusCode, 200);
  assert.equal(jwt.verify(res.body.token, SECRET).tv, 3);
});

test("a failed tokenVersion update does not disconnect the user's WebSocket", async () => {
  const h = createWsHarness({ updateError: new Error("db unavailable") });
  const ws = h.connect("u1", "Alice");

  const res = await h.logoutAll("u1");
  assert.equal(res.statusCode, 500);
  assert.deepEqual(ws.closed, []);
  assert.equal(h.websocket.getClientByUserId("u1"), ws);
});
