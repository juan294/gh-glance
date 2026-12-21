# Notes for the Ink 8 migration plan

Evidence for [Migrate the terminal renderer to Ink 8](2026-12-20-ink-8-migration.md). All runs: 20 December 2026, Node v24.23.0, darwin-arm64, base `37ef8a6264392ac0f41f9e1ba3debcb33e8aa84e`. "Ink 8 build" means that commit with `ink` 8.0.0 and `react` 19.3.1 installed in a disposable worktree. "Spike" means the Ink 8 build plus the disposable changes listed at the end. The session logs were temporary; the commands here reproduce each result.

## Reproduce the Ink 8 build

```sh
git worktree add -b probe/ink8 ../gh-glance-ink8-probe 37ef8a6264392ac0f41f9e1ba3debcb33e8aa84e
cd ../gh-glance-ink8-probe
npm install ink@^8.0.0 react@^19.3.1
node scripts/test-select.mjs run fast pty --receipt <scratch>/ink8-receipt.json
```

## Results on the unmodified Ink 8 build

- `fast`: 1193 tests, 1193 passed, 24.3 s.
- `pty`: 301 tests, 294 passed, 6 failed, 1 skipped, 4346.9 s (machine load average about 12).

| Test | Assertion that failed |
|---|---|
| `test/pty/e2e.test.mjs:175` a pane narrower than the table minimum still renders its chrome | "tab bar missing in compact mode" |
| `test/pty/mouse.test.mjs:156` a split press stops resizing after an outside-header release | "workflow preference readiness timed out" (`preference=200` polls) |
| `test/pty/onboarding.test.mjs:49` CX-05/11 | the raw capture does not match `/Could not load Actions/` |
| `test/pty/review-1031-clock.test.mjs:16` RT-04 | "running TIME did not advance"; the final frame showed `26s` |
| `test/pty/terminal-focus.test.mjs:197` TF-10/11/12 | "UI barrier timed out": no second Issues request after focus-in |
| `test/pty/terminal-focus.test.mjs:257` TF-13/16 | "UI barrier timed out": no fourth runs request after focus-in |

Tests that passed without proving anything on this build, because they assert that a report causes no action: TF-14, TF-15, TF-17 (`test/pty/terminal-focus.test.mjs`), TF-18 (`test/pty/collector.test.mjs:212`), and the two mouse no-op tests (`test/pty/mouse.test.mjs:319` and `:352`).

## Byte excerpts

`ESC` is byte 0x1b. SGR color sequences are removed here for reading.

CX-05/11 on Ink 8. The heading changes from "Checking Actions..." to "Could not load Actions". Ink 8 moves to column 4 and writes from the second letter:

```text
ESC[?2026h ESC[23A ESC[1G ESC[K [1:Actions x]  2:Issues  ... CR LF
ESC[E ESC[E ESC[4G ESC[K ould not load Actions ...
```

RT-04 on Ink 8. The running time goes 9s, 10s, then single digits written at column 82, then 20s at column 81:

```text
ESC[81G ESC[K 10s     just now
ESC[82G ESC[K 1s     just now
ESC[82G ESC[K 3s     just now
...
ESC[82G ESC[K 9s     just now
ESC[81G ESC[K 20s     just now
```

Compact tab bar at 45 columns. The capture starts with the PTY EOF echo, so the first tab bar is not at the start of a line in the stripped text. The count update differs by version:

```text
Ink 7.1.1:  ESC[?2026h ESC[19A ESC[1G [1(4)]  2   3   4   5
Ink 8.0.0:  ESC[?2026h ESC[19A ESC[3G ESC[K (4)]  2   3   4   5
```

Result of the same 45x20 capture on both versions: Ink 7.1.1 `hasTabBar: true`; Ink 8.0.0 `hasTabBar: false`. The replayed final frame is identical on both: `[1(4)]  2   3   4   5`.

## Ink source facts

| Fact | Ink 8.0.0 | Ink 7.1.1 |
|---|---|---|
| Input is read with `stdin.read()` in a `readable` listener | `build/components/App.js:225`, `:246` | `build/components/App.js:179`, `:206` |
| An incomplete escape is flushed as input after 20 ms | `App.js:53`, `:183-193` | `App.js:45` |
| A complete CSI or SS3 sequence with no key name is dropped | `App.js:203-208` | not present; every string event is emitted |
| Raw mode needs `isTTY === true` and a `setRawMode` function | `build/stream.js`, `App.js:126-127` | `App.js:121` (`stdin.isTTY`) |
| `stdin === process.stdin` is compared only to choose an error message | `App.js:250` | `App.js:210` |
| Other uses of the `stdin` option | `build/ink.js:560`, `:567` (Kitty keyboard, off unless requested) | `build/ink.js:813-860` (same purpose) |
| Root type | `LegacyRoot` unless `concurrent` is set (`build/ink.js:312-313`) | same (`build/ink.js:250-251`) |
| Partial line update | `build/line-update.js`; column from `string-width` of the unchanged prefix | whole line rewritten |
| Text sanitizing | `build/sanitize-ansi.js:3-4` strips control characters except tab and line feed; OSC tokens pass | control characters in text pass |

Render options in 8.0.0: `alternateScreen`, `concurrent`, `debug`, `exitOnCtrlC`, `flags`, `incrementalRendering`, `interactive`, `isScreenReaderEnabled`, `kittyKeyboard`, `maxFps`, `mode`, `onRender`, `patchConsole`, `stderr`, `stdin`, `stdout`. None restores delivery of unrecognized sequences.

