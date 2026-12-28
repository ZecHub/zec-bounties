const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadModule } = require("./helpers/vmLoad");

// Loads utils/bountyHelpers.js with the database and the websocket layer
// replaced; every realtime call is recorded.
function setup({ admins = [], members = [], team = { isPrivate: false }, failAdminLookup = false } = {}) {
  const sent = [];
  const prisma = {
    user: {
      findMany: async () => {
        if (failAdminLookup) throw new Error("db down");
        return admins.map((id) => ({ id }));
      },
    },
    team: { findUnique: async () => team },
    teamMember: { findMany: async () => members.map((userId) => ({ userId })) },
  };
  const helpers = loadModule("utils/bountyHelpers.js", {
    "../prisma/client": prisma,
    "./cache": { delCache: async () => {}, bumpVersion: async () => {} },
    "./sendMail": async () => {},
    "./notifyUser": async () => {},
    "../middleware/websocket": {
      sendRealtimeUpdate: (...args) => sent.push(args),
      sendToUser() {},
    },
  });
  return { helpers, sent };
}

// ─── notifyAdmins (payment_authorized, bounties_exported) ────────────────────

test("notifyAdmins sends only to admin ids and keeps the sender excluded", async () => {
  const { helpers, sent } = setup({ admins: ["a1", "a2"] });
  await helpers.notifyAdmins("payment_authorized", { txid: "t" }, "sender");

  assert.equal(sent.length, 1);
  const [type, payload, exclude, recipients] = sent[0];
  assert.equal(type, "payment_authorized");
  assert.deepEqual(payload, { txid: "t" });
  assert.equal(exclude, "sender");
  assert.deepEqual([...recipients], ["a1", "a2"]);
});

test("notifyAdmins never falls back to a broadcast to everyone", async () => {
  const { helpers, sent } = setup({ admins: [] });
  await helpers.notifyAdmins("bounties_exported", {}, "sender");

  // With no admins the recipient list is an empty array, not null.
  assert.equal(sent.length, 1);
  assert.ok(Array.isArray(sent[0][3]), "recipients must be an array");
  assert.equal(sent[0][3].length, 0);
});

test("a failed admin lookup is swallowed and nothing is broadcast", async () => {
  const { helpers, sent } = setup({ failAdminLookup: true });
  await assert.doesNotReject(helpers.notifyAdmins("payment_authorized", {}, "sender"));
  assert.equal(sent.length, 0);
});

// ─── broadcastTeamEvent (team export and privacy events) ─────────────────────

test("membersOnly team events reach members and admins, nobody else", async () => {
  const { helpers, sent } = setup({
    admins: ["admin1"],
    members: ["m1", "m2"],
    team: { isPrivate: false },
  });
  await helpers.broadcastTeamEvent("bounties_exported", { ids: [1] }, "t1", "m1", {
    membersOnly: true,
  });

  assert.equal(sent.length, 1);
  const recipients = [...sent[0][3]];
  assert.deepEqual(recipients.sort(), ["admin1", "m1", "m2"]);
  assert.ok(!recipients.includes("outsider"));
});

// ─── Regression guard: sensitive events must always carry a recipient list ───

test("no route sends a sensitive event with sendRealtimeUpdate and no recipients", () => {
  const sensitive = ["payment_authorized", "bounties_exported", "team_bounties_privacy_changed"];
  const offenders = [];
  for (const dir of ["routes", "utils"]) {
    for (const file of fs.readdirSync(path.join(__dirname, "..", dir))) {
      if (!file.endsWith(".js")) continue;
      const source = fs.readFileSync(path.join(__dirname, "..", dir, file), "utf8");
      for (const event of sensitive) {
        const direct = new RegExp(`sendRealtimeUpdate\\(\\s*["']${event}["']`);
        if (direct.test(source)) offenders.push(`${dir}/${file}: ${event}`);
      }
    }
  }
  assert.deepEqual(offenders, [], "use notifyAdmins or broadcastTeamEvent for these events");
});
