const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadSubmissionReviewRoute } = require("./helpers/submissionReviewHarness");

const admin = { id: "admin", role: "ADMIN" };
const completedAt = new Date("2026-12-01");

// A DONE bounty won by "winner"; "loser" was assigned to it too.
function setup(submissions, bountyFields = {}) {
  const bounty = {
    id: "b1", createdBy: "admin", teamId: null, status: "DONE",
    assignee: "winner", completedAt, isPaid: false, paymentInFlight: false,
    exportedAt: null, ...bountyFields,
  };
  const roster = new Set(["winner", "loser"]);
  const prisma = {
    $transaction: (work) => work(prisma),
    workSubmission: {
      findUnique: async ({ where }) => {
        const found = submissions.find((s) => s.id === where.id);
        return { ...found, bounty: { ...bounty } };
      },
      findFirst: async ({ where }) =>
        submissions.find((s) => s.status === where.status && s.id !== where.id.not) ?? null,
      update: async ({ where, data }) =>
        Object.assign(submissions.find((s) => s.id === where.id), data),
    },
    bountyAssignee: {
      deleteMany: async ({ where }) => roster.delete(where.userId),
    },
    bounty: {
      findUnique: async () => bounty,
      update: async ({ data }) => Object.assign(bounty, data),
    },
    user: { findMany: async () => [] },
  };
  const { review } = loadSubmissionReviewRoute(prisma);
  return { bounty, roster, review: (id, status) => review(admin, id, { status }) };
}

function assertStillWon({ bounty, roster }) {
  assert.equal(bounty.status, "DONE");
  assert.equal(bounty.assignee, "winner");
  assert.equal(bounty.completedAt, completedAt);
  assert.ok(roster.has("winner"));
}

for (const status of ["rejected", "needs_revision"]) {
  test(`${status} on another assignee's leftover submission keeps the winner`, async () => {
    // The winner was picked through the status menu, so nothing is "approved".
    const t = setup([
      { id: "s-winner", submittedBy: "winner", status: "pending" },
      { id: "s-loser", submittedBy: "loser", status: "pending" },
    ]);
    assert.equal((await t.review("s-loser", status)).statusCode, 200);
    assertStillWon(t);
    assert.equal(t.roster.has("loser"), status !== "rejected");
  });
}

test("rejecting the winner's older submission keeps them as the payee", async () => {
  const t = setup([
    { id: "s-old", submittedBy: "winner", status: "needs_revision" },
    { id: "s-new", submittedBy: "winner", status: "approved" },
  ]);
  assert.equal((await t.review("s-old", "rejected")).statusCode, 200);
  assertStillWon(t);
});

test("withdrawing the winner's only approval still reopens the bounty", async () => {
  const t = setup([{ id: "s1", submittedBy: "winner", status: "approved" }]);
  assert.equal((await t.review("s1", "rejected")).statusCode, 200);
  assert.equal(t.bounty.status, "IN_PROGRESS");
  assert.equal(t.bounty.assignee, null);
  assert.equal(t.bounty.completedAt, null);
  assert.ok(!t.roster.has("winner"));
});

for (const locked of [{ isPaid: true }, { paymentInFlight: true }, { exportedAt: new Date() }]) {
  test(`the winning approval can't be withdrawn with ${Object.keys(locked)[0]} set`, async () => {
    const submissions = [
      { id: "s1", submittedBy: "winner", status: "approved" },
      { id: "s2", submittedBy: "loser", status: "pending" },
    ];
    const t = setup(submissions, locked);
    for (const status of ["rejected", "needs_revision"]) {
      assert.equal((await t.review("s1", status)).statusCode, 409);
    }
    assertStillWon(t);
    assert.equal(submissions[0].status, "approved");
    // Clearing out the losing submission is still allowed.
    assert.equal((await t.review("s2", "rejected")).statusCode, 200);
    assertStillWon(t);
  });
}
