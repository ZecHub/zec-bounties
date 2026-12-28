const { PinataSDK } = require("pinata");

if (!process.env.PINATA_JWT) {
  console.warn(
    "[pinata] PINATA_JWT is not set — uploads will fail until it's configured",
  );
}

const pinata = new PinataSDK({
  pinataJwt: process.env.PINATA_JWT,
});

// The declared mimetype is whatever the client said. Check the bytes, and
// give the pinned file a name that matches what it really is.
const EXTENSIONS = { png: "png", jpeg: "jpg", webp: "webp", svg: "svg" };

function sniffImage(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    return "png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
    return "jpeg";
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("latin1") === "RIFF" &&
    buf.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "webp";
  const head = buf.subarray(0, 2048).toString("utf8").replace(/^\uFEFF/, "").trimStart();
  if (/^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head)) return "svg";
  return null;
}

// An SVG is a document, not a picture: scripts, event handlers, embedded
// HTML and external references all run or load when it is opened directly.
const SVG_FORBIDDEN =
  /<\s*script|<\s*foreignObject|<\s*iframe|<\s*embed|<\s*object|<!ENTITY|\son[a-z]+\s*=|javascript\s*:|(?:href|src)\s*=\s*["']?\s*(?!#|data:image\/(?:png|jpe?g|webp);)[a-z][a-z0-9+.-]*:/i;

function checkImageBytes(file) {
  const kind = sniffImage(file.buffer);
  const declared = String(file.mimetype || "").replace(/^image\//, "").replace("svg+xml", "svg").replace("jpg", "jpeg");
  const fail = (message) => Object.assign(new Error(message), { status: 400 });
  if (!kind) throw fail("File is not a valid PNG, JPEG, WEBP or SVG image");
  if (kind !== declared) throw fail("File content does not match its type");
  if (kind === "svg" && SVG_FORBIDDEN.test(file.buffer.toString("utf8"))) {
    throw fail("SVG images may not contain scripts or external references");
  }
  return kind;
}

async function uploadToPinata(file) {
  if (!process.env.PINATA_JWT) {
    throw new Error("PINATA_JWT is not configured");
  }

  if (!file?.buffer) {
    throw new Error("No file buffer provided");
  }

  const kind = checkImageBytes(file);
  const pinataFile = new File([file.buffer], `upload.${EXTENSIONS[kind]}`, {
    type: file.mimetype,
  });

  return pinata.upload.public.file(pinataFile);
}

/**
 * Build a displayable gateway URL from a stored CID.
 * Team.logo / Team.banner store the raw CID string, so this is what
 * turns that into something an <img src> can actually load.
 */
function pinataUrl(cid) {
  if (!cid) return null;
  const gateway = process.env.PINATA_GATEWAY || "gateway.pinata.cloud";
  console.log(gateway);
  return `https://${gateway}/ipfs/${cid}`;
}

module.exports = {
  checkImageBytes,
  uploadToPinata,
  pinataUrl,
};
