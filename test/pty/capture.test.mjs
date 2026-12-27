import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { capture, parseCapture, waitForScreen } from "./capture.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUN = join(HERE, "run.sh");
const WAIT_SCREEN = join(HERE, "wait-screen.mjs");

async function waitFor(predicate, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out waiting for PTY harness evidence");
}

function validOwnedPid(pid) {
  return Number.isSafeInteger(pid) && pid > 1 && pid !== process.pid;
}

function readPublishedPid(path) {
  try {
    const raw = readFileSync(path, "utf8");
    if (!/^[1-9][0-9]*\n$/.test(raw)) return null;
    const pid = Number(raw.trim());
    return validOwnedPid(pid) ? pid : null;
  } catch { return null; }
}

function ownedDescendants(rootPid) {
  const result = spawnSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const rows = result.stdout.trim().split("\n").map((row) => row.trim().split(/\s+/).map(Number));
  const owned = new Set([rootPid]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [pid, parent] of rows) {
      if (!validOwnedPid(pid) || owned.has(pid) || !owned.has(parent)) continue;
      owned.add(pid);
      changed = true;
    }
  }
  owned.delete(rootPid);
  return [...owned];
}

function processIsAlive(pid) {
  assert.ok(validOwnedPid(pid), `invalid owned PID: ${pid}`);
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

const ESC = "\x1b";
const ALT_ENTER = `${ESC}[?1049h`;
const ALT_EXIT = `${ESC}[?1049l`;
const SYNC_START = `${ESC}[?2026h`;
const SYNC_END = `${ESC}[?2026l`;

test("terminal replay preserves a compact dashboard and its guard row", () => {
  const raw =
    ALT_ENTER +
    SYNC_START +
    "[1:Act]\r\nbody\r\n⣾ Checking\r\n" +
    SYNC_END +
    ALT_EXIT;

  const parsed = parseCapture(raw, { cols: 20, rows: 5 });

  assert.deepEqual(parsed.finalFrame.lines, ["[1:Act]", "body", "⣾ Checking"]);
  assert.equal(parsed.liveScreen.lines.length, 5);
  assert.equal(parsed.liveScreen.lines.at(-1), "");
  assert.equal(parsed.liveScreen.statusLines, 1);
  assert.equal(parsed.liveScreen.maxStatusLines, 1);
  assert.deepEqual(parsed.liveScreen.statusHistory, ["⣾ Checking"]);
});

test("terminal replay recognizes the digit-only tab bar of a narrow pane", () => {
  const raw = ALT_ENTER + SYNC_START + "[1(4)] 2(3) 3 4(0) 5(2)\r\nbody\r\n· Watching\r\n" + SYNC_END + ALT_EXIT;
  const parsed = parseCapture(raw, { cols: 30, rows: 5 });
  assert.equal(parsed.hasTabBar, true);
  assert.deepEqual(parsed.liveScreen.statusHistory, ["· Watching"]);
  // A table row of numbers is not a tab bar.
  assert.equal(parseCapture(ALT_ENTER + "│ 1 2 3 4 5\r\n" + ALT_EXIT, { cols: 30, rows: 5 }).hasTabBar, false);
});

test("terminal replay applies incremental cursor updates without accumulating status lines", () => {
  const initial = "[1:Actions]\r\nbody\r\n⣾ Checking\r\n";
  const update =
    `${ESC}[3A` +
    `${ESC}[E` +
    `${ESC}[E` +
    `${ESC}[G· Watching stale 1m${ESC}[K\r\n`;
  const raw =
    ALT_ENTER +
    SYNC_START +
    initial +
    SYNC_END +
    SYNC_START +
    update +
    SYNC_END +
    ALT_EXIT;

  const parsed = parseCapture(raw, { cols: 24, rows: 5 });

  assert.equal(parsed.finalFrame.lines[2], "· Watching stale 1m");
  assert.equal(parsed.liveScreen.statusLines, 1);
  assert.equal(parsed.liveScreen.maxStatusLines, 1);
  assert.equal(parsed.liveScreen.lines.at(-1), "");
  assert.deepEqual(parsed.liveScreen.statusHistory, ["⣾ Checking", "· Watching stale 1m"]);
});

test("terminal replay retains transient status accumulation evidence", () => {
  const raw =
    ALT_ENTER +
    SYNC_START +
    "[1:Actions]\r\n· Watching next 2m\r\n⣾ Checking new\r\n" +
    SYNC_END +
    SYNC_START +
    `${ESC}[2J${ESC}[H` +
    "[1:Actions]\r\nbody\r\n· Watching\r\n" +
    SYNC_END +
    ALT_EXIT;

  const parsed = parseCapture(raw, { cols: 24, rows: 5 });

  assert.equal(parsed.liveScreen.statusLines, 1);
  assert.equal(parsed.liveScreen.maxStatusLines, 2);
  assert.deepEqual(parsed.liveScreen.statusHistory, ["· Watching next 2m", "⣾ Checking new", "· Watching"]);
});

test("terminal replay drops only the PTY EOF echo and preserves printable caret-D text", () => {
  const raw =
    ALT_ENTER +
    SYNC_START +
    "[1:Actions]\r\nprintable ^D\r\n· Watching\r\n^D\b\b" +
    SYNC_END +
    ALT_EXIT;

  const parsed = parseCapture(raw, { cols: 24, rows: 5 });

  assert.deepEqual(parsed.finalFrame.lines, ["[1:Actions]", "printable ^D", "· Watching"]);
  assert.equal(parsed.liveScreen.lines.at(-1), "");
});

test("capture termination reaps the full stdin producer and script trees", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-capture-cleanup-"));
  const out = join(root, "capture.txt");
  const producerPath = `${out}.producer`;
  const childPath = `${out}.producer-child`;
  const registrationGate = join(root, "before-pid-registration");
  const harness = spawn("/bin/sh", [
    RUN,
    "60",
    "16",
    out,
    "none",
    "30",
    `printf '%s\n' "$$" > "$GH_GLANCE_CAPTURE_OUT.producer"; ` +
      `sleep 300 & child=$!; printf '%s\n' "$child" > "$GH_GLANCE_CAPTURE_OUT.producer-child"; wait "$child"`,
  ], {
    stdio: "ignore",
    env: {
      PATH: process.env.PATH,
      HOME: root,
      XDG_CONFIG_HOME: join(root, "config"),
      TMPDIR: tmpdir(),
      LANG: "en_US.UTF-8",
      TERM: "xterm-256color",
      GH_GLANCE_CAPTURE_TEST_REGISTRATION_GATE: registrationGate,
    },
  });
  const exited = new Promise((resolve) => harness.once("exit", resolve));
  const tracked = [];
  t.after(() => {
    // Readiness can fail before tracked is populated. Capture the still-owned
    // trees and complete PID publications before stopping their parent.
    const cleanupPids = new Set([
      ...tracked,
      ...[producerPath, childPath, registrationGate].map(readPublishedPid).filter(validOwnedPid),
    ]);
    if (harness.exitCode === null && harness.signalCode === null) {
      for (const pid of ownedDescendants(harness.pid)) cleanupPids.add(pid);
    }
    try { harness.kill("SIGKILL"); } catch { /* already stopped */ }
    for (const pid of cleanupPids) {
      if (!validOwnedPid(pid)) continue;
      try { process.kill(pid, "SIGKILL"); } catch { /* already stopped */ }
    }
    rmSync(root, { recursive: true, force: true });
  });

  await waitFor(() => [producerPath, childPath, registrationGate].every((path) => readPublishedPid(path) !== null));
  tracked.push(...new Set([
    readPublishedPid(producerPath), readPublishedPid(childPath), readPublishedPid(registrationGate),
    ...ownedDescendants(harness.pid),
  ]));
  assert.ok(tracked.every(validOwnedPid));
  const terminatedAt = Date.now();
  harness.kill("SIGTERM");
  await exited;
  await waitFor(() => tracked.every((pid) => !processIsAlive(pid)));
  assert.ok(Date.now() - terminatedAt < 5_000, "capture cleanup must stay below five seconds");
  assert.ok(tracked.every((pid) => !processIsAlive(pid)));
});

