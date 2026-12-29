const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadBountyMerge(relPath) {
  const filename = path.resolve(__dirname, "..", relPath);
  const { outputText, diagnostics } = ts.transpileModule(
    fs.readFileSync(filename, "utf8"),
    {
      fileName: filename,
      reportDiagnostics: true,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
    },
  );
  assert.deepEqual(diagnostics, []);
  const mod = { exports: {} };
  new Function("module", "exports", outputText)(mod, mod.exports);
  return mod.exports;
}

const TARGETS = [
  ["reader (lib/bounty-merge.ts)", "lib/bounty-merge.ts"],
  ["classic (workspace/lib/bounty-merge.ts)", "workspace/lib/bounty-merge.ts"],
];

function record(overrides = {}) {
  return {
    id: "bounty-1",
    status: "IN_PROGRESS",
    updatedAt: "2026-10-01T13:00:00.000Z",
    ...overrides,
  };
}

for (const [label, relPath] of TARGETS) {
  const { mergeBounty } = loadBountyMerge(relPath);

  test(`${label}: reassigning a bounty never copies the previous assignee's payout addresses or profile fields`, () => {
    const alice = {
      id: "alice",
      name: "Alice",
      nickname: "alice",
      avatar: "https://example.invalid/alice.png",
      githubId: "alice-gh",
      email: "alice@example.invalid",
      UA_address: "u1alice-mainnet-address",
      z_address: "zs1alice-testnet-address",
    };
    const bobRedacted = {
      id: "bob",
      name: "Bob",
      nickname: null,
      avatar: null,
    };

    const current = record({ assignee: alice.id, assigneeUser: alice });
    const update = record({
      updatedAt: "2026-10-01T13:05:00.000Z",
      status: "DONE",
      assignee: bobRedacted.id,
      assigneeUser: bobRedacted,
    });

    const merged = mergeBounty(current, update, {
      preservePayoutAddresses: true,
    });

    assert.equal(merged.assignee, "bob");
    assert.deepEqual(merged.assigneeUser, bobRedacted);
    assert.equal(merged.assigneeUser.UA_address, undefined);
    assert.equal(merged.assigneeUser.z_address, undefined);
    assert.equal(merged.assigneeUser.githubId, undefined);
    assert.equal(merged.assigneeUser.email, undefined);
  });

  test(`${label}: reassigning to a co-assignee preserves only that user's own loaded payout addresses`, () => {
    const alice = {
      id: "alice",
      name: "Alice",
      UA_address: "u1alice-mainnet-address",
      z_address: "zs1alice-testnet-address",
    };
    const bobWithAddresses = {
      id: "bob",
      name: "Bob",
      email: "bob@example.invalid",
      UA_address: "u1bob-mainnet-address",
      z_address: "zs1bob-testnet-address",
    };
    const bobRedacted = {
      id: "bob",
      name: "Bob",
      nickname: "bobby",
      avatar: null,
    };

    const current = record({
      assignee: alice.id,
      assigneeUser: alice,
      assignees: [
        { userId: alice.id, user: alice },
        { userId: bobWithAddresses.id, user: bobWithAddresses },
      ],
    });
    const update = record({
      updatedAt: "2026-10-01T13:05:00.000Z",
      status: "DONE",
      assignee: bobRedacted.id,
      assigneeUser: bobRedacted,
      assignees: [{ userId: bobRedacted.id, user: bobRedacted }],
    });

    const merged = mergeBounty(current, update, {
      preservePayoutAddresses: true,
    });

    assert.deepEqual(merged.assigneeUser, {
      ...bobRedacted,
      UA_address: "u1bob-mainnet-address",
      z_address: "zs1bob-testnet-address",
    });
    assert.equal(merged.assigneeUser.email, undefined);
    assert.deepEqual(merged.assignees, [
      {
        userId: "bob",
        user: {
          ...bobRedacted,
          UA_address: "u1bob-mainnet-address",
          z_address: "zs1bob-testnet-address",
        },
      },
    ]);
  });

  test(`${label}: unassigning via assigneeUser: null clears assigneeUser and does not leak unstripped private fields`, () => {
    const alice = {
      id: "alice",
      name: "Alice",
      email: "alice@example.invalid",
      UA_address: "u1alice-mainnet-address",
      z_address: "zs1alice-testnet-address",
    };

    const current = record({ assignee: alice.id, assigneeUser: alice });
    const update = record({
      updatedAt: "2026-10-01T13:05:00.000Z",
      status: "TO_DO",
      assignee: null,
      assigneeUser: null,
      assignees: [],
    });

    for (const preservePayoutAddresses of [false, true]) {
      const merged = mergeBounty(current, update, { preservePayoutAddresses });
      assert.equal(merged.assignee, null);
      assert.equal(merged.assigneeUser, undefined);
      assert.equal("assigneeUser" in merged, false);
    }
  });

  test(`${label}: clearing scalar assignee without assigneeUser (approve release) drops stale assigneeUser`, () => {
    const creator = {
      id: "creator-1",
      name: "Hunter",
      email: "hunter@example.invalid",
      UA_address: "u1hunter-address",
    };
    const current = record({
      isApproved: false,
      isPrivate: true,
      assignee: creator.id,
      assigneeUser: creator,
    });
    const update = record({
      updatedAt: "2026-10-01T13:05:00.000Z",
      isApproved: true,
      isPrivate: false,
      assignee: null,
    });

    const merged = mergeBounty(current, update, {
      preservePayoutAddresses: true,
    });
    assert.equal(merged.assignee, null);
    assert.equal(merged.assigneeUser, undefined);
  });

  test(`${label}: changing scalar assignee without assigneeUser drops the mismatched previous assigneeUser`, () => {
    const alice = {
      id: "alice",
      name: "Alice",
      UA_address: "u1alice-address",
    };
    const current = record({ assignee: "alice", assigneeUser: alice });
    const update = record({
      updatedAt: "2026-10-01T13:05:00.000Z",
      assignee: "bob",
    });

    const merged = mergeBounty(current, update, {
      preservePayoutAddresses: true,
    });
    assert.equal(merged.assignee, "bob");
    assert.equal(merged.assigneeUser, undefined);
  });

  test(`${label}: same-user update preserves omitted admin payout addresses while respecting explicit null clearing`, () => {
    const alice = {
      id: "alice",
      name: "Alice",
      email: "alice@example.invalid",
      UA_address: "u1alice-mainnet-address",
      z_address: "zs1alice-testnet-address",
    };
    const current = record({ assignee: "alice", assigneeUser: alice });

    const redactedUpdate = record({
      updatedAt: "2026-10-01T13:05:00.000Z",
      status: "IN_REVIEW",
      assigneeUser: { id: "alice", name: "Alice", nickname: "ali" },
    });
    const adminMerged = mergeBounty(current, redactedUpdate, {
      preservePayoutAddresses: true,
    });
    assert.deepEqual(adminMerged.assigneeUser, {
      id: "alice",
      name: "Alice",
      nickname: "ali",
      UA_address: "u1alice-mainnet-address",
      z_address: "zs1alice-testnet-address",
    });

    const viewerMerged = mergeBounty(current, redactedUpdate, {
      preservePayoutAddresses: false,
    });
    assert.deepEqual(viewerMerged.assigneeUser, {
      id: "alice",
      name: "Alice",
      nickname: "ali",
    });

    const clearedAddressUpdate = record({
      updatedAt: "2026-10-01T13:06:00.000Z",
      assigneeUser: {
        id: "alice",
        name: "Alice",
        UA_address: null,
        z_address: null,
      },
    });
    const clearedMerged = mergeBounty(current, clearedAddressUpdate, {
      preservePayoutAddresses: true,
    });
    assert.equal(clearedMerged.assigneeUser.UA_address, null);
    assert.equal(clearedMerged.assigneeUser.z_address, null);
  });

  test(`${label}: explicit undefined user fields still strip private data from the retained user`, () => {
    const alice = {
      id: "alice",
      name: "Alice",
      email: "alice@example.invalid",
      UA_address: "u1alice-address",
      z_address: "zs1alice-address",
    };
    const current = record({ assignee: "alice", assigneeUser: alice });
    const update = record({
      updatedAt: "2026-10-01T13:05:00.000Z",
      assigneeUser: undefined,
    });

    const merged = mergeBounty(current, update, {
      preservePayoutAddresses: false,
    });
    assert.deepEqual(merged.assigneeUser, { id: "alice", name: "Alice" });
  });

  test(`${label}: malformed updatedAt timestamps are rejected`, () => {
    const current = record({ status: "IN_PROGRESS" });
    const badUpdate = record({ updatedAt: "not-a-timestamp", status: "DONE" });
    assert.equal(mergeBounty(current, badUpdate), current);
  });

  test(`${label}: createdByUser obeys the same cross-user isolation and null-clearing rules`, () => {
    const creatorA = {
      id: "creator-a",
      name: "Creator A",
      email: "a@example.invalid",
      UA_address: "u1creator-a-address",
      z_address: "zs1creator-a-address",
    };
    const creatorB = {
      id: "creator-b",
      name: "Creator B",
      nickname: null,
      avatar: null,
    };
    const current = record({
      createdBy: creatorA.id,
      createdByUser: creatorA,
    });

    const swapped = mergeBounty(
      current,
      record({
        updatedAt: "2026-10-01T13:05:00.000Z",
        createdBy: creatorB.id,
        createdByUser: creatorB,
      }),
      { preservePayoutAddresses: true },
    );
    assert.deepEqual(swapped.createdByUser, creatorB);
    assert.equal(swapped.createdByUser.UA_address, undefined);

    const cleared = mergeBounty(
      current,
      record({
        updatedAt: "2026-10-01T13:06:00.000Z",
        createdBy: null,
        createdByUser: null,
      }),
    );
    assert.equal(cleared.createdByUser, undefined);
    assert.equal("createdByUser" in cleared, false);
  });
}
