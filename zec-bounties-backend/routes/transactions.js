const express = require("express");
const prisma = require("../prisma/client");
// Discord bot state notice, sent when a payment is confirmed
const { notifyBountyState } = require("../utils/discord/discordAssignWebhook");
const router = express.Router();
const { authenticate, isAdmin } = require("../middleware/auth");
const executeZingoQuickSend = require("../utils/zingo/zingoLibQuickSend.js");
const { initZcashOnce } = require("../zcash/init");
const executeZingoCliTransactions = require("../utils/zingo/zingoLibTransactions.js");
const executeZingoCliAddresses = require("../utils/zingo/zingoLibAddresses.js");
const {
  getLatestZcashParams,
  getDefaultZcashParams,
} = require("../helpers/zcash/zcashHelper.js");
const executeZingoCliSync = require("../utils/zingo/zingoLibSync.js");
const executeZingoCliRescan = require("../utils/zingo/zingoLibRescan.js");
const executeZingoCliRecoveryInfo = require("../utils/zingo/zingoLibRecoveryInfo.js");
const executeZingoCliQuit = require("../utils/zingo/zingoLibQuit.js");
const executeZingoCliBalance = require("../utils/zingo/zingoLibBalance.js");
const { resolvePayingWallet } = require("../helpers/zcash/resolvePayingWallet");
const { invalidateBounty } = require("../utils/bountyHelpers");
const executeZingoCliInfo = require("../utils/zingo/zingoLibInfo");
const { randomUUID } = require("crypto");

const { sendRealtimeUpdate, sendToUser } = require("../middleware/websocket");
const {
  loadDecidedProposals,
  consumeProposals,
  itemFor,
} = require("../utils/payoutProposals");

const path = require("path");

const MAX_WALLETS_PER_USER = 25;

// BigInt doesn't survive res.json; total ZEC supply in zatoshis still fits a
// double, so Number is safe for amounts.
const serializeTxRecord = (record) => ({
  ...record,
  amountZat: Number(record.amountZat),
});

// Clean failure before anything reached the network: record it, put the
// bounties back in the payable set, and put their approved rounds back to DECIDED.
async function releaseClaim(batchKey, bountyIds, errorDetail, raw) {
  await prisma.$transaction([
    prisma.transaction.updateMany({
      where: { batchKey },
      data: {
        status: "FAILED",
        errorDetail: errorDetail || null,
        rawResult: raw || null,
        settledAt: new Date(),
      },
    }),
    prisma.bounty.updateMany({
      where: { id: { in: bountyIds } },
      data: { paymentInFlight: false },
    }),
    prisma.payoutProposal.updateMany({
      where: { bountyIds: { hasSome: bountyIds }, status: "EXECUTED" },
      data: { status: "DECIDED", executedAt: null },
    }),
  ]);
  await Promise.all(bountyIds.map((id) => invalidateBounty(id)));
}

// The requesting admin's default wallet, created on first use. Re-read after
// init (as GET /api/zcash/info does) so a command never runs with null params.
async function defaultWalletParams(userId, { create = true } = {}) {
  let params = await getDefaultZcashParams(userId);
  if (!params && create) {
    await initZcashOnce(userId, "Main");
    params = await getDefaultZcashParams(userId);
  }
  return params;
}

const noWallet = (res) =>
  res
    .status(404)
    .json({ success: false, message: "No Zcash wallet available" });

async function notifyAdmins(type, payload, excludeUserId) {
  try {
    const admins = await prisma.user.findMany({
      where: { role: "ADMIN" },
      select: { id: true },
    });
    sendRealtimeUpdate(
      type,
      payload,
      excludeUserId,
      admins.map((a) => a.id),
    );
  } catch (err) {
    console.error(`Realtime ${type} not sent:`, err);
  }
}

// List transactions (Admin)
router.get("/", authenticate, isAdmin, async (req, res) => {
  const params = await defaultWalletParams(req.user.id, { create: false });
  if (!params) return noWallet(res);
  const txs = await executeZingoCliTransactions(params);

  // ✅ Send transactions only to the requesting admin
  sendToUser(req.user.id, "transactions_fetched", { transactions: txs });

  res.json({
    transactions: txs,
    chain: params?.chain,
    serverUrl: params?.serverUrl,
  });
});

