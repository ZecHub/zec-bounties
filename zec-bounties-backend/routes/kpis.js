const express = require("express");
const { PrismaClient } = require("@prisma/client");
const router = express.Router();
const { authenticate, isAdmin } = require("../middleware/auth");
const { delCache } = require("../utils/cache");
const prisma = new PrismaClient();

// Helper function to generate completedAt filter based on timeRange
function getCompletedAtFilter(timeRange) {
  if (!timeRange || timeRange === "all") {
    return {};
  }

  const now = new Date();
  let fromDate;

  if (timeRange === "30d") {
    fromDate = new Date(now.setDate(now.getDate() - 30));
  } else if (timeRange === "90d") {
    fromDate = new Date(now.setDate(now.getDate() - 90));
  } else {
    return {};
  }

  return {
    completedAt: {
      gte: fromDate,
      not: null,
    },
  };
}

function getChainFilter(chain) {
  if (chain === "TEST") return { chain: "TEST" };
  if (chain === "ALL") return {};
  return { chain: "MAIN" };
}

// Accumulate whole zatoshis so 0.1 + 0.2 and 0.15 + 0.15 tie, even
// when the client re-sorts the returned ZEC amounts.
const ZATS_PER_ZEC = 1e8;
function recordCompletion(stats, amount) {
  stats.completed += 1;
  stats.earnedZats += Math.round((amount || 0) * ZATS_PER_ZEC);
}

function rankContributors(statsByUser) {
  return Array.from(statsByUser.values(), ({ earnedZats, ...stats }) => ({
    ...stats,
    totalEarned: earnedZats / ZATS_PER_ZEC,
  })).sort(byRank);
}

// Helper: deterministic total order for ranking contributors.
function byRank(a, b) {
  return (
    b.completed - a.completed ||
    b.totalEarned - a.totalEarned ||
    b.submitted - a.submitted ||
    a.id.localeCompare(b.id)
  );
}

/** Strip wallet addresses for non-admin clients. Rank/badges/counts stay. */
function visibilityFlag(raw, key) {
  return !!(raw && typeof raw === "object" && raw[key] === true);
}

const flag = (raw, key, fallback) =>
  raw && typeof raw[key] === "boolean" ? raw[key] : fallback;

function redactContributorsForClient(rows, isAdminUser) {
  return rows.map((u) => {
    const showEarnings = visibilityFlag(u.profileVisibility, "showEarnings");
    const base = {
      ...u,
      showEarnings,
    };
    delete base.profileVisibility;
    if (isAdminUser) return base;
    const { UA_address, z_address, ...rest } = base;
    // Public clients only receive the ZEC total when the user opted in.
    const pv = u.profileVisibility;
    if (!showEarnings) rest.totalEarned = null;
    if (!flag(pv, "showDisplayName", true)) {
      rest.name = "Anonymous contributor";
      rest.nickname = null;
    }
    if (!flag(pv, "showAvatar", true)) rest.avatar = null;
    if (!flag(pv, "showCompleted", false)) {
      rest.completed = null;
      rest.submitted = null;
      rest.cancelled = null;
    }
    if (!flag(pv, "showBadges", false)) rest.badges = [];
    if (!flag(pv, "showAddressType", false)) {
      rest.addressType = null;
      rest.receivers = null;
    }

    return rest;
  });
}

