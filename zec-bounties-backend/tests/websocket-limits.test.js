const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadModule } = require("./helpers/vmLoad");

// Loads middleware/websocket.js on its own, with a controllable clock and a
// console that records anything the module prints.
function setup() {
  const logged = [];
  let now = 1_000_000;
  class FakeDate extends Date {
    static now() {
      return now;
    }
  }
  const saved = [];
  const prisma = {
    message: {
      create: async (args) => {
        saved.push(args);
        return {
          id: `m${saved.length}`,
          content: args.data.content,
          userId: args.data.userId,
          createdAt: new Date(now),
          user: { name: "Alice" },
        };
      },
    },
  };
  const ws = connectFactory();
  const mod = loadModule(
    "middleware/websocket.js",
    { "../utils/privacy": require("../utils/privacy") },
    {
      strict: true,
      globals: {
        Date: FakeDate,
        console: {
          log: (...a) => logged.push(a.join(" ")),
          error: () => {},
          warn: () => {},
        },
      },
    },
  );
  return {
    saved,
    logged,
    prisma,
    advance: (ms) => { now += ms; },
    connect: (id = "alice") => ws(mod, prisma, id),
  };
}

// Minimal stand-in for a `ws` socket.
function connectFactory() {
  return (mod, prisma, id) => {
    const handlers = {};
    const socket = {
      readyState: 1,
      received: [],
      send(message) { socket.received.push(JSON.parse(message)); },
      on(event, fn) { handlers[event] = fn; },
      close() {},
      async say(content, type = "message") {
        await handlers.message(Buffer.from(JSON.stringify({ type, content })));
      },
      errors() { return socket.received.filter((m) => m.type === "error"); },
      chat() { return socket.received.filter((m) => m.type === "message"); },
    };
    mod.handleWebSocket(socket, prisma, { id, name: id });
    socket.received.length = 0;
    return socket;
  };
}

// ─── Chat message validation ─────────────────────────────────────────────────

test("a normal message is saved trimmed and broadcast", async () => {
  const { connect, saved } = setup();
  const ws = connect();
  await ws.say("  hello team  ");

  assert.equal(saved.length, 1);
  assert.equal(saved[0].data.content, "hello team");
  assert.equal(ws.chat().length, 1);
  assert.equal(ws.chat()[0].content, "hello team");
});

test("the sender's user row is not loaded in full when saving a message", async () => {
  const { connect, saved } = setup();
  await connect().say("hi");

  assert.deepEqual(JSON.parse(JSON.stringify(saved[0].include)), {
    user: { select: { id: true, name: true, profileVisibility: true } },
  });
});

test("an empty or whitespace-only message is rejected", async () => {
  const { connect, saved } = setup();
  const ws = connect();
  await ws.say("");
  await ws.say("    ");

  assert.equal(saved.length, 0);
  assert.equal(ws.errors().length, 2);
});

test("a message over 2000 characters is rejected, exactly 2000 is accepted", async () => {
  const { connect, saved } = setup();
  const ws = connect();
  await ws.say("a".repeat(2001));
  assert.equal(saved.length, 0);
  assert.equal(ws.errors().length, 1);

  await ws.say("a".repeat(2000));
  assert.equal(saved.length, 1);
});

test("non-string content is rejected", async () => {
  const { connect, saved } = setup();
  const ws = connect();
  for (const bad of [123, { a: 1 }, ["x"], true, null]) {
    await ws.say(bad);
  }
  assert.equal(saved.length, 0);
  assert.equal(ws.errors().length, 5);
});

// ─── Per-socket rate limit ───────────────────────────────────────────────────

test("the 11th message inside ten seconds is refused with 'Slow down'", async () => {
  const { connect, saved } = setup();
  const ws = connect();
  for (let i = 0; i < 10; i++) await ws.say(`m${i}`);
  assert.equal(saved.length, 10);

  await ws.say("one too many");
  assert.equal(saved.length, 10);
  assert.equal(ws.errors().at(-1).content, "Slow down");
});

test("messages are accepted again once the window has passed", async () => {
  const { connect, saved, advance } = setup();
  const ws = connect();
  for (let i = 0; i < 10; i++) await ws.say(`m${i}`);
  await ws.say("blocked");
  assert.equal(saved.length, 10);

  advance(10_001);
  await ws.say("after the window");
  assert.equal(saved.length, 11);
});

test("one user's flood does not block another user", async () => {
  const { connect, saved } = setup();
  const alice = connect("alice");
  const bob = connect("bob");
  for (let i = 0; i < 11; i++) await alice.say(`a${i}`);
  await bob.say("hello");

  assert.equal(saved.filter((s) => s.data.userId === "bob").length, 1);
});

// ─── No payload logging ──────────────────────────────────────────────────────

test("broadcasts are not written to the server log", async () => {
  const { connect, logged } = setup();
  const ws = connect();
  await ws.say("a private-ish message");

  assert.ok(
    !logged.some((line) => line.includes("a private-ish message")),
    "message bodies must not be logged",
  );
});

// ─── Handshake settings in server.js ─────────────────────────────────────────

const serverSource = fs.readFileSync(path.join(__dirname, "../server.js"), "utf8");

test("server.js caps websocket frames well below the 100 MiB default", () => {
  const match = serverSource.match(/maxPayload:\s*([^,\n]+)/);
  assert.ok(match, "maxPayload must be set on the WebSocketServer");
  const bytes = Function(`"use strict"; return (${match[1].replace(/\/\/.*$/, "")});`)();
  assert.ok(bytes > 0 && bytes <= 64 * 1024, `maxPayload is ${bytes}`);
});

test("server.js pins the JWT algorithm on the websocket handshake", () => {
  assert.match(serverSource, /jwt\.verify\([^)]*algorithms:\s*\["HS256"\]/s);
});

test("server.js no longer accepts the token from the URL query string", () => {
  assert.doesNotMatch(serverSource, /searchParams\.get\(\s*["']token["']\s*\)/);
  assert.match(serverSource, /sec-websocket-protocol/);
});