router.get("/rescan", authenticate, isAdmin, async (req, res) => {
  const params = await defaultWalletParams(req.user.id);
  if (!params) return noWallet(res);
  // await executeZingoCliQuit("quit", params);
  await executeZingoCliRescan("rescan", params);

  res.json("Rescan started");
});

router.get("/sync-status", authenticate, isAdmin, async (req, res) => {
  const params = await defaultWalletParams(req.user.id);
  if (!params) return noWallet(res);
  const data = await executeZingoCliSync("sync status", params);

  const syncStatusJson = data;

  // ✅ Send balance only to the requesting admin (not broadcast)
  sendToUser(req.user.id, "sync_status", { data });

  res.json(syncStatusJson);
});

router.get("/balance", authenticate, isAdmin, async (req, res) => {
  const params = await defaultWalletParams(req.user.id);
  if (!params) return noWallet(res);
  try {
    const data = await executeZingoCliBalance("balance", params);
    // Send balance only to the requesting admin (not broadcast)
    sendToUser(req.user.id, "balance_fetched", { balance: data });
    res.json(data);
  } catch (err) {
    console.error("balance failed:", err.message);
    res.status(503).json({
      error: "Balance unavailable",
      details: err.message,
    });
  }
});

router.post("/accounts", authenticate, isAdmin, async (req, res) => {
  const accountName =
    typeof req.body?.accountName === "string"
      ? req.body.accountName.trim()
      : "";

  if (!accountName) {
    return res.status(400).json({ error: "accountName is required" });
  }

  try {
    const existing = await prisma.zcashParams.findFirst({
      where: { ownerId: req.user.id, accountName, teamId: null },
      select: { id: true },
    });
    if (!existing) {
      const walletCount = await prisma.zcashParams.count({
        where: { ownerId: req.user.id },
      });
      if (walletCount >= MAX_WALLETS_PER_USER) {
        return res.status(429).json({
          error: `Wallet limit reached (${MAX_WALLETS_PER_USER}). Delete an existing wallet before adding another.`,
        });
      }
    }

    const params = await initZcashOnce(req.user.id, accountName);

    // ✅ Send account created only to the requesting user
    sendToUser(req.user.id, "account_created", { accountName, params });

    res.json({ message: `Account "${accountName}" initialized`, params });
  } catch (err) {
    res
      .status(500)
      .json({ error: err.status ? err.message : "Internal server error" });
  }
});

// List addresses (Admin)
router.get("/addresses", authenticate, isAdmin, async (req, res) => {
  const params = await defaultWalletParams(req.user.id, { create: false });
  if (!params) return noWallet(res);
  const status = await executeZingoCliSync("sync status", params);
  console.log("status-add", status);

  const addresses = await executeZingoCliAddresses("addresses", params);

  try {
    const result = addresses[0].encoded_address;
    console.log("addresses", result);

    // ✅ Send addresses only to the requesting admin (not broadcast)
    sendToUser(req.user.id, "addresses_fetched", { addresses });

    res.json(addresses);
  } catch {
    res.json("Error in the Address");
  }
});

