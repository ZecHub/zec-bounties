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
const MIME_TO_KIND = Object.assign(Object.create(null), {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/jpg": "jpeg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
});
const KIND_TO_MIME = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
};
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

// Only UTF-8 XML declarations (at byte 0) and subset-free W3C SVG DOCTYPEs are allowed.
const XML_DECL_RE =
  /^xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(['"])1\.0\1(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(['"])[uU][tT][fF]-8\2)?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(['"])(?:yes|no)\3)?[ \t\r\n]*$/;
const W3C_SVG_DOCTYPE_RE =
  /<!DOCTYPE[ \t\r\n]+svg(?:[ \t\r\n]+PUBLIC[ \t\r\n]+(["'])-\/\/W3C\/\/DTD SVG (?:1\.[01]|Tiny 1\.[12]|Basic 1\.1)\/\/EN\1[ \t\r\n]+(["'])https?:\/\/www\.w3\.org\/Graphics\/SVG\/1\.[012]\/DTD\/svg[a-z0-9-]*\.dtd\2)?[ \t\r\n]*>/y;

// An SVG is a document, not a picture: scripts, event handlers, embedded
// HTML and external references all run or load when it is opened directly.
const FORBIDDEN_SVG_TAGS = new Set([
  "script", "foreignobject", "iframe", "embed", "object",
  "applet", "base", "meta", "link", "handler", "listener",
  "textarea", "xmp", "noembed", "noframes", "noscript", "plaintext",
]);
const FORBIDDEN_SVG_ATTRS = new Set(["srcdoc", "srcset", "ping", "attributionsrc"]);
const URL_ATTRS = new Set(["href", "src", "action", "formaction", "poster", "background"]);
const FORBIDDEN_ANIMATE_TARGETS = new Set([...URL_ATTRS, ...FORBIDDEN_SVG_ATTRS, "base", "style", "attributename"]);
const CSS_VALUE_ATTRS = new Set([
  "fill", "stroke", "filter", "clip-path", "mask", "mask-image",
  "marker", "marker-start", "marker-mid", "marker-end", "cursor",
  "color-profile", "shape-inside", "shape-subtract", "shape-outside",
  "offset-path", "background-image", "border-image", "border-image-source",
  "list-style", "list-style-image", "backdrop-filter",
  "to", "from", "by",
]);
const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const RE = {
  ws: /[ \t\r\n]*/y,
  tag: /[a-z_][a-z0-9_.:-]*/iy,
  attr: /[a-z_][a-z0-9_.:-]*/iy,
  endTag: /<\/[a-z_][a-z0-9_.:-]*[ \t\r\n]*>/iy,
  svgOpen: /<svg(?=[ \t\r\n/>])/y,
  hexEsc: /[0-9a-f]{1,6}/iy,
  xmlEntity: /&#(?:x([0-9a-fA-F]+)|([0-9]+));|&(?:amp|lt|gt|quot|apos);/y,
};
const localName = (name) => name.slice(name.lastIndexOf(":") + 1).toLowerCase();
const matchAt = (str, re, pos) => ((re.lastIndex = pos), re.exec(str)?.[0] || "");
const isXmlChar = (cp) =>
  cp === 0x09 || cp === 0x0a || cp === 0x0d ||
  (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) ||
  (cp >= 0x10000 && cp <= 0x10ffff);
function hasNonXmlEntity(str) {
  for (let pos = str.indexOf("&"); pos !== -1; pos = str.indexOf("&", pos + 1)) {
    RE.xmlEntity.lastIndex = pos;
    const m = RE.xmlEntity.exec(str);
    if (!m) return true;
    if (m[1] || m[2]) {
      const cp = parseInt(m[1] || m[2], m[1] ? 16 : 10);
      if (!isXmlChar(cp)) return true;
    }
  }
  return false;
}
const decodeCodePoint = (raw, base) => {
  const cp = parseInt(raw, base);
  if (Number.isNaN(cp) || cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return "\uFFFD";
  return String.fromCodePoint(cp);
};
const decodeXmlEntities = (str) =>
  str.replace(/&#(?:x([0-9a-fA-F]+)|([0-9]+));|&(amp|lt|gt|quot|apos);/g, (m, hex, dec, named) =>
    hex || dec ? decodeCodePoint(hex || dec, hex ? 16 : 10) : XML_ENTITIES[named] || m,
  );
function isSafeNormalizedRef(value) {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) <= 0x20) start++;
  while (end > start && value.charCodeAt(end - 1) <= 0x20) end--;
  // WHATWG URL parsing strips outer C0/space and internal ASCII tab/CR/LF.
  const cleaned = value.slice(start, end).replace(/[\t\n\r]+/g, "");
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(cleaned)) return false;
  return cleaned === "" || cleaned.startsWith("#") || /^data:image\/(?:png|jpe?g|webp);/i.test(cleaned);
}
function readCssEscape(s, pos, inString) {
  if (pos + 1 >= s.length) return { ch: "\uFFFD", next: pos + 1 };
  if (s[pos + 1] === "\n") return inString ? { ch: "", next: pos + 2 } : { ch: "\\", next: pos + 1 };
  const hex = matchAt(s, RE.hexEsc, pos + 1);
  if (hex) {
    let next = pos + 1 + hex.length;
    if (s[next] === " " || s[next] === "\t" || s[next] === "\n") next++;
    return { ch: decodeCodePoint(hex, 16), next };
  }
  return { ch: s[pos + 1], next: pos + 2 };
}
function readCssString(s, pos, recoverBadString = false) {
  const quote = s[pos++];
  let out = "";
  let runStart = pos;
  while (pos < s.length) {
    const ch = s[pos];
    if (ch === quote) {
      if (pos > runStart) out += s.slice(runStart, pos);
      return { value: out, next: pos + 1 };
    }
    if (ch === "\n") return recoverBadString ? { value: "", next: pos } : null;
    if (ch === "\\") {
      if (pos > runStart) out += s.slice(runStart, pos);
      const esc = readCssEscape(s, pos, true);
      out += esc.ch;
      pos = esc.next;
      runStart = pos;
    } else {
      pos++;
    }
  }
  return recoverBadString ? { value: "", next: pos } : null;
}
function skipCssWsAndComments(s, pos) {
  while (pos < s.length) {
    if (s[pos] === " " || s[pos] === "\t" || s[pos] === "\n") { pos++; continue; }
    if (s[pos] === "/" && s[pos + 1] === "*") {
      const end = s.indexOf("*/", pos + 2);
      if (end === -1) return -1;
      pos = end + 2;
      continue;
    }
    break;
  }
  return pos;
}
function parseCssUrlArg(s, pos) {
  while (pos < s.length && (s[pos] === " " || s[pos] === "\t" || s[pos] === "\n")) pos++;
  if (pos >= s.length) return -1;
  if (s[pos] === '"' || s[pos] === "'") {
    const str = readCssString(s, pos);
    if (!str || !isSafeNormalizedRef(str.value)) return -1;
    pos = skipCssWsAndComments(s, str.next);
    return pos !== -1 && s[pos] === ")" ? pos + 1 : -1;
  }
  let arg = "";
  while (pos < s.length) {
    const ch = s[pos];
    if (ch === ")" || ch === " " || ch === "\t" || ch === "\n") break;
    if (ch === '"' || ch === "'" || ch === "(") return -1;
    if (ch === "\\") {
      if (s[pos + 1] === "\n") return -1;
      const esc = readCssEscape(s, pos, false);
      arg += esc.ch;
      pos = esc.next;
    } else {
      arg += ch;
      pos++;
    }
  }
  while (pos < s.length && (s[pos] === " " || s[pos] === "\t" || s[pos] === "\n")) pos++;
  return s[pos] === ")" && isSafeNormalizedRef(arg) ? pos + 1 : -1;
}
function readCssIdent(s, pos) {
  let out = "";
  let runStart = pos;
  while (pos < s.length) {
    const ch = s[pos];
    if (ch === "\\") {
      if (s[pos + 1] === "\n") break;
      if (pos > runStart) out += s.slice(runStart, pos);
      const esc = readCssEscape(s, pos, false);
      out += esc.ch;
      pos = esc.next;
      runStart = pos;
    } else if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || (ch >= "0" && ch <= "9") || ch === "_" || ch === "-" || ch.charCodeAt(0) >= 0x80) {
      pos++;
    } else {
      break;
    }
  }
  if (pos > runStart) out += s.slice(runStart, pos);
  return { name: out.toLowerCase(), next: pos };
}
// Single-pass linear CSS Syntax Level 3 scanner: handles strings, comments,
// CRLF/hex escapes, @import, legacy hazards, image-set(), url(), and src().
function hasUnsafeCss(decodedCss, recoverBadString = false) {
  const s = decodedCss.replace(/\r\n|[\r\f]/g, "\n");
  for (let i = 0; i < s.length; ) {
    const ch = s[i];
    if (ch === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2);
      if (end === -1) return true;
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const str = readCssString(s, i, recoverBadString);
      if (!str) return true;
      i = str.next;
      continue;
    }
    if (ch === "@") {
      const { name, next } = readCssIdent(s, i + 1);
      if (name === "import") return true;
      i = Math.max(i + 1, next);
      continue;
    }
    const isIdentStart =
      (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") ||
      ch === "_" || ch === "-" || ch.charCodeAt(0) >= 0x80 ||
      (ch === "\\" && s[i + 1] !== "\n");
    if (isIdentStart) {
      const { name, next } = readCssIdent(s, i);
      if (s[next] === "(") {
        if (name === "expression" || name === "src" || name === "image" || name === "image-set" || name === "-webkit-image-set") return true;
        if (name === "url") {
          const after = parseCssUrlArg(s, next + 1);
          if (after === -1) return true;
          i = after;
          continue;
        }
      }
      if (name === "behavior" || name === "-moz-binding") {
        const after = skipCssWsAndComments(s, next);
        if (after === -1 || s[after] === ":") return true;
      }
      i = Math.max(i + 1, next);
      continue;
    }
    i++;
  }
  return false;
}
function scanXmlComment(text, start) {
  const end = text.indexOf("-->", start + 4);
  if (end === -1) return -1;
  const body = text.slice(start + 4, end);
  // XML 1.0 §2.5 forbids `--`; also blocks HTML5 `<!-->` / `<!--->` and RAWTEXT/RCDATA breakouts.
  if (
    body.startsWith(">") ||
    body.startsWith("->") ||
    body.includes("--") ||
    body.endsWith("-") ||
    /<\/\s*(?:style|title)/i.test(body)
  ) {
    return -1;
  }
  return end + 3;
}
function scanSvgProlog(text) {
  // XML 1.0 §2.2 forbids C0 controls (other than TAB/LF/CR) and U+FFFE/U+FFFF.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(text)) return -1;
  let p = 0;
  if (text.startsWith("<?", 0)) {
    const end = text.indexOf("?>", 2);
    if (end === -1 || !XML_DECL_RE.test(text.slice(2, end))) return -1;
    p = end + 2;
  }
  let seenDoctype = false;
  while (p < text.length) {
    p += matchAt(text, RE.ws, p).length;
    if (text.startsWith("<!--", p)) {
      p = scanXmlComment(text, p);
      if (p === -1) return -1;
      continue;
    }
    if (!seenDoctype && text.startsWith("<!", p)) {
      const doctype = matchAt(text, W3C_SVG_DOCTYPE_RE, p);
      if (!doctype) return -1;
      seenDoctype = true;
      p += doctype.length;
      continue;
    }
    break;
  }
  return matchAt(text, RE.svgOpen, p) ? p : -1;
}
function sniffImage(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) {
    return { kind: "png" };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { kind: "jpeg" };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("latin1") === "RIFF" &&
    buf.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return { kind: "webp" };
  }
  let text;
  try {
    // XML 1.0 §2.11 and HTML5 §13.2.2.3 normalize raw CR/CRLF to LF before parsing.
    text = utf8Decoder.decode(buf).replace(/\r\n?/g, "\n");
  } catch {
    return null;
  }
  return scanSvgProlog(text) !== -1 ? { kind: "svg", text } : null;
}
function isForbiddenAttr(rawAttr, rawValue) {
  if (rawValue.includes("<") || hasNonXmlEntity(rawValue)) return true;
  const attrLower = rawAttr.toLowerCase();
  const attrLocal = localName(rawAttr);
  // XML 1.0 §3.3.3 normalizes literal tab/CR/LF in attribute values before entity decoding.
  const decoded = decodeXmlEntities(rawValue.replace(/\r\n|[\t\r\n]/g, " "));
  // eslint-disable-next-line no-control-regex
  const compact = decoded.replace(/[\u0000-\u0020\u007f]+/g, "");
  if (attrLower === "xmlns" || attrLower.startsWith("xmlns:")) {
    return compact.toLowerCase() === "http://www.w3.org/1999/xhtml";
  }
  if (/^on[a-z0-9_-]*$/i.test(attrLocal) || FORBIDDEN_SVG_ATTRS.has(attrLocal) || attrLower === "xml:base") {
    return true;
  }
  if (URL_ATTRS.has(attrLocal) && !isSafeNormalizedRef(decoded)) return true;
  if (attrLocal === "attributename") {
    const target = localName(decoded.trim());
    if (FORBIDDEN_ANIMATE_TARGETS.has(target) || /^on[a-z0-9_-]*$/i.test(target)) return true;
  }
  if (/(?:javascript|vbscript):/i.test(compact)) return true;
  const htmlDecoded = rawValue.includes("\n") ? decodeXmlEntities(rawValue) : null;
  const hasUnsafeAttrCss = (xmlCss, htmlCss) =>
    hasUnsafeCss(xmlCss) || (htmlCss !== null && hasUnsafeCss(htmlCss, true));
  if (attrLocal === "values") {
    const htmlParts = htmlDecoded !== null ? htmlDecoded.split(";") : null;
    return decoded.split(";").some((part, idx) => hasUnsafeAttrCss(part, htmlParts ? htmlParts[idx] : null));
  }
  if (attrLocal === "style" || CSS_VALUE_ATTRS.has(attrLocal)) return hasUnsafeAttrCss(decoded, htmlDecoded);
  return (
    (/(?:url|src|image(?:-set)?)\s*\(/i.test(decoded) && hasUnsafeCss(decoded)) ||
    (htmlDecoded !== null && /(?:url|src|image(?:-set)?)\s*\(/i.test(htmlDecoded) && hasUnsafeCss(htmlDecoded, true))
  );
}
function skipCommentOrCdata(svgText, p, allowCdataGt = false) {
  if (svgText.startsWith("<!--", p)) {
    const end = scanXmlComment(svgText, p);
    return { end, text: "" };
  }
  if (!svgText.startsWith("<![CDATA[", p)) return null;
  const bodyStart = p + 9;
  const end = svgText.indexOf("]]>", bodyStart);
  if (end === -1) return { end: -1, text: "" };
  const text = svgText.slice(bodyStart, end);
  if (text.includes("<") || (!allowCdataGt && text.includes(">"))) {
    return { end: -1, text: "" };
  }
  return { end: end + 3, text };
}
function scanStyleEnd(svgText, startP, openRawTag) {
  let p = startP;
  let cssBody = "";
  while (p < svgText.length) {
    if (svgText.startsWith("<!--", p)) return -1;
    const skipped = skipCommentOrCdata(svgText, p, true);
    if (skipped) {
      if (skipped.end === -1) return -1;
      cssBody += skipped.text;
      p = skipped.end;
    } else if (svgText[p] === "<") {
      const close = matchAt(svgText, RE.endTag, p);
      if (!close || close.slice(2, -1).replace(/[ \t\r\n]+$/, "") !== openRawTag) return -1;
      const rawSlice = svgText.slice(startP, p);
      return !hasUnsafeCss(cssBody) && !hasUnsafeCss(rawSlice) ? p + close.length : -1;
    } else {
      const nextLt = svgText.indexOf("<", p);
      const chunk = nextLt === -1 ? svgText.slice(p) : svgText.slice(p, nextLt);
      if (hasNonXmlEntity(chunk)) return -1;
      cssBody += decodeXmlEntities(chunk);
      p = nextLt === -1 ? svgText.length : nextLt;
    }
  }
  return -1;
}
function hasForbiddenSvgContent(svgText) {
  const start = scanSvgProlog(svgText);
  if (start === -1) return true;
  const len = svgText.length;
  const tagStack = [];
  let rootClosed = false;
  for (let i = start; i < len; ) {
    const lt = svgText.indexOf("<", i);
    if (rootClosed && /[^ \t\r\n]/.test(svgText.slice(i, lt === -1 ? len : lt))) return true;
    if (lt === -1) break;
    if (rootClosed) {
      if (!svgText.startsWith("<!--", lt)) return true;
      const end = scanXmlComment(svgText, lt);
      if (end === -1) return true;
      i = end;
      continue;
    }
    const skipped = skipCommentOrCdata(svgText, lt);
    if (skipped) {
      if (skipped.end === -1) return true;
      i = skipped.end;
      continue;
    }
    if (svgText.startsWith("<!", lt) || svgText.startsWith("<?", lt)) return true;
    if (svgText[lt + 1] === "/") {
      const close = matchAt(svgText, RE.endTag, lt);
      if (!close) return true;
      const closeName = close.slice(2, -1).replace(/[ \t\r\n]+$/, "");
      if (tagStack.length === 0 || tagStack.pop() !== closeName) return true;
      if (tagStack.length === 0) rootClosed = true;
      i = lt + close.length;
      continue;
    }
    const rawTag = matchAt(svgText, RE.tag, lt + 1);
    const tagName = localName(rawTag);
    if (!tagName || FORBIDDEN_SVG_TAGS.has(tagName)) return true;
    let p = lt + 1 + rawTag.length;
    let selfClosing = false;
    while (true) {
      const wsLen = matchAt(svgText, RE.ws, p).length;
      p += wsLen;
      if (p >= len) return true;
      if (svgText[p] === ">") { p++; break; }
      if (svgText[p] === "/" && svgText[p + 1] === ">") { selfClosing = true; p += 2; break; }
      if (wsLen === 0) return true;
      const rawAttr = matchAt(svgText, RE.attr, p);
      if (!rawAttr) return true;
      p += rawAttr.length + matchAt(svgText, RE.ws, p + rawAttr.length).length;
      if (svgText[p] !== "=") return true;
      p += 1 + matchAt(svgText, RE.ws, p + 1).length;
      if (svgText[p] !== '"' && svgText[p] !== "'") return true;
      const valEnd = svgText.indexOf(svgText[p], p + 1);
      if (valEnd === -1) return true;
      const value = svgText.slice(p + 1, valEnd);
      p = valEnd + 1;
      if (isForbiddenAttr(rawAttr, value)) return true;
    }
    if (tagName === "style") {
      if (selfClosing) return true;
      p = scanStyleEnd(svgText, p, rawTag);
      if (p === -1) return true;
    } else if (selfClosing) {
      if (tagStack.length === 0) rootClosed = true;
    } else {
      tagStack.push(rawTag);
    }
    i = p;
  }
  return tagStack.length !== 0 || !rootClosed;
}

function checkImageBytes(file) {
  const fail = (message) => Object.assign(new Error(message), { status: 400 });
  if (!Buffer.isBuffer(file?.buffer)) throw fail("File is not a valid PNG, JPEG, WEBP or SVG image");
  const declared = MIME_TO_KIND[String(file.mimetype || "").trim().toLowerCase()] || null;
  const sniffed = sniffImage(file.buffer);
  if (!sniffed) throw fail("File is not a valid PNG, JPEG, WEBP or SVG image");
  if (sniffed.kind !== declared) throw fail("File content does not match its type");
  if (sniffed.kind === "svg" && hasForbiddenSvgContent(sniffed.text)) {
    throw fail("SVG images may not contain scripts or external references");
  }
  return sniffed.kind;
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
    type: KIND_TO_MIME[kind],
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
