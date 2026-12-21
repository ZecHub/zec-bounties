const crypto = require("crypto");
const express = require("express");
const axios = require("axios");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const prisma = require("../prisma/client");
const { buildCallbackRedirect } = require("../helpers/authRedirect");
const {
  authenticate,
  isAdmin,
  signSessionToken,
  loadAuthUser,
} = require("../middleware/auth");
const { verifyZaddress, verifyUaddress } = require("../helpers/db-query.js");
const { isSafeShieldedAddress } = require("../helpers/validateAddress.js");
const {
  getLatestZcashParams,
  getSystemWalletParams,
  getWalletDataDir,
} = require("../helpers/zcash/zcashHelper.js");
const sendMail = require("../utils/sendMail");
const executeZingoCliRecoveryInfo = require("../utils/zingo/zingoLibRecoveryInfo");
const {
  delCache,
  deleteCacheByPattern,
  invalidateUserDirectory,
} = require("../utils/cache");
const { sendUserUpdated } = require("../middleware/websocket");
const { OtpStore } = require("../helpers/recoveryOtp");
const {
  verifiedPrimaryEmail,
  isOtherGithubAccount,
} = require("../helpers/githubLogin");

const router = express.Router();
const SECRET = process.env.JWT_SECRET;

const GITHUB_CLIENT_ID = process.env.GITHUB_CLIENT_ID;
const GITHUB_CLIENT_SECRET = process.env.GITHUB_CLIENT_SECRET;
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:3000";

const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET;
const DISCORD_REDIRECT_URI = `${process.env.BACKEND_URL || "http://localhost:5000"}/auth/discord/callback`;

const STATE_COOKIE = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  maxAge: 10 * 60 * 1000,
};

// The login page makes its own state and checks it again on its callback page,
// so a link that carries someone else's token cannot sign a user in. The
// backend only carries it, so the format check is all it needs.
const LOGIN_STATE = /^[0-9a-f]{64}$/;
const isLoginState = (value) =>
  typeof value === "string" && LOGIN_STATE.test(value);

router.get("/github", (req, res) => {
  const { state: loginState } = req.query;
  if (loginState !== undefined && !isLoginState(loginState)) {
    return res.redirect(`${FRONTEND_URL}/login?error=oauth_failed`);
  }
  if (loginState) res.cookie("gh_login_state", loginState, STATE_COOKIE);
  else res.clearCookie("gh_login_state");

  const state = crypto.randomBytes(16).toString("hex");
  res.cookie("gh_state", state, STATE_COOKIE);
  res.redirect(
    `https://github.com/login/oauth/authorize?client_id=${GITHUB_CLIENT_ID}&scope=user:email&state=${state}`,
  );
});