test("terminal replay excludes contextual Checking panels from footer counts", () => {
  const raw = ALT_ENTER + SYNC_START +
    "[1:Actions]\r\n│ Checking Actions… │\r\n⣾ Checking\r\n" + SYNC_END + ALT_EXIT;
  const parsed = parseCapture(raw, { cols: 24, rows: 5 });
  assert.equal(parsed.liveScreen.statusLines, 1);
  assert.equal(parsed.liveScreen.maxStatusLines, 1);
  assert.deepEqual(parsed.liveScreen.statusHistory, ["⣾ Checking"]);
});

// Ink 8 leaves the unchanged start of a line on screen and writes only from the
// first changed column. The byte stream then never holds the displayed text
// whole, so these readers must come from the replayed screen.
const EOF_ECHO = "^D\b\b";

test("the PTY EOF echo after the exit is not output of the app", () => {
  const after = (tail) => parseCapture(ALT_ENTER + "[1:Actions]\r\n" + ALT_EXIT + tail, { cols: 45, rows: 20 }).afterRestore.visible;
  assert.equal(after(`${EOF_ECHO}\r\nEXITCODE=0\r\n`), "");
  assert.equal(after(`left ^D over\r\n${EOF_ECHO}EXITCODE=0\r\n`), "left ^D over");
});

