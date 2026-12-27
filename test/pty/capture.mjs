// Parse a pty capture into a structured result. No assertions live here -- both
// test files share this so a parsing fix lands in one place.
//
// Two details are easy to get wrong and were both learned by getting them wrong:
//
//   1. Ink repaints without a separating newline. It moves the cursor up and
//      rewrites the frame, or with incremental rendering only its changed
//      lines (createStandard and createIncremental in ink/build/log-update.js),
//      so measuring line widths over the raw capture measures several
//      concatenated frames at once and reports roughly 3x the real width.
//   2. GNU script(1) writes "Script started on ..." and "Script done on ..."
//      into the capture file even under -q. Those lines are longer than a narrow
//      terminal, so a width check that does not skip them fails on Linux only.

import { execFile, execFileSync } from "node:child_process";
import { readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, isAbsolute, join } from "node:path";
import { tmpdir } from "node:os";

import { withEvidence } from "./evidence.mjs";

export { lazyCapture } from "./evidence.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUN = join(HERE, "run.sh");
const WAIT_SCREEN = join(HERE, "wait-screen.mjs");

const ESC = String.fromCharCode(27);
const ALT_ENTER = `${ESC}[?1049h`;
const ALT_EXIT = `${ESC}[?1049l`;
const MOUSE_1002_ENTER = `${ESC}[?1002h`;
const MOUSE_1002_EXIT = `${ESC}[?1002l`;
const MOUSE_1006_ENTER = `${ESC}[?1006h`;
const MOUSE_1006_EXIT = `${ESC}[?1006l`;
const FOCUS_1004_ENTER = `${ESC}[?1004h`;
const FOCUS_1004_EXIT = `${ESC}[?1004l`;

