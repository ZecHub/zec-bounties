// Guards against private user data reaching other people, over REST or the
// websocket. If the first test fails, you added a column to User: put it in
// PRIVATE_USER_FIELDS (utils/privacy.js) unless everyone may see it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadModule } = require("./helpers/vmLoad");
const privacy = require("../utils/privacy");
const {
  withoutOtherUsersEmails,
} = require("../middleware/hideOtherUsersEmails");
const { PRIVATE_USER_FIELDS, UNSTRIPPED_USER_FIELDS } = privacy;

const schema = fs.readFileSync(
  path.join(__dirname, "../prisma/schema.prisma"),
  "utf8",
);
const modelNames = new Set(
  [...schema.matchAll(/^model (\w+)/gm)].map(([, name]) => name),
);
const userModel = schema.match(/^model User \{([\s\S]*?)^\}/m)[1];
// Everything but relations, which point at another model.
const userColumns = [...userModel.matchAll(/^\s+(\w+)\s+(\w+)/gm)]
  .filter(([, , type]) => !modelNames.has(type))
  .map(([, field]) => field);

test("every User column is marked private or not", () => {
  const columns = userColumns;
  assert.ok(columns.length > 15, "the schema parser found too few columns");
  const unsorted = columns.filter(
    (c) => !PRIVATE_USER_FIELDS.has(c) && !UNSTRIPPED_USER_FIELDS.has(c),
  );
  assert.deepEqual(unsorted, [], "add these to a list in utils/privacy.js");
  for (const field of PRIVATE_USER_FIELDS) {
    assert.ok(columns.includes(field), `${field} is no longer a User column`);
    assert.ok(!UNSTRIPPED_USER_FIELDS.has(field), `${field} is in both lists`);
  }
});

const fullUser = (id, extra = {}) => ({
  ...Object.fromEntries(userColumns.map((c) => [c, `secret-${c}`])),
  id,
  name: `Name ${id}`,
  nickname: `nick-${id}`,
  avatar: `${id}.png`,
  role: "HUNTER",
  ...extra,
});

test("a full User row loses every private column on both paths", () => {
  const body = { id: "app", applicantUser: fullUser("u1") };
  const live = privacy.redactBroadcastPayload(body).applicantUser;
  const rest = withoutOtherUsersEmails(body, "someone").applicantUser;
  for (const field of PRIVATE_USER_FIELDS) {
    assert.ok(!(field in live), `websocket leaked ${field}`);
    // Team leaders need this one for the export of completed bounties.
    if (field !== "ofacVerified") {
      assert.ok(!(field in rest), `REST leaked ${field}`);
    }
  }
  const own = withoutOtherUsersEmails(body, "u1").applicantUser;
  assert.equal(own.discordUsername, "secret-discordUsername");
});

// ─── Visibility settings on live events ─────────────────────────────────────

// Real websocket + bountyHelpers modules with a stand-in database.
function setup({ users = {}, admins = [], members = [], isPrivate = false } = {}) {
  const prisma = {
    user: {
      findMany: async ({ where }) => {
        const wanted = where.OR?.[1].id.in ?? [];
        return [
          ...admins.map((id) => ({ id, role: "ADMIN" })),
          ...wanted
            .filter((id) => !admins.includes(id))
            .map((id) => ({
              id,
              role: "HUNTER",
              profileVisibility: users[id] ?? {},
            })),
        ];
      },
    },
    bounty: {
      findUnique: async () => ({
        isPrivate,
        createdBy: "creator",
        teamId: null,
        assignees: [],
      }),
    },
    team: { findUnique: async () => ({ isPrivate }) },
    teamMember: { findMany: async () => members.map((userId) => ({ userId })) },
    teamFavorite: { findMany: async () => [] },
  };
  const websocket = loadModule("middleware/websocket.js", {
    "../utils/privacy": privacy,
  });
  const helpers = loadModule("utils/bountyHelpers.js", {
    "../prisma/client": prisma,
    "../middleware/websocket": websocket,
    "./privacy": privacy,
  });
  const connect = (id) => {
    const received = [];
    websocket.handleWebSocket(
      {
        readyState: 1,
        send: (m) => received.push(JSON.parse(m)),
        on() {},
        close() {},
      },
      prisma,
      { id, name: `Name ${id}` },
    );
    return received;
  };
  return { helpers, connect, websocket };
}

const bounty = () => ({
  id: "b1",
  title: "Bounty",
  dateCreated: new Date("2026-12-28T00:00:00Z"),
  suggestionReviewStatus: "PENDING",
  suggestionReviewReason: "internal note",
  team: { id: "t1", name: "Team", logo: null },
  createdByUser: fullUser("hidden"),
  assigneeUser: fullUser("open"),
  assignees: [{ userId: "hidden", user: fullUser("hidden") }],
});

