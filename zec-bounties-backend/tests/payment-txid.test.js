const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createPaymentCacheHarness } = require("./helpers/paymentCacheHarness");

// The bounty page links its "Paid" badge to the explorer through paymentTxId.

test("a paid bounty's detail carries the txid of its broadcast payout", async () => {
  const h = createPaymentCacheHarness();
  const paid = await h.request("transactions", "post", "/authorize-payment", { bountyIds: ["b1"] });
  assert.equal(paid.statusCode, 200);
  const after = await h.request("bounties", "get", "/:id", {}, { id: "hunter", role: "HUNTER" });
  assert.equal(after.body.isPaid, true);
  assert.equal(after.body.paymentTxId, "fixture-txid");
  assert.equal(after.body.transactions, undefined);
});

test("a failed send leaves the detail without a txid", async () => {
  const h = createPaymentCacheHarness({ sendError: "Insufficient funds" });
  assert.equal((await h.request("transactions", "post", "/authorize-payment", { bountyIds: ["b1"] })).statusCode, 422);
  const after = await h.request("bounties", "get", "/:id");
  assert.equal(after.body.paymentTxId, null);
});