Package facts for `ink@8.0.0`: published 2026-10-03, peer `react >=19.3.0`, engines `node >=22`, only the package root is exported.

## Spike source

This code passed the checks recorded below. It is evidence for the design. It was never committed, and `npm run lint` rejects its two regular expression literals (`no-control-regex`).

```js
const TERMINAL_REPORT_PENDING_MS = 20;
const TERMINAL_REPORT = /\x1b\[(?:(<\d+;\d+;\d+[Mm])|([IO]))/g;
const TERMINAL_REPORT_PREFIX = /\x1b(?:\[(?:<[\d;]{0,24})?)?$/;

function createTerminalReportScanner({ pendingMs = TERMINAL_REPORT_PENDING_MS } = {}) {
  let pending = "";
  let pendingAt = 0;
  return {
    push(chunk, nowMs) {
      const text = (pending && nowMs - pendingAt <= pendingMs ? pending : "") + chunk;
      pending = "";
      const reports = [];
      let end = 0;
      for (const match of text.matchAll(TERMINAL_REPORT)) {
        reports.push(match[1]
          ? { type: "mouse", input: `[${match[1]}` }
          : { type: match[2] === "I" ? "focus-in" : "focus-out" });
        end = match.index + match[0].length;
      }
      const partial = TERMINAL_REPORT_PREFIX.exec(text.slice(end));
      if (partial) {
        pending = partial[0];
        pendingAt = nowMs;
      }
      return reports;
    },
  };
}

function tapTerminalReports(stdin, onReport, now = () => performance.now()) {
  const scanner = createTerminalReportScanner();
  const read = (...args) => {
    const chunk = stdin.read(...args);
    if (chunk !== null && chunk !== undefined) {
      const text = typeof chunk === "string" ? chunk : chunk.toString("latin1");
      for (const report of scanner.push(text, now())) {
        try {
          onReport(report);
        } catch {
          // A report handler must never break Ink's read loop.
        }
      }
    }
    return chunk;
  };
  return new Proxy(stdin, {
    get(target, property) {
      if (property === "read") return read;
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
```

Wiring in the spike:

```js
// in App, before useInput
const terminalReportRef = useRef(null);
terminalReportRef.current = (report) => {
  if (report.type === "mouse") {
    const mouse = parseSgrMouse(report.input);
    if (mouse) handleSgrMouse(mouse);
  } else if (report.type === "focus-in") {
    handleTerminalFocusIn();
  }
};
useEffect(() => {
  if (!terminalReports) return undefined;
  return terminalReports.subscribe((report) => terminalReportRef.current?.(report));
}, [terminalReports]);

// in useInput: both guards only return
if (input.startsWith("[<")) return;
if (/^\x1b?\[[IO]$/.test(input)) return;

// in main
const terminalReportListeners = new Set();
const terminalReports = {
  subscribe(listener) {
    terminalReportListeners.add(listener);
    return () => terminalReportListeners.delete(listener);
  },
};
app = render(e(App, { onCreateRemote: createRemote, terminalReports }), {
  incrementalRendering: true,
  stdin: tapTerminalReports(process.stdin, (report) => {
    for (const listener of [...terminalReportListeners]) listener(report);
  }),
});
```

Harness part of the spike, in `test/pty/capture.mjs`. The plan widens two of these functions: `everShown` also takes an ordered list of patterns, and the wait helper polls `everShown` instead of the last frame.

```js
// replayTerminal(raw, cols, rows, observe = null): snapshotDashboard calls observe?.(plain)
// and sets sawTabBar when a frame has a tab bar; the result carries sawTabBar.

export function waitForScreen(pattern, { cols, rows }, attempts = 150) {
  const source = pattern.source.replaceAll("'", "'\\''");
  return `node '${WAIT_SCREEN}' "$GH_GLANCE_CAPTURE_OUT" ${cols} ${rows} ${attempts} '${source}' '${pattern.flags}'; `;
}

// in the parseCapture result
hasTabBar: replayed ? replayed.sawTabBar : TAB_BAR.test(visibleRaw),
everShown(pattern) {
  if (!replayed) return pattern.test(visibleRaw);
  let shown = false;
  replayTerminal(replayRaw, dimensions.cols, dimensions.rows, (lines) => {
    if (!shown && pattern.test(lines.join("\n"))) shown = true;
  });
  return shown;
},
```

`test/pty/wait-screen.mjs` in the spike:

```js
import { readFileSync } from "node:fs";
import { parseCapture } from "./capture.mjs";

const [path, cols, rows, attempts, source, flags = ""] = process.argv.slice(2);
const pattern = new RegExp(source, flags);
const dimensions = { cols: Number(cols), rows: Number(rows) };
for (let attempt = 0; attempt < Number(attempts); attempt += 1) {
  try {
    const screen = parseCapture(readFileSync(path, "utf8"), dimensions).finalFrame.lines.join("\n");
    if (pattern.test(screen)) process.exit(0);
  } catch {
    // The capture file may not exist yet.
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
}
process.exit(1);
```

## Results on the spike

Focused runs on Ink 8.0.0 with the spike:

| Command | Result |
|---|---|
| `node --test test/pty/mouse.test.mjs` | 7 of 7 passed, 46 s |
| `node --test test/pty/terminal-focus.test.mjs` | 7 of 7 passed, 149 s |
| `node --test test/pty/review-1031-clock.test.mjs` (screen wait) | 1 of 1 passed, 15.6 s |
| `node --test --test-name-pattern 'CX-05/11' test/pty/onboarding.test.mjs` (screen wait) | 1 of 1 passed, 4.6 s (19.9 s and failing before) |
| `node --test --test-name-pattern 'narrower than the table minimum\|drawn at full width' test/pty/e2e.test.mjs` | 2 of 2 passed |
| `node --test test/pty/capture.test.mjs` | 7 of 7 passed |
| `node scripts/test-select.mjs run fast` | 1193 of 1193 passed |

The unit expectations U1 to U7 in Phase 1 were run against the spike functions in a scratch module and hold.

Full PTY selection on the spike, Ink 8.0.0, React 19.3.1 (`node scripts/test-select.mjs run pty`, 2026-12-20T12:16:48Z to 13:28:43Z): 301 tests, 300 passed, 0 failed, 1 skipped, 4314.6 s. The six tests that failed on the unmodified Ink 8 build pass.

## Silent wait timeouts

`waitForAwk` (`test/pty/capture.mjs:57-60`) ends by a match or after its attempts, and the stdin script continues in both cases. A temporary change recorded each wait that ended by timeout:

```js
// Temporary: record waits that end by timeout. Never commit.
const WAIT_LOG = "<scratch>/wait-timeouts.log";
export function waitForAwk(path, program, attempts = 150) {
  const id = Buffer.from(program).toString("base64");
  const frames = (new Error().stack ?? "").split("\n")
    .filter((line) => line.includes("/test/pty/") && !line.includes("/capture.mjs"));
  const site = (/test\/pty\/([^)\s]+)/.exec(frames.at(-1) ?? "")?.[1] ?? "unknown").replace(/:\d+$/, "");
  return `i=0; while ! awk '${program} END { exit ok ? 0 : 1 }' ${path} 2>/dev/null ` +
    `&& [ $i -lt ${attempts} ]; do i=$((i + 1)); sleep .1; done; ` +
    `[ $i -lt ${attempts} ] || echo "${attempts} ${site} ${id}" >> '${WAIT_LOG}'; `;
}
```

The site is the outermost frame inside `test/pty/`, so a wait built inside a callback reports the line of the enclosing call. For `waitForScreen`, append the same `|| echo ... >> WAIT_LOG` after the `node wait-screen.mjs` command.

Waits that timed out, all in passing tests:

| Call site (base line) | Awk test | Attempts | Ink 8.0.0 | Ink 7.1.1 |
|---|---|---|---|---|
| `adaptive-polling.test.mjs:290` | line contains "Issues (50+)" | 200 | timeout | match |
| `adaptive-polling.test.mjs:295` | line contains "Issues (100+)" | 100 | timeout | match |
| `onboarding.test.mjs:185` | line contains "Could not load" | 180 | timeout | match |
| `status.test.mjs:101` (three widths) | line contains "Paused" and "reset" | 150 | timeout, 3 times | match |
| `status.test.mjs:922` | tab bar line with badge, then without, then with | 120 | timeout | match |
| `collector.test.mjs:102` (two modes) | line contains "Shared" | 150 | timeout, 2 times | timeout, 2 times |
| `collector.test.mjs:124` | line contains "Disconnected" | 150 | timeout | timeout |
| `collector.test.mjs:154` | line contains "Shared" and "ago" | 200 | timeout | timeout |
| `remote-collector.test.mjs:75` (seven panes) | line contains "Shared" | 200 | timeout, 7 times | timeout, 7 times |
| `runtime-remediation.test.mjs:295` | line contains "ci: pin actions" | 200 | timeout | timeout |
| `status.test.mjs:649` | line starts with the Watching status and "next Nm" | 200 | timeout | timeout |

Sources: the full PTY run on the spike with Ink 8.0.0 logged 20 timeouts by awk test (the two converted tests excluded). The Ink 7.1.1 control of the six files logged 13 timeouts with call sites. A rerun of `onboarding`, `adaptive-polling` and `status` on Ink 8.0.0 with call sites (58 of 58 passed, 684 s) logged the five Ink 8 call sites above and `status.test.mjs:649`. The cause of the 13 timeouts that both versions share was not examined.

## Ink 7.1.1 control for the spike

Purpose: prove that the Phase 1 state works before the upgrade. A detached worktree of `37ef8a6` used the spike `index.mjs`, the spike harness files and the two converted tests, with `node_modules` of the main clone (`ink` 7.1.1, `react` 19.3.1). Run: 2026-12-20T13:33:27Z to 13:51:09Z, Node v24.23.0, every command with `--test-concurrency=1`.

| Files | Result |
|---|---|
| `test/pty/capture.test.mjs`, `mouse.test.mjs`, `terminal-focus.test.mjs`, `review-1031-clock.test.mjs` | 22 of 22 passed, 211 s |
| `test/pty/e2e.test.mjs`, tests "narrower than the table minimum" and "drawn at full width" | 2 of 2 passed, 14 s |
| `test/pty/onboarding.test.mjs`, `adaptive-polling.test.mjs`, `collector.test.mjs`, `remote-collector.test.mjs`, `runtime-remediation.test.mjs`, `status.test.mjs` | 80 of 80 passed, 837 s |

The mouse and terminal-focus tests are unmodified. On Ink 7.1.1 the tap dispatches each report and the return-only guards dispatch nothing, so all 14 pass through the tap alone.

## Terminal check for glyph width (R1)

Question: does a partial line write land in the correct column when the unchanged start of the line holds a wide or combined glyph? The PTY replay cannot answer, because it stores one code point in one cell.

Method: two background tabs of the same size in Rex 1.0.1, one with the Ink 8 spike and one with the Ink 7.1.1 build of `37ef8a6` as the control. Both ran offline against the fixture `gh` with six running Actions rows, so TIME changed every second. Each pane's output was also recorded with `script(1)`. Row titles:

| Row | Title code points |
|---|---|
| 1 | plain ASCII |
| 2 | U+1F680 (emoji), then ASCII, truncated with an ellipsis |
| 3 | U+26A0 U+FE0F (emoji with a variation selector), then ASCII |
| 4 | CJK words mixed with ASCII |
| 5 | U+1F469 U+200D U+1F4BB (a joined emoji), then ASCII |
| 6 | Latin letters with accents |

`make-state.mjs`:

```js
import { writeFileSync } from "node:fs";
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const titles = [
  "plain ascii control row",
  "\u{1F680} deploy the staging bundle",
  "\u26A0\uFE0F warn: flaky sweep",
  "\u4FEE\u6B63 fix: \u65E5\u672C\u8A9E title",
  "\u{1F469}\u200D\u{1F4BB} dev build",
  "caf\u00E9 na\u00EFve accents",
];
const rows = titles.map((title, i) => ({
  databaseId: 300 + i, displayTitle: title, workflowName: "CI", number: 500 + i, headBranch: "develop",
  status: "in_progress", conclusion: null, startedAt: iso(now - 10_000 - i * 1000), updatedAt: iso(now - 10_000),
  workflowId: 10, url: `https://github.com/acme/widget/actions/runs/${300 + i}`,
}));
const RUNS = "repos/acme/widget/actions/runs?exclude_pull_requests=true&per_page=60";
writeFileSync(process.argv[2], JSON.stringify({
  createdAt: now,
  core: { limit: 5000, remaining: 5000, used: 0, resetMs: now + 3_600_000 },
  graphql: { limit: 5000, remaining: 5000, used: 0, resetMs: now + 3_600_000 },
  events: [], apiEntities: { [RUNS]: { body: JSON.stringify(rows) } },
}));
```

`launch.sh <entry index.mjs> <name>`:

```sh
set -eu
entry="$1"; name="$2"
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cfg="$here/$name"
rm -rf "$cfg"; mkdir -p "$cfg"
node "$here/make-state.mjs" "$cfg/fixture.json"
export PATH="<repository>/test/pty/fixtures:$(dirname "$(command -v node)"):/usr/bin:/bin:/usr/sbin:/sbin"
export HOME="$cfg" GH_CONFIG_DIR="$cfg" XDG_CONFIG_HOME="$cfg"
export GH_GLANCE_FIXTURE_STATE="$cfg/fixture.json" GH_GLANCE_FIXTURE_LOG="$cfg/calls.log" GH_GLANCE_GITHUB_STATUS=off
unset CI CONTINUOUS_INTEGRATION GH_TOKEN GITHUB_TOKEN GH_HOST GH_REPO
exec script -q -F "$cfg/terminal.raw" node "$entry" --repo acme/widget --tab actions --background off
```

Commands:

```sh
rex window new ink8-check -c <repository> --focus=false --json -- sh launch.sh <Ink 8 build>/index.mjs ink8
rex window new ink7-check -c <repository> --focus=false --json -- sh launch.sh <Ink 7 build>/index.mjs ink7
rex capture -b <block> --trim      # each pane, after 25 s and again after 45 s
rex send -b <block> q              # each pane; the tab closes when the program exits
```

Results:

- The recorded Ink 8 output has 186 frames and these partial write columns (`ESC[<column>G ESC[K`): column 4, 1038 times (the spinner); columns 61 and 62, 42 times (the TIME cell); columns 1, 3, 11, 12 and 70, 22 times. The recorded Ink 7 output has 194 frames and no partial write.
- One Ink 8 frame, colors removed: `ESC[62G ESC[K 5s     just now  |` on each of five rows and `ESC[61G ESC[K 20s     just now  |` on the sixth. All six rows, including rows 2 to 5, received a write that starts after the title.
- Both readings of the Ink 8 pane equal the Ink 7 pane in all 24 rows when the spinner frame and the TIME cell are masked. The masks are needed because the two panes are read about 100 ms apart.

Conclusion: in Rex 1.0.1 the terminal and `string-width` agree on the width of these glyph classes, and partial writes land in the correct column. Other terminals were not tested.

## Phase 1 implementation handoff

Phase 1 of [the plan](2026-12-20-ink-8-migration.md), per [phase-1.md](2026-12-20-ink-8-migration-phases/phase-1.md). Written 20 December 2026.

- **Result.** Phase 1 is complete. On Ink 7.1.1 the app reads mouse and focus reports through its own tap on the input stream, and the converted terminal tests read the replayed screen. The full gate passed twice: on the first candidate and again after a rebase.
- **Approval.** Owner, 2026-12-20: "approved, go ahead with both phases". It covers the plan commit, Phase 1 and Phase 2 in local worktrees without a stop between them, and the local commits. It covers no push.
- **Overlay.** `.rpi/project/rpi-implement.md` does not exist. No overlay and no declared override applied.
- **Identity.** Worktree `/Users/juan/code/gh-glance-ink8-p1`, branch `ink8-phase-1`, first base `42c8039` (the plan commit). During the first gate another session committed `1829ee7` ("fix: validate shared quota state after acquiring the registry lock", in `index.mjs` and `test/identity.test.mjs`) to local `develop`. The branch was rebased onto it, and `git range-diff` reports both patches unchanged. Commits: `d26de20` "test: read the replayed screen in terminal waits" and `ad774ad4e6e2ff2a3976b37d0c491254dd511990` "refactor: read mouse and focus reports from the input stream". Before the rebase they were `f1434b2` and `4abffcc7400170b8d15fc48d84e15791ed8f9088`.
- **Runtime.** Node v24.23.0, `ink` 7.1.1, `react` 19.3.1, darwin-arm64. The second unit run used Node v22.22.2.
- **Local resources.** The worktree and the branch are removed after the fast-forward of local `develop`. The phase started no service, container or database. The logs named below are session scratch files and are temporary.
- **Next action.** Phase 2.

### Gate

Commands as in the phase file, one after the other.

| Check | First candidate `4abffcc` (base `42c8039`) | Integrated commit `ad774ad` (base `1829ee7`) |
|---|---|---|
| `npm run lint` | exit 0 | exit 0 |
| `node --check index.mjs` | exit 0 | exit 0 |
| `fast` on Node v24.23.0 | 1198 of 1198 | 1200 of 1200 |
| `package` | 1 of 1 | 1 of 1 |
| `recovery` | 1 of 1 | 1 of 1 |
| `efficiency` | 19 of 19 | 19 of 19 |
| `pty` | 311 tests: 310 passed, 0 failed, 1 skipped, 4180 s | 311 tests: 310 passed, 0 failed, 1 skipped, 4169 s |
| `fast` on Node v22.22.2 | 1198 of 1198 | 1200 of 1200 |
| Run time (UTC) | 16:53:35 to 18:11:21 | 18:13:39 to 19:28:30 |

The unit count is 1193 at `37ef8a6` plus the 5 new tests; `1829ee7` adds 2 more. The PTY count is 301 plus 10 new harness tests. Both runs skip the same PTY test, "unmodified 0.15.2 stays source-stale on the same valid aged v6 ledger", which needs `GH_GLANCE_BASELINE_ENTRY`.

### Evidence by step

| Step | Command | Result |
|---|---|---|
| 2 red | `node --test test/pty/capture.test.mjs` (namespace import, so that each test fails alone) | 15 tests, 8 passed, 7 failed. H1 failed on `hasTabBar` (`false !== true`). The others failed because `everShown`, `waitForScreen` and `wait-screen.mjs` did not exist |
| 3 green | same file | 15 of 15 (17 of 17 after review and simplify) |
| 4 | RT-04 and CX-05/11 on Ink 7.1.1 | both pass |
| 5 | RT-04 against a copy of `index.mjs` with the collector display clock stopped (`GH_GLANCE_CAPTURE_ENTRY`) | fails with "running TIME did not advance" (the row shows `9s`) and passes again on the real file. Repeated after RT-04 gained the live flush: the same failure after 15.5 s, then a pass in 4.4 s |
| 5 | CX-05/11 copy without the `failure` field | fails with "the failed Actions state was never displayed"; the real test passes |
| 6 | `adaptive-polling`, `onboarding`, `status` | 58 of 58, 558 s |
| 6 timing | one converted wait in each file set to a pattern that cannot match | PAGE-01 7.4 s to 17.5 s; CX-13/14 3.9 s to 18.7 s; footer layout 4.7 s to 63.0 s (four widths); the ordered tab-bar wait 14.0 s to 25.1 s. Each converted wait ends by a match in the normal run |
| 7 | the ten files with new screen assertions | 102 of 102, 1120 s |
| 8 red | `node --test --test-name-pattern 'terminal report' test/unit.test.mjs` (namespace import) | the 5 new tests fail with "createTerminalReportScanner is not a function" |
| 9 green | same | 5 of 5 |
| 10 red | `mouse.test.mjs` and `terminal-focus.test.mjs` with return-only guards and no tap | 14 tests: the split press, TF-10/11/12 and TF-13/16 fail and 11 pass. This is the failure set recorded on Ink 8 |
| 11 green | the same files with the tap | 14 of 14 |
| 12 | the size-delivery test against a harness copy that exports the wrong column count | fails with `'1 16 16'` against `'0 60 16'`; passes on the real harness |
| 12 | after the simplify changes: `mouse`, `terminal-focus`, `review-1031-clock`, `onboarding` | 35 of 35, 302 s; the six report unit tests pass |

### Review findings

An independent reviewer read the diff before the author's explanation. Verdict: no blocker, one should-fix, eight nits. The reviewer also ran lint, `node --check`, the capture tests and the five unit tests on Node v24.23.0 and v22.22.2, and rendered a real Ink 7.1.1 app through the tap.

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| R1 | should-fix | The `everShown` comment promised a byte fallback for linear screen-reader output. That output has complete frames, and the replay grid clips what scrolled off the top | Fixed: comment and `CONTRIBUTING.md` sentence corrected; the screen assertion beside `onboarding.test.mjs:69` removed (deviation P1-3) |
| R2 | nit | An ordered list is also satisfied by an unchanged redraw or by the exit snapshot | Fixed in the comment. Both ordered uses have patterns that cannot match the same screen |
| R3 | nit | After an event-loop stall of 20 ms or more, Ink joins a split report that the clock-based scanner drops. The report is lost. It is never dispatched twice | Accepted limitation of D3 as approved. The risk text in the plan is corrected. Owner option: a wider window |
| R4 | nit | A guard comment said more than the code does | Fixed |
| R5 | nit | A report handler that throws is now silent; before, the error reached Ink and showed a stack | Kept as the plan states (stuck states, row 1). Owner option: log the error |
| R6 | nit | Comment wording ("this app accepts") | Fixed |
| R7 | nit | Wrong advice in the list error, no `lastIndex` reset on one path, and an empty list returned true | Fixed, with tests |
| R8 | nit | The `status.test.mjs:922` wait now means "shown at some time", not "shown now" | As planned. No change |
| R9 | nit, existing | RT-04 had no live flush, so its wait could not end by a match | Fixed: `GH_GLANCE_CAPTURE_LIVE_FLUSH`. RT-04 takes 4.4 s (13.5 s before); mutation proved again |

### Simplify findings

Four read-only passes (reuse, simplification, efficiency, altitude) read the diff after the review repairs.

| ID | Finding | Disposition |
|---|---|---|
| S1 | The listener set beside `render()` repeats `EventEmitter`, which `index.mjs` already imports | Applied (deviation P1-5) |
| S2 | The scanner pattern and `parseSgrMouse` both hold the SGR grammar | Skipped: the plan keeps `parseSgrMouse` and its tests unchanged |
| S3 | A helper for the doubled negative assertions | Skipped: it needs a shared test file outside the owned list |
| S4 | The scanner tracked the end of the last match, which the prefix pattern already gives | Applied |
| S5 | The `terminalReports` prop default and its guard could not be reached: `App` is rendered at one site and is not exported | Applied with S1 |
| S6 | Two harness tests repeated their setup; a no-op `?? ""`; one comment | Applied |
| S7 | `wait-screen.mjs` parsed an unchanged capture on every poll (0.9 to 2.4 ms at the capture sizes on record, 113 ms at 1 MB) | Applied: a poll that reads the same text skips the replay. A second form (one replay for each poll) is not needed at these sizes |
| S8 | App read path, Proxy binding, double match of a mouse report, render path, long-lived objects, later `everShown` calls | No change: each costs under 10 microseconds for one event or under 4 ms for one test, measured |
| S9 | Each `waitForScreen` call repeated the pane size, and a wrong size made the wait a fixed sleep | Applied (deviation P1-2) |
| S10 | The byte fallback in `everShown` had no caller and hid a wrong size | Applied (deviation P1-1) |

## Phase 2 implementation handoff

Phase 2 of [the plan](2026-12-20-ink-8-migration.md), per [phase-2.md](2026-12-20-ink-8-migration-phases/phase-2.md). Written 20 December 2026.

- **Result.** gh-glance runs on Ink 8.0.0 and React 19.3.1 on the work branch. The full gate passed on the merge commit. The terminal check for R1 found no row that differs from the Ink 7 control. Nothing is pushed, and PR #185 is open.
- **Owner decision, 21 December 2026.** Finding Q2 below is an accepted known issue of severity S4: Ink 8 no longer sends a standalone invisible format character to the terminal. Reason: no cell moves, the display order can change only for mixed-direction titles on terminals that reorder bidirectional text, and the only repair is a patched Ink, which D1 rejected. The owner also authorized the push of `develop`.
- **Approval and overlay.** As for Phase 1: the owner approved both phases on 2026-12-20, and no overlay exists.
- **Identity.** Worktree `/Users/juan/code/gh-glance-ink8-p2`, branch `ink8-phase-2`, base local `develop` at `d7475d9` (Phase 1 with its handoff). Commits: `bd651f9` "test: count the ink 8 full repaint as a full clear" and the merge `5ce9aa4eae0d536b55ac9e887604f61355b4cab1`, whose parents are `bd651f9` and `421c49c15db10276fff40ac4f3501dbbd21560a1` (the head of PR #185).
- **Runtime.** Node v24.23.0, `ink` 8.0.0, `react` 19.3.1, `react-reconciler` 0.34.0, darwin-arm64. The second unit run used Node v22.22.2.
- **Local resources.** The worktree and the branch are removed after the fast-forward of local `develop`. The two Rex tabs of the terminal check are closed. The phase started no service, container or database. The logs named below are session scratch files and are temporary.
- **Push.** Not done. Local `develop` is ahead of `origin/develop` (`37ef8a6`) by the plan commit, `1829ee7` from another session, the Phase 1 commits and the Phase 2 commits. The push security review runs on the final commit and goes to the owner with the request for push authorization, because this handoff commit changes the candidate.
- **Next action.** The owner decides on the push and on Q2. After an authorized push, the checks in the phase file under "After an authorized push" apply.

### Gate

Commands as in the phase file, one after the other, on `5ce9aa4`. `node scripts/test-select.mjs plan --base origin/develop` printed the `broad` profile: `lint`, `syntax`, `package`, `fast`, `pty:smoke`, `recovery`, `efficiency`, `pty`. The run line also named `pty:smoke`, so that the selection the hosted push job runs was run as itself.

| Check | Result |
|---|---|
| `npm run lint` | exit 0 |
| `node --check index.mjs` | exit 0 |
| `fast` on Node v24.23.0 | 1201 of 1201 |
| `package` | 1 of 1 |
| `recovery` | 1 of 1 |
| `efficiency` | 19 of 19 |
| `pty` | 314 tests: 313 passed, 0 failed, 1 skipped, 4226 s |
| `pty:smoke` | 7 of 7 |
| `fast` on Node v22.22.2 | 1201 of 1201 |
| `node test/pty/readme-sample.mjs` | exit 0. The output is byte for byte the output of the Phase 1 build on Ink 7.1.1. The README has no sample block, so nothing changes |
| Run time (UTC) | 19:44:50 to 21:01:53 |

The unit count is the 1200 of Phase 1 plus the renderer test. The PTY count is the 311 of Phase 1 plus 3 harness tests.

### Evidence by step

| Step | Command | Result |
|---|---|---|
| 1 | `gh pr view 185`, `npm view ink versions`, `npm view ink@8 peerDependencies engines` | head `421c49c15db10276fff40ac4f3501dbbd21560a1`, OPEN, CONFLICTING; latest version 8.0.0; peer `react >=19.3.0`; engines `node >=22` |
| 2 | `git merge --no-ff --no-commit` of the PR head | one conflict, in `package-lock.json`. `package.json` merged to `ink ^8.0.0`; `react` set to `^19.3.1`. The lockfile is `develop`'s lockfile after `npm install` |
| 3 | `npm ci`, `npm ls ink react react-reconciler` | `ink@8.0.0`, `react@19.3.1`, `react-reconciler@0.34.0`; no `invalid`, no unmet peer. All 163 lockfile entries resolve on `registry.npmjs.org` |
| 4 | `capture`, `mouse`, `terminal-focus`, `review-1031-clock`; CX-05/11; the compact chrome test | 35 of 35, 1 of 1 and 1 of 1 on Ink 8.0.0, inside 210 s with the install |
| 4 | `onboarding`, `adaptive-polling`, `status` with the temporary wait log | 58 of 58, 550 s. The log holds one line, `status.test.mjs:649`, which also times out on Ink 7.1.1. No converted wait timed out. The harness file was restored |
| Q1 red | three new harness tests on the old detectors | fail at their Ink 8 lines: `1 !== 4` full clears, `false !== true` for the erase after the restore, and two frames where one is expected. The Ink 7 forms in the same tests pass |
| Q1 red | `test/renderer-full-repaint.test.mjs` against the old harness | fails: "the harness did not see the renderer repaint an overflowing frame". Passes on the corrected harness with Ink 8.0.0 (Node v24.23.0, v22.22.2, and with `CI=true`) and with Ink 7.1.1 |
| Q1 proof | "the frame does not repaint by full clear in steady state" against a copy of the app whose frame is one row taller than the viewport (`GH_GLANCE_CAPTURE_ENTRY`), Ink 8.0.0 | old harness: passes. Corrected harness: fails with "7 full clears suggests an overflow repaint loop". Real app, corrected harness: passes |
| 8 | terminal check for R1 in Rex, phase build against the Phase 1 build on Ink 7.1.1 | two reads, 25 s and 37 s after start: 24 rows each, 0 rows differ after the spinner and TIME cells are masked. Rows with an emoji, a variation selector, CJK text and a joined emoji match. Each raw output has one `ESC[2J` (the app's own alternate-screen entry) and no `ESC[J` or `ESC[1;1H`. Both tabs closed after `q` |

### Review findings

An independent reviewer read the Phase 2 diff against the phase file and compared the Ink 8.0.0 build with the Ink 7.1.1 build. Verdict: no blocker, two should-fix, five nits. The author repeated the reviewer's repaint, invisible-character and key-input probes on both versions and read the cited Ink lines.

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| Q1 | should-fix | Ink 8.0.0 repaints a frame that overflows the viewport with a cursor home and an erase down (`ESC[1;1H ESC[J`, `homeAndEraseDown`, `ink.js:41`, written at `ink.js:491` and `:497-509`). Ink 7.1.1 wrote `ESC[2J ESC[3J ESC[H` (`ink.js:768`). The harness counted only `ESC[2J`, so `fullClears` (`e2e.test.mjs:199`, `:203`, `mouse.test.mjs:126`, `:264`, `:304`, `status.test.mjs:1129`), `afterRestore.hasClear` (`cache.test.mjs:126`, `e2e.test.mjs:122`, `:238`, `keys.test.mjs:87`, `mouse.test.mjs:94`) and the byte fallback for the final frame could not see an Ink 8 repaint | Fixed test first (deviation P2-1). `test/pty/capture.mjs`: `FULL_CLEAR` counts both forms, `PRIMARY_ERASE` reports an erase after the restore, `FRAME_BOUNDARY` accepts `ESC[1;1H`. A unit test renders an overflowing frame through the installed Ink. On Ink 7.1.1 the counts do not change: that build writes an erase in display only at `ink.js:768` |
| Q2 | should-fix | Ink 8.0.0 removes a standalone default-ignorable character when it draws a line (`output.js:38`). The probe shows U+200E, U+200F, U+061C, U+200B, U+00AD, U+2060 and U+FEFF removed; Ink 7.1.1 passed them. Widths are equal, so no cell moves. The app keeps U+200E and U+200F in titles on purpose, and they no longer reach the terminal. INFERRED, not shown on a terminal: a mixed-direction title that needs such a mark can display in another order where the terminal reorders bidirectional text | No app-side repair exists without a patched Ink, which D1 rejected. The code comment is corrected, the changelog has an entry and the plan has risk R5. Accepted known issue, severity S4 (owner decision, 21 December 2026) |
| Q3 | nit | During the uncommitted merge the index copy of `package.json` differed from the working tree | No defect in the commit: the staged `package.json` and `package-lock.json` digests equal `.sutura.json` (checked before the commit) |
| Q4 | nit | Unchanged comments that the upgrade makes false: Ink's text caches are bounded at 4096 entries (`wrap-text.js:5`, `measure-text.js:3` in 8.0.0); the unmount repaint is no longer `ESC[2J ESC[3J`; `test/pty/capture.mjs:7` cited `log-update.js:20-57` | Fixed (deviation P2-2) |
| Q5 | nit | The changelog sentence "sends only its changed part" is not exact: Ink 8 sends from the first changed column to the end of the line | Fixed (deviation P2-3) |
| Q6 | nit | "No effect found" in the plan said more than the evidence. Differences on Ink 8.0.0, from a probe on both versions: Ctrl+C in the same read as other input exits (Ink 7 delivered it as text); terminal replies such as a cursor position report are dropped; `ESC O M` is Return; Ctrl+Space, Ctrl+], Ctrl+backslash and Ctrl+_ arrive as the printable key with `ctrl`; an Escape before `/`, Tab or Ctrl+Q sets `meta`; nested `Text` has no colors in screen-reader output; a tab is expanded to spaces | No code change. `index.mjs` binds none of `]`, backslash, `_`, space or backtick, and the `q` and `/` bindings read the same input. The plan paragraph is corrected |
| Q7 | nit | Two line references in the plan no longer match the files | Rejected as a defect: the phase files cite lines of the base commit, and Phase 1 moved them |

## Deviations

| ID | Plan | Discovery | Choice | Reason |
|---|---|---|---|---|
| P1-1 | `everShown` tests one pattern against the visible bytes when no frame was replayed | No caller takes that path, it hides a wrong pane size, and linear screen-reader output does not reach it (R1, S10) | `everShown` throws when the capture has no complete frame. `wait-screen.mjs` treats the throw as "poll again" | One meaning for the reader, and a wrong size fails loudly |
| P1-2 | `waitForScreen(patterns, { cols, rows }, attempts)` | The size is a property of the capture; a wrong literal turned the wait into a fixed sleep without a failure (S9) | `waitForScreen(patterns, attempts)`. `capture()` and `captureAsync()` export `GH_GLANCE_CAPTURE_COLS` and `GH_GLANCE_CAPTURE_ROWS`; the stdin script and the app process both inherit them, and `index.mjs` reads neither | The size has one source. A new harness test fails when the exported size is wrong |
| P1-3 | 20 screen assertions beside the "never appeared" assertions | `onboarding.test.mjs:69` reads linear screen-reader output, which is taller than the pane and is written whole by Ink 7.1.1 (`ink.js:401-404`) and Ink 8.0.0 (`ink.js:390`) | 19 screen assertions. That test keeps its byte assertion only | A screen assertion there would pass without proof, because the grid clips the text |
| P1-4 | RT-04 changes its wait and its two assertions | Without a live flush the capture file stays empty until exit, so no wait could match (R9) | RT-04 sets `GH_GLANCE_CAPTURE_LIVE_FLUSH`, as 26 other PTY files do | The wait now ends by a match |
| P1-5 | `terminalReports = { subscribe(listener) -> unsubscribe }`, prop default | `EventEmitter` is already imported and gives the same contract (S1, S5) | `terminalReports` is an `EventEmitter` with one `report` event. The prop has no default | Less code, same behavior; the mouse and focus PTY tests pass through it |
| P1-6 | The scanner takes the pending prefix from the text after the last match | No report terminator is a prefix character, so the prefix pattern on the whole text gives the same result (S4) | One pattern test on the whole text | Simpler; the five unit tests are unchanged and pass |
| P1-7 | Seven unit expectations U1 to U7, five harness tests H1 to H3 | Several expectations share one setup | Five unit tests hold U1 to U7 (U7 has an added case for a stream without an encoding). Ten harness tests: the five planned and five for an open frame, a capture with no complete frame, an empty list with a global pattern, shell quoting and size delivery | The added tests cover the review repairs |
| P1-8 | Commit after owner acceptance of Phase 1 | The owner approved both phases without a stop between them | Two local commits before the gate, so that the gate tested a commit | The gate identity is a commit, not a dirty tree |
| P1-9 | One gate on one base | `1829ee7` arrived on local `develop` during the gate and changes `index.mjs` | Rebase and a second full gate | Evidence is valid only for the tested source |
| P2-1 | Phase 2 does not touch the harness | Q1: on Ink 8 five repaint-loop assertions and five primary-buffer assertions could not fail | One more commit before the merge: `test/pty/capture.mjs`, `test/pty/capture.test.mjs` (3 tests), `test/renderer-full-repaint.test.mjs` (new, in the `fast` selection) and one comment in `test/pty/e2e.test.mjs` | The same kind of silent loss as D4, found after approval. The unit test fails if a later Ink changes the repaint bytes again |
| P2-2 | Comments only at the listed lines | Q4 and Q2 | Three more comments corrected in `index.mjs` (invisible format characters, text caches, unmount repaint), one in `test/pty/capture.mjs` and one in `test/pty/e2e.test.mjs` | They described Ink 7 behavior as current |
| P2-3 | One fixed changelog entry | Q5 and Q2 | The third sentence reads "from its first changed column, not from its start". A second entry describes the invisible format characters | Accuracy, and a difference a user can see |
| P2-4 | Independent review after the commit | The second Phase 1 gate left about 75 minutes | The reviewer read the uncommitted merge. The reviewed files were saved, and the committed files have the same sha256 values, except for the repairs the review caused | No waiting time lost |
| P2-5 | Simplify pass after the review | Outside the package files the phase changes four patterns and two expressions in the harness, plus tests and comments | No four-pass simplify run. The author checked the harness hunk for reuse, simplification, efficiency and altitude: one shared pattern fragment (`HOME`) and the renderer unit test came from it | Four review passes cost more than this diff justifies |
| P2-6 | `pty:smoke` counts as part of `pty` | The hosted push job runs `pty:smoke` with its own filters and environment, and it is the first Linux run on Ink 8 | The gate ran `pty:smoke` as its own selection too | Low cost; same selection as the hosted job |
| P2-7 | The gate ends with the push security review | The handoff commit changes the candidate commit | The review runs on the final commit, after this handoff, and is reported with the push request | The review must name the commit that is pushed |
