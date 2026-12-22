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
        eligible: ["a1", "a2", "a3", "a4", "a5"].slice(0, pool),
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
      eligible: ["a1", "a2", "a3"],
      snap: snapOf("a1", "a2", "a3"),
      openerId: "a1",
      thresholdFor,
    });
    assert.deepEqual(Object.keys(plan.approverKeys), ["a1"]);
  });

  it("work even when the other admin has no active passkey (the reported toast)", () => {
    const plan = planRound({
      teamId: null,
      eligible: ["a1", "a2"],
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
          eligible: ["a1", "a2"],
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
      eligible: ["m1", "m2", "m3", "m4"],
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
          eligible: ["m1", "m2"],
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
          eligible: ["m1", "m2", "m3"],
          snap: snapOf("m2", "m3"),
          openerId: "m1",
          thresholdFor,
        }),
      (e) => e.status === 403,
    );
  });
});

describe("only people with payout control may open a round", () => {
  it("a plain team member (not in the eligible list) is refused, even holding a key", () => {
    assert.throws(
      () =>
        planRound({
          teamId: "t1",
          eligible: ["owner", "admin"],
          snap: { ...snapOf("owner", "admin"), plainmember: key("plainmember") },
          openerId: "plainmember",
          thresholdFor,
        }),
      (e) =>
        e.status === 403 &&
        e.message === "Only team owners and admins can open a payout round",
    );
  });

  it("a user outside the platform admin pool cannot open a platform round", () => {
    assert.throws(
      () =>
        planRound({
          teamId: null,
          eligible: ["a1"],
          snap: snapOf("a1"),
          openerId: "someone",
          thresholdFor,
        }),
      (e) => e.status === 403 && /platform admins/.test(e.message),
    );
  });

  it("threshold follows the owners and admins only", () => {
    const plan = planRound({
      teamId: "t1",
      eligible: ["owner", "admin"],
      snap: snapOf("owner", "admin"),
      openerId: "owner",
      thresholdFor,
    });
    assert.equal(plan.threshold, 2);
  });
});
