// Who is emailed when a task is suggested, approved or changes status.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const anything = new Proxy(function () {}, {
  get: (_, key) => (key === "then" ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});
const withDefaults = (stubs) =>
  new Proxy(stubs, { get: (t, key) => (key in t ? t[key] : anything) });

const people = [
  { id: "admin", role: "ADMIN" },
  { id: "admin2", role: "ADMIN" },
  { id: "quietAdmin", role: "ADMIN", emailNotifications: false },
  { id: "hunter", role: "HUNTER" },
  { id: "rival", role: "HUNTER" },
  { id: "bystander", role: "HUNTER" },
  { id: "quiet", role: "HUNTER", emailNotifications: false },
].map((u) => ({
  emailNotifications: true,
  email: `${u.id}@example.com`,
  name: u.id,
  ...u,
}));

function setup(row = {}, tables = {}) {
  const mails = [];
  const discord = [];
  const bounty = {
    id: "b1",
    title: "Fix <b>docs</b>",
    description: "Long enough description of the task",
    bountyAmount: 0.1,
    status: "TO_DO",
    isApproved: false,
    createdBy: "hunter",
    assignee: "hunter",
    teamId: null,
    timeToComplete: "2099-01-01T00:00:00.000Z",
    dateCreated: "2026-12-28T00:00:00.000Z",
    assignees: [{ userId: "hunter", user: people[3] }],
    createdByUser: people[3],
    ...row,
  };
  const db = withDefaults({
    $queryRaw: async () => [],
    user: {
      findMany: async ({ where }) =>
        people.filter(
          (u) =>
            (where.emailNotifications === undefined ||
              u.emailNotifications === where.emailNotifications) &&
            (typeof where.role !== "string" || u.role === where.role) &&
            (!where.id || (where.id.in ?? [where.id]).includes(u.id)),
        ),
    },
    bounty: {
      findUnique: async () => ({ ...bounty }),
      findUniqueOrThrow: async () => ({ ...bounty }),
      update: async ({ data }) => Object.assign(bounty, defined(data)),
      updateMany: async ({ data }) => {
        Object.assign(bounty, defined(data));
        return { count: 1 };
      },
    },
  });
  Object.assign(db, tables);
  db.$transaction = async (fn) => fn(db);
  // Prisma relation writes are not columns
  const defined = ({ assignees, ...data }) => data;
  const valid = () => ({ valid: true });
  const routes = {};
  const dependencies = {
    express: {
      Router: () =>
        new Proxy({}, {
          get: (_, method) => (url, ...handlers) => {
            routes[`${method} ${url}`] = handlers.at(-1);
          },
        }),
    },
    "../prisma/client": db,
    "../helpers/email": require("../helpers/email"),
    "../helpers/validateBounty": {
      validateBountyCreate: valid,
      validateBountyUpdate: valid,
      validateCategory: async () => ({ valid: true }),
    },
    "../utils/suggestionSettings": {
      getSuggestionSettings: async () => ({ mode: "open", threshold: 0 }),
    },
    "../utils/bountySuggestionReview": require("../utils/bountySuggestionReview"),
    "../utils/userSelects": require("../utils/userSelects"),
    "../utils/discord/discordAssignWebhook": withDefaults({
      notifyBountyAssignees: async (_, id) => discord.push(id),
    }),
    "../utils/bountyHelpers": withDefaults({
      requireOnboarded: () => true,
      validateBountyChain: () => null,
      canAdministerBounty: async () => true,
      getBroadcastRecipients: async () => null,
      createBountyWithQuota: async (_, { data }) => ({
        ...bounty,
        ...data,
        id: "b1",
      }),
      sendMailIfEnabled: async (mail) => mails.push(mail),
    }),
    "../utils/bountyActivity": withDefaults({ logActivity: async () => {} }),
  };
  const filename = path.join(__dirname, "../routes/bounties.js");
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module,
      require: (name) => dependencies[name] ?? anything,
      console: { log() {}, error() {} },
      setTimeout: () => {}, // only retries a cache clear
      process: { env: { FRONTEND_URL: "https://site.test" } },
    },
    { filename },
  );
  return {
    db,
    bounty,
    mails,
    discord,
    to: () => mails.map((m) => m.to.split("@")[0]).sort(),
    async call(route, userId, body) {
      const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
      await routes[route](
        {
          user: people.find((u) => u.id === userId),
          params: { id: "b1", submissionId: "s1", applicationId: "a1" },
          query: {},
          body,
        },
        res,
      );
      await new Promise((resolve) => setTimeout(resolve, 5));
      assert.ok(res.code < 400, JSON.stringify(res.body));
      return res;
    },
  };
}

test("a suggested task is emailed to admins only", async () => {
  const app = setup();
  await app.call("post /", "hunter", {
    title: "New <i>idea</i>",
    description: "A description",
    bountyAmount: 0.1,
    timeToComplete: "2099-01-01",
  });
  assert.deepEqual(app.to(), ["admin", "admin2"]);
  assert.match(app.mails[0].subject, /^New task suggestion/);
  assert.ok(!app.mails[0].html.includes("<i>"), "the text is escaped");
  assert.ok(app.mails[0].html.includes("https://site.test/bounty/b1"));
});

test("approving a suggestion emails and Discord-notifies only its hunter", async () => {
  const app = setup();
  // What the approve button sends: no notifyUsers
  await app.call("put /:id", "admin", { isApproved: true });
  assert.deepEqual(app.to(), ["hunter"]);
  assert.match(app.mails[0].subject, /^Your task was approved/);
  assert.deepEqual(app.discord, ["b1"]);
});