// GET /api/kpis/top-contributors
// Any logged-in user can read ranks/badges/counts.
// Admins also receive UA_address for address-type icons on /admin/kpis.
router.get("/top-contributors", authenticate, async (req, res) => {
  try {
    const isAdminUser = req.user?.role === "ADMIN";
    // Non-admins cannot request the full user dump
    const showAll = req.query.all === "true" && isAdminUser;
    const timeRange = req.query.timeRange || "all";
    const completedAtFilter = getCompletedAtFilter(timeRange);
    const chainFilter = getChainFilter(req.query.chain);

    if (showAll) {
      const allUsers = await prisma.user.findMany({
        select: {
          id: true,
          name: true,
          nickname: true,
          avatar: true,
          UA_address: true,
          z_address: true,
          role: true,
          badges: true,
          profileVisibility: true,
        },
      });

      const userMap = new Map();

      allUsers.forEach((u) => {
        const hasUA = !!u.UA_address;
        const hasZ = !!u.z_address;

        // App allows UA or z-address, not both. Lone z-address => Sapling-only.
        let addressType = "None";
        let receivers = {
          transparent: false,
          sapling: false,
          ironwood: false,
        };
        if (hasUA && hasZ) {
          // Should not happen; prefer UA for type, client may refine via WASM
          addressType = "UA only";
        } else if (hasUA) {
          addressType = "UA only"; // refined on admin client via WASM
        } else if (hasZ) {
          addressType = "Sapling";
          receivers = {
            transparent: false,
            sapling: true,
            ironwood: false,
          };
        }

        const userBadges = Array.isArray(u.badges) ? [...u.badges] : [];

        if (u.role === "ADMIN") {
          if (!userBadges.includes("dao-member")) {
            userBadges.push("dao-member");
          }

          if (!userBadges.includes("admin")) {
            userBadges.push("admin");
          }
        }

        userMap.set(u.id, {
          id: u.id,
          name: u.name || "Unknown",
          nickname: u.nickname || null,
          avatar: u.avatar || null,
          UA_address: u.UA_address || null,
          z_address: u.z_address || null,
          addressType,
          receivers,
          badges: userBadges,
          profileVisibility: u.profileVisibility,
          completed: 0,
          cancelled: 0,
          submitted: 0,
          earnedZats: 0,
        });
      });

      const userBounties = await prisma.bounty.findMany({
        where: {
          assignee: { not: null },
          ...chainFilter,
        },
        select: {
          assignee: true,
          status: true,
          bountyAmount: true,
          completedAt: true,
        },
      });

      userBounties.forEach((bounty) => {
        const stats = userMap.get(bounty.assignee);
        if (!stats) return;

        stats.submitted += 1;

        if (bounty.status === "CANCELLED") {
          stats.cancelled += 1;
          return;
        }

        const isCompleted = bounty.status === "DONE" && bounty.completedAt;

        if (!isCompleted) return;

        if (completedAtFilter.completedAt) {
          if (
            new Date(bounty.completedAt) < completedAtFilter.completedAt.gte
          ) {
            return;
          }
        }

        recordCompletion(stats, bounty.bountyAmount);
      });

      const sorted = rankContributors(userMap);
      return res.json(redactContributorsForClient(sorted, isAdminUser));
    }

    const bounties = await prisma.bounty.findMany({
      where: {
        assignee: { not: null },
        ...chainFilter,
      },
      select: {
        assignee: true,
        status: true,
        bountyAmount: true,
        completedAt: true,
        assigneeUser: {
          select: {
            id: true,
            name: true,
            nickname: true,
            avatar: true,
            UA_address: true,
            z_address: true,
            role: true,
            badges: true,
            profileVisibility: true,
          },
        },
      },
    });

    const userStats = new Map();

    bounties.forEach((bounty) => {
      if (!bounty.assigneeUser) return;

      const userId = bounty.assigneeUser.id;

      if (!userStats.has(userId)) {
        const hasUA = !!bounty.assigneeUser.UA_address;
        const hasZ = !!bounty.assigneeUser.z_address;

        let addressType = "None";
        let receivers = {
          transparent: false,
          sapling: false,
          ironwood: false,
        };
        if (hasUA && hasZ) {
          addressType = "UA only";
        } else if (hasUA) {
          addressType = "UA only";
        } else if (hasZ) {
          addressType = "Sapling";
          receivers = {
            transparent: false,
            sapling: true,
            ironwood: false,
          };
        }

        const userBadges = Array.isArray(bounty.assigneeUser.badges)
          ? [...bounty.assigneeUser.badges]
          : [];

        if (bounty.assigneeUser.role === "ADMIN") {
          if (!userBadges.includes("dao-member")) {
            userBadges.push("dao-member");
          }

          if (!userBadges.includes("admin")) {
            userBadges.push("admin");
          }
        }

        userStats.set(userId, {
          id: userId,
          name: bounty.assigneeUser.name || "Unknown",
          nickname: bounty.assigneeUser.nickname || null,
          avatar: bounty.assigneeUser.avatar || null,
          UA_address: bounty.assigneeUser.UA_address || null,
          z_address: bounty.assigneeUser.z_address || null,
          addressType,
          receivers,
          badges: userBadges,
          profileVisibility: bounty.assigneeUser.profileVisibility,
          completed: 0,
          submitted: 0,
          cancelled: 0,
          earnedZats: 0,
        });
      }

      const stats = userStats.get(userId);

      stats.submitted += 1;

      if (bounty.status === "CANCELLED") {
        stats.cancelled += 1;
        return;
      }

      const isCompleted = bounty.status === "DONE" && bounty.completedAt;

      if (!isCompleted) return;

      if (completedAtFilter.completedAt) {
        if (new Date(bounty.completedAt) < completedAtFilter.completedAt.gte) {
          return;
        }
      }

      recordCompletion(stats, bounty.bountyAmount);
    });

    const sorted = rankContributors(userStats).slice(0, 25);

    res.json(redactContributorsForClient(sorted, isAdminUser));
  } catch (error) {
    console.error("Error in /top-contributors:", error);
    res.status(500).json({ error: "Failed to fetch data" });
  }
});