test("live bounty events hide the names and avatars people chose to hide", async () => {
  const { helpers, connect } = setup({
    users: { hidden: { showDisplayName: false, showAvatar: false } },
    admins: ["admin"],
  });
  const viewer = connect("viewer");
  const admin = connect("admin");
  await helpers.broadcastBountyEvent("bounty_updated", bounty(), "b1", null);

  const seen = viewer.at(-1).payload;
  const anonymous = {
    id: "hidden",
    name: "Anonymous contributor",
    nickname: null,
    avatar: null,
  };
  assert.deepEqual(seen.createdByUser, anonymous);
  assert.deepEqual(seen.assignees[0].user, anonymous);
  assert.equal(seen.assigneeUser.name, "Name open");
  assert.equal(seen.isSuggestedTask, true);
  assert.equal(seen.team.name, "Team");
  assert.equal(seen.dateCreated, "2026-12-28T00:00:00.000Z");
  assert.ok(!("suggestionReviewReason" in seen));

  const full = admin.at(-1).payload;
  assert.equal(full.createdByUser.name, "Name hidden");
  assert.equal(full.suggestionReviewReason, "internal note");
  assert.ok(!("email" in full.createdByUser));
});

test("events with their own recipient list are left as they are", async () => {
  const { helpers, connect } = setup({
    users: { hidden: { showDisplayName: false } },
  });
  const creator = connect("creator");
  const outsider = connect("outsider");
  const before = outsider.length;
  await helpers.broadcastBountyEvent(
    "application_created",
    { id: "a1", applicantUser: fullUser("hidden") },
    "b1",
    null,
    ["creator"],
  );
  assert.equal(creator.at(-1).payload.applicantUser.name, "Name hidden");
  assert.ok(!("discordUsername" in creator.at(-1).payload.applicantUser));
  assert.equal(outsider.length, before);
});

test("a team record reaches only its members and admins in full", async () => {
  const { helpers, connect } = setup({ members: ["member"], admins: ["admin"] });
  const [member, admin, outsider] = ["member", "admin", "outsider"].map(connect);
  const team = {
    id: "t1",
    name: "Team",
    logo: "l.png",
    isVerified: false,
    payoutBy: "TEAM",
    members: [{ userId: "member", role: "OWNER" }],
    wallet: { accountName: "main" },
  };
  await helpers.broadcastTeamEvent("team_updated", team, "t1", null);
  assert.equal(member.at(-1).payload.wallet.accountName, "main");
  assert.equal(admin.at(-1).payload.members.length, 1);
  assert.deepEqual(outsider.at(-1).payload, {
    id: "t1",
    name: "Team",
    logo: "l.png",
    isVerified: false,
    members: [],
    wallet: null,
  });
});

test("connecting and account changes do not announce who someone is", () => {
  const { connect, websocket } = setup();
  const viewer = connect("viewer");
  const before = viewer.length;
  connect("hidden");
  assert.equal(viewer.length, before, "no presence message");
  websocket.sendUserUpdated("hidden", fullUser("hidden"));
  assert.deepEqual(viewer.at(-1).payload, { id: "hidden" });
});

test("activity events carry no private user data and go only to managers", async () => {
  const sent = [];
  const { publishActivity } = loadModule("utils/bountyActivity.js", {
    "../prisma/client": {
      bounty: {
        findUnique: async () => ({ createdBy: "creator", teamId: "team-1" }),
      },
    },
    "../middleware/websocket": {
      sendToUser: (...args) => sent.push(args),
    },
    "./userSelects": require("../utils/userSelects"),
    "./privacy": privacy,
    "./bountyHelpers": {
      bountyManagerIds: async (b) => [b.createdBy, "leader"],
    },
  });
  // Even if a route selects the whole user row again
  await publishActivity({
    id: "row",
    bountyId: "b1",
    type: "WORK_SUBMITTED",
    meta: { submittedFor: "u2" },
    actor: fullUser("u1"),
  });
  assert.deepEqual(sent.map(([to]) => to), ["creator", "leader"]);
  for (const [, type, row] of sent) {
    assert.equal(type, "bounty_activity");
    assert.equal(row.actor.name, "Name u1");
    assert.equal(row.meta.submittedFor, "u2");
    for (const field of PRIVATE_USER_FIELDS) {
      assert.ok(!(field in row.actor), `activity event leaked ${field}`);
    }
  }
});
