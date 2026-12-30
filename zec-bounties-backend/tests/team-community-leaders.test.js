const test = require("node:test");
const assert = require("node:assert/strict");
const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");

// "both" follows the team they lead; "elsewhere" leads another team.
const onTeam = { lead: ["t1"], both: ["t1"], elsewhere: ["t2"], fan: [] };
const follows = ["both", "elsewhere", "fan"];

function load() {
  const { router, routes } = captureRouter();
  const prisma = {
    teamMember: { findUnique: async () => ({ role: "OWNER" }) },
    teamFavorite: {
      findMany: async ({ where }) => {
        const teamId = where.user?.teamMembers?.none?.teamId;
        return follows
          .filter((id) => !teamId || !onTeam[id].includes(teamId))
          .map((id) => ({ teamId: "t1", userId: id, user: { id } }));
      },
    },
  };
  loadModule("routes/teams.js", {
    express: { Router: () => router },
    "@prisma/client": { PrismaClient: function () { return prisma; } },
    "../middleware/auth": { authenticate: (_q, _s, next) => next() },
    "../helpers/teamRoles": require("../helpers/teamRoles"),
    "../helpers/recoveryOtp": { OtpStore: function () {} },
  });
  return routes;
}

for (const [route, list] of [
  ["get /:teamId/community", (b) => b.community.map((m) => m.user.id)],
  ["get /:teamId/community/members", (b) => b.members.map((m) => m.userId)],
  ["get /:teamId/community/directory", (b) => b.members.map((m) => m.id)],
]) {
  test(`${route} leaves out the team's own leaders`, async () => {
    const res = fakeRes();
    res.set = () => res;
    await load()[route].at(-1)(
      { user: { id: "lead", role: "TEAM" }, params: { teamId: "t1" } },
      res,
    );
    assert.equal(res.statusCode, 200);
    assert.deepEqual(list(res.body), ["elsewhere", "fan"]);
  });
}