// GitHub callback
router.get("/github/callback", async (req, res) => {
  const { code, state, error, error_description } = req.query;

  if (!state || state !== req.cookies?.gh_state) {
    return res.redirect(`${FRONTEND_URL}/login?error=oauth_failed`);
  }
  res.clearCookie("gh_state");
  const loginState = req.cookies?.gh_login_state;
  res.clearCookie("gh_login_state");

  if (error) {
    console.log(`GitHub OAuth error: ${error} - ${error_description}`);
    return res.redirect(`${FRONTEND_URL}/login?error=oauth_cancelled`);
  }

  if (!code) {
    console.log("No authorization code received from GitHub");
    return res.redirect(`${FRONTEND_URL}/login?error=oauth_failed`);
  }

  try {
    const tokenResponse = await axios.post(
      "https://github.com/login/oauth/access_token",
      {
        client_id: GITHUB_CLIENT_ID,
        client_secret: GITHUB_CLIENT_SECRET,
        code,
      },
      {
        headers: {
          Accept: "application/json",
        },
      },
    );

    const accessToken = tokenResponse.data.access_token;

    if (!accessToken) {
      console.log("No access token received from GitHub");
      return res.redirect(`${FRONTEND_URL}/login?error=oauth_failed`);
    }

    const userResponse = await axios.get("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    const emailResponse = await axios.get(
      "https://api.github.com/user/emails",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    );

    const githubUser = userResponse.data;
    const githubId = githubUser.id.toString();
    const primaryEmail = verifiedPrimaryEmail(emailResponse.data);
    if (!primaryEmail) {
      console.log("No verified primary email for GitHub user");
      return res.redirect(`${FRONTEND_URL}/login?error=no_email`);
    }

    // 1. Key on the immutable GitHub ID first.
    let user = await prisma.user.findFirst({ where: { githubId } });
    if (isOtherGithubAccount(user, githubId)) {
      console.log("Email belongs to an account linked to another GitHub user");
      return res.redirect(`${FRONTEND_URL}/login?error=account_mismatch`);
    }

    if (!user) {
      const byEmail = await prisma.user.findFirst({
        where: { email: { equals: primaryEmail, mode: "insensitive" } },
      });

      if (byEmail) {
        if (isOtherGithubAccount(byEmail, githubId)) {
          return res.redirect(`${FRONTEND_URL}/login?error=account_mismatch`);
        }
        // A verified provider email is the account key. Attach GitHub to the
        // existing account so either provider can be used on future logins.
        user = await prisma.user.update({
          where: { id: byEmail.id },
          data: { githubId, avatar: githubUser.avatar_url },
        });
      }

      if (!user) {
        let nickname = githubUser.login.toLowerCase();
        const exists = await prisma.user.findUnique({ where: { nickname } });
        if (exists) {
          nickname = `${nickname}.${Math.floor(Math.random() * 10000)}`;
        }

        user = await prisma.user.create({
          data: {
            name: githubUser.name || githubUser.login,
            nickname,
            email: primaryEmail,
            githubId,
            avatar: githubUser.avatar_url,
            role: "CLIENT",
          },
        });
      }
    }
    await invalidateUserDirectory();

    const token = signSessionToken(user);

    // Deliver the session token in the URL fragment, not the query string, so
    // the 7-day bearer can't leak via server logs or the Referer header.
    const state = isLoginState(loginState) ? loginState : null;
    res.redirect(buildCallbackRedirect(FRONTEND_URL, token, state, "github"));
  } catch (error) {
    console.error("GitHub OAuth error:", error.message);
    res.redirect(`${FRONTEND_URL}/login?error=oauth_failed`);
  }
});

// Start Discord OAuth for either an anonymous login or an authenticated link.
router.get("/discord", (req, res) => {
  // Anonymous login carries a client-origin nonce (same scheme as GitHub) so
  // the SPA callback can bind the issued token to the tab that began the flow.
  const { state: loginState } = req.query;
  if (loginState !== undefined && !isLoginState(loginState)) {
    return res.redirect(`${FRONTEND_URL}/login?error=oauth_failed`);
  }

  const start = (linkUserId = null) => {
    const state = crypto.randomBytes(16).toString("hex");
    res.cookie("dc_state", state, STATE_COOKIE);
    if (linkUserId)
      res.cookie(
        "dc_link_user",
        jwt.sign({ purpose: "dc_link", uid: linkUserId, state }, SECRET, {
          expiresIn: "10m",
        }),
        STATE_COOKIE,
      );
    else res.clearCookie("dc_link_user");
    // Only the anonymous login flow returns to /auth/callback and needs the
    // login nonce; the authenticated link flow redirects to /profile.
    if (!linkUserId && loginState) {
      res.cookie("dc_login_state", loginState, STATE_COOKIE);
    } else {
      res.clearCookie("dc_login_state");
    }

    const params = new URLSearchParams({
      client_id: DISCORD_CLIENT_ID,
      redirect_uri: DISCORD_REDIRECT_URI,
      response_type: "code",
      scope: "identify email",
      state,
    });

    const url = `https://discord.com/api/oauth2/authorize?${params}`;
    if (linkUserId) return res.json({ url });
    return res.redirect(url);
  };

  if (req.headers.authorization) {
    return authenticate(req, res, () => start(req.user.id));
  }
  return start();
});

