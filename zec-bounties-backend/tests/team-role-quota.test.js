const test = require("node:test");
const assert = require("node:assert/strict");
const { loadModule } = require("./helpers/vmLoad");

// Loads utils/bountyHelpers.js with a stubbed database. `used` is how many
// bounties the user has already created this week.
function setup({ used = 0 } = {}) {
  const log = { transactions: 0, directCreates: 0, txCreates: [] };
  const tx = {
    user: { findUnique: async () => ({ badges: [] }) },
    bounty: {
      count: async () => used,
      create: async (args) => {
        log.txCreates.push(args);
        return { id: "created", ...args.data };
      },
    },
  };
  const prisma = {
    ...tx,
    bounty: {
      ...tx.bounty,
      create: async (args) => {
        log.directCreates++;
        return { id: "created-direct", ...args.data };
      },
    },
    $transaction: async (fn) => {
      log.transactions++;
      return fn(tx);
    },
  };
  const helpers = loadModule("utils/bountyHelpers.js", {
    "../prisma/client": prisma,
    "./cache": { delCache: async () => {}, bumpVersion: async () => {} },
    "./sendMail": async () => {},
    "./notifyUser": async () => {},
    "../middleware/websocket": { sendRealtimeUpdate() {}, sendToUser() {} },
  });
  return { helpers, log };
}

const args = { data: { title: "t" } };

test("a TEAM user is not quota-limited by default", async () => {
  const { helpers, log } = setup({ used: 999 });
  await helpers.createBountyWithQuota({ id: "u1", role: "TEAM" }, args);

  assert.equal(log.transactions, 0);
  assert.equal(log.directCreates, 1);
});

test("enforce:true applies the weekly quota to a TEAM user", async () => {
  const { helpers, log } = setup({ used: 0 });
  await helpers.createBountyWithQuota({ id: "u1", role: "TEAM" }, args, { enforce: true });

  assert.equal(log.transactions, 1);
  assert.equal(log.txCreates.length, 1);
  assert.ok(log.txCreates[0].data.dateCreated, "the quota window and the row share one timestamp");
  assert.equal(log.directCreates, 0);
});

test("a TEAM user who has used the weekly quota is refused when enforce is on", async () => {
  const { helpers, log } = setup({ used: 999 });

  await assert.rejects(
    helpers.createBountyWithQuota({ id: "u1", role: "TEAM" }, args, { enforce: true }),
    (error) => error instanceof helpers.WeeklyBountyQuotaError,
  );
  assert.equal(log.txCreates.length, 0, "nothing may be inserted past the limit");
});

test("enforce:false skips the quota even for roles that normally have one", async () => {
  const { helpers, log } = setup({ used: 999 });
  await helpers.createBountyWithQuota({ id: "u1", role: "HUNTER" }, args, { enforce: false });

  assert.equal(log.transactions, 0);
  assert.equal(log.directCreates, 1);
});

test("a HUNTER keeps the quota by default", async () => {
  const { helpers, log } = setup({ used: 999 });

  await assert.rejects(helpers.createBountyWithQuota({ id: "u1", role: "HUNTER" }, args));
  assert.equal(log.txCreates.length, 0);
  assert.equal(log.directCreates, 0);
});

test("a HUNTER with quota left can create a bounty", async () => {
  const { helpers, log } = setup({ used: 0 });
  await helpers.createBountyWithQuota({ id: "u1", role: "HUNTER" }, args);

  assert.equal(log.txCreates.length, 1);
});

test("ADMIN is never quota-limited by default", async () => {
  const { helpers, log } = setup({ used: 999 });
  await helpers.createBountyWithQuota({ id: "boss", role: "ADMIN" }, args);

  assert.equal(log.transactions, 0);
  assert.equal(log.directCreates, 1);
});