function compactTabBarCapture(firstLine) {
  // 45x20: the first frame follows the PTY EOF echo, and the count arrives as
  // a partial write at column 3.
  return EOF_ECHO + ALT_ENTER +
    SYNC_START + `${firstLine}\r\n` + "body\r\n".repeat(17) + "· Watching\r\n" + SYNC_END +
    SYNC_START + `${ESC}[19A${ESC}[3G${ESC}[K(4)]  2   3   4   5${ESC}[19E` + SYNC_END;
}

// 80x24: "Checking Actions" becomes "Could not load Actions" through a write
// that starts at column 4, then the panel recovers.
const FAILED_THEN_RECOVERED =
  ALT_ENTER +
  SYNC_START + "[1:Actions]  2:Issues\r\n│ Checking Actions…\r\n⣾ Checking\r\n" + SYNC_END +
  SYNC_START + `${ESC}[3A${ESC}[E${ESC}[4G${ESC}[Kould not load Actions` +
    `${ESC}[E${ESC}[1G${ESC}[K✗ Failed retry 30s\r\n` + SYNC_END +
  SYNC_START + `${ESC}[3A${ESC}[E${ESC}[1G${ESC}[K│ deploy  success  1m` +
    `${ESC}[E${ESC}[1G${ESC}[K· Watching\r\n` + SYNC_END;

test("a tab bar completed by a partial line write is still a tab bar", () => {
  const parsed = parseCapture(compactTabBarCapture("[1]  2   3   4   5"), { cols: 45, rows: 20 });
  assert.equal(parsed.finalFrame.lines[0], "[1(4)]  2   3   4   5");
  assert.equal(parsed.hasTabBar, true);
});

test("a partial line write onto plain text is not a tab bar", () => {
  const parsed = parseCapture(compactTabBarCapture("plain text line"), { cols: 45, rows: 20 });
  assert.equal(parsed.finalFrame.lines[0], "pl(4)]  2   3   4   5");
  assert.equal(parsed.hasTabBar, false);
});

test("everShown finds text that a partial line write displayed and a later frame removed", () => {
  const parsed = parseCapture(FAILED_THEN_RECOVERED, { cols: 80, rows: 24 });
  assert.doesNotMatch(parsed.raw, /Could not load Actions/, "the byte stream must not hold the text whole");
  assert.equal(parsed.everShown(/Could not load Actions/), true);
  assert.doesNotMatch(parsed.finalFrame.lines.join("\n"), /Could not load Actions/);
  assert.equal(parsed.everShown(/Never displayed/), false);
});

