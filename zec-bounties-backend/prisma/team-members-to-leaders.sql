-- Everyone on a team now leads it (OWNER or ADMIN); MEMBER is gone.
-- Run once, after `npx prisma db push`.

-- 1. LOOK FIRST. Each person listed becomes a leader: they can vote on their
--    team's payouts, and they raise the number of votes it needs (up to 3).
--    Remove anyone who shouldn't, on the team page, before step 2.
SELECT t."name" AS team, u."name" AS person, u."role" AS account, m."joinedAt"
FROM "team_members" m
JOIN "teams" t ON t."id" = m."teamId"
JOIN "User" u ON u."id" = m."userId"
WHERE m."role" = 'MEMBER'
ORDER BY t."name", m."joinedAt";

-- 2. Then convert them.
-- UPDATE "team_members" SET "role" = 'ADMIN' WHERE "role" = 'MEMBER';