// GET /api/kpis/contributors-over-time (aggregate only — safe for any logged-in user)
router.get(
  "/contributors-over-time",
  authenticate,
  isAdmin,
  async (req, res) => {
    try {
      const chainFilter = getChainFilter(req.query.chain);

      const completedBounties = await prisma.bounty.findMany({
        where: {
          status: "DONE",
          ...chainFilter,
          completedAt: { not: null },
        },
        select: {
          completedAt: true,
          assignee: true,
        },
        orderBy: {
          completedAt: "asc",
        },
      });

      const monthlyData = new Map();

      completedBounties.forEach((bounty) => {
        if (!bounty.completedAt) return;

        const date = new Date(bounty.completedAt);
        const monthKey = date.toISOString().slice(0, 7);

        if (!monthlyData.has(monthKey)) {
          monthlyData.set(monthKey, new Set());
        }

        if (bounty.assignee != null) {
          monthlyData.get(monthKey).add(bounty.assignee);
        }
      });

      const result = [];
      let cumulative = new Set();

      const sortedMonths = Array.from(monthlyData.keys()).sort();

      sortedMonths.forEach((month) => {
        const contributorsThisMonth = monthlyData.get(month);

        contributorsThisMonth.forEach((id) => cumulative.add(id));

        result.push({
          month,
          cumulativeContributors: cumulative.size,
        });
      });

      res.json(result);
    } catch (error) {
      console.error("Error in /contributors-over-time:", error);
      res.status(500).json({ error: "Failed to fetch data" });
    }
  },
);

router.get("/zec-usd-monthly", authenticate, isAdmin, async (req, res) => {
  try {
    const rows = await prisma.$queryRaw`
      SELECT
        to_char(month, 'YYYY-MM') AS month,
        avg_usd::float8           AS "avgUsd",
        close_usd::float8         AS "closeUsd",
        provisional
      FROM zec_usd_monthly
      ORDER BY month
    `;
    res.json(rows);
  } catch (error) {
    console.error("Failed to load zec_usd_monthly:", error);
    res.status(500).json({ error: "Failed to load USD prices" });
  }
});