router.get("/discord/callback", async (req, res) => {
  const { code, state, error } = req.query;

  if (!state || state !== req.cookies?.dc_state) {
    return res.redirect(`${FRONTEND_URL}/login?error=oauth_failed`);
  }
  res.clearCookie("dc_state");
  const loginState = req.cookies?.dc_login_state;
  res.clearCookie("dc_login_state");
  let linkUserId = null;
  const rawLink = req.cookies?.dc_link_user;
  res.clearCookie("dc_link_user");
  if (rawLink) {
    try {
      const link = jwt.verify(rawLink, SECRET, { algorithms: ["HS256"] });
      if (link.purpose !== "dc_link" || link.state !== state)
        throw new Error("bad link");
      linkUserId = link.uid;
    } catch {
      return res.redirect(`${FRONTEND_URL}/login?error=oauth_failed`);
    }
  }

  if (error || !code) {
    return res.redirect(
      `${FRONTEND_URL}/${linkUserId ? "profile" : "login"}?error=oauth_cancelled`,
    );
  }

  try {
    const tokenResponse = await axios.post(
      "https://discord.com/api/oauth2/token",
      new URLSearchParams({
        client_id: DISCORD_CLIENT_ID,
        client_secret: DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: DISCORD_REDIRECT_URI,
      }),
      { headers: { "Content-Type": "application/x-www-form-urlencoded" } },
    );

    const discordUser = await axios.get("https://discord.com/api/users/@me", {
      headers: { Authorization: `Bearer ${tokenResponse.data.access_token}` },
    });

    const {
      id: discordUserId,
      username,
      global_name,
      email,
      verified,
    } = discordUser.data;
    if (!email || verified !== true) {
      return res.redirect(`${FRONTEND_URL}/login?error=no_email`);
    }

    let user = linkUserId
      ? await prisma.user.findUnique({ where: { id: linkUserId } })
      : await prisma.user.findUnique({ where: { discordUserId } });
    const emailUser = await prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
    });

    if (linkUserId) {
      if (!user) return res.redirect(`${FRONTEND_URL}/profile?discord=error`);
      const owner = await prisma.user.findUnique({ where: { discordUserId } });
      if (owner && owner.id !== user.id) {
        return res.redirect(`${FRONTEND_URL}/profile?discord=taken`);
      }
    } else if (user && emailUser && user.id !== emailUser.id) {
      return res.redirect(`${FRONTEND_URL}/login?error=account_mismatch`);
    } else if (!user) {
      if (
        emailUser?.discordUserId &&
        emailUser.discordUserId !== discordUserId
      ) {
        return res.redirect(`${FRONTEND_URL}/login?error=account_mismatch`);
      }
      user = emailUser;
    }

    if (!user) {
      let nickname = username.toLowerCase();
      if (await prisma.user.findUnique({ where: { nickname } })) {
        nickname = `${nickname}.${Math.floor(Math.random() * 10000)}`;
      }
      user = await prisma.user.create({
        data: {
          name: global_name || username,
          nickname,
          email,
          discordUserId,
          discordUsername: username,
          discordGlobalName: global_name || username,
          discordConnectedAt: new Date(),
          role: "CLIENT",
        },
      });
    } else if (!user.discordUserId) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          discordUserId,
          discordUsername: username,
          discordGlobalName: global_name || username,
          discordConnectedAt: new Date(),
        },
      });
    }

    await invalidateUserDirectory();
    if (linkUserId) {
      sendUserUpdated(linkUserId, user);
      return res.redirect(`${FRONTEND_URL}/profile?discord=success`);
    }

    const token = signSessionToken(user);
    const loginNonce = isLoginState(loginState) ? loginState : null;
    res.redirect(buildCallbackRedirect(FRONTEND_URL, token, loginNonce, "discord"));
  } catch (err) {
    if (err.code === "P2002") {
      return res.redirect(
        `${FRONTEND_URL}/${linkUserId ? "profile" : "login"}?discord=taken`,
      );
    }
    console.error("Discord OAuth error:", err.message);
    res.redirect(`${FRONTEND_URL}/profile?discord=error`);
  }
});

// Disconnect
router.delete("/discord", authenticate, async (req, res) => {
  try {
    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: {
        discordUserId: null,
        discordUsername: null,
        discordGlobalName: null,
        discordConnectedAt: null,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        discordUserId: true,
        discordUsername: true,
        discordGlobalName: true,
        discordConnectedAt: true,
      },
    });

    await invalidateUserDirectory();
    sendUserUpdated(req.user.id, updated);

    res.json({ user: updated });
  } catch (error) {
    console.error("Failed to disconnect Discord:", error);
    res.status(500).json({ error: "Failed to disconnect Discord" });
  }
});

router.get("/verify", async (req, res) => {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    return res.status(401).json({ error: "No token" });
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await loadAuthUser(decoded.id);
    if (!user) {
      return res.status(401).json({ error: "User not found" });
    }
    return res.json({ user });
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
});

router.get("/me", async (req, res) => {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    return res.status(401).json({ error: "No token" });
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, SECRET);

    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        name: true,
        nickname: true,
        email: true,
        role: true,
        avatar: true,
        z_address: true,
        UA_address: true,
        isRobin: true,
        emailNotifications: true,
        discordUsername: true,
        canCreateTasks: true,
      },
    });

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    return res.json({ user });
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
});

