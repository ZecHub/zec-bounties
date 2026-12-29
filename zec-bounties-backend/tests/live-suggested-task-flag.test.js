// Live bounty broadcasts must agree with isSuggestedTask() on REST reads.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadModule } = require("./helpers/vmLoad");
const privacy = require("../utils/privacy");

const anything = new Proxy(function () {}, {
  get: (_, key) => (key === "then" ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});
const withDefaults = (stubs) =>
  new Proxy(stubs, { get: (t, key) => (key in t ? t[key] : anything) });

function setupBroadcast({ users = {}, admins = [] } = {}) {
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
        isPrivate: false,
        createdBy: "team1",
        teamId: null,
        assignees: [],
      }),
    },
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
  return { helpers, connect };
}

function pickSelect(row, select) {
  if (!row || !select) return row;
  return Object.fromEntries(
    Object.entries(select)
      .filter(([, on]) => on)
      .map(([key]) => [key, row[key]]),
  );
}

function setupRoutes({ bountyRow, creatorRow }) {
  const broadcasts = [];
  const fullCreator = {
    id: creatorRow.id,
    name: creatorRow.name ?? "Creator",
    nickname: creatorRow.nickname ?? null,
    avatar: creatorRow.avatar ?? null,
    role: creatorRow.role,
    email: "creator@example.com",
  };
  const current = { ...bountyRow };

  const applyInclude = (row, include) => {
    const out = { ...row };
    if (include?.createdByUser?.select) {
      out.createdByUser = pickSelect(fullCreator, include.createdByUser.select);
    }
    if (include?.assigneeUser?.select) {
      out.assigneeUser = row.assignee
        ? pickSelect(fullCreator, include.assigneeUser.select)
        : null;
    }
    if (include?.assignees) {
      out.assignees = [];
    }
    if (include?.team) {
      out.team = row.teamId ? { id: row.teamId, name: "Team", logo: null } : null;
    }
    return out;
  };

  const db = withDefaults({
    user: { findMany: async () => [] },
    teamMember: { findUnique: async () => ({ role: "OWNER" }) },
    bountyAssignee: { deleteMany: async () => ({ count: 1 }) },
    bounty: {
      findUnique: async ({ select, include } = {}) => {
        if (select) return pickSelect(current, select);
        return applyInclude(current, include);
      },
      update: async ({ data, include }) => {
        Object.assign(current, data);
        return applyInclude(current, include);
      },
      updateMany: async ({ data }) => {
        Object.assign(current, data);
        return { count: 1 };
      },
    },
  });
  db.$transaction = async (fn) => fn(db);

  const routes = {};
  const dependencies = {
    express: {
      Router: () =>
        new Proxy(
          {},
          {
            get: (_, method) => (url, ...handlers) => {
              routes[`${method} ${url}`] = handlers.at(-1);
            },
          },
        ),
    },
    "../prisma/client": db,
    "../helpers/email": require("../helpers/email"),
    "../utils/userSelects": require("../utils/userSelects"),
    "../utils/privacy": privacy,
    "../utils/bountySuggestionReview": require("../utils/bountySuggestionReview"),
    "../utils/bountyHelpers": withDefaults({
      canAdministerBounty: async () => true,
      invalidateBounty: async () => {},
      getBroadcastRecipients: async () => null,
      broadcastBountyEvent: async (type, payload) => {
        broadcasts.push({
          type,
          raw: payload,
          publicView: privacy.publicBountyView(payload, new Map()),
        });
      },
    }),
    "../utils/bountyActivity": withDefaults({ logActivity: async () => {} }),
  };

  const filename = path.join(__dirname, "../routes/bounties.js");
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module: { exports: {} },
      require: (name) =>
        Object.hasOwn(dependencies, name) ? dependencies[name] : anything,
      console: { log() {}, error() {} },
      process: { env: {} },
    },
    { filename },
  );

  return {
    broadcasts,
    async call(route, { user, params = { id: current.id }, body = {} }) {
      const res = {
        statusCode: 200,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.body = payload;
          return this;
        },
      };
      await routes[route]({ user, params, body, query: {} }, res);
      return res;
    },
  };
}

