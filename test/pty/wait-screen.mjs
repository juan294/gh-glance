// Poll a live capture until its screen history shows the patterns. A capture's
// stdin script runs this through waitForScreen() in capture.mjs.
//
//   node wait-screen.mjs <capture> <cols> <rows> <attempts> <source> <flags> [<source> <flags>]...
//
// Exit 0 on a match, 1 after <attempts> polls of 100 ms.

import { readFileSync } from "node:fs";

import { parseCapture } from "./capture.mjs";

const [path, cols, rows, attempts, ...sources] = process.argv.slice(2);
const patterns = [];
for (let index = 0; index < sources.length; index += 2) {
  patterns.push(new RegExp(sources[index], sources[index + 1]));
}
const dimensions = { cols: Number(cols), rows: Number(rows) };

let seen = null;
for (let attempt = 0; attempt < Number(attempts); attempt += 1) {
  try {
    const raw = readFileSync(path, "utf8");
    // Replay only when the capture grew: most polls find it unchanged.
    if (raw !== seen) {
      seen = raw;
      if (parseCapture(raw, dimensions).everShown(patterns)) process.exit(0);
    }
  } catch {
    // The capture may not exist yet, or may hold no complete frame yet.
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
}
process.exit(1);
