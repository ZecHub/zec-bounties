// A team that pays its own bounties (payoutBy TEAM) pays from the CSV built out
// of GET /:teamId/export-completed. The email filter in front of /api/teams must
// leave the payout addresses in that one response, and nothing more.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { captureRouter, loadModule } = require("./helpers/vmLoad");
const { hideOtherUsersEmails } = require("../middleware/hideOtherUsersEmails");

const hunter = {
  id: "hunter",
  name: "Hunter",
  email: "h@example.com",
  z_address: "zs1hunter",
  UA_address: "u1hunter",
};

// The export route from routes/teams.js behind the real filter, called by
// someone with `role` in the team. `/other` stands for every other team route.
async function get(url, role) {
  const { router, routes } = captureRouter();
  const prisma = {
    teamMember: { findUnique: async () => (role ? { role } : null) },
    team: { findUnique: async () => ({ payoutBy: "TEAM" }) },
    bounty: { findMany: async () => [{ id: "b1", assigneeUser: hunter }] },
  };
  loadModule("routes/teams.js", {
    express: { Router: () => router },
    "@prisma/client": { PrismaClient: function () { return prisma; } },
    "../middleware/auth": {
      authenticate: (req, res, next) => {
        req.user = { id: "leader", role: "TEAM" };
        next();
      },
    },
  });

  const app = express();
  app.use(hideOtherUsersEmails);
  app.get("/:teamId/export-completed", ...routes["get /:teamId/export-completed"]);
  app.get("/:teamId/other", (req, res) => {
    req.user = { id: "leader", role: "TEAM" };
    res.json({ data: [{ id: "b1", assigneeUser: hunter }] });
  });
  const server = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`);
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
  }
}

test("a team OWNER or ADMIN gets the payout addresses in the export, not the email", async () => {
  for (const role of ["OWNER", "ADMIN"]) {
    const { status, body } = await get("/t1/export-completed", role);
    assert.equal(status, 200);
    const { UA_address, z_address, email } = body.data[0].assigneeUser;
    assert.equal(UA_address, "u1hunter", role);
    assert.equal(z_address, "zs1hunter", role);
    assert.equal(email, undefined, role);
  }
});

test("a plain member or an outsider still gets no export", async () => {
  for (const role of ["MEMBER", null]) {
    const { status } = await get("/t1/export-completed", role);
    assert.equal(status, 403);
  }
});

test("other team routes still drop the addresses", async () => {
  const { body } = await get("/t1/other", "OWNER");
  assert.deepEqual(body.data[0].assigneeUser, { id: "hunter", name: "Hunter" });
});
