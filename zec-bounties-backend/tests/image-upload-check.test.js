const test = require("node:test");
const assert = require("node:assert/strict");

// The pinata module builds an SDK client at load time; give it a harmless key.
process.env.PINATA_JWT = "test";
const { checkImageBytes } = require("../utils/ipfs/pinata");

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
