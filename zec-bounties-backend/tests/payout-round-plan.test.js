const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { planRound } = require("../utils/payoutRoundPlan");

// Same rule as utils/payoutProposals.js: PAYOUT_THRESHOLD (3) capped by the pool.
const thresholdFor = (n) => Math.max(1, Math.min(3, n));
const key = (id) => [{ id: `k-${id}`, credentialId: `c-${id}` }];
const snapOf = (...ids) => Object.fromEntries(ids.map((i) => [i, key(i)]));

describe("platform rounds (no team)", () => {
  it("need only the opening admin, whatever the size of the admin pool", () => {
    for (const pool of [1, 2, 5]) {
      const plan = planRound({
        teamId: null,
        eligibleCount: pool,
        snap: snapOf("a1", "a2", "a3"),
        openerId: "a1",
        thresholdFor,
      });
      assert.equal(plan.threshold, 1);
    }
  });

  it("pin only the opener's keys, so other admins cannot vote or be the signer", () => {
    const plan = planRound({
      teamId: null,
      eligibleCount: 3,
      snap: snapOf("a1", "a2", "a3"),
      openerId: "a1",
      thresholdFor,
    });
    assert.deepEqual(Object.keys(plan.approverKeys), ["a1"]);
  });

  it("work even when the other admin has no active passkey (the reported toast)", () => {
    const plan = planRound({
      teamId: null,
      eligibleCount: 2,
      snap: snapOf("a1"),
      openerId: "a1",
      thresholdFor,
    });
    assert.equal(plan.threshold, 1);
  });

  it("still need the opener's own active passkey", () => {
    assert.throws(
      () =>
        planRound({
          teamId: null,
          eligibleCount: 2,
          snap: snapOf("a2"),
          openerId: "a1",
          thresholdFor,
        }),
      (e) => e.status === 403 && /active payout passkey/.test(e.message),
    );
  });
});

describe("team rounds keep the pool-wide threshold", () => {
  it("need 3 keyed leaders in a team of 3 or more", () => {
    const plan = planRound({
      teamId: "t1",
      eligibleCount: 4,
      snap: snapOf("m1", "m2", "m3"),
      openerId: "m1",
      thresholdFor,
    });
    assert.equal(plan.threshold, 3);
    assert.deepEqual(Object.keys(plan.approverKeys).sort(), ["m1", "m2", "m3"]);
  });

  it("refuse when too few leaders hold a key", () => {
    assert.throws(
      () =>
        planRound({
          teamId: "t1",
          eligibleCount: 2,
          snap: snapOf("m1"),
          openerId: "m1",
          thresholdFor,
        }),
      (e) =>
        e.status === 400 &&
        e.message === "2 team leaders need an active passkey; only 1 has one",
    );
  });

  it("need the opener's own key", () => {
    assert.throws(
      () =>
        planRound({
          teamId: "t1",
          eligibleCount: 3,
          snap: snapOf("m2", "m3"),
          openerId: "m1",
          thresholdFor,
        }),
      (e) => e.status === 403,
    );
  });
});
