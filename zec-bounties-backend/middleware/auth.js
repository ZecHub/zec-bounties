const jwt = require("jsonwebtoken");
const SECRET = process.env.JWT_SECRET;
const prisma = require("../prisma/client");

const AUTH_USER_SELECT = {
  id: true,
  name: true,
  nickname: true,
  email: true,
  role: true,
  avatar: true,
  z_address: true,
  UA_address: true,
  isRobin: true,
  isManOfSteel: true,
  ofacVerified: true,
  emailNotifications: true,
  discordUsername: true,
};

// `tv` ties a token to the user's tokenVersion, so bumping it ends every
// session issued before. Tokens from before this existed have no `tv`, which
// counts as 0, the column's default.
function signSessionToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, tv: user.tokenVersion ?? 0 },
    SECRET,
    { expiresIn: "7d" },
  );
}

// With `tokenVersion` (what the token carries) the user is only returned if
// it still matches; a revoked session looks like an unknown user.
async function loadAuthUser(id, tokenVersion) {
  if (!id) return null;
  const row = await prisma.user.findUnique({
    where: { id },
    select: { ...AUTH_USER_SELECT, tokenVersion: true },
  });
  if (!row) return null;
  const { tokenVersion: current, ...user } = row;
  if (tokenVersion !== undefined && (current ?? 0) !== tokenVersion) return null;
  return user;
}

async function authenticate(req, res, next) {
  const token = req.headers.authorization?.split(" ")[1];
  if (!token) return res.status(401).send("Unauthorized");
  try {
    const decoded = jwt.verify(token, SECRET, { algorithms: ["HS256"] });
    const user = await loadAuthUser(decoded.id, decoded.tv ?? 0);
    if (!user) return res.status(401).send("User not found");
    req.user = user;
    next();
  } catch {
    res.status(401).send("Invalid token");
  }
}

function isAdmin(req, res, next) {
  if (req.user.role !== "ADMIN")
    return res.status(403).json({ error: "Admins only" });
  next();
}

const optionalAuthenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7)
      : null;

    console.log(
      "optionalAuthenticate: authHeader present?",
      !!authHeader,
      "token present?",
      !!token,
    );

    if (!token) return next();

    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });
    const user = await loadAuthUser(decoded.id, decoded.tv ?? 0);
    if (user) req.user = user;
    else
      console.log(
        "optionalAuthenticate: token valid but no user found for id",
        decoded.id,
      );
  } catch (err) {
    console.log(
      "optionalAuthenticate: token verify/lookup failed:",
      err.message,
    );
  }
  next();
};

module.exports = {
  authenticate,
  isAdmin,
  optionalAuthenticate,
  signSessionToken,
  loadAuthUser,
  AUTH_USER_SELECT,
};
