const test = require("node:test");
const assert = require("node:assert/strict");
const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");

const OPEN_BOUNTY = {
  title: "Fixture bounty",
  createdBy: "owner",
  teamId: null,
  status: "TO_DO",
  isPaid: false,
  paymentInFlight: false,
  exportedAt: null,
};

// Loads routes/bounties.js and returns the PUT /applications/:id handler plus
// counters for the database calls that matter.
function setup({ bounty = {}, application = "found", user = { id: "boss", role: "ADMIN" } } = {}) {
  const { router, routes } = captureRouter();
  const calls = { findUnique: 0, transaction: 0, teamMember: 0 };
  const prisma = {
    bountyApplication: {
      findUnique: async () => {
        calls.findUnique++;
        if (application === "missing") return null;
        return {
          id: "app1",
          bountyId: "b1",
          applicantId: "applicant",
          bounty: { ...OPEN_BOUNTY, ...bounty },
        };
      },
    },
    teamMember: {
      findUnique: async () => {
        calls.teamMember++;
        return null;
      },
    },
    $transaction: async () => {
      calls.transaction++;
      return [{ id: "app1", applicantUser: {} }, null, null];
    },
  };
  loadModule("routes/bounties.js", {
    express: { Router: () => router },
    "@prisma/client": { PrismaClient: function () { return prisma; } },
    "../prisma/client": prisma,
    "../middleware/auth": {
      authenticate: () => {},
      isAdmin: () => {},
      optionalAuthenticate: () => {},
    },
  });
  const handler = routes["put /applications/:applicationId"].at(-1);
  return {
    calls,
    review: async (status) => {
      const res = fakeRes();
      await handler({ params: { applicationId: "app1" }, body: { status }, user }, res);
      return res;
    },
  };
}

// ─── Only accepted / rejected are valid ──────────────────────────────────────

test("any status other than accepted or rejected is a 400 before the database is read", async () => {
  for (const bad of ["DONE", "pending", "approved", "ACCEPTED", "", undefined, null, 5, {}, ["accepted"]]) {
    const { review, calls } = setup();
    const res = await review(bad);
    assert.equal(res.statusCode, 400, String(JSON.stringify(bad)));
    assert.equal(calls.findUnique, 0);
    assert.equal(calls.transaction, 0);
  }
});

// ─── Accepting is refused once the bounty can no longer take an assignee ─────

for (const [label, bounty] of [
  ["DONE", { status: "DONE" }],
  ["IN_REVIEW", { status: "IN_REVIEW" }],
  ["CANCELLED", { status: "CANCELLED" }],
  ["already paid", { isPaid: true }],
  ["payment in flight", { paymentInFlight: true }],
  ["already exported", { exportedAt: new Date("2026-01-01") }],
]) {
  test(`accepting an application on a bounty that is ${label} is a 409 and changes nothing`, async () => {
    const { review, calls } = setup({ bounty });
    const res = await review("accepted");
    assert.equal(res.statusCode, 409);
    assert.equal(calls.transaction, 0);
  });
}

for (const status of ["TO_DO", "IN_PROGRESS"]) {
  test(`accepting on a ${status} bounty gets past the guard`, async () => {
    const { review, calls } = setup({ bounty: { status } });
    const res = await review("accepted");
    assert.notEqual(res.statusCode, 400);
    assert.notEqual(res.statusCode, 409);
    assert.equal(calls.transaction, 1);
  });
}

test("rejecting an application is still allowed on a finished bounty", async () => {
  const { review, calls } = setup({ bounty: { status: "DONE", isPaid: true } });
  const res = await review("rejected");
  assert.notEqual(res.statusCode, 409);
  assert.equal(calls.transaction, 1);
});

// ─── Existing permission and lookup behaviour is unchanged ───────────────────

test("someone who cannot administer the bounty gets 403", async () => {
  const { review, calls } = setup({ user: { id: "hunter", role: "HUNTER" } });
  const res = await review("accepted");
  assert.equal(res.statusCode, 403);
  assert.equal(calls.transaction, 0);
});

test("an unknown application is a 404", async () => {
  const { review, calls } = setup({ application: "missing" });
  const res = await review("accepted");
  assert.equal(res.statusCode, 404);
  assert.equal(calls.transaction, 0);
});