router.post("/authorize-payment", authenticate, isAdmin, async (req, res) => {
  try {
    const { bountyIds } = req.body; // array of selected bounty IDs from admin

    if (!bountyIds || !Array.isArray(bountyIds) || bountyIds.length === 0) {
      return res
        .status(400)
        .json({ error: "No bounties selected for payment" });
    }

    // Resolve the acting admin's default wallet
    const adminWallet = await getDefaultZcashParams(req.user.id);

    if (!adminWallet) {
      return res.status(400).json({
        error:
          "No default wallet configured. Please set a default wallet in settings before authorizing payments.",
      });
    }

    // Joining a team makes the team wallet the member's default, so an admin
    // in a team would otherwise pay platform bounties from team funds.
    if (adminWallet.teamId) {
      return res.status(400).json({
        error:
          "Your default wallet is a team wallet. Please set a personal wallet as default before authorizing payments.",
      });
    }

    const bountyChainForWallet =
      adminWallet.chain === "mainnet" ? "MAIN" : "TEST";

    // Fetch the selected bounties with their assignees. Team bounties are
    // paid from the team wallet (POST /api/teams/:teamId/wallet/authorize-payment),
    // and exported bounties outside the app (Export Completed).
    const bounties = await prisma.bounty.findMany({
      where: {
        id: { in: bountyIds },
        teamId: null,
        status: "DONE",
        isPaid: false,
        isApproved: true,
        paymentInFlight: false,
        exportedAt: null,
      },
      include: {
        assigneeUser: {
          select: {
            id: true,
            name: true,
            z_address: true,
            UA_address: true,
            ofacVerified: true,
          },
        },
      },
    });

    const chainMismatches = bounties.filter(
      (b) => b.chain !== bountyChainForWallet,
    );
    if (chainMismatches.length > 0) {
      return res.status(400).json({
        error: `Chain mismatch: your default wallet is on ${adminWallet.chain} but ${chainMismatches.length} selected bounty/ies are on ${bountyChainForWallet === "MAIN" ? "testnet" : "mainnet"}. Switch your default wallet or deselect those bounties.`,
        mismatched: chainMismatches.map((b) => ({
          id: b.id,
          title: b.title,
          chain: b.chain,
        })),
      });
    }

    if (bounties.length === 0) {
      return res.status(400).json({
        error:
          "None of the selected bounties are eligible for payment (must be DONE, approved, unpaid, and not exported)",
      });
    }

    // Build payment list, skipping any bounty whose assignee has no z_address
    const paymentList = [];
    const skipped = [];

    const { usable, rejected } = await loadDecidedProposals(
      prisma,
      bounties,
      req.user.id,
    );

    for (const bounty of bounties) {
      const proposal = usable.get(bounty.id);
      if (!proposal) {
        skipped.push({
          id: bounty.id,
          title: bounty.title,
          reason:
            rejected.get(bounty.id) ||
            "No decided payout round (needs approvals)",
        });
        continue;
      }
      const payoutAddress = itemFor(proposal, bounty.id).recipient;

      if (!payoutAddress) {
        skipped.push({
          id: bounty.id,
          title: bounty.title,
          reason: `Assignee has no ${bounty.chain === "MAIN" ? "UA address" : "z_address"}`,
        });
        continue;
      }

      paymentList.push({
        address: payoutAddress,
        amount: Math.round(bounty.bountyAmount * 1e8), // zatoshis
        memo: `Bounty: ${bounty.title} (ID: ${bounty.id})`,
        bountyId: bounty.id,
        chain: bounty.chain,
      });
    }

    if (paymentList.length === 0) {
      return res.status(400).json({
        error:
          "No payable bounties — all selected assignees are missing z_addresses",
        skipped,
      });
    }

    // ── Claim before send ───────────────────────────────────────────────
    // Flip paymentInFlight -> true and write PENDING Transaction rows, all
    // in one DB transaction, BEFORE anything is sent. The where-clause here
    // is the compare-and-swap: if another request already claimed any of
    // these bounties, `count` comes back lower than expected and we throw
    // to force a rollback (an interactive transaction commits on return,
    // so bailing with a plain return would still commit a partial claim).
    const payableIds = paymentList.map((p) => p.bountyId);
    const batchKey = randomUUID();
    const claimConflict = new Error("claim-conflict");

    try {
      await prisma.$transaction(async (tx) => {
        const result = await tx.bounty.updateMany({
          where: {
            id: { in: payableIds },
            teamId: null,
            status: "DONE",
            isApproved: true,
            isPaid: false,
            paymentInFlight: false,
            exportedAt: null,
          },
          data: { paymentInFlight: true },
        });

        if (result.count !== payableIds.length) throw claimConflict;
        await consumeProposals(
          tx,
          paymentList.map((p) => usable.get(p.bountyId)),
          claimConflict,
          req.user.id,
        );

        await tx.transaction.createMany({
          data: paymentList.map((p) => ({
            bountyId: p.bountyId,
            amountZat: BigInt(p.amount),
            toAddress: p.address,
            memo: p.memo,
            batchKey,
          })),
        });
      });
    } catch (err) {
      if (err !== claimConflict) throw err;
      return res.status(409).json({
        error:
          "Some of the selected bounties are no longer eligible for payment (already paid, in flight or exported). Refresh and try again.",
      });
    }

    console.log(
      `💸 Paying ${paymentList.length} bounties from wallet "${adminWallet.accountName}" (admin: ${req.user.id}, batch: ${batchKey})`,
    );

    // ── Send ─────────────────────────────────────────────────────────────
    let sendResult;
    try {
      sendResult = await executeZingoQuickSend(paymentList, adminWallet);
    } catch (err) {
      // quicksend only rejects before anything is written to the wallet
      // (missing binary, spawn failure, malformed address, a process with
      // unattributed output pending) — nothing was sent. 503: the request
      // is safe to retry.
      await releaseClaim(batchKey, payableIds, err.message);
      return res.status(503).json({
        success: false,
        error: "Payment failed before sending",
        details: err.message,
      });
    }

    if (sendResult.error) {
      // Structured failure from the tool — nothing was broadcast, safe to
      // release the claim so these bounties become payable again.
      console.error("❌ Zingo payment error:", sendResult.error);

      await releaseClaim(
        batchKey,
        payableIds,
        sendResult.error,
        sendResult.raw,
      );

      return res.status(422).json({
        success: false,
        error: "Payment failed",
        details: sendResult.error,
      });
    }

    if (!(sendResult.txids?.length > 0)) {
      // No txid, no error: the send may or may not be on-chain. Only a txid
      // proves payment, so keep the bounties locked against a retry that
      // could double-pay and hand the decision to a human
      // (POST /records/:id/resolve) once the wallet history is checked.
      console.error(
        `⚠️ UNKNOWN payment outcome for batch ${batchKey} (bounties: ${payableIds.join(", ")})`,
      );
      await prisma.transaction.updateMany({
        where: { batchKey },
        data: {
          status: "UNKNOWN",
          rawResult: sendResult.raw || null,
          errorDetail: sendResult.timedOut
            ? "Timed out waiting for zingo output; the transaction may still have been broadcast"
            : "Zingo produced no recognizable outcome",
        },
      });
      await Promise.all(payableIds.map((id) => invalidateBounty(id)));

      return res.status(502).json({
        success: false,
        outcome: "unknown",
        error: "Payment outcome unknown — the send may have completed",
        details:
          "The wallet didn't confirm the send. These bounties are locked and will NOT be auto-retried. Check the wallet's transaction history before taking further action.",
        batchKey,
      });
    }

    // ── Clean success ────────────────────────────────────────────────────
    // One shielded tx normally covers the whole batch, so every row gets the
    // first txid; the full output stays in rawResult in case zingo split it.
    const txid = sendResult.txids[0];
    const paidAt = new Date();

    await prisma.$transaction([
      prisma.transaction.updateMany({
        where: { batchKey },
        data: {
          status: "BROADCAST",
          txid,
          rawResult: sendResult.raw || null,
          settledAt: paidAt,
        },
      }),
      prisma.bounty.updateMany({
        where: { id: { in: payableIds } },
        data: {
          isPaid: true,
          paymentAuthorized: true,
          paidAt,
          paymentInFlight: false,
        },
      }),
    ]);
    await Promise.all(payableIds.map((id) => invalidateBounty(id)));
    // Fire-and-forget: let the Discord bot know these bounties are paid
    payableIds.forEach((id) => notifyBountyState(prisma, id));

    await notifyAdmins(
      "payment_authorized",
      {
        bountyIds: payableIds,
        txids: sendResult.txids,
        paidCount: payableIds.length,
        skippedCount: skipped.length,
        skipped,
        walletAccountName: adminWallet.accountName,
        batchKey,
      },
      req.user.id,
    );

    // The panel reads txids for its "Payment sent — tx …" toast.
    res.json({
      success: true,
      txids: sendResult.txids,
      batchKey,
      paidCount: payableIds.length,
      skipped,
    });
  } catch (error) {
    console.error("Error in authorize-payment:", error);
    res
      .status(500)
      .json({ error: error.status ? error.message : "Internal server error" });
  }
});

