// Copies the ZXing reader WASM binary into public/wasm so the QR scanner can
// load it from our own origin instead of a third-party CDN. Runs on install.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

let source;
try {
  // Resolves via zxing-wasm's exports map to dist/reader/zxing_reader.wasm.
  source = require.resolve("zxing-wasm/reader/zxing_reader.wasm");
} catch {
  console.warn("[copy-zxing-wasm] zxing-wasm not found; skipping WASM copy.");
  process.exit(0);
}

if (!existsSync(source)) {
  console.warn("[copy-zxing-wasm] zxing_reader.wasm missing; skipping.");
  process.exit(0);
}

const destDir = resolve(projectRoot, "public/wasm");
mkdirSync(destDir, { recursive: true });
copyFileSync(source, resolve(destDir, "zxing_reader.wasm"));
console.log("[copy-zxing-wasm] copied zxing_reader.wasm to public/wasm/");