router.patch("/update-email-notifications", authenticate, async (req, res) => {
  try {
    const { emailNotifications } = req.body;

    if (typeof emailNotifications !== "boolean") {
      return res
        .status(400)
        .json({ error: "emailNotifications must be a boolean" });
    }

    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: { emailNotifications },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        avatar: true,
        nickname: true,
        isRobin: true,
        isManOfSteel: true,
        z_address: true,
        UA_address: true,
        emailNotifications: true,
        canCreateTasks: true,
      },
    });

    await invalidateUserDirectory();

    sendUserUpdated(req.user.id, updated);

    res.json({ user: updated });
  } catch (error) {
    console.error("Failed to update email notifications:", error);
    res.status(500).json({ error: "Failed to update preference" });
  }
});

router.post("/verify-zaddress", authenticate, async (req, res) => {
  try {
    const { z_address } = req.body;

    // This value reaches zingo-cli's `parse_address` command. Reject anything
    // that is not a plain base58/bech32 address before it gets there, so a
    // shell metacharacter can never be interpreted as a command. (The sink is
    // also hardened to avoid a shell; this is defence in depth.)
    if (!isSafeShieldedAddress(z_address)) {
      return res.status(400).json({ error: "Invalid z_address" });
    }

    const params = getSystemWalletParams();

    const result = await verifyZaddress(z_address, params);
    return res.json({ isVerified: result });
  } catch (err) {
    console.error("Error verifying Z-address:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/verify-uaddress", authenticate, async (req, res) => {
  try {
    const { z_address } = req.body;

    if (!isSafeShieldedAddress(z_address)) {
      return res.status(400).json({ error: "Invalid address" });
    }

    const params = getSystemWalletParams();

    const result = await verifyUaddress(z_address, params);
    return res.json({ isVerified: result });
  } catch (err) {
    console.error("Error verifying U-address:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// Check if user has Zcash params set up
router.get("/has-zcash-params", authenticate, async (req, res) => {
  try {
    const params = await getLatestZcashParams(req.user.id);

    return res.json({
      hasParams: !!params,
      message: params ? "Zcash params found" : "No Zcash params found",
    });
  } catch (err) {
    console.error("Error checking Zcash params:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// The update data for a new payout address. OFAC also lists crypto addresses,
// so an OFAC check covers the address it was made for: when the address
// actually changes, the user goes back to pending until an admin re-checks.
async function payoutAddressUpdate(userId, field, address) {
  const current = await prisma.user.findUnique({
    where: { id: userId },
    select: { [field]: true },
  });
  const data = { [field]: address };
  if (current?.[field] !== address) {
    data.ofacVerified = false;
  }
  return data;
}

router.patch("/update-zaddress", authenticate, async (req, res) => {
  const { z_address } = req.body;

  // Validate before storing. This value is later used as a payout destination
  // and interpolated into the zingo-cli send command, so it must contain only
  // the base58/bech32 characters a real Zcash address uses — no quotes,
  // whitespace or control characters that could break out of that command.
  const validAddress =
    typeof z_address === "string" &&
    z_address.length >= 8 &&
    z_address.length <= 512 &&
    /^[A-Za-z0-9]+$/.test(z_address);

  if (!validAddress) {
    return res.status(400).json({ error: "Invalid z_address" });
  }

  try {
    if (typeof z_address !== "string" || !z_address.trim()) {
      return res.status(400).json({ error: "z_address is required" });
    }

    const isValid = await verifyZaddress(
      z_address.trim(),
      getSystemWalletParams(),
    );

    if (!isValid) {
      return res.status(400).json({ error: "Invalid z_address" });
    }

    const updatedUser = await prisma.user.update({
      where: { id: req.user.id },
      data: await payoutAddressUpdate(
        req.user.id,
        "z_address",
        z_address.trim(),
      ),
      select: {
        id: true,
        email: true,
        name: true,
        nickname: true,
        z_address: true,
      },
    });

    await invalidateUserDirectory();

    res.json({
      message: "Z-address updated successfully",
      user: updatedUser,
    });
  } catch (error) {
    console.error("Error updating z_address:", error);
    res.status(500).json({ error: "Failed to update z_address" });
  }
});

// In-memory OTP store. Codes are CSPRNG-generated, single-use, rate-limited on
// resend and burned after too many wrong guesses (see helpers/recoveryOtp.js).
const otpStore = new OtpStore();

// Step 1: Request OTP
router.post("/recovery/request-otp", authenticate, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        email: true,
        name: true,
        nickname: true,
      },
    });

    if (!user?.email) {
      return res
        .status(400)
        .json({ error: "No email associated with account" });
    }

    const issued = otpStore.issue(req.user.id);

    if (issued.error === "locked") {
      return res.status(429).json({
        error: "Too many incorrect attempts. Please try again later.",
        retryAfterMs: issued.retryAfterMs,
      });
    }

    if (issued.error === "cooldown") {
      return res.status(429).json({
        error:
          "An OTP was sent recently. Please wait before requesting another.",
        retryAfterMs: issued.retryAfterMs,
      });
    }

    await sendRecoveryOtpEmail(user.email, user.name, issued.otp);

    res.json({
      message: "OTP sent",
      email: maskEmail(user.email),
    });
  } catch (err) {
    console.error("OTP request error:", err);
    res.status(500).json({ error: "Failed to send OTP" });
  }
});

// Step 2: Verify OTP + return sensitive wallet data
router.post("/recovery/verify-otp", authenticate, async (req, res) => {
  const { otp, accountName } = req.body;

  if (!otp || !accountName) {
    return res.status(400).json({
      error: "OTP and accountName required",
    });
  }

  const result = otpStore.verify(req.user.id, otp);

  if (result.status === "none") {
    return res.status(401).json({
      error: "No OTP requested. Request a new one.",
    });
  }

  if (result.status === "expired") {
    return res.status(401).json({
      error: "OTP expired. Request a new one.",
    });
  }

  if (result.status === "locked") {
    return res.status(429).json({
      error: "Too many incorrect attempts. Please try again later.",
      retryAfterMs: result.retryAfterMs,
    });
  }

  if (result.status === "incorrect") {
    return res.status(401).json({
      error: "Incorrect OTP",
    });
  }

  try {
    // Find the user's PERSONAL wallet params. Team wallet copies are shared, so
    // they are not recoverable here; scoping to teamId: null excludes them (a
    // user may hold a personal and a team wallet with the same accountName).
    // Team-wallet recovery, if ever needed, must be a separate OWNER-only,
    // requireTeamAdmin-gated endpoint.
    const zcashParam = await prisma.zcashParams.findFirst({
      where: {
        accountName,
        ownerId: req.user.id,
        teamId: null,
      },
      select: {
        walletId: true,
        accountName: true,
        chain: true,
        serverUrl: true,
      },
    });

    if (!zcashParam) {
      return res.status(404).json({
        error: "Wallet not found or access denied",
      });
    }

    if (!zcashParam.walletId) {
      console.error(
        `Wallet "${accountName}" for user "${req.user.id}" has no walletId`,
      );

      return res.status(500).json({
        error: "Wallet is missing walletId",
      });
    }

    // walletId is now the ONLY source used to resolve the wallet directory.
    const dataDir = getWalletDataDir(zcashParam.walletId);

    const params = {
      ...zcashParam,
      dataDir,
    };

    const recoveryInfo = await executeZingoCliRecoveryInfo(
      "recovery_info",
      params,
    );

    res.json({
      data: recoveryInfo,
    });
  } catch (err) {
    console.error("Recovery fetch error:", err);
    res.status(500).json({
      error: "Internal server error",
    });
  }
});

router.patch("/update-ua-address", authenticate, async (req, res) => {
  const { UA_address } = req.body;

  // A mainnet unified address is bech32m: "u1" followed by lowercase base32
  // characters only. Enforce the full charset (not just the "u1" prefix) so a
  // quote/whitespace/control character can't reach the zingo-cli send command.
  if (
    typeof UA_address !== "string" ||
    UA_address.length > 512 ||
    !/^u1[a-z0-9]{10,}$/.test(UA_address)
  ) {
    return res.status(400).json({
      error: "Invalid mainnet unified address",
    });
  }

  try {
    if (typeof UA_address !== "string" || !UA_address.trim().startsWith("u1")) {
      return res.status(400).json({
        error: "Invalid mainnet unified address",
      });
    }

    const isValid = await verifyUaddress(
      UA_address.trim(),
      getSystemWalletParams(),
    );

    if (!isValid) {
      return res.status(400).json({
        error: "Invalid mainnet unified address",
      });
    }

    const updatedUser = await prisma.user.update({
      where: { id: req.user.id },
      data: await payoutAddressUpdate(
        req.user.id,
        "UA_address",
        UA_address.trim(),
      ),
      select: {
        id: true,
        email: true,
        name: true,
        nickname: true,
        UA_address: true,
      },
    });

    await invalidateUserDirectory();

    res.json({
      message: "Mainnet address updated",
      user: updatedUser,
    });
  } catch (error) {
    console.error("Error updating UA_address:", error);
    res.status(500).json({
      error: "Failed to update UA_address",
    });
  }
});

// Admin: record a payout recipient's OFAC check. The OFAC switch on the
// Export Completed modal and the Export Payments page calls this
// (updateUserOfac), and the CSV's "OFAC Status" column is read from it.
router.patch("/users/:userId/ofac", authenticate, isAdmin, async (req, res) => {
  try {
    const { ofacVerified } = req.body;
    if (typeof ofacVerified !== "boolean") {
      return res.status(400).json({ error: "ofacVerified must be boolean" });
    }

    const user = await prisma.user.update({
      where: { id: req.params.userId },
      data: { ofacVerified },
      select: { id: true, ofacVerified: true },
    });

    await delCache("users:all");

    res.json(user);
  } catch (error) {
    if (error.code === "P2025") {
      return res.status(404).json({ error: "User not found" });
    }
    console.error("Failed to update OFAC status:", error);
    res.status(500).json({ error: "Failed to update OFAC status" });
  }
});

router.patch("/update-nickname", authenticate, async (req, res) => {
  try {
    let { nickname } = req.body;

    nickname = nickname?.trim().toLowerCase();

    if (!nickname) {
      return res.status(400).json({
        error: "Nickname is required.",
      });
    }

    if (!/^[a-z0-9._-]{3,32}$/.test(nickname)) {
      return res.status(400).json({
        error:
          "Nickname must be 3-32 characters and contain only lowercase letters, numbers, periods (.), hyphens (-), and underscores (_).",
      });
    }

    const existing = await prisma.user.findUnique({
      where: { nickname },
    });

    if (existing && existing.id !== req.user.id) {
      return res.status(409).json({
        error: "Nickname is already taken.",
      });
    }

    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: {
        nickname: nickname?.trim() || null,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        avatar: true,
        nickname: true,
        isRobin: true,
        isManOfSteel: true,
        z_address: true,
        UA_address: true,
        emailNotifications: true,
      },
    });

    await Promise.all([
      invalidateUserDirectory(),
      deleteCacheByPattern("bounties:*"),
      deleteCacheByPattern("bounty:*"),
      deleteCacheByPattern("assignees:*"),
      deleteCacheByPattern("applications:*"),
      deleteCacheByPattern("submissions:*"),
    ]);

    sendUserUpdated(req.user.id, updated);

    res.json({ user: updated });
  } catch (error) {
    console.error("Failed to update nickname:", error);
    res.status(500).json({
      error: "Failed to update nickname",
    });
  }
});

// Self-serve role selection
router.patch("/select-role", authenticate, async (req, res) => {
  try {
    const { role } = req.body;
    const ALLOWED_ROLES = ["HUNTER", "TEAM"];

    if (!ALLOWED_ROLES.includes(role)) {
      return res.status(400).json({
        error: `Role must be one of: ${ALLOWED_ROLES.join(", ")}`,
      });
    }

    if (req.user.role !== "CLIENT") {
      return res.status(403).json({
        error: "Role has already been set for this account",
      });
    }

    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: { role },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        avatar: true,
        nickname: true,
        isRobin: true,
        isManOfSteel: true,
        z_address: true,
        UA_address: true,
        emailNotifications: true,
      },
    });

    await invalidateUserDirectory();

    sendUserUpdated(req.user.id, updated);

    const token = signSessionToken(updated);

    res.json({ user: updated, token });
  } catch (error) {
    console.error("Failed to select role:", error);
    res.status(500).json({
      error: "Failed to update role",
    });
  }
});

// Helpers
function maskEmail(email) {
  const [user, domain] = email.split("@");
  return `${user.slice(0, 2)}***@${domain}`;
}

async function sendRecoveryOtpEmail(email, name, otp) {
  await sendMail({
    to: email,
    subject: "Recovery Verification Code",
    text: "Your OTP is " + otp,
    html: `
      <div style="font-family: Arial, sans-serif;">
        <h2>Recovery Verification</h2>

        <p>Hello ${name || "User"},</p>

        <p>You requested access to your wallet recovery information.</p>

        <p>Your verification code is:</p>

        <h1 style="letter-spacing: 4px;">${otp}</h1>

        <p>This code expires in 5 minutes.</p>

        <p>If you did not make this request, please ignore this email.</p>
      </div>
    `,
  });
}

module.exports = router;