test("approving again sends nothing", async () => {
  const app = setup({ status: "IN_PROGRESS", isApproved: true });
  await app.call("put /:id", "admin", { isApproved: true });
  assert.deepEqual(app.to(), []);
  assert.deepEqual(app.discord, []);
});

test("a declined suggestion is not emailed, whichever way it is declined", async () => {
  const byAdmin = setup();
  await byAdmin.call("put /:id", "admin", { isApproved: false });
  assert.deepEqual(byAdmin.to(), []);

  const byStatus = setup();
  await byStatus.call("patch /:id/status", "admin", { status: "CANCELLED" });
  assert.deepEqual(byStatus.to(), []);

  const byTeam = setup({ teamId: "t1", suggestionReviewStatus: "PENDING" });
  await byTeam.call("patch /:id/suggestion-review", "admin", {
    action: "decline",
    reason: "Not now",
  });
  assert.deepEqual(byTeam.to(), []);
});

test("a team review emails the hunter with the reason", async () => {
  const app = setup({ teamId: "t1", suggestionReviewStatus: "PENDING" });
  await app.call("patch /:id/suggestion-review", "admin", {
    action: "approve",
    reason: "Fits the roadmap",
  });
  assert.deepEqual(app.to(), ["hunter"]);
  assert.match(app.mails[0].text, /Fits the roadmap/);
});

test("a status change emails the assignees, but not whoever made it", async () => {
  const app = setup({
    status: "IN_PROGRESS",
    isApproved: true,
    assignees: ["hunter", "admin"].map((userId) => ({ userId })),
  });
  await app.call("patch /:id/status", "admin", { status: "IN_REVIEW" });
  assert.deepEqual(app.to(), ["hunter"]);
  assert.match(app.mails[0].text, /from In progress to In review/);
});

test("a finished bounty is emailed to its winner only", async () => {
  const app = setup({
    status: "IN_REVIEW",
    isApproved: true,
    assignees: ["hunter", "rival"].map((userId) => ({ userId })),
  });
  await app.call("patch /:id/status", "admin", {
    status: "DONE",
    winnerId: "rival",
  });
  assert.deepEqual(app.to(), ["rival"]);
});

test("the edit form's checkbox still decides about ordinary edits", async () => {
  for (const notifyUsers of [false, true]) {
    const app = setup({ status: "IN_PROGRESS", isApproved: true });
    await app.call("put /:id", "admin", { title: "A new title", notifyUsers });
    assert.deepEqual(app.to(), notifyUsers ? ["hunter"] : []);
  }
});

const quiet = people.find((u) => u.id === "quiet");
const hunter = people.find((u) => u.id === "hunter");
const pair = [hunter, quiet].map((user) => ({ userId: user.id, user }));

test("someone with email notifications off is never emailed", async (t) => {
  const running = { status: "IN_PROGRESS", isApproved: true, assignees: pair };

  await t.test("status change", async () => {
    const app = setup(running);
    await app.call("patch /:id/status", "admin", { status: "IN_REVIEW" });
    assert.deepEqual(app.to(), ["hunter"]);
  });

  await t.test("edit with the checkbox ticked", async () => {
    const app = setup(running);
    await app.call("put /:id", "admin", { title: "New", notifyUsers: true });
    assert.deepEqual(app.to(), ["hunter"]);
  });

  await t.test("approved suggestion", async () => {
    const app = setup({
      createdBy: "quiet",
      assignee: "quiet",
      assignees: [pair[1]],
    });
    await app.call("put /:id", "admin", { isApproved: true });
    assert.deepEqual(app.to(), []);
  });

  for (const user of [hunter, quiet]) {
    await t.test(`submission review: ${user.id}`, async () => {
      const submission = { id: "s1", submittedBy: user.id };
      const app = setup(running, {
        workSubmission: {
          findUnique: async () => ({
            ...submission,
            bounty: { ...running, id: "b1", assignee: user.id },
          }),
          findFirst: async () => null,
          update: async ({ data }) => ({ ...submission, ...data }),
        },
      });
      await app.call("patch /submissions/:submissionId/review", "admin", {
        status: "approved",
      });
      assert.deepEqual(app.to(), user === quiet ? [] : ["hunter"]);
    });
  }

  for (const user of [hunter, quiet]) {
    await t.test(`accepted application: ${user.id}`, async () => {
      const application = {
        id: "a1",
        bountyId: "b1",
        applicantId: user.id,
        status: "pending",
        applicantUser: user,
      };
      const app = setup({ assignee: null, assignees: [], isApproved: true });
      app.db.bountyApplication = {
        findUnique: async () => ({ ...application, bounty: app.bounty }),
        update: async ({ data }) => ({ ...application, ...data }),
        updateMany: async () => ({ count: 1 }),
        findMany: async () => [],
      };
      app.db.teamMember = { findUnique: async () => null };
      app.db.bountyAssignee = {
        findUnique: async () => null,
        upsert: async () => {},
        create: async () => {},
        count: async () => 0,
      };
      await app.call("put /applications/:applicationId", "admin", {
        status: "accepted",
      });
      assert.deepEqual(app.to(), user === quiet ? [] : ["hunter"]);
    });
  }

  for (const removing of [false, true]) {
    await t.test(removing ? "removed assignee" : "added assignee", async () => {
      let rows = removing ? pair : [];
      const app = setup(running, {
        bountyAssignee: {
          findMany: async () => rows,
          deleteMany: async () => {
            rows = [];
          },
          createMany: async () => {
            rows = pair;
          },
        },
      });
      await app.call("post /:id/assignees", "admin", {
        userIds: removing ? [] : ["hunter", "quiet"],
        notifyUsers: true,
      });
      assert.deepEqual(app.to(), ["hunter"]);
    });
  }
});
