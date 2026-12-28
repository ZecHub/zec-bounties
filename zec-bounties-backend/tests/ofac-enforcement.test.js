const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load(env) {
  const deps = {
    "./payoutPasskeys": {
      itemsOf: (r) => r.items,
      verifyVoteAssertion: async () => ({ ok: true }),
    },
    "./payoutAudit": { appendAudit: async () => {} },
    "./bountyHelpers": {},
  };
  const filename = path.join(__dirname, "../utils/payoutProposals.js");
  const mod = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    { module: mod, exports: mod.exports, require: (n) => deps[n], process: { env }, console, BigInt, Number, Date, Map, Set, Promise, Object, Array, String, Boolean, Math },
    { filename },
  );
  return mod.exports;
}

const bounty = (ofacVerified) => ({
  id: "b1",
  chain: "MAIN",
  bountyAmount: 1,
  teamId: null,
  assigneeUser: { id: "u1", UA_address: "u1addr", ofacVerified },
});

const db = {
  payoutProposal: {
    findMany: async () => [
      {
        id: "r1",
        bountyIds: ["b1"],
        status: "DECIDED",
        executorId: "a1",
        chain: "MAIN",
        teamId: null,
        threshold: 1,
        approverKeys: { a1: [{ id: "k1" }] },
        items: [{ bountyId: "b1", payeeId: "u1", recipient: "u1addr", amountZat: "100000000" }],
      },
    ],
  },
  user: { findMany: async () => [{ id: "a1" }] },
  payoutVote: {
    findMany: async () => [{ signerId: "a1", candidateId: "a1", keyId: "k1", voteNonce: "n", assertion: "x" }],
  },
  approverKey: { findMany: async () => [] },
};

test("with OFAC_ENFORCE on, an unverified recipient is not payable", async () => {
  const { loadDecidedProposals } = load({ OFAC_ENFORCE: "1" });
  const { usable, rejected } = await loadDecidedProposals(db, [bounty(false)], "a1");
  assert.equal(usable.size, 0);
  assert.match(rejected.get("b1"), /OFAC/);
});

test("with OFAC_ENFORCE on, a verified recipient is payable", async () => {
  const { loadDecidedProposals } = load({ OFAC_ENFORCE: "1" });
  const { usable } = await loadDecidedProposals(db, [bounty(true)], "a1");
  assert.equal(usable.size, 1);
});

test("with OFAC_ENFORCE off (the default), nothing changes", async () => {
  const { loadDecidedProposals } = load({});
  const { usable } = await loadDecidedProposals(db, [bounty(false)], "a1");
  assert.equal(usable.size, 1);
});