test("publicBountyView flags a TEAM account's personal suggestion as suggested and keeps team bounties false", () => {
  const vis = new Map([["team1", { showDisplayName: false, showAvatar: false }]]);
  const make = (overrides) =>
    privacy.publicBountyView(
      {
        id: "b1",
        createdBy: "team1",
        teamId: null,
        assignee: "team1",
        createdByUser: {
          id: "team1",
          name: "Team One",
          nickname: "t1",
          avatar: "t1.png",
          role: "TEAM",
        },
        ...overrides,
      },
      vis,
    );

  const personal = make({});
  assert.equal(personal.isSuggestedTask, true);
  assert.equal("role" in personal.createdByUser, false);
  assert.equal(personal.createdByUser.name, "Anonymous contributor");

  const teamBounty = make({ teamId: "t-1", assignee: null });
  assert.equal(teamBounty.isSuggestedTask, false);

  const removedTeamBounty = make({ teamId: null, assignee: null });
  assert.equal(removedTeamBounty.isSuggestedTask, false);

  const reassigned = make({ teamId: null, assignee: "other" });
  assert.equal(reassigned.isSuggestedTask, false);

  const hunterBounty = make({
    createdBy: "h1",
    assignee: null,
    createdByUser: { id: "h1", name: "Hunter", role: "HUNTER" },
  });
  assert.equal(hunterBounty.isSuggestedTask, true);

  const adminBounty = make({
    createdBy: "a1",
    assignee: "a1",
    createdByUser: { id: "a1", name: "Admin", role: "ADMIN" },
  });
  assert.equal(adminBounty.isSuggestedTask, false);
});

test("live bounty_status_changed broadcast preserves isSuggestedTask=true for a TEAM account's personal suggestion", async () => {
  const { helpers, connect } = setupBroadcast({
    users: { team1: { showDisplayName: false } },
    admins: ["admin"],
  });
  const viewer = connect("viewer");
  const admin = connect("admin");

  await helpers.broadcastBountyEvent(
    "bounty_status_changed",
    {
      id: "b1",
      title: "Team personal suggestion",
      status: "IN_PROGRESS",
      isApproved: true,
      createdBy: "team1",
      teamId: null,
      assignee: "team1",
      createdByUser: {
        id: "team1",
        name: "Team One",
        nickname: "t1",
        avatar: "t1.png",
        role: "TEAM",
      },
    },
    "b1",
    null,
  );

  const seen = viewer.at(-1).payload;
  assert.equal(seen.isSuggestedTask, true);
  assert.equal("role" in seen.createdByUser, false);
  assert.equal(seen.createdByUser.name, "Anonymous contributor");
  assert.equal(admin.at(-1).payload.createdByUser.name, "Team One");
});

test("PATCH /:id/suggestion-review selects createdByUser.role so live broadcasts keep isSuggestedTask=true", async () => {
  const app = setupRoutes({
    bountyRow: {
      id: "b1",
      title: "Hunter team suggestion",
      status: "TO_DO",
      isApproved: false,
      createdBy: "h1",
      assignee: "h1",
      teamId: "team-1",
      suggestionReviewStatus: "PENDING",
      suggestionReviewReason: null,
    },
    creatorRow: { id: "h1", name: "Hunter", role: "HUNTER" },
  });

  const res = await app.call("patch /:id/suggestion-review", {
    user: { id: "admin", role: "ADMIN" },
    body: { action: "approve", reason: "Looks good" },
  });

  assert.equal(res.statusCode, 200);
  assert.equal(app.broadcasts.length, 1);
  assert.equal(app.broadcasts[0].type, "bounty_updated");
  assert.equal(app.broadcasts[0].publicView.isSuggestedTask, true);
  assert.equal("role" in app.broadcasts[0].publicView.createdByUser, false);
});

test("PATCH /:id/approve updates isSuggestedTask on bounty_approved broadcasts", async () => {
  const teamApp = setupRoutes({
    bountyRow: {
      id: "b1",
      title: "Team personal suggestion",
      status: "TO_DO",
      isApproved: false,
      isPrivate: true,
      createdBy: "team1",
      assignee: "team1",
      teamId: null,
    },
    creatorRow: { id: "team1", name: "Team One", role: "TEAM" },
  });

  const teamRes = await teamApp.call("patch /:id/approve", {
    user: { id: "admin", role: "ADMIN" },
  });

  assert.equal(teamRes.statusCode, 200);
  assert.equal(teamRes.body.assignee, null);
  assert.equal(teamRes.body.isSuggestedTask, false);
  assert.equal(teamApp.broadcasts[0].type, "bounty_approved");
  assert.equal(teamApp.broadcasts[0].raw.isSuggestedTask, false);
  assert.equal(teamApp.broadcasts[0].publicView.isSuggestedTask, false);
  assert.equal("role" in teamApp.broadcasts[0].publicView.createdByUser, false);

  const hunterApp = setupRoutes({
    bountyRow: {
      id: "b2",
      title: "Hunter personal suggestion",
      status: "TO_DO",
      isApproved: false,
      isPrivate: true,
      createdBy: "h1",
      assignee: "h1",
      teamId: null,
    },
    creatorRow: { id: "h1", name: "Hunter", role: "HUNTER" },
  });

  const hunterRes = await hunterApp.call("patch /:id/approve", {
    user: { id: "admin", role: "ADMIN" },
  });

  assert.equal(hunterRes.statusCode, 200);
  assert.equal(hunterRes.body.assignee, null);
  assert.equal(hunterRes.body.isSuggestedTask, true);
  assert.equal(hunterApp.broadcasts[0].raw.isSuggestedTask, true);
  assert.equal(hunterApp.broadcasts[0].publicView.isSuggestedTask, true);
});