// GET /api/kpis/average-earnings-over-time (aggregates only — any logged-in user)
router.get(
  "/average-earnings-over-time",
  authenticate,
  isAdmin,
  async (req, res) => {
    try {
      const timeRange = req.query.timeRange || "all";
      const completedAtFilter = getCompletedAtFilter(timeRange);
      const chainFilter = getChainFilter(req.query.chain);

      const completedBounties = await prisma.bounty.findMany({
        where: {
          status: "DONE",
          ...chainFilter,
          completedAt: { not: null },
          ...completedAtFilter,
        },
        select: {
          completedAt: true,
          bountyAmount: true,
          assignee: true,
        },
        orderBy: {
          completedAt: "asc",
        },
      });

      if (completedBounties.length === 0) {
        return res.json([]);
      }

      const monthlyData = new Map();

      completedBounties.forEach((bounty) => {
        if (!bounty.completedAt) return;

        const date = new Date(bounty.completedAt);
        const monthKey = date.toISOString().slice(0, 7);

        if (!monthlyData.has(monthKey)) {
          monthlyData.set(monthKey, {
            totalPaid: 0,
            earners: new Set(),
            earningsList: [],
          });
        }

        const monthStats = monthlyData.get(monthKey);

        monthStats.totalPaid += bounty.bountyAmount || 0;
        monthStats.earners.add(bounty.assignee);
        monthStats.earningsList.push(bounty.bountyAmount || 0);
      });

      const result = [];

      for (const [month, stats] of monthlyData.entries()) {
        const uniqueEarners = stats.earners.size;
        const average = uniqueEarners > 0 ? stats.totalPaid / uniqueEarners : 0;

        const sorted = stats.earningsList.sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);

        const median =
          sorted.length % 2 === 0
            ? (sorted[mid - 1] + sorted[mid]) / 2
            : sorted[mid];

        result.push({
          month,
          average: parseFloat(average.toFixed(4)),
          median: parseFloat(median.toFixed(4)),
          totalPaid: parseFloat(stats.totalPaid.toFixed(4)),
          uniqueEarners,
        });
      }

      result.sort((a, b) => a.month.localeCompare(b.month));

      res.json(result);
    } catch (error) {
      console.error("Error in /average-earnings-over-time:", error);
      res.status(500).json({ error: "Failed to fetch data" });
    }
  },
);

// PATCH /api/kpis/users/:id/badges
router.patch("/users/:id/badges", authenticate, isAdmin, async (req, res) => {
  try {
    const { badges } = req.body;

    if (!Array.isArray(badges)) {
      return res.status(400).json({
        error: "badges must be an array",
      });
    }

    const updated = await prisma.user.update({
      where: { id: req.params.id },
      data: { badges },
      select: {
        id: true,
        name: true,
        badges: true,
      },
    });

    await delCache("users:all");

    res.json(updated);
  } catch (error) {
    console.error("Failed to update badges:", error);
    res.status(500).json({
      error: "Failed to update badges",
    });
  }
});

// GET /api/kpis/bounty-types-over-time
// Left as dateCreated — this tracks when bounty categories were created/opened,
// not completion, so it's intentionally unaffected by this change.
router.get(
  "/bounty-types-over-time",
  authenticate,
  isAdmin,
  async (req, res) => {
    try {
      const chainFilter = getChainFilter(req.query.chain);

      const bounties = await prisma.bounty.findMany({
        where: {
          category: { isNot: null },
          ...chainFilter,
        },
        select: {
          dateCreated: true,
          category: {
            select: {
              name: true,
            },
          },
        },
        orderBy: {
          dateCreated: "asc",
        },
      });

      const monthlyData = new Map();

      bounties.forEach((bounty) => {
        if (!bounty.dateCreated || !bounty.category) return;

        const date = new Date(bounty.dateCreated);
        const monthKey = date.toISOString().slice(0, 7);
        const categoryName = bounty.category.name;

        if (!monthlyData.has(monthKey)) {
          monthlyData.set(monthKey, new Map());
        }

        const categoryMap = monthlyData.get(monthKey);

        categoryMap.set(categoryName, (categoryMap.get(categoryName) || 0) + 1);
      });

      const result = Array.from(monthlyData.entries()).map(
        ([month, categoryMap]) => {
          const entry = { month };

          categoryMap.forEach((count, category) => {
            entry[category] = count;
          });

          return entry;
        },
      );

      res.json(result);
    } catch (error) {
      console.error("Error in /bounty-types-over-time:", error);
      res.status(500).json({
        error: "Failed to fetch data",
      });
    }
  },
);