test("everShown with a list needs each pattern on a later frame than the one before", () => {
  const parsed = parseCapture(FAILED_THEN_RECOVERED, { cols: 80, rows: 24 });
  assert.equal(parsed.everShown([/Checking Actions/, /Could not load Actions/]), true);
  assert.equal(parsed.everShown([/Could not load Actions/, /Checking Actions/]), false);
  // Both texts are on the second frame only, and the third frame removes them.
  assert.equal(parsed.everShown(/Failed retry/), true);
  assert.equal(parsed.everShown([/Could not load Actions/, /Failed retry/]), false);
  assert.equal(parsed.everShown([/Failed retry/, /Could not load Actions/]), false);
  assert.equal(parsed.everShown([/Checking Actions/, /Failed retry/, /deploy {2}success/]), true);
});

test("everShown ignores a frame that is still being written", () => {
  // The capture ends inside a synchronized update: the tab bar line is erased
  // from column 3 and only part of the new text has arrived.
  const open = compactTabBarCapture("[1(2)]  2   3   4   5(1)") + SYNC_START + `${ESC}[19A${ESC}[3G${ESC}[K(3)]  2`;
  const parsed = parseCapture(open, { cols: 45, rows: 20 });
  assert.equal(parsed.everShown(/^\[1\((?!.*5\()/m), true, "the completed frame has no count on tab 5");
  assert.equal(parsed.everShown(/^\[1\(3\)\]/m), false, "an open frame is not a displayed frame");
});

test("everShown has no answer before the capture holds a complete frame", () => {
  const complete = ALT_ENTER + SYNC_START + "[1:Actions]\r\nwhole text\r\n" + SYNC_END;
  assert.equal(parseCapture(complete, { cols: 24, rows: 5 }).everShown(/whole text/), true);
  // No dimensions, then an update that never ended: the bytes hold the text,
  // but no frame was replayed.
  const open = ALT_ENTER + SYNC_START + "[1:Actions]\r\nwhole text\r\n";
  for (const parsed of [parseCapture(complete), parseCapture(open, { cols: 24, rows: 5 })]) {
    assert.throws(() => parsed.everShown(/whole text/), /complete replayed frame/);
    assert.throws(() => parsed.everShown([/1:Actions/, /whole text/]), /complete replayed frame/);
  }
});

test("everShown rejects an empty list and gives a global pattern the same answer each time", () => {
  const parsed = parseCapture(FAILED_THEN_RECOVERED, { cols: 80, rows: 24 });
  assert.throws(() => parsed.everShown([]), /at least one pattern/);
  const global = /Could not load Actions/g;
  assert.deepEqual([parsed.everShown(global), parsed.everShown(global)], [true, true]);
});

function failedThenRecoveredFile(t) {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-wait-screen-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "capture.txt");
  writeFileSync(path, FAILED_THEN_RECOVERED);
  return path;
}

test("wait-screen exits 0 for text shown on an earlier frame and 1 after its attempts", (t) => {
  const path = failedThenRecoveredFile(t);
  const run = (file, ...patterns) => spawnSync(process.execPath, [WAIT_SCREEN, file, "80", "24", "2", ...patterns], { encoding: "utf8" });

  const shown = run(path, "Could not load Actions", "");
  assert.equal(shown.status, 0, shown.stderr);
  const ordered = run(path, "checking actions", "i", "Could not load Actions", "");
  assert.equal(ordered.status, 0, ordered.stderr);

  const startedAt = Date.now();
  const never = run(path, "Never displayed", "");
  assert.equal(never.status, 1, never.stderr);
  assert.ok(Date.now() - startedAt < 1_000, "two attempts must end in under one second");
  assert.equal(run(path, "Could not load Actions", "", "Checking Actions", "").status, 1);
  assert.equal(run(`${path}.missing`, "x", "").status, 1);
});

test("waitForScreen builds a shell wait that quotes each pattern", (t) => {
  const path = failedThenRecoveredFile(t);
  const shell = (script) => spawnSync("/bin/sh", ["-c", `${script} echo "after=$?"`], {
    encoding: "utf8",
    env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, GH_GLANCE_CAPTURE_OUT: path,
      GH_GLANCE_CAPTURE_COLS: "80", GH_GLANCE_CAPTURE_ROWS: "24" },
  });

  const matched = shell(waitForScreen([/Checking Actions/, /Couldn't|Could not load 'Actions'|ould not load \w+$/m], 2));
  assert.equal(matched.stdout, "after=0\n", matched.stderr);
  // A timeout must let the stdin script continue, as waitForAwk does.
  const timedOut = shell(waitForScreen(/Never displayed/, 2));
  assert.equal(timedOut.stdout, "after=1\n", timedOut.stderr);
});

test("a capture gives its stdin script the path and size that waitForScreen replays at", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-wait-screen-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const report = join(root, "wait");
  // The wait can end by a match only when the script was given the true size
  // of the live capture: its exit status is recorded beside that size.
  const result = capture({ cols: 60, rows: 16, signal: "none", settle: 20, args: "--repo acme/widget",
    env: { GH_GLANCE_CAPTURE_LIVE_FLUSH: "1" },
    stdin: waitForScreen(/\[1[:(\]]/, 100) +
      `printf '%s %s %s' "$?" "$GH_GLANCE_CAPTURE_COLS" "$GH_GLANCE_CAPTURE_ROWS" > '${report}'; printf q` });
  assert.equal(readFileSync(report, "utf8"), "0 60 16");
  assert.equal(result.hasTabBar, true);
  assert.equal(result.exitCode, 0);
});

// Ink 8 repaints a frame that fills the viewport with a cursor home and an
// erase down (homeAndEraseDown in ink/build/ink.js). Ink 7 wrote ESC[2J ESC[3J.
const APP_ENTRY = `${ALT_ENTER}${ESC}[2J${ESC}[H`;
const INK7_FULL_REPAINT = `${ESC}[2J${ESC}[3J${ESC}[H`;
const INK8_FULL_REPAINT = `${ESC}[1;1H${ESC}[J`;

test("a full repaint by the renderer counts as a full clear in the Ink 7 and the Ink 8 form", () => {
  const frame = (clear) => `${SYNC_START}${clear}[1:Actions]\r\nrow\r\n${SYNC_END}`;
  const dimensions = { cols: 24, rows: 5 };
  assert.equal(parseCapture(APP_ENTRY + frame(INK7_FULL_REPAINT).repeat(3), dimensions).fullClears, 4);
  assert.equal(parseCapture(APP_ENTRY + frame(INK8_FULL_REPAINT).repeat(3), dimensions).fullClears, 4);
  // A healthy Ink 8 run moves the cursor and erases to the end of one line.
  const steady = APP_ENTRY + frame("") + `${SYNC_START}${ESC}[1A${ESC}[1G${ESC}[Krow 2\r\n${SYNC_END}`;
  assert.equal(parseCapture(steady, dimensions).fullClears, 1);
});

test("an erase after the alternate screen is left is a clear of the primary buffer", () => {
  const dimensions = { cols: 24, rows: 5 };
  const dashboard = `${APP_ENTRY}${SYNC_START}[1:Actions]\r\n${SYNC_END}${ALT_EXIT}`;
  const cleared = (tail) => parseCapture(dashboard + tail, dimensions).afterRestore.hasClear;
  assert.equal(cleared(`${ESC}[?25h`), false);
  assert.equal(cleared(`${INK7_FULL_REPAINT}dead frame`), true);
  assert.equal(cleared(`${INK8_FULL_REPAINT}dead frame`), true);
  // Ink 8 after the terminal lost rows: cursor up, first column, erase down.
  assert.equal(cleared(`${ESC}[3A${ESC}[G${ESC}[Jdead frame`), true);
});

test("without a replay the final frame starts after the last Ink 8 full repaint", () => {
  const raw = APP_ENTRY +
    `${INK8_FULL_REPAINT}[1:Actions]\r\nfirst frame\r\n` +
    `${INK8_FULL_REPAINT}[1:Actions]\r\nsecond frame\r\n`;
  assert.deepEqual(parseCapture(raw).finalFrame.lines, ["[1:Actions]", "second frame"]);
});
