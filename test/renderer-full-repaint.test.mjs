// The PTY harness counts each full-screen repaint by the renderer (`fullClears`
// in test/pty/capture.mjs), and terminal tests use that count to detect a
// repaint loop. Ink 7 wrote ESC[2J for a full repaint. Ink 8 writes a cursor
// home and an erase down, and for one upgrade the count could not see it. This
// test renders through the installed Ink, so a renderer that changes those
// bytes again fails here and not silently in the terminal tests.

import assert from "node:assert/strict";
import { PassThrough, Writable } from "node:stream";
import { test } from "node:test";

import { Box, Text, render } from "ink";
import React from "react";

import { parseCapture } from "./pty/capture.mjs";

const ROWS = 6;

// Render four frames of the given height into a terminal of ROWS rows and
// return every byte Ink wrote. `interactive` keeps Ink's CI detection out.
async function renderedBytes(height) {
  let bytes = "";
  const stdout = new Writable({
    write(chunk, _encoding, done) {
      bytes += chunk;
      done();
    },
  });
  Object.assign(stdout, { isTTY: true, columns: 30, rows: ROWS });
  const frame = (tick) => React.createElement(Box, { flexDirection: "column", height },
    React.createElement(Text, null, `tick ${tick}`));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  const app = render(frame(0), {
    stdout, stdin: new PassThrough(), patchConsole: false, exitOnCtrlC: false,
    interactive: true, incrementalRendering: true, maxFps: 1000,
  });
  await settle();
  for (let tick = 1; tick <= 3; tick += 1) {
    app.rerender(frame(tick));
    await settle();
  }
  app.unmount();
  await settle();
  return bytes;
}

test("the PTY harness counts the installed renderer's full repaint as a full clear", async () => {
  // A frame taller than the viewport takes the full-repaint path on each update.
  const overflowing = parseCapture(await renderedBytes(ROWS + 2));
  assert.ok(overflowing.fullClears >= 1, "the harness did not see the renderer repaint an overflowing frame");
  // The app keeps its frame one row shorter than the viewport.
  assert.equal(parseCapture(await renderedBytes(ROWS - 1)).fullClears, 0);
});