// Port of frontend effectiveStarKey (lib/badges.ts)
function effectiveStarKey(completed = 0, badges = []) {
  const list = Array.isArray(badges) ? badges : [];
  const override = list.find((b) => b.startsWith("avatar:"));
  if (override) {
    const map = {
      "avatar:1": "1-task",
      "avatar:5": "5-tasks",
      "avatar:10": "10-tasks",
      "avatar:15": "15-tasks",
      "avatar:25": "25-tasks",
      "avatar:50": "50-tasks",
    };
    if (map[override]) return map[override];
  }
  if (completed >= 50) return "50-tasks";
  if (completed >= 25) return "25-tasks";
  if (completed >= 15) return "15-tasks";
  if (completed >= 10) return "10-tasks";
  if (completed >= 5) return "5-tasks";
  return "1-task";
}

// GET /api/kpis/star-badges-over-time
// Cumulative star badge counts at end of each month.
// Uses current badges for overrides (no historical override log).
router.get(
  "/star-badges-over-time",
  authenticate,
  isAdmin,
  async (req, res) => {
    try {
      const chainFilter = getChainFilter(req.query.chain);

      const users = await prisma.user.findMany({
        select: { id: true, badges: true },
      });
      const userBadges = new Map(
        users.map((u) => [u.id, Array.isArray(u.badges) ? u.badges : []]),
      );

      const completedBounties = await prisma.bounty.findMany({
        where: {
          status: "DONE",
          completedAt: { not: null },
          assignee: { not: null },
          ...chainFilter,
        },
        select: { completedAt: true, assignee: true },
        orderBy: { completedAt: "asc" },
      });

      const months = [
        ...new Set(
          completedBounties.map((b) =>
            new Date(b.completedAt).toISOString().slice(0, 7),
          ),
        ),
      ].sort();

      const result = [];
      const userCumulative = new Map();
      let idx = 0;

      for (const month of months) {
        while (
          idx < completedBounties.length &&
          new Date(completedBounties[idx].completedAt)
            .toISOString()
            .slice(0, 7) <= month
        ) {
          const b = completedBounties[idx];
          userCumulative.set(
            b.assignee,
            (userCumulative.get(b.assignee) || 0) + 1,
          );
          idx++;
        }

        const counts = {
          "1-task": 0,
          "5-tasks": 0,
          "10-tasks": 0,
          "15-tasks": 0,
          "25-tasks": 0,
          "50-tasks": 0,
        };

        // Users with completions by this month
        const seen = new Set();
        for (const [userId, completed] of userCumulative) {
          if (completed < 1) continue;
          seen.add(userId);
          const star = effectiveStarKey(completed, userBadges.get(userId));
          counts[star] = (counts[star] || 0) + 1;
        }

        // Users with an avatar override (even if completed is 0)
        for (const [userId, badges] of userBadges) {
          if (seen.has(userId)) continue;
          const hasOverride =
            Array.isArray(badges) &&
            badges.some((b) => b.startsWith("avatar:"));
          if (!hasOverride) continue;
          const completed = userCumulative.get(userId) || 0;
          const star = effectiveStarKey(completed, badges);
          counts[star] = (counts[star] || 0) + 1;
        }

        result.push({ month, ...counts });
      }

      res.json(result);
    } catch (error) {
      console.error("Error in /star-badges-over-time:", error);
      res.status(500).json({ error: "Failed to fetch star badge data" });
    }
  },
);

module.exports = router;
