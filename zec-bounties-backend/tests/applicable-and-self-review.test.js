const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { bountyUserSelects } = require("../utils/userSelects");
const { redactPublicUser } = require("../utils/privacy");

const anything = new Proxy(function () {}, {
  get: (_, key) => (key === "then" ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});

function loadBountyRoutes(db) {
  const routes = {};
  const router = new Proxy(
    {},
    {
      get: (_, method) => (url, ...handlers) => {
        routes[`${method} ${url}`] = handlers;
      },
    },
  );
  const dependencies = {
    express: { Router: () => router },
    "../prisma/client": db,
    "../utils/userSelects": {
      ...require("../utils/userSelects"),
      bountyUserSelects,
    },
    "../utils/privacy": { redactPublicUser },
  };
  const filename = path.join(__dirname, "../routes/bounties.js");
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module,
      exports: module.exports,
      require: (name) =>
        Object.hasOwn(dependencies, name) ? dependencies[name] : anything,
      console: { log() {}, error() {} },
      process: { env: {} },
      setTimeout: () => {},
    },
    { filename },
  );

  return async (route, req) => {
    const res = {
      statusCode: 200,
      headersSent: false,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        this.headersSent = true;
        return this;
      },
    };
    await routes[route].at(-1)(req, res);
    return res;
  };
}

test("GET /applicable uses prisma.teamFavorite, shared list include, and redacts private profiles", async () => {
  const queries = [];
  const db = {
    teamMember: {
      findMany: async () => [{ teamId: "my-team" }],
    },
    teamFavorite: {
      findMany: async () => [{ teamId: "fav-team" }],
    },
    bounty: {
      findMany: async (args) => {
        queries.push(args);
        return [
          {
            id: "b-1",
            title: "Open bounty",
            assigneeUser: {
              id: "u-2",
              name: "Private Hunter",
              email: "secret@example.com",
              profileVisibility: "PRIVATE",
            },
            createdByUser: {
              id: "u-3",
              name: "Client",
              email: "client@example.com",
              profileVisibility: "PUBLIC",
            },
            assignees: [
              {
                userId: "u-2",
                user: {
                  id: "u-2",
                  name: "Private Hunter",
                  email: "secret@example.com",
                  profileVisibility: "PRIVATE",
                },
              },
            ],
            team: { id: "fav-team", name: "Fav Team", logo: null },
          },
        ];
      },
      count: async () => 1,
    },
  };

  const call = loadBountyRoutes(db);
  const res = await call("get /applicable", {
    user: { id: "hunter-1", role: "HUNTER" },
    query: { page: "1", limit: "10" },
  });

  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.total, 1);
  assert.equal(res.body.page, 1);
  assert.equal(res.body.limit, 10);
  assert.equal(res.body.data.length, 1);
  assert.ok(queries[0].include.team);
  assert.ok(queries[0].include.assignees);
  assert.equal(res.body.data[0].assigneeUser.email, undefined);
  assert.equal(res.body.data[0].assignees[0].user.email, undefined);
  assert.deepEqual(res.body.data[0].team, {
    id: "fav-team",
    name: "Fav Team",
    logo: null,
  });
});

test("PATCH /submissions/:submissionId/review blocks non-admin self-review and allows admins", async () => {
  let updated = false;
  const makeDb = () => ({
    teamMember: {
      findUnique: async () => ({
        teamId: "team-1",
        userId: "owner-1",
        role: "OWNER",
      }),
    },
    workSubmission: {
      findUnique: async () => ({
        id: "sub-1",
        submittedBy: "owner-1",
        bounty: {
          id: "b-1",
          createdBy: "owner-1",
          teamId: "team-1",
          status: "IN_PROGRESS",
          assignee: "owner-1",
        },
        submitterUser: { id: "owner-1", name: "Owner" },
      }),
      update: async () => {
        updated = true;
        return {
          id: "sub-1",
          submittedBy: "owner-1",
          status: "approved",
          submitterUser: { id: "owner-1" },
          reviewerUser: { id: "owner-1" },
        };
      },
    },
    bounty: {
      update: async () => ({ id: "b-1", status: "DONE", assignees: [] }),
    },
    $transaction: async (fn) => fn(db),
  });

  let db = makeDb();
  let call = loadBountyRoutes(db);
  const blocked = await call("patch /submissions/:submissionId/review", {
    user: { id: "owner-1", role: "CLIENT" },
    params: { submissionId: "sub-1" },
    body: { status: "approved" },
  });
  assert.equal(blocked.statusCode, 403);
  assert.match(blocked.body.error, /review your own submission/i);
  assert.equal(updated, false);

  db = makeDb();
  call = loadBountyRoutes(db);
  const allowedAdmin = await call("patch /submissions/:submissionId/review", {
    user: { id: "owner-1", role: "ADMIN" },
    params: { submissionId: "sub-1" },
    body: { status: "approved" },
  });
  assert.equal(allowedAdmin.statusCode, 200, JSON.stringify(allowedAdmin.body));
  assert.equal(updated, true);
});

test("PATCH /:id/status blocks marking own work DONE via single roster or multi-assignee winnerId", async () => {
  const makeDb = (assignees) => {
    const db = {
      teamMember: {
        findUnique: async () => ({
          teamId: "team-1",
          userId: "owner-1",
          role: "OWNER",
        }),
      },
      bounty: {
        findUnique: async () => ({
          id: "b-1",
          status: "IN_PROGRESS",
          title: "Task",
          createdBy: "owner-1",
          teamId: "team-1",
          assignee: null,
          isPrivate: false,
          assignees,
        }),
        update: async ({ data }) => ({
          id: "b-1",
          status: data.status,
          assignee: data.assignee,
          assignees,
        }),
      },
      $transaction: async (fn) => fn(db),
    };
    return db;
  };

  // Single roster entry where legacy bounty.assignee is null
  const singleRes = await loadBountyRoutes(
    makeDb([{ userId: "owner-1" }]),
  )("patch /:id/status", {
    user: { id: "owner-1", role: "CLIENT" },
    params: { id: "b-1" },
    body: { status: "DONE" },
  });
  assert.equal(singleRes.statusCode, 403);
  assert.match(singleRes.body.error, /mark your own work as done/i);

  // Multi-assignee where caller picks themselves as winnerId
  const multiSelfRes = await loadBountyRoutes(
    makeDb([{ userId: "owner-1" }, { userId: "hunter-2" }]),
  )("patch /:id/status", {
    user: { id: "owner-1", role: "CLIENT" },
    params: { id: "b-1" },
    body: { status: "DONE", winnerId: "owner-1" },
  });
  assert.equal(multiSelfRes.statusCode, 403);
  assert.match(multiSelfRes.body.error, /mark your own work as done/i);

  // Multi-assignee where caller picks another assignee as winnerId -> allowed
  const multiOtherRes = await loadBountyRoutes(
    makeDb([{ userId: "owner-1" }, { userId: "hunter-2" }]),
  )("patch /:id/status", {
    user: { id: "owner-1", role: "CLIENT" },
    params: { id: "b-1" },
    body: { status: "DONE", winnerId: "hunter-2" },
  });
  assert.equal(multiOtherRes.statusCode, 200, JSON.stringify(multiOtherRes.body));
});
