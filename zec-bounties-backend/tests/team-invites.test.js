// The invite rules, run against a small in-memory database, and the routes.
const test = require("node:test");
const assert = require("node:assert/strict");
const invites = require("../utils/teamInvites");
const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");

const matches = (row, where = {}) =>
  Object.entries(where).every(([key, cond]) => {
    if (key === "OR") return cond.some((w) => matches(row, w));
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond)
        return cond.in.includes(
          cond.mode ? row[key]?.toLowerCase() : row[key],
        );
      if ("gt" in cond) return row[key] > cond.gt;
      if ("not" in cond) return row[key] !== cond.not;
      return matches(cond, row);
    }
    return row[key] === cond;
  });

function createDb() {
  const user = (id, role, extra) => ({
    id,
    role,
    name: `Name ${id}`,
    nickname: null,
    avatar: null,
    email: `${id}@x.io`,
    emailNotifications: true,
    profileVisibility: {},
    ...extra,
  });
  const t = {
    user: [
      user("owner", "TEAM"),
      user("lead", "TEAM"),
      user("new", "TEAM"),
      user("quiet", "TEAM", { emailNotifications: false }),
      user("site", "ADMIN"),
      user("hunter", "HUNTER"),
      user("fresh", "CLIENT", { email: "fresh@github.io" }),
      user("mallory", "TEAM"),
    ],
    team: [{ id: "t1", name: "Team <One>", logo: null, isVerified: true }],
    teamMember: [
      { teamId: "t1", userId: "owner", role: "OWNER" },
      { teamId: "t1", userId: "lead", role: "ADMIN" },
    ],
    teamInvite: [],
    inAppNotification: [],
  };
  const keyOf = (where) => where.teamId_userId ?? where;
  const expand = (row, include = {}) => ({
    ...row,
    ...(include.team && { team: t.team.find((x) => x.id === row.teamId) }),
    ...(include.user && {
      user: t.user.find((x) => x.id === row.userId) ?? null,
    }),
    ...(include.invitedBy && {
      invitedBy: t.user.find((x) => x.id === row.invitedById) ?? null,
    }),
  });
  const table = (name) => ({
    findMany: async ({ where, include, select }) =>
      t[name].filter((r) => matches(r, where)).map((r) => expand(r, include ?? select)),
    findFirst: async ({ where, include }) => {
      const row = t[name].find((r) => matches(r, where));
      return row ? expand(row, include) : null;
    },
    findUnique: async ({ where }) =>
      t[name].find((r) => matches(r, keyOf(where))) ?? null,
    count: async ({ where }) => t[name].filter((r) => matches(r, where)).length,
    create: async ({ data }) => {
      const row = {
        id: `${name}-${t[name].length + 1}`,
        status: "PENDING",
        createdAt: new Date(),
        ...data,
      };
      t[name].push(row);
      return row;
    },
    createMany: async ({ data }) => t[name].push(...data),
    update: async ({ where, data }) =>
      Object.assign(t[name].find((r) => matches(r, where)), data),
    updateMany: async ({ where, data }) => {
      const rows = t[name].filter((r) => matches(r, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
    upsert: async ({ where, update, create, include }) => {
      let row = t[name].find((r) => matches(r, keyOf(where)));
      if (row) Object.assign(row, update);
      else t[name].push((row = { ...create }));
      return expand(row, include);
    },
  });
  const db = { t, teamWallet: { findUnique: async () => null } };
  for (const name of Object.keys(t)) db[name] = table(name);
  db.$transaction = async (fn) => {
    const before = structuredClone(t);
    try {
      return await fn(db);
    } catch (err) {
      Object.assign(t, before); // rollback
      throw err;
    }
  };
  return db;
}

const inviter = (id = "owner", role = "TEAM") => ({ id, role });
const invite = (db, body, by = inviter()) =>
  invites.createInvites(db, { teamId: "t1", inviter: by, ...body });
const roleIn = (db, userId) =>
  db.t.teamMember.find((m) => m.userId === userId)?.role;
const accountRole = (db, id) => db.t.user.find((u) => u.id === id).role;
const refuses = (promise, status) =>
  assert.rejects(promise, (e) => {
    assert.equal(e.status, status, e.message);
    return true;
  });

test("an invited account joins as ADMIN, and only after accepting", async () => {
  const db = createDb();
  const [{ invite: row }] = await invite(db, { userIds: ["new"] });
  assert.equal(roleIn(db, "new"), undefined);
  assert.equal((await invites.listMyInvites(db, "new"))[0].team.id, "t1");

  const out = await invites.acceptInvite(db, { inviteId: row.id }, "new");
  assert.equal(out.becameTeam, false);
  assert.equal(roleIn(db, "new"), "ADMIN");
  await refuses(invites.acceptInvite(db, { inviteId: row.id }, "new"), 404);
});

test("nobody else can accept or decline an account's invite", async () => {
  const db = createDb();
  const [{ invite: row }] = await invite(db, { userIds: ["new"] });
  await refuses(invites.acceptInvite(db, { inviteId: row.id }, "mallory"), 404);
  await refuses(invites.declineInvite(db, { inviteId: row.id }, "mallory"), 404);
  assert.equal(roleIn(db, "mallory"), undefined);
});

test("site admins can be invited; hunters and unknown ids can't be picked", async () => {
  const db = createDb();
  const [{ invite: row }] = await invite(db, { userIds: ["site"] });
  await invites.acceptInvite(db, { inviteId: row.id }, "site");
  assert.equal(roleIn(db, "site"), "ADMIN");
  assert.equal(accountRole(db, "site"), "ADMIN");
  await refuses(invite(db, { userIds: ["hunter"] }), 400);
  await refuses(invite(db, { userIds: ["ghost"] }), 400);
  await refuses(invite(db, { userIds: ["lead"] }), 409);
});

test("an emailed invite works once, by its token, and only the hash is stored", async () => {
  const db = createDb();
  const [{ token, invite: row }] = await invite(db, { emails: ["New.Person@Mail.io"] });
  assert.ok(token.length >= 40);
  assert.ok(!JSON.stringify(db.t.teamInvite).includes(token));
  assert.equal(row.email, "new.person@mail.io");

  assert.equal((await invites.lookupInvite(db, { token })).team.id, "t1");
  await refuses(invites.lookupInvite(db, { token: `${token}x` }), 404);
  // Its id alone is not enough
  await refuses(invites.acceptInvite(db, { inviteId: row.id }, "fresh"), 404);

  const out = await invites.acceptInvite(db, { token }, "fresh");
  assert.equal(out.becameTeam, true);
  assert.equal(accountRole(db, "fresh"), "TEAM");
  assert.equal(roleIn(db, "fresh"), "ADMIN");
  await refuses(invites.acceptInvite(db, { token }, "mallory"), 404);
});

test("a hunter can't join, keeps their role, and the invite stays usable", async () => {
  const db = createDb();
  const [{ token }] = await invite(db, { emails: ["someone@mail.io"] });
  await refuses(invites.acceptInvite(db, { token }, "hunter"), 403);
  assert.equal(accountRole(db, "hunter"), "HUNTER");
  assert.equal(roleIn(db, "hunter"), undefined);
  await invites.acceptInvite(db, { token }, "new");
  assert.equal(roleIn(db, "new"), "ADMIN");
});

test("inviting an email that has an account doesn't tell the leaders so", async () => {
  const db = createDb();
  const [made] = await invite(db, { emails: ["NEW@x.io"] });
  assert.equal(made.token, null);
  const [listed] = await invites.listTeamInvites(db, "t1");
  assert.equal(listed.invitedEmail, "new@x.io");
  assert.equal(listed.invitee, null);
  assert.ok(!JSON.stringify(listed).includes("Name new"));
  assert.equal((await invites.listMyInvites(db, "new")).length, 1);
});

test("expired, cancelled and replaced invites don't work", async () => {
  const db = createDb();
  const [a] = await invite(db, { emails: ["p@mail.io"] });
  const [b] = await invite(db, { emails: ["p@mail.io"] });
  await refuses(invites.acceptInvite(db, { token: a.token }, "new"), 404);
  db.t.teamInvite.find((i) => i.id === b.invite.id).expiresAt = new Date(0);
  await refuses(invites.acceptInvite(db, { token: b.token }, "new"), 404);

  const [c] = await invite(db, { emails: ["p@mail.io"] });
  await refuses(invites.revokeInvite(db, "other-team", c.invite.id), 404);
  await invites.revokeInvite(db, "t1", c.invite.id);
  await refuses(invites.acceptInvite(db, { token: c.token }, "new"), 404);
  assert.equal(roleIn(db, "new"), undefined);
});

test("an invite dies with its sender's place on the team", async () => {
  const db = createDb();
  const [{ invite: row }] = await invite(db, { userIds: ["new"] }, inviter("lead"));
  db.t.teamMember = db.t.teamMember.filter((m) => m.userId !== "lead");
  await refuses(invites.acceptInvite(db, { inviteId: row.id }, "new"), 410);
  assert.equal(roleIn(db, "new"), undefined);
});

test("accepting can't change an owner's role", async () => {
  const db = createDb();
  const [{ token }] = await invite(db, { emails: ["p@mail.io"] });
  await refuses(invites.acceptInvite(db, { token }, "owner"), 409);
  assert.equal(roleIn(db, "owner"), "OWNER");
});

test("a team can't use invites to mail many strangers", async () => {
  const db = createDb();
  const many = (n, p) => Array.from({ length: n }, (_, i) => `${p}${i}@mail.io`);
  await invite(db, { emails: many(invites.MAX_INVITES_PER_DAY, "a") });
  await refuses(invite(db, { emails: ["one@mail.io"] }), 429);
  await refuses(
    invites.createInvites(db, {
      teamId: "another-team",
      inviter: inviter(),
      emails: ["one@mail.io"],
    }),
    429,
  );
  for (const bad of ["nope", "a@b", "a@b.c, d@e.f", "a@b.io\nBcc: x@y.io"])
    await refuses(invite(createDb(), { emails: [bad] }), 400);
  await refuses(invite(createDb(), { emails: "a@b.io" }), 400);
  await refuses(invite(createDb(), {}), 400);
});

// ─── Routes ─────────────────────────────────────────────────────────────────

function loadRoutes(db) {
  const { router, routes } = captureRouter();
  const effects = { mail: [], sent: [], live: [], userUpdated: [], synced: [] };
  loadModule(
    "routes/teams.js",
    {
      express: { Router: () => router },
      "@prisma/client": { PrismaClient: function () { return db; } },
      "../middleware/auth": {
        authenticate: (_q, _s, next) => next(),
        optionalAuthenticate: () => {},
        AUTH_USER_SELECT: {},
      },
      "../middleware/websocket": {
        sendToUser: (id, type) => effects.live.push([id, type]),
        sendUserUpdated: (id, user) => effects.userUpdated.push([id, user.role]),
        sendRealtimeUpdate() {},
      },
      "../utils/bountyHelpers": {
        sendMailIfEnabled: async (m) => effects.mail.push(m),
        broadcastTeamEvent: async (...a) => effects.sent.push(a),
      },
      "../utils/cache": {
        bumpVersion: async () => {},
        invalidateUserDirectory: async () => {},
      },
      "../utils/teamInvites": invites,
      "../helpers/email": require("../helpers/email"),
      "../helpers/teamRoles": require("../helpers/teamRoles"),
      "../helpers/recoveryOtp": { OtpStore: function () {} },
    },
    { env: { FRONTEND_URL: "https://site.test" } },
  );
  const call = async (route, user, { params = {}, body = {} } = {}) => {
    const res = fakeRes();
    await routes[route].at(-1)({ user, params, body }, res);
    return res;
  };
  return { call, routes, effects };
}
const as = (db, id) => db.t.user.find((u) => u.id === id);
const team = { params: { teamId: "t1" } };

test("only the team's leaders and site admins can see, send or cancel invites", async () => {
  for (const id of ["mallory", "hunter"]) {
    const db = createDb();
    const { call } = loadRoutes(db);
    for (const route of [
      "get /:teamId/invites",
      "post /:teamId/invites",
      "delete /:teamId/invites/:inviteId",
    ]) {
      const res = await call(route, as(db, id), { ...team, body: { userIds: ["new"] } });
      assert.equal(res.statusCode, 403, `${id} ${route}`);
    }
    assert.equal(db.t.teamInvite.length, 0);
  }
  for (const id of ["owner", "lead", "site"]) {
    const db = createDb();
    const { call } = loadRoutes(db);
    const res = await call("post /:teamId/invites", as(db, id), {
      ...team,
      body: { userIds: ["new"] },
    });
    assert.equal(res.statusCode, 201, id);
    assert.equal(res.body.invites[0].invitee.id, "new");
  }
});

test("invite mail respects settings, escapes names, and never puts the token in a response", async () => {
  const db = createDb();
  const { call, effects } = loadRoutes(db);
  const res = await call("post /:teamId/invites", as(db, "owner"), {
    ...team,
    body: { userIds: ["new", "quiet"], emails: ["p@mail.io"] },
  });
  const to = effects.mail.map((m) => m.to);
  assert.deepEqual([...to].sort(), ["lead@x.io", "new@x.io", "p@mail.io"]);
  const mail = effects.mail.find((m) => m.to === "p@mail.io");
  assert.ok(!mail.html.includes("<One>"));
  const token = mail.text.match(/#invite=([\w-]+)/)[1];
  assert.ok(mail.text.includes("https://site.test/team-invites#invite="));
  assert.ok(!JSON.stringify(res.body).includes(token));
  assert.ok(effects.mail.filter((m) => m !== mail).every((m) => !m.text.includes("#invite=")));
  // Everyone with an account still gets it in the app
  assert.deepEqual(
    db.t.inAppNotification.filter((n) => n.type === "TEAM_INVITE").map((n) => n.userId),
    ["new", "quiet"],
  );
});

test("a new person accepting becomes a team account and the leaders are told", async () => {
  const db = createDb();
  const { call, effects } = loadRoutes(db);
  await call("post /:teamId/invites", as(db, "owner"), {
    ...team,
    body: { emails: ["p@mail.io"] },
  });
  const token = effects.mail
    .find((m) => m.to === "p@mail.io")
    .text.match(/#invite=([\w-]+)/)[1];
  effects.mail.length = 0;
  const res = await call("post /invites/accept", as(db, "fresh"), { body: { token } });
  assert.deepEqual(res.body, { teamId: "t1", becameTeam: true });
  assert.deepEqual(effects.userUpdated, [["fresh", "TEAM"]]);
  assert.deepEqual(effects.mail.map((m) => m.to).sort(), ["lead@x.io", "owner@x.io"]);
  assert.equal(effects.sent[0][0], "team_members_updated");
  assert.equal(effects.sent[0][4].membersOnly, true);
});

test("nobody can be added to a team without accepting", () => {
  const { routes } = loadRoutes(createDb());
  assert.equal(routes["post /:teamId/members"], undefined);
});