const OSC = new RegExp(`${ESC}\\][^\\x07${ESC}]*(?:\\x07|${ESC}\\\\)`, "g");
const SGR_MOUSE = new RegExp(`${ESC}\\[<[0-9]+;[0-9]+;[0-9]+[Mm]`, "g");
const CSI = new RegExp(`${ESC}\\[[0-9;?]*[A-Za-z]`, "g");
const CHARSET = new RegExp(`${ESC}[()][A-Za-z0-9]`, "g");
// The cursor home as Ink writes it: ESC[H in Ink 7, ESC[1;1H in Ink 8.
const HOME = `${ESC}\\[(?:1;1)?H`;
// Any of these can begin a repaint, so the last one marks the start of the
// final frame.
const FRAME_BOUNDARY = new RegExp(`${ESC}\\[[0-9]*A|${ESC}\\[2J|${HOME}`, "g");
// A repaint of the whole screen. Ink 7 erases the display (ESC[2J, with
// ESC[3J). Ink 8 homes the cursor and erases down (homeAndEraseDown in
// ink/build/ink.js), and a healthy Ink 8 run never writes an erase down.
// test/renderer-full-repaint.test.mjs checks this against the installed Ink.
const FULL_CLEAR = new RegExp(`${ESC}\\[2J|${HOME}${ESC}\\[0?J`, "g");
// After the alternate screen is left, an erase down, up or of the whole
// display removes part of the user's primary buffer. ESC[3J, the scrollback,
// is reported on its own.
const PRIMARY_ERASE = new RegExp(`${ESC}\\[[0-2]?J`);
const SCRIPT_BANNER = /^Script (started|done) on /;
// Named tabs read "1:Actions" (or a truncated "1:Act"); a narrow pane drops the
// names and keeps the five digits with their counts, e.g. "[1(4)] 2(3) ... 5".
const TAB_BAR = /1:(?:Actions|Act)|^[[ ]1(?![\d:]).*[[ ]2(?![\d:]).*[[ ]3(?![\d:]).*[[ ]4(?![\d:]).*[[ ]5(?![\d:])/m;
// StatusBar always starts at column zero with one width-1 state marker. Panel
// rows start with a border, so remote titles containing these words cannot be
// mistaken for accumulated footers.
const STATUS_LINE = /^[^\s│] (?:Setup|Checking|Paused|Failed|Limited|Watching|Shared|Cached|Stale|Disconnected)(?:\s|$)/;

export function isStatusLine(line) {
  return typeof line === "string" && STATUS_LINE.test(line);
}

export function waitForAwk(path, program, attempts = 150) {
  return `i=0; while ! awk '${program} END { exit ok ? 0 : 1 }' ${path} 2>/dev/null ` +
    `&& [ $i -lt ${attempts} ]; do i=$((i + 1)); sleep .1; done; `;
}

// Wait, from a capture's stdin script, until the screen has shown the patterns
// (see everShown). Use this and not waitForAwk for displayed text: Ink 8 writes
// a changed line from its first changed column, so the byte stream may never
// hold the text whole. Like waitForAwk, a timeout lets the script continue.
// The capture supplies its own path and size through the environment.
export function waitForScreen(patterns, attempts = 150) {
  const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
  const args = [patterns].flat().map((pattern) => `${quote(pattern.source)} ${quote(pattern.flags)}`).join(" ");
  return `node ${quote(WAIT_SCREEN)} "$GH_GLANCE_CAPTURE_OUT" "$GH_GLANCE_CAPTURE_COLS" "$GH_GLANCE_CAPTURE_ROWS" ` +
    `${attempts} ${args}; `;
}

function readCaptureResult(out, dimensions) {
  const parsed = parseCapture(readFileSync(out, "utf8"), dimensions);
  const logPath = `${out}.calls`;
  parsed.fixtureCalls = existsSync(logPath)
    ? readFileSync(logPath, "utf8").split("\n").filter(Boolean)
    : [];
  return parsed;
}

function stripEscapes(text) {
  return text
    .replace(OSC, "")
    .replace(SGR_MOUSE, "")
    .replace(CSI, "")
    .replace(CHARSET, "")
    .replace(/\r/g, "");
}

function countOf(text, needle) {
  let n = 0;
  let i = text.indexOf(needle);
  while (i !== -1) {
    n += 1;
    i = text.indexOf(needle, i + needle.length);
  }
  return n;
}

function positionsOf(text, needle) {
  const positions = [];
  let i = text.indexOf(needle);
  while (i !== -1) {
    positions.push(i);
    i = text.indexOf(needle, i + needle.length);
  }
  return positions;
}

function lastBefore(positions, boundary) {
  let last = -1;
  for (const position of positions) {
    if (position >= boundary) break;
    last = position;
  }
  return last;
}

function lastPosition(positions) {
  return positions.at(-1) ?? -1;
}

function visibleLines(text) {
  return stripEscapes(text)
    .split("\n")
    .filter((line) => line.length > 0 && !SCRIPT_BANNER.test(line));
}

// Replay the control sequences Ink emits into a bounded terminal grid. The old
// parser could only take the bytes after the final cursor movement, which
// happened to work while fullscreen teardown repainted the whole frame. A
// non-fullscreen incremental frame ends as a sequence of small line patches, so
// byte slicing sees only the last patch rather than what a user saw.
//
// This is deliberately a terminal model, not another Ink frame parser: the bug
// this harness exists to catch is precisely a disagreement between Ink's frame
// and terminal cursor/scroll state. Only standard controls present in Ink's
// output are implemented; unknown CSI/OSC controls are consumed without
// changing the grid.
//
// onFrame receives the screen lines of each complete frame: at the end of a
// synchronized update and at the alternate-screen exit. A capture that ends
// inside an update holds a half-written frame, which nobody saw.
function replayTerminal(raw, cols, rows, onFrame = null) {
  const blankRow = () => Array(cols).fill(" ");
  let screen = Array.from({ length: rows }, blankRow);
  let row = 0;
  let col = 0;
  let savedRow = 0;
  let savedCol = 0;
  let wrapPending = false;
  let inAlternateScreen = false;
  let lastDashboardScreen = null;
  let maxStatusLines = 0;
  const statusHistory = [];

  function clampCursor() {
    row = Math.max(0, Math.min(rows - 1, row));
    col = Math.max(0, Math.min(cols - 1, col));
    wrapPending = false;
  }

  function lineFeed() {
    wrapPending = false;
    if (row === rows - 1) {
      screen.shift();
      screen.push(blankRow());
    } else {
      row += 1;
    }
  }

  function snapshotDashboard(complete = false) {
    if (!inAlternateScreen) return;
    const plain = screen.map((line) => line.join("").trimEnd());
    if (complete) onFrame?.(plain);
    let hasTabBar = false;
    const visibleStatuses = [];
    for (const line of plain) {
      if (TAB_BAR.test(line)) hasTabBar = true;
      if (isStatusLine(line)) visibleStatuses.push(line);
    }
    if (hasTabBar) {
      lastDashboardScreen = plain;
      maxStatusLines = Math.max(maxStatusLines, visibleStatuses.length);
      for (const status of visibleStatuses) {
        if (statusHistory.at(-1) !== status) statusHistory.push(status);
      }
    }
  }

  function eraseDisplay(mode) {
    if (mode === 2 || mode === 3) {
      screen = Array.from({ length: rows }, blankRow);
      return;
    }
    if (mode === 0) {
      screen[row].fill(" ", col);
      for (let y = row + 1; y < rows; y += 1) screen[y].fill(" ");
      return;
    }
    if (mode === 1) {
      for (let y = 0; y < row; y += 1) screen[y].fill(" ");
      screen[row].fill(" ", 0, col + 1);
    }
  }

  function eraseLine(mode) {
    if (mode === 2) screen[row].fill(" ");
    else if (mode === 1) screen[row].fill(" ", 0, col + 1);
    else screen[row].fill(" ", col);
  }

  function firstParam(params, fallback = 1) {
    const value = Number(params.split(";")[0].replace(/^\?/, ""));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }

  function applyCsi(params, final) {
    const privateMode = params.startsWith("?");
    const values = params.replace(/^\?/, "").split(";").map((value) => Number(value || 0));
    const amount = firstParam(params);

    if (privateMode && values[0] === 1049 && final === "h") {
      inAlternateScreen = true;
      screen = Array.from({ length: rows }, blankRow);
      row = 0;
      col = 0;
      wrapPending = false;
      return;
    }
    if (privateMode && values[0] === 1049 && final === "l") {
      snapshotDashboard(true);
      inAlternateScreen = false;
      return;
    }
    if (privateMode && values[0] === 2026 && final === "l") {
      snapshotDashboard(true);
      return;
    }
    if (!inAlternateScreen) return;

    switch (final) {
      case "A":
        row -= amount;
        clampCursor();
        break;
      case "B":
        row += amount;
        clampCursor();
        break;
      case "C":
        col += amount;
        clampCursor();
        break;
      case "D":
        col -= amount;
        clampCursor();
        break;
      case "E":
        row += amount;
        col = 0;
        clampCursor();
        break;
      case "F":
        row -= amount;
        col = 0;
        clampCursor();
        break;
      case "G":
        col = amount - 1;
        clampCursor();
        break;
      case "H":
      case "f":
        row = Math.max(0, (values[0] || 1) - 1);
        col = Math.max(0, (values[1] || 1) - 1);
        clampCursor();
        break;
      case "J":
        eraseDisplay(values[0] || 0);
        wrapPending = false;
        break;
      case "K":
        eraseLine(values[0] || 0);
        wrapPending = false;
        break;
      case "s":
        savedRow = row;
        savedCol = col;
        break;
      case "u":
        row = savedRow;
        col = savedCol;
        clampCursor();
        break;
      default:
        // SGR, mode toggles, and device controls do not move the cursor.
        break;
    }
  }

  for (let index = 0; index < raw.length; ) {
    const char = raw[index];
    if (char === ESC && raw[index + 1] === "[") {
      let end = index + 2;
      while (end < raw.length && !/[A-Za-z]/.test(raw[end])) end += 1;
      if (end >= raw.length) break;
      applyCsi(raw.slice(index + 2, end), raw[end]);
      index = end + 1;
      continue;
    }
    if (char === ESC && raw[index + 1] === "]") {
      let end = index + 2;
      while (end < raw.length && raw[end] !== "\x07" && !(raw[end] === ESC && raw[end + 1] === "\\")) {
        end += 1;
      }
      index = end < raw.length && raw[end] === ESC ? end + 2 : end + 1;
      continue;
    }
    if (char === ESC) {
      // Character-set selectors carry one extra byte; other two-byte ESC
      // sequences are harmless to this grid.
      index += raw[index + 1] === "(" || raw[index + 1] === ")" ? 3 : 2;
      continue;
    }
    if (!inAlternateScreen) {
      index += 1;
      continue;
    }
    if (char === "\r") {
      col = 0;
      wrapPending = false;
      index += 1;
      continue;
    }
    if (char === "\n") {
      lineFeed();
      index += 1;
      continue;
    }
    if (char === "\b") {
      col = Math.max(0, col - 1);
      wrapPending = false;
      index += 1;
      continue;
    }
    if (char < " ") {
      index += 1;
      continue;
    }

    if (wrapPending) {
      col = 0;
      lineFeed();
    }
    const codePoint = raw.codePointAt(index);
    const glyph = String.fromCodePoint(codePoint);
    screen[row][col] = glyph;
    if (col === cols - 1) wrapPending = true;
    else col += 1;
    index += glyph.length;
  }

  snapshotDashboard();
  return {
    lines: lastDashboardScreen ?? screen.map((line) => line.join("").trimEnd()),
    maxStatusLines,
    statusHistory,
    sawTabBar: lastDashboardScreen !== null,
  };
}

export function parseCapture(raw, dimensions = null) {
  // BSD script can echo its synthetic EOF as `^D` followed by two backspaces.
  // This byte sequence is produced by the harness after its stdin writer
  // closes, not by the app (remote text is sanitized before rendering). Drop
  // it from terminal replay so it cannot occupy the reserved guard row, and from
  // the text after the exit, where a busy computer can put it.
  const withoutEofEcho = (text) => text.replaceAll("^D\b\b", "");
  const replayRaw = withoutEofEcho(raw);
  const visibleRaw = stripEscapes(raw);
  const altExitPositions = positionsOf(raw, ALT_EXIT);
  const mouse1002EnterPositions = positionsOf(raw, MOUSE_1002_ENTER);
  const mouse1002ExitPositions = positionsOf(raw, MOUSE_1002_EXIT);
  const mouse1006EnterPositions = positionsOf(raw, MOUSE_1006_ENTER);
  const mouse1006ExitPositions = positionsOf(raw, MOUSE_1006_EXIT);
  const mouseDisableBeforeAltExit =
    altExitPositions.length > 0 &&
    altExitPositions.every((position) => {
      const last1002Enter = lastBefore(mouse1002EnterPositions, position);
      const last1002Exit = lastBefore(mouse1002ExitPositions, position);
      const last1006Enter = lastBefore(mouse1006EnterPositions, position);
      const last1006Exit = lastBefore(mouse1006ExitPositions, position);
      return last1002Exit > last1002Enter && last1006Exit > last1006Enter;
    });
  const focus1004EnterPositions = positionsOf(raw, FOCUS_1004_ENTER);
  const focus1004ExitPositions = positionsOf(raw, FOCUS_1004_EXIT);
  const focusEnableAfterAltEnter =
    focus1004EnterPositions.length > 0 &&
    focus1004EnterPositions[0] > (positionsOf(raw, ALT_ENTER)[0] ?? Infinity);
  const focusDisableBeforeAltExit =
    altExitPositions.length > 0 &&
    altExitPositions.every((position) =>
      lastBefore(focus1004ExitPositions, position) > lastBefore(focus1004EnterPositions, position));
  const mouseReportingEnabled =
    lastPosition(mouse1002EnterPositions) > lastPosition(mouse1002ExitPositions) ||
    lastPosition(mouse1006EnterPositions) > lastPosition(mouse1006ExitPositions);

  // Everything after the LAST frame boundary is the frame left on screen.
  let lastBoundaryEnd = 0;
  for (const match of raw.matchAll(FRAME_BOUNDARY)) {
    lastBoundaryEnd = match.index + match[0].length;
  }
  // Strip the harness's own echo rather than dropping lines that start with it.
  // run.sh writes `EXITCODE=$?` after the app exits, and ink's final frame ends
  // without a trailing newline -- so the echo concatenates onto the last visible
  // line instead of occupying its own. An anchored filter never matched it, and
  // the artifact was being measured as part of the frame: the status bar read
  // "...Quit: qEXITCODE=0", inflating `widest` by 11 columns, and when the echo
  // did land on its own line a leading space let it escape the filter and count
  // toward the height. Both of those feed the suite's two structural assertions,
  // so they were measuring part app and part harness.
  const slicedFrameLines = visibleLines(
    raw.slice(lastBoundaryEnd).replace(/EXITCODE=\d+\s*$/, ""),
  ).filter((line) => !/^EXITCODE=/.test(line));
  const replayed =
    dimensions && Number.isSafeInteger(dimensions.cols) && Number.isSafeInteger(dimensions.rows)
      ? replayTerminal(replayRaw, dimensions.cols, dimensions.rows)
      : null;
  const replayedScreen = replayed?.lines ?? null;
  const finalFrameLines = replayedScreen
    ? [...replayedScreen].slice(0, replayedScreen.findLastIndex((line) => line.length > 0) + 1)
    : slicedFrameLines;

  // Everything after the restore sequence landed on the PRIMARY buffer. This is
  // the #41 surface: the app's exit listener restores the primary buffer
  // (index.mjs:8237) and ink's unmount can then repaint onto it.
  const exitIndex = raw.indexOf(ALT_EXIT);
  const tail = exitIndex === -1 ? "" : raw.slice(exitIndex + ALT_EXIT.length);
  const afterRestoreVisible = visibleLines(withoutEofEcho(tail))
    .join(" ")
    .replace(/EXITCODE=\d+/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const exitMatch = raw.match(/EXITCODE=(\d+)/);

  return {
    raw,
    exitCode: exitMatch ? Number(exitMatch[1]) : null,
    altEnter: countOf(raw, ALT_ENTER),
    altExit: altExitPositions.length,
    cursorShows: countOf(raw, `${ESC}[?25h`),
    fullClears: raw.match(FULL_CLEAR)?.length ?? 0,
    mouse1002Enter: mouse1002EnterPositions.length,
    mouse1002Exit: mouse1002ExitPositions.length,
    mouse1006Enter: mouse1006EnterPositions.length,
    mouse1006Exit: mouse1006ExitPositions.length,
    mouse1002EnterPositions,
    mouse1002ExitPositions,
    mouse1006EnterPositions,
    mouse1006ExitPositions,
    mouseDisableBeforeAltExit,
    focus1004Enter: focus1004EnterPositions.length,
    focus1004Exit: focus1004ExitPositions.length,
    focus1004EnterPositions,
    focus1004ExitPositions,
    focusEnableAfterAltEnter,
    focusDisableBeforeAltExit,
    finalFrame: {
      lines: finalFrameLines,
      widest: finalFrameLines.reduce((max, line) => Math.max(max, [...line].length), 0),
    },
    liveScreen: replayedScreen
      ? {
          lines: replayedScreen,
          statusLines: replayedScreen.filter(isStatusLine).length,
          maxStatusLines: replayed.maxStatusLines,
          statusHistory: replayed.statusHistory,
        }
      : null,
    afterRestore: {
      bytes: tail.length,
      visible: afterRestoreVisible,
      hasClear: PRIMARY_ERASE.test(tail),
      hasScrollbackErase: tail.includes(`${ESC}[3J`),
      mouseReportingEnabled,
    },
    // Chrome presence only. Cell contents are deliberately never asserted: a
    // copy change would red the build for no defect.
    hasPanelFrame: /[╭╰╮╯]/.test(visibleRaw),
    hasTabBar: replayed ? replayed.sawTabBar : TAB_BAR.test(visibleRaw),
    hasFullKeyHints: /Move:/.test(visibleRaw),
    // Whether a complete frame showed the text at some time. A list needs each
    // pattern on a frame after the one that matched the pattern before it. An
    // unchanged redraw is a later frame too, so a list proves a change only
    // when its patterns cannot match the same screen. This frame-by-frame
    // replay runs only when called, so callers that poll parseCapture do not
    // pay for it. The grid has the pane's height: text that scrolled off its
    // top, as linear screen-reader output does, is not seen here and is read
    // from `raw`. A capture with no complete frame has no answer and throws.
    everShown(patterns) {
      const list = [patterns].flat();
      if (list.length === 0) throw new TypeError("everShown needs at least one pattern");
      let frames = 0;
      let matched = 0;
      if (replayed) {
        replayTerminal(replayRaw, dimensions.cols, dimensions.rows, (lines) => {
          frames += 1;
          if (matched === list.length) return;
          list[matched].lastIndex = 0;
          if (list[matched].test(lines.join("\n"))) matched += 1;
        });
      }
      if (frames === 0) throw new TypeError("everShown needs a complete replayed frame; the capture has none");
      return matched === list.length;
    },
  };
}

function captureEnvironment(env, configHome, animation, icons, dimensions) {
  return {
    // Only runtime instrumentation/locale are inherited. Real gh credentials,
    // host selection and config never enter an offline dashboard capture.
    // GH_GLANCE_CAPTURE_ENTRY points run.sh at an installed candidate's
    // index.mjs instead of the checkout (the terminal smoke selection).
    ...Object.fromEntries(["NODE_V8_COVERAGE", "LANG", "LC_ALL", "TZ", "GH_GLANCE_CAPTURE_ENTRY"]
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key]])),
    PATH: `${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    TERM: "xterm-256color",
    ...env,
    HOME: env.HOME ?? configHome,
    GH_CONFIG_DIR: env.GH_CONFIG_DIR ?? configHome,
    // No capture reaches githubstatus.com; a test that needs the status source
    // points this at a local fixture server.
    GH_GLANCE_GITHUB_STATUS: env.GH_GLANCE_GITHUB_STATUS ?? "off",
    GH_GLANCE_CAPTURE_ANIMATION: animation ? "1" : "0",
    GH_GLANCE_CAPTURE_ICONS: icons,
    // The size the result is parsed at, for waitForScreen in the stdin script.
    GH_GLANCE_CAPTURE_COLS: String(dimensions.cols),
    GH_GLANCE_CAPTURE_ROWS: String(dimensions.rows),
    XDG_CONFIG_HOME: configHome,
  };
}

/**
 * Run the app under a pty and parse the result.
 *
 * @param {object} options
 * @param {number} options.cols     terminal width
 * @param {number} options.rows     terminal height
 * @param {string} [options.signal] signal to send, or "none" to run in the
 *                                  foreground so stdin stays an interactive tty
 * @param {number} [options.settle] seconds to let the app render
 * @param {string} [options.stdin]  shell snippet whose stdout is fed to the pty
 * @param {string} [options.args]   flags handed to index.mjs, space-separated
 * @param {object} [options.env]    environment overrides for the fixture run
 * @param {boolean} [options.animation] opt in to real spinner motion
 * @param {string} [options.icons] status icon profile (unicode or ascii)
 * @param {string} [options.configHome] caller-owned absolute config root; when
 *                                      omitted, capture creates and cleans one
 */
export function capture({
  cols,
  rows,
  signal = "TERM",
  settle = 4,
  stdin = "",
  args = "",
  env = {},
  animation = false,
  icons = "unicode",
  configHome,
  resize = null,
}) {
  if (configHome != null && (!isAbsolute(configHome) || configHome.length === 0)) {
    throw new TypeError("configHome must be an absolute path");
  }

  if (resize && (![resize.cols, resize.rows, resize.afterSeconds].every(Number.isSafeInteger) ||
      resize.cols < 1 || resize.rows < 1 || resize.afterSeconds < 1 || resize.afterSeconds >= settle)) {
    throw new TypeError("resize requires positive integer dimensions and a time before settle");
  }
  const resizeEnv = resize ? {
    GH_GLANCE_CAPTURE_RESIZE_COLS: String(resize.cols),
    GH_GLANCE_CAPTURE_RESIZE_ROWS: String(resize.rows),
    GH_GLANCE_CAPTURE_RESIZE_AFTER: String(resize.afterSeconds),
  } : {};
  const ownsConfigHome = configHome == null;
  const effectiveConfigHome = ownsConfigHome
    ? mkdtempSync(join(tmpdir(), "gh-glance-pty-config-"))
    : configHome;
  const timeoutMs = (settle + 25) * 1000;
  const dimensions = resize ? { cols: resize.cols, rows: resize.rows } : { cols, rows };
  try {
    return withEvidence({ kind: "capture", cols, rows, signal, settle, args, timeoutMs, envKeys: Object.keys(env) }, env,
      (bundle) => {
        execFileSync(
          "/bin/sh",
          [RUN, String(cols), String(rows), bundle.out, signal, String(settle), stdin, args],
          {
            stdio: "ignore",
            timeout: timeoutMs,
            // Isolation wins over caller-supplied environment overrides: every PTY
            // run must be unable to observe the developer's real preferences. A
            // caller that needs restart persistence supplies configHome explicitly.
            env: captureEnvironment({ ...env, ...resizeEnv }, effectiveConfigHome, animation, icons, dimensions),
          },
        );
        return readCaptureResult(bundle.out, dimensions);
      });
  } finally {
    if (ownsConfigHome) rmSync(effectiveConfigHome, { recursive: true, force: true });
  }
}

export async function captureAsync(options) {
  const {
    cols,
    rows,
    signal = "TERM",
    settle = 4,
    stdin = "",
    args = "",
    env = {},
    animation = false,
    icons = "unicode",
    configHome,
  } = options;
  if (configHome == null || !isAbsolute(configHome) || configHome.length === 0) {
    throw new TypeError("captureAsync requires a shared absolute configHome");
  }
  const timeoutMs = (settle + 25) * 1000;
  return withEvidence({ kind: "captureAsync", cols, rows, signal, settle, args, timeoutMs, envKeys: Object.keys(env) }, env,
    async (bundle) => {
      await new Promise((resolve, reject) => {
        execFile(
          "/bin/sh",
          [RUN, String(cols), String(rows), bundle.out, signal, String(settle), stdin, args],
          {
            timeout: timeoutMs,
            env: captureEnvironment(env, configHome, animation, icons, { cols, rows }),
          },
          (error) => error ? reject(error) : resolve(),
        );
      });
      return readCaptureResult(bundle.out, { cols, rows });
    });
}