// Durable payout records (DB) — as opposed to GET / above, which is the live
// wallet history and knows nothing about bounties.
router.get("/records", authenticate, isAdmin, async (req, res) => {
  try {
    const records = await prisma.transaction.findMany({
      where: { bounty: { teamId: null } },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        bounty: {
          select: {
            id: true,
            title: true,
            chain: true,
            assigneeUser: { select: { id: true, name: true, nickname: true } },
          },
        },
      },
    });

    res.json({ records: records.map(serializeTxRecord) });
  } catch (error) {
    console.error("Error fetching payment records:", error);
    res
      .status(500)
      .json({ error: error.status ? error.message : "Internal server error" });
  }
});

// Manual settlement for a send whose outcome we couldn't observe: an
// UNKNOWN row left by a quicksend timeout. The admin checks the wallet
// history and tells us what actually happened.
//
// Only UNKNOWN is resolvable. A PENDING row is NOT: its send may still be
// queued behind other sends on the shared wallet process, and the send's
// own timeout does not start until it is written, so age says nothing about
// whether it is still live. Reopening a PENDING bounty could double-pay one
// whose send later goes through. Recovering a genuinely-stuck PENDING row
// needs positive evidence the sender cannot run (a durable attempt/lease),
// which is out of scope here.
router.post("/records/:id/resolve", authenticate, isAdmin, async (req, res) => {
  try {
    const { outcome, txid, confirm } = req.body;

    if (outcome !== "broadcast" && outcome !== "failed") {
      return res
        .status(400)
        .json({ error: 'outcome must be "broadcast" or "failed"' });
    }
    if (
      outcome === "broadcast" &&
      (typeof txid !== "string" || !/^[0-9a-f]{64}$/i.test(txid.trim()))
    ) {
      return res.status(400).json({
        error:
          "A 64-character hex txid from the wallet history is required to resolve as broadcast",
      });
    }
    // "failed" re-opens the bounty for payment; if the send did go out, the
    // next payout pays it twice. Make the caller say they checked.
    if (outcome === "failed" && confirm !== true) {
      return res.status(400).json({
        error:
          "Resolving as failed re-opens the bounty for payment. Pass confirm: true after checking the wallet history.",
      });
    }

    const record = await prisma.transaction.findUnique({
      where: { id: req.params.id },
      include: { bounty: { select: { teamId: true } } },
    });
    if (!record || record.bounty?.teamId) {
      return res.status(404).json({ error: "Payment record not found" });
    }
    if (record.status !== "UNKNOWN") {
      // PENDING is deliberately excluded (see the note above); everything
      // else is already settled.
      return res.status(409).json({
        error:
          record.status === "PENDING"
            ? "This send may still be in flight and cannot be resolved manually yet"
            : `Record is already settled (${record.status})`,
      });
    }

    const settledAt = new Date();
    const alreadySettled = new Error("already-settled");

    try {
      await prisma.$transaction(async (tx) => {
        // Compare-and-swap on UNKNOWN, so two admins resolving the same
        // record can't both apply (one paying, one re-opening).
        const { count } = await tx.transaction.updateMany({
          where: { id: record.id, status: "UNKNOWN" },
          data:
            outcome === "broadcast"
              ? {
                  status: "BROADCAST",
                  txid: txid.trim().toLowerCase(),
                  settledAt,
                }
              : {
                  status: "FAILED",
                  settledAt,
                  errorDetail: "Resolved manually: not found in wallet history",
                },
        });
        if (count !== 1) throw alreadySettled;

        await tx.bounty.update({
          where: { id: record.bountyId },
          data:
            outcome === "broadcast"
              ? {
                  isPaid: true,
                  paymentAuthorized: true,
                  paidAt: settledAt,
                  paymentInFlight: false,
                }
              : { paymentInFlight: false },
        });
        if (outcome === "failed")
          await tx.payoutProposal.updateMany({
            where: { bountyIds: { has: record.bountyId }, status: "EXECUTED" },
            data: { status: "CANCELLED" },
          });
      });
    } catch (err) {
      if (err !== alreadySettled) throw err;
      return res
        .status(409)
        .json({ error: "Record was settled by another request; refresh" });
    }

    await invalidateBounty(record.bountyId);
    res.json({ success: true });
    // Only a confirmed payment (broadcast) is sent to the bot; failed or unknown outcomes are not
    if (outcome === "broadcast") notifyBountyState(prisma, record.bountyId);
  } catch (error) {
    console.error("Error resolving payment record:", error);
    res
      .status(500)
      .json({ error: error.status ? error.message : "Internal server error" });
  }
});

module.exports = router;
