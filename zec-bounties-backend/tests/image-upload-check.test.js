const test = require("node:test");
const assert = require("node:assert/strict");

// The pinata module builds an SDK client at load time; give it a harmless key.
process.env.PINATA_JWT = "test";
const { checkImageBytes, uploadToPinata } = require("../utils/ipfs/pinata");

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(20)]);
const JPG = Buffer.concat([Buffer.from("ffd8ffe0", "hex"), Buffer.alloc(20)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(8)]);
const svg = (body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`);
const file = (buffer, mimetype) => ({ buffer, mimetype });

test("real PNG, JPEG, WEBP and plain SVG pass", () => {
  assert.equal(checkImageBytes(file(PNG, "image/png")), "png");
  assert.equal(checkImageBytes(file(JPG, "image/jpeg")), "jpeg");
  assert.equal(checkImageBytes(file(WEBP, "image/webp")), "webp");
  assert.equal(checkImageBytes(file(svg('<circle r="4"/>'), "image/svg+xml")), "svg");
});

test("a file that lies about its type is refused", () => {
  assert.throws(() => checkImageBytes(file(Buffer.from("<html><script>x</script></html>"), "image/png")), { status: 400 });
  assert.throws(() => checkImageBytes(file(PNG, "image/jpeg")), { status: 400 });
  assert.throws(() => checkImageBytes(file(svg("<g/>"), "image/png")), { status: 400 });
  assert.throws(() => checkImageBytes(file(svg("<g/>"), "svg")), { status: 400 });
  assert.throws(() => checkImageBytes(file(null, "image/svg+xml")), { status: 400 });
});

test("an SVG with scripts, handlers or external references is refused", () => {
  for (const body of [
    "<script>alert(1)</script>",
    '<rect onload="x()"/>',
    '<a href="javascript:alert(1)"><rect/></a>',
    '<image href="https://evil.example/x.png"/>',
    "<foreignObject><div/></foreignObject>",
  ]) {
    assert.throws(
      () => checkImageBytes(file(svg(body), "image/svg+xml")),
      { status: 400 },
      body,
    );
  }
});

test("an SVG may reference its own fragments", () => {
  assert.equal(
    checkImageBytes(file(svg('<defs><linearGradient id="a"/></defs><rect fill="url(#a)"/><use href="#a"/>'), "image/svg+xml")),
    "svg",
  );
});

test("namespace-prefixed active elements, non-UTF-8 encodings and XHTML embeds are refused", () => {
  for (const doc of [
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(1)</s:script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:h="http://www.w3.org/1999/xhtml"><h:script>alert(1)</h:script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg"><s:foreignObject><div/></s:foreignObject></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:h="http://www.w3.org/1999/xhtml"><h:iframe src="https://evil.example"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><meta xmlns="http://www.w3.org/1999/xhtml" http-equiv="refresh" content="0;url=https://evil.example"/></svg>',
    '<?xml version="1.0" encoding="ISO-2022-JP"?><svg xmlns="http://www.w3.org/2000/svg"><s\x1b(Bcript>alert(1)</s\x1b(Bcript></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><?xml version="1.0"?></svg>',
  ]) {
    assert.throws(
      () => checkImageBytes(file(Buffer.from(doc), "image/svg+xml")),
      { status: 400 },
      doc,
    );
  }
  assert.throws(
    () => checkImageBytes(file(Buffer.concat([Buffer.from("<svg>"), Buffer.from([0xff, 0xfe]), Buffer.from("</svg>")]), "image/svg+xml")),
    { status: 400 },
  );
});

test("entity-encoded, protocol-relative and path-relative SVG links are refused", () => {
  for (const body of [
    '<a href="&#x6a;avascript:alert(1)"><rect/></a>',
    '<a href="java&#x09;script:alert(1)"><rect/></a>',
    '<image href="&#x68;ttps://evil.example/x.png"/>',
    '<image href="//evil.example/x.png"/>',
    '<use href="/ipfs/QmOtherCid#x"/>',
    '<image href="&#100;ata:image/svg+xml;base64,PHN2Zy8+"/>',
    '<image href="&#160;#a"/>',
    '<rect fill="url(\\7f #a)"/>',
  ]) {
    assert.throws(
      () => checkImageBytes(file(svg(body), "image/svg+xml")),
      { status: 400 },
      body,
    );
  }
});

test("xml-stylesheet, CSS desync/escapes, image-set/src, xml:base, SMIL and DOCTYPE subsets are refused", () => {
  for (const doc of [
    '<?xml-stylesheet type="text/xsl" href="//evil.example/x.xsl"?><svg xmlns="http://www.w3.org/2000/svg"/>',
    '<!DOCTYPE svg [<!ENTITY xxe "x">]><svg xmlns="http://www.w3.org/2000/svg"/>',
    '<!DOCTYPE svg SYSTEM "https://evil.example/x.dtd"><svg xmlns="http://www.w3.org/2000/svg"/>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url("https://evil.example/x.css");</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style><![CDATA[.a{content:"</style>"}@import "//evil.example/x.css";]]></style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>.a{content:"/*";background:url(https://evil.example/x.png);content:"*/"}</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style><![CDATA[.a{content:"/*";background:url(https://evil.example/x.png);content:"*/"}]]></style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect style=\'content:"/*";background:url(https://evil.example/x.png);content:"*/"\'/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>\\/* url(https://evil.example/x.png) */</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>.a{background:\\75&#13;&#10;rl(\\68&#13;&#10;ttps://evil.example/x.png)}</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>@\\69&#13;&#10;mport "https://evil.example/x.css";</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>.a{background:src("https://evil.example/x.png")}</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect cursor="image-set(\'https://evil.example/c.png\' 1x)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect><set attributeName="style" to="background:url(https://evil.example/x.png)"/></rect></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect><set attributeName="background-image" to="image-set(\'https://evil.example/x.png\' 1x)"/></rect></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect><animate attributeName="fill" values="none /*; url(https://evil.example/ext.svg#f); /* */ none"/></rect></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect><animate attributeName="background-image" values="none /*; image-set(\'https://evil.example/ext.png\' 1x); /* */ none"/></rect></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect><animate attributeName="fill" values="&quot;a; url(https://evil.example/ext.png); &quot;"/></rect></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect><set attributeName="fill" to="javascript:alert(1)"/></rect></svg>',
    '<!--><script>alert(1)</script>--><svg xmlns="http://www.w3.org/2000/svg"/>',
    '<svg xmlns="http://www.w3.org/2000/svg"></svg><![CDATA[><script>alert(1)</script>]]>',
    '<svg xmlns="http://www.w3.org/2000/svg"><desc><style><!-- </style><script>1</script> --></style></desc></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><desc><style><![CDATA[.a{}</style><script>1</script>]]></style></desc></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style></ style>@import "https://evil.example/x.css";</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><g></g x="><rect data-a="><script>1</script><rect data-b="></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><desc><title><a id="</title><script>1</script>"/></title></desc></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect><set attributeName="href&Tab;" to="javascript&colon;void(0)"/></rect></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url&lpar;https://evil.example/x.svg#a&rpar;"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"></svg><rect/>',
    '<svg xmlns="http://www.w3.org/2000/svg"><desc><style/>@import "https://evil.example/x.css";<style></style></desc></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><desc><style>.x{--a:&quot;;background:url(https://evil.example/x.png);--b:&quot;}</style></desc></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><desc><style>/*<!--*/@import "https://evil.example/x.css";/*-->*/</style></desc></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><desc><style>.x{--a:<![CDATA["\\]]>";background:url(https://evil.example/x.png);--b:";}</style></desc></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><g></svg><style>.x{--a:&quot;;background:url(https://evil.example/x.png);--b:&quot;}</style></g></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><desc><style></style\u00a0>@import "https://evil.example/x.css";<style></style></desc></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect style="a: &quot;\\&#x110000;&quot;; background: url(https://evil.example/x.png); /*&quot;*/"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>@layer \'\\\r&#10;; @import "https://evil.example/pwn.css"; /*\'*/</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>a { --x: \'\\\r&#10;} svg { background: url(https://evil.example/x.png); } /*\'*/</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" style="--a:\'\n;background:url(https://evil.example/x.png);--b:\'"/>',
    '<svg xmlns="http://www.w3.org/2000/svg" style="font-family:&quot;\n;background:url(https://evil.example/x.png);--b:&quot;"/>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>a { x: src(#a/*) "*/); } svg { background: url(\'https://evil.example/x.png\'); y: /*"; }</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" style="x: src(#a/*) &quot;*/); background: url(\'https://evil.example/x.png\'); y: /*&quot;"/>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(https://evil.example/x.svg#g)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><g xml:base="https://evil.example/"><use href="#a"/></g></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><a href="#a"><set attributeName="href" to="&#x6a;avascript:alert(1)"/></a></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect data-x="1>2" onload="alert(1)"/></svg>',
  ]) {
    assert.throws(
      () => checkImageBytes(file(Buffer.from(doc), "image/svg+xml")),
      { status: 400 },
      doc,
    );
  }
});

test("pathological comments and unclosed CSS comments fail fast without ReDoS", () => {
  const manyComments = Buffer.from("<!--a-->".repeat(250));
  const t0 = performance.now();
  assert.throws(() => checkImageBytes(file(manyComments, "image/svg+xml")), { status: 400 });
  assert.ok(performance.now() - t0 < 50, "prolog comment scan should stay linear");

  const unclosedCss = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><style>${"/*".repeat(50000)}</style></svg>`);
  const t1 = performance.now();
  assert.throws(() => checkImageBytes(file(unclosedCss, "image/svg+xml")), { status: 400 });
  assert.ok(performance.now() - t1 < 100, "CSS comment scan should stay linear");

  const spacedHref = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><a href="a${" ".repeat(100_000)}b"/></svg>`);
  const t2 = performance.now();
  assert.throws(() => checkImageBytes(file(spacedHref, "image/svg+xml")), { status: 400 });
  assert.ok(performance.now() - t2 < 50, "URL whitespace trim should stay linear");
});

test("legitimate exported SVGs with W3C DOCTYPE, BOM, long comments, Inkscape metadata and quoted fragment IDs pass", () => {
  const doc = Buffer.from([
    '\uFEFF<?xml version="1.0" encoding="UTF-8"?>',
    `<!-- ${"a".repeat(2500)} -->`,
    '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    "  <metadata><rdf:RDF><rdf:Description content=\"ZecHub's logo\"/></rdf:RDF></metadata>",
    "  <style><![CDATA[.a > rect { fill: url('#Layer_1_(copy)'); stroke: #f4b728; }]]></style>",
    '  <defs><linearGradient id="Layer_1_(copy)"/></defs>',
    '  <rect class="a" fill="url(\'#Layer_1_(copy)\')" aria-label="ZecHub\'s logo"/>',
    '  <use xlink:href="#Layer_1_(copy)"/>',
    '  <image href="data:image/png;base64,iVBORw0KGgo="/>',
    '  <text xml:space="preserve" style="font-family: \'Liberation\nSans\'">ZecHub &amp; Friends &#169;</text>',
    '  <animate attributeName="opacity" from="0.5" to="1" dur="1s"/>',
    '  <animate attributeName="fill" values="url(\'#Layer_1_(copy)\');url(\'#Layer_1_(copy)\')"/>',
    "</svg>",
  ].join("\n"));
  assert.equal(checkImageBytes(file(doc, "image/svg+xml")), "svg");
});

test("uploadToPinata refuses a malicious SVG before sending anything to Pinata", async () => {
  const payload = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(1)</s:script></svg>',
  );
  await assert.rejects(
    () => uploadToPinata(file(payload, "image/svg+xml")),
    { status: 400, message: /SVG/ },
  );
});
