const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { captureRouter, loadModule, fakeRes } = require("./helpers/vmLoad");

const FRONT = "https://app.test";

// GitHub callback with the network stubbed. `byGithubId` is what the lookup by
// GitHub ID returns, `byEmail` what the lookup by verified email returns.
async function githubCallback({ githubId = "1", byGithubId = null, byEmail = null }) {
  const { router, routes } = captureRouter();
  const calls = { update: [], create: [] };
  const lookups = [];
  const prisma = {
    user: {
      findFirst: async ({ where }) => {
        lookups.push(where);
        return where.githubId !== undefined ? byGithubId : byEmail;
      },
      findUnique: async () => null,
      update: async (args) => {
        calls.update.push(args);
        return { id: args.where.id, ...args.data };
      },
      create: async (args) => {
        calls.create.push(args);
        return { id: "new-user", ...args.data };
      },
    },
  };
  loadModule(
    "routes/auth.js",
    {
      express: { Router: () => router },
      axios: {
        post: async () => ({ data: { access_token: "gh-token" } }),
        get: async (url) =>
          url.endsWith("/emails")
            ? { data: [{ email: "dev@example.com", primary: true, verified: true }] }
            : { data: { id: Number(githubId), login: "dev", avatar_url: "avatar" } },
      },
      crypto,
      "../prisma/client": prisma,
      "../middleware/auth": { authenticate: () => {}, signSessionToken: (u) => `session-for-${u.id}` },
      "../helpers/authRedirect": require("../helpers/authRedirect"),
      "../helpers/githubLogin": require("../helpers/githubLogin"),
      "../utils/cache": { invalidateUserDirectory: async () => {} },
    },
    { env: { JWT_SECRET: "s", FRONTEND_URL: FRONT } },
  );

  const res = fakeRes();
  await routes["get /github/callback"].at(-1)(
    { query: { code: "c", state: "s1" }, cookies: { gh_state: "s1" } },
    res,
  );
  return { res, calls, lookups };
}

test("an email match on an account linked to a different GitHub ID is refused", async () => {
  const { res, calls } = await githubCallback({
    githubId: "1",
    byGithubId: null,
    byEmail: { id: "victim", email: "dev@example.com", githubId: "999" },
  });

  assert.equal(res.location, `${FRONT}/login?error=account_mismatch`);
  assert.equal(calls.update.length, 0, "the victim's githubId must not be overwritten");
  assert.equal(calls.create.length, 0);
});

test("an email match on an account with no GitHub linked attaches this GitHub ID", async () => {
  const { res, calls } = await githubCallback({
    githubId: "1",
    byGithubId: null,
    byEmail: { id: "u1", email: "dev@example.com", githubId: null },
  });

  assert.equal(calls.update.length, 1);
  assert.equal(calls.update[0].where.id, "u1");
  assert.equal(calls.update[0].data.githubId, "1");
  assert.ok(!/error=/.test(res.location ?? ""), res.location);
});

test("an email match on an account already linked to the same GitHub ID signs in", async () => {
  const { res, calls } = await githubCallback({
    githubId: "1",
    byGithubId: null,
    byEmail: { id: "u1", email: "dev@example.com", githubId: "1" },
  });

  assert.ok(!/error=/.test(res.location ?? ""), res.location);
  assert.equal(calls.create.length, 0);
});

test("a known GitHub ID signs in without consulting the email lookup", async () => {
  const { res, lookups } = await githubCallback({
    githubId: "1",
    byGithubId: { id: "u1", githubId: "1" },
  });

  assert.equal(lookups.length, 1);
  assert.ok(!/error=/.test(res.location ?? ""), res.location);
});
