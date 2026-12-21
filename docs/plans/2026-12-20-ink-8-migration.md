# Migrate the terminal renderer to Ink 8

**Approved by the owner, 20 December 2026** ("approved, go ahead with both phases"). gh-glance can move from Ink 7.1.1 to Ink 8.0.0 with no change in behavior. Two things must change first: the app must read mouse and focus reports itself, and terminal tests that search the byte stream for displayed text must read the replayed screen. Both are proven on a disposable build: with them the full terminal suite passes on Ink 8.0.0 (301 tests, 300 passed, 1 skipped), and the same code passes its control tests on Ink 7.1.1 (104 of 104). The work is two phases. Phase 1 lands on Ink 7 and changes no dependency. Phase 2 is the upgrade.

**Status, 20 December 2026.** Both phases are implemented and gated on local `develop`. The owner authorized the push of `develop` on 21 December 2026. Results, review findings and deviations: [notes](2026-12-20-ink-8-migration-notes.md#phase-1-implementation-handoff).

Owner request, 20 December 2026: "let's migrate now" (Dependabot PR #185, `ink` 7.1.1 to 8.0.0). The approval covers both phases back to back in local worktrees and the local commits. It grants no push, merge or release authority.

## What Ink 8 changes for this app

Baseline: `develop` at `37ef8a6264392ac0f41f9e1ba3debcb33e8aa84e`, Node v24.23.0, darwin-arm64. On an unmodified Ink 8.0.0 build (`ink` 8.0.0, `react` 19.3.1) the unit selection passed 1193 of 1193. The full PTY selection ran 301 tests: 294 passed, 6 failed, 1 skipped. All six failures have a verified cause.

| Failing test | Cause | Status |
|---|---|---|
| `test/pty/mouse.test.mjs:156` split press resizes a column | Ink 8 drops mouse reports before `useInput` | VERIFIED |
| `test/pty/terminal-focus.test.mjs:197` TF-10/11/12 | Ink 8 drops focus reports before `useInput` | VERIFIED |
| `test/pty/terminal-focus.test.mjs:257` TF-13/16 | same | VERIFIED |
| `test/pty/onboarding.test.mjs:49` CX-05/11 | the test waits for text that Ink 8 never writes whole | VERIFIED |
| `test/pty/review-1031-clock.test.mjs:16` RT-04 | same | VERIFIED |
| `test/pty/e2e.test.mjs:175` compact chrome | `hasTabBar` reads the byte stream; same cause | VERIFIED |

**Dropped reports.** Ink 8 discards every complete CSI or SS3 sequence that maps to no key (`node_modules/ink/build/components/App.js:203-208` in 8.0.0). Ink 7.1.1 passed them to `useInput`, and the app depends on that at `index.mjs:20957-20969`. Two features stop: mouse column resizing and refresh on terminal focus. Ink 8 has no option that restores delivery.

**Partial line writes.** With `incrementalRendering`, Ink 8 leaves the unchanged start of a line on screen and writes only from the first changed column (`node_modules/ink/build/line-update.js`). The user sees the same screen. The byte stream differs: "Checking Actions" to "Could not load Actions" is written as `ESC[4G ESC[K ould not load Actions`, and a running time of 13s to 14s is written as `4s`. A test that searches the raw bytes for "Could not load Actions" or `1[4-9]s` never matches. The terminal replay in `test/pty/capture.mjs:130` shows the correct screen in every case.

**Silent effects on tests.** Partial writes also weaken tests that still pass. A temporary log in the harness recorded every byte-stream wait that ended by timeout. VERIFIED: on Ink 8, 20 waits timed out while their tests passed. 13 of them time out on Ink 7.1.1 too and are not part of this change. The other 7 come from five call sites and are caused by Ink 8: `test/pty/adaptive-polling.test.mjs:290` and `:295`, `test/pty/onboarding.test.mjs:185`, `test/pty/status.test.mjs:101` (at three widths) and `test/pty/status.test.mjs:922`. A wait that times out becomes a fixed sleep of 10 to 20 seconds, so the test no longer waits for the state it names. INFERRED from the same mechanism, not shown on a defect: an assertion that a text never appeared, written against `result.raw`, can pass on Ink 8 when the text was displayed, because Ink 8 may never write it whole. 20 assertions of this kind were counted. 19 read a dashboard frame; one reads linear screen-reader output, which Ink writes whole in both versions.

**Full repaint bytes.** Found by the Phase 2 review, after this plan was approved. Ink 8 repaints a frame that overflows the viewport with a cursor home and an erase down (`ESC[1;1H ESC[J`, `homeAndEraseDown` at `ink.js:41` in 8.0.0). Ink 7.1.1 wrote `ESC[2J ESC[3J ESC[H` (`ink.js:768`). The harness counted only `ESC[2J`, so `fullClears` and `afterRestore.hasClear` could not see an Ink 8 repaint, and the assertions that read them could not fail. VERIFIED on Ink 8.0.0 with a copy of the app whose frame is one row taller than the viewport: "the frame does not repaint by full clear in steady state" passed on the old harness and fails on the corrected one with 7 full clears.

**Invisible format characters.** Found by the Phase 2 review. Ink 8 removes a standalone default-ignorable character when it draws a line (`output.js:38` in 8.0.0): U+200E, U+200F, U+061C, U+200B, U+00AD, U+2060 and U+FEFF in the probe. Ink 7.1.1 passed them. The widths are equal in both versions, so no cell moves. The app keeps U+200E and U+200F in titles on purpose, and they no longer reach the terminal. A joiner inside a word or an emoji sequence, a variation selector and a combining mark still pass. See R5.

**No effect on the tests.** Key handling, the terminal lifecycle, remote setup handoff and screen-reader output pass their tests unchanged, as do the other 294 PTY tests. Ink 8 differs in details that no test covers and no key binding uses: Ctrl+C in the same read as other input now exits, terminal replies such as a cursor position report are dropped and not delivered as text, some control keys arrive as the printable key with `ctrl`, and screen-reader output has no colors for nested text (finding Q6 in the notes). Ink 8 keeps the same CI detection as 7.1.1 (`ink.js:420` in 8.0.0, `ink.js:707` in 7.1.1) and the same 20 ms window for an incomplete escape sequence (`App.js:53` in 8.0.0, `App.js:45` in 7.1.1). Ink 8 now strips control characters other than tab and line feed from text (`sanitize-ansi.js:3-4` in 8.0.0), so a carriage return or a bell no longer survives. OSC sequences and line feeds still pass, so the sanitizer at `index.mjs:268-307` stays required.

## Decisions

**D1. Read reports with a read-only tap on the input stream.** Pass `render()` a `Proxy` of `process.stdin` that overrides only `read`. Ink reads input with `stdin.read()` inside its `readable` listener in both versions (`App.js:225` in 8.0.0, `App.js:179` in 7.1.1). The tap sees each chunk Ink reads, scans it for mouse and focus reports, and returns the chunk unchanged. It consumes nothing, holds nothing and adds no listener, so it cannot take input from a child process after `suspendTerminal()`. Proven on the spike: the 7 mouse tests and the 7 terminal-focus tests pass unmodified on Ink 8.0.0 and on Ink 7.1.1.

Rejected routes:

- Stay on Ink 7 and tell Dependabot to ignore the major version. The owner chose to migrate.
- A `data` listener on `process.stdin`. INFERRED from Node stream rules, not tested: when Ink removes its `readable` listener during a terminal handoff, a remaining `data` listener makes the stream flow and takes the child's keystrokes.
- Replace `process.stdin.read` on the instance. It observes every reader, not only Ink, and changes a global object.
- Rewrite the stream so reports reach `useInput` in another form. Ink would no longer see the true bytes, and a report split across reads would need held bytes and timers.
- Patch or fork Ink. A patched dependency needs an install-time patch step, which conflicts with the no-build rule (`CONTRIBUTING.md:313-314`). A fork replaces the upstream package and its updates.

**D2. One dispatch path.** Only the tap calls `handleSgrMouse` and `handleTerminalFocusIn`. The two guards in `useInput` stay, but they only return. They still stop a flushed fragment such as `[<0;34;` from reaching a key binding. Each complete report is then handled at most once on Ink 7 and on Ink 8.

**D3. The scanner is a pure function with Ink's timing.** It keeps an incomplete report for 20 ms, measured from timestamps passed by the caller. It has no timer. This matches the window after which Ink flushes an incomplete escape as text.

**D4. Checks on displayed text read the replayed screen.** The harness gains `everShown` (the screen history matched one pattern, or several patterns in order), `waitForScreen` (the same test, polled from a capture's stdin script) and a `hasTabBar` that comes from the replay. Phase 1 converts three groups and nothing else:

- (a) the three readers that fail on Ink 8;
- (b) the five wait call sites that time out only on Ink 8;
- (c) the 19 assertions that a text never appeared on a dashboard frame. Each keeps its byte assertion and gains a screen assertion beside it.

The rest stays. A positive byte assertion fails loudly if Ink 8 splits its text, and none fails today. The 13 waits that already time out on Ink 7 are existing behavior. Converting the other byte-stream waits (about 75 call sites) has no present benefit.

**D5. `react` moves to `^19.3.1`.** Ink 8 requires `react >=19.3.0`. The lockfile already resolves 19.3.1, the tested version.

**D6. Keep `incrementalRendering: true`.** It reduces terminal traffic (commit `9fff503` "perf: halve terminal traffic", comment at `index.mjs:24258-24267`). The new partial writes raised one question, glyph width (R1). It was checked in Rex against an Ink 7 control and no row differed.

**D7. Adopt nothing else from Ink 8.** `alternateScreen`, `usePaste`, `useWindowSize` and the Kitty keyboard option stay unused. ADR 0002 stands.

**D8. PR #185 lands through a local merge.** Phase 2 merges the PR head into the work branch with `git merge --no-ff --no-commit`, replaces the lockfile with a fresh `npm install` result and commits once. After the push GitHub marks #185 as merged, as it did for #193, #194, #196 and #197 today. If the head cannot be merged, Phase 2 uses an ordinary commit and Dependabot closes its own PR.

## Phases

1. [Phase 1: independent of Ink's report delivery](2026-12-20-ink-8-migration-phases/phase-1.md). App-owned report channel and screen-based test checks, on Ink 7.1.1. No dependency change. Visible outcome: nothing changes for the user; the suite is green on Ink 7 with the old delivery path unused.
2. [Phase 2: upgrade to Ink 8.0.0](2026-12-20-ink-8-migration-phases/phase-2.md). Dependency change, digests, documents, full gate. Visible outcome: `gh-glance` runs on Ink 8 with mouse resizing and focus refresh working.

Phase 2 depends on Phase 1. Execution and acceptance are sequential. Neither phase is batch-eligible: both edit `index.mjs` or the shared harness.

Estimated agent time: about 5 hours, of which about 2.5 hours are two full PTY runs (4347 s and 4315 s for the two runs recorded today on a loaded machine) and about 15 minutes are the other selections in the two gates.

## Design

```text
@ scanTerminalReports(state, chunk, nowMs) -> reports[]
ctx: state = { pending, pendingAt }; one scanner for each tapped stream;
     chunk is the text Ink just read
pre: nowMs comes from one monotonic clock; PENDING_MS = 20
do:
  1. text = (state.pending if nowMs - state.pendingAt <= PENDING_MS, else "") + chunk;
     clear state.pending
  2. for each match in text, left to right, of
       ESC [ < digits ; digits ; digits (M or m)   -> { type: "mouse", input: "[<b;x;y" + final }
       ESC [ I                                     -> { type: "focus-in" }
       ESC [ O                                     -> { type: "focus-out" }
     input has no ESC: it is the form parseSgrMouse accepts (index.mjs:13300-13324)
  3. if the text after the last match ends with a proper prefix of a report
     (ESC, ESC[, ESC[<, or ESC[< plus at most 24 digits or semicolons):
     state.pending = that suffix; state.pendingAt = nowMs
  4. return the reports
fail: none. The function is total. Text that is not a report gives no report.
risk: Ink's flush timer and this comparison can disagree. When the event loop
      stalls for 20 ms or more between the two parts, Ink's timer has not fired
      and Ink joins them, but the clock comparison drops the first part. The
      report is then lost, as it is today when a report stalls for more than
      20 ms. It is never dispatched twice.
```

```text
@ observeTerminalReports(stdin, onReport, now) -> stream for render({ stdin })
ctx: Ink calls stream.read() only inside its "readable" listener
do:
  1. return a Proxy of stdin. Every property except read resolves on the real
     stream. Functions are bound to the real stream, so listeners, raw mode,
     encoding and ref counts change the real stream.
  2. read(...args): chunk = stdin.read(...args).
     if chunk is not null: for each report of scanTerminalReports(text of chunk, now()):
       call onReport(report) inside try/catch.
     return chunk unchanged.
fx: no listener added, no byte consumed, held or changed. When Ink does not
    read (stdin is not a TTY, suspendTerminal, exit) the tap sees nothing.
fail: onReport throws -> ignore the error; the chunk still returns to Ink.
```

```text
@ App report dispatch
ctx: main creates terminalReports, an EventEmitter with one "report" event, beside
     render() (index.mjs:24334) and passes it as a prop with the tapped stream
do:
  1. every render: reportHandlerRef.current = the handler in step 3
     (same freshness rule as the refs at index.mjs:20626-20629)
  2. one effect whose only dependency is the terminalReports prop:
     on("report", (report) => reportHandlerRef.current(report)); the cleanup calls off
     (react-hooks/exhaustive-deps is an error, eslint.config.js:40-41)
  3. handler: mouse -> event = parseSgrMouse(report.input); if event: handleSgrMouse(event)
              focus-in -> handleTerminalFocusIn()
              focus-out -> nothing
  4. useInput (index.mjs:20952-20969): both guards return without a dispatch
fx: reports run outside Ink's discreteUpdates. State changes commit as ordinary
    updates, as the polling effects already do.
risk: a report and a key in the same read are handled report first. Under Ink 7
      they were handled in byte order. No user action produces both in one read.
```

```text
@ result.everShown(patterns) -> boolean
ctx: patterns is one RegExp or an ordered list of RegExp
do: replay the capture when called; take the screen at every synchronized frame
    end (ESC[?2026l) and at the alternate-screen exit, lines joined with newlines;
    pattern 1 must match a frame, pattern 2 a later frame, and so on;
    true when the last pattern has matched
fx: parseCapture keeps no per-frame state, so the drivers that poll it pay nothing
fail: no complete replayed frame (dimensions unknown, or no frame has ended) -> throw.
      Linear screen-reader output is taller than the pane; its tests read the bytes.

@ waitForScreen(patterns, attempts) -> shell text for a capture stdin script
ctx: capture() exports GH_GLANCE_CAPTURE_COLS and GH_GLANCE_CAPTURE_ROWS, the size
     the result is parsed at, beside GH_GLANCE_CAPTURE_OUT
do:
  1. run: node test/pty/wait-screen.mjs "$GH_GLANCE_CAPTURE_OUT" "$GH_GLANCE_CAPTURE_COLS"
     "$GH_GLANCE_CAPTURE_ROWS" attempts, followed by a source and a flags argument
     for each pattern
  2. the helper polls every 100 ms: exit 0 when
     parseCapture(file, { cols, rows }).everShown(patterns) is true; exit 1 after attempts.
     A poll that reads the same text as the poll before skips the replay; a throw
     from everShown means "poll again"
fx: reads the capture only. The test is "shown at some time", the same meaning
    as an awk wait over the byte history. The spike tested the last frame only,
    which is a narrower form of the same test.
fail: a timeout lets the stdin script continue, as waitForAwk does today
      (test/pty/capture.mjs:57-60); the test's own assertion reports the missing state
```

The proven spike source for these functions is in the [notes](2026-12-20-ink-8-migration-notes.md). It is evidence. The implementation is written test first in each phase.

## Consumer sweep

Search command, run at `37ef8a6`:

```sh
grep -a -n -E "parseSgrMouse|handleSgrMouse|handleTerminalFocusIn|startsWith\(\"\[<\"\)|\\\\\[\[IO\]|useInput|incrementalRendering|render\(e\(App" index.mjs test/*.mjs test/pty/*.mjs scripts/*.mjs
grep -a -n -i -E "ink ?v?7|ink 7\.1|ink@7|\"ink\"|\"react\"" index.mjs package.json CLAUDE.md AGENTS.md README.md CONTRIBUTING.md SECURITY.md docs/decisions/*.md test/*.mjs test/pty/*.mjs scripts/*.mjs .github/dependabot.yml
grep -a -c "waitForAwk(" test/pty/*.mjs
```

| Reader or writer | Location | Phase and action |
|---|---|---|
| Mouse guard in `useInput` | `index.mjs:20957-20961` | 1: return only; update the comment at `20954-20956` |
| Focus guard in `useInput` | `index.mjs:20962-20969` | 1: return only; update the comment |
| `parseSgrMouse` | `index.mjs:13300-13324`, export at the block starting `index.mjs:24393` | 1: unchanged; the tap feeds it the same `[<b;x;yM` form |
| `handleSgrMouse` | `index.mjs:20782-20837` | 1: unchanged; called from the report handler |
| `handleTerminalFocusIn` | `index.mjs:20630-20644` | 1: unchanged; called from the report handler |
| `render()` options | `index.mjs:24334` | 1: add the tapped `stdin` and the `terminalReports` prop |
| `App` props | `index.mjs:19876` | 1: add `terminalReports` |
| `useStdin().isRawModeSupported`, `interactive` | `index.mjs:19879`, `index.mjs:20604`, `index.mjs:21205` | 1: unchanged. `isTTY` and `setRawMode` resolve on the real stream through the Proxy. Covered by the keys test "keys are advertised only when stdin is interactive" |
| Mouse and focus reporting modes | `index.mjs:20657-20678`, `index.mjs:24104` | none: they write to stdout |
| Remote setup handoff cleanup | `index.mjs:24269-24287` | 1: unchanged. It removes listeners from `process.stdin`, where the Proxy registered them. Covered by "remote setup disables mouse reporting before handing the terminal to gh" |
| Unit tests for `parseSgrMouse` | `test/unit.test.mjs:2003-2032` | 1: unchanged; add scanner and tap tests beside them |
| Mouse PTY tests | `test/pty/mouse.test.mjs` (7 tests, lines 142-387) | 1: unchanged; they are the regression tests |
| Terminal focus PTY tests | `test/pty/terminal-focus.test.mjs` (TF-01 to TF-17), TF-18 at `test/pty/collector.test.mjs:212` | 1: unchanged tests; 2: update the Ink 7 comments at `terminal-focus.test.mjs:7-10` and `95-97` |
| `hasTabBar` | `test/pty/capture.mjs:475`, reader `test/pty/e2e.test.mjs:184-189` | 1: derive from the replay |
| CX-05/11 waits and raw assertion | `test/pty/onboarding.test.mjs:52-56` | 1: `waitForScreen`, `everShown` |
| RT-04 wait and raw assertions | `test/pty/review-1031-clock.test.mjs:43-52` | 1: `waitForScreen`, `everShown` |
| Waits that time out only on Ink 8 | `test/pty/adaptive-polling.test.mjs:290` and `:295`, `test/pty/onboarding.test.mjs:185`, `test/pty/status.test.mjs:101`, `test/pty/status.test.mjs:922` | 1: `waitForScreen` |
| Assertions that a text never appeared | `adaptive-polling.test.mjs:343-345`; `ci-observations.test.mjs:58`, `:75`; `collector.test.mjs:106`, `:127`; `identity-switch.test.mjs:78`, `:141`, `:168`; `keys.test.mjs:235`; `notifications.test.mjs:70`; `remote-collector.test.mjs:85`; `runtime-remediation.test.mjs:331`, `:370`; `status.test.mjs:333`, `:385`, `:405`, `:946`, `:1118`, `:1123` (all under `test/pty/`) | 1: add an `everShown` assertion beside each |
| The same kind, not a dashboard frame | `test/pty/startup.test.mjs:67` (output of a failed start), `test/pty/onboarding.test.mjs:69` and `test/pty/status.test.mjs:1244` (linear screen-reader output) | excluded: no dashboard frame holds the text. Reader output is taller than the pane and is written whole in both Ink versions |
| Waits that time out on Ink 7.1.1 too | `test/pty/collector.test.mjs:102`, `:124`, `:154`; `test/pty/remote-collector.test.mjs:75`; `test/pty/runtime-remediation.test.mjs:295`; `test/pty/status.test.mjs:649` | excluded: existing behavior, the same on both versions |
| Other byte-stream readers | about 75 `waitForAwk` call sites on the terminal capture in 16 files, about 9 inline `grep` loops and the positive assertions on `result.raw` | excluded: they match on Ink 8. See R3 |
| Generated stdin drivers that poll `parseCapture` | nine PTY files (for example `test/pty/terminal-focus.test.mjs:44-75`) and two measurement scripts in `scripts/` | excluded: they already read the replayed screen. `everShown` replays only when called, so their polls cost the same |
| README sample generator | `test/pty/readme-sample.mjs:9-14` (a byte-stream wait; no selection runs it) | 2: run once on Ink 8 |
| Harness description | `CONTRIBUTING.md:74-83` ("asserts over the captured bytes") | 1: add one sentence with the screen-wait rule |
| Full-repaint detectors | `fullClears`, `afterRestore.hasClear` and `FRAME_BOUNDARY` in `test/pty/capture.mjs`; readers `e2e.test.mjs:122`, `:199`, `:203`, `:238`, `mouse.test.mjs:94`, `:126`, `:264`, `:304`, `status.test.mjs:1129`, `cache.test.mjs:126`, `keys.test.mjs:87` (all under `test/pty/`) | 2: count the Ink 8 form. Missed in planning and found by the Phase 2 review (deviation P2-1) |
| Harness comment | `test/pty/run.sh:13` cites `App.js:121` of Ink 7 | 2: update the reference (`App.js:126-127` in 8.0.0) |
| React version comment | `test/unit.test.mjs:2614` ("react 19.2.8") | 2: update the version in the comment |
| `package.json` dependencies | `package.json:57-58` | 2: `ink ^8.0.0`, `react ^19.3.1` |
| `package-lock.json` | whole file | 2: regenerate with `npm install` |
| `.sutura.json` source digests | `.sutura.json:18-31` | 2: refresh `package.json` and `package-lock.json` sha256 in the same commit |
| `.github/native-policy.json` | native `blobSha` | none: `ci.yml` does not change |
| Stack line | `CLAUDE.md:12` | 2: "Ink v8" |
| Sanitizer comment | `index.mjs:274-281` | 2: restate for Ink 8.0.0 (C0 stripped by Ink, OSC and LF still pass) |
| ADR 0002 | `docs/decisions/0002-own-the-terminal-lifecycle.md:9` | none: a dated record of Ink 7 |
| `CHANGELOG.md` | `## [Unreleased]` | 2: one "Changed" entry |
| Dependabot groups | `.github/dependabot.yml` | none: majors already stay out of the routine groups |
| `test/unit.test.mjs:1278`, `package.json:39` | fixture text and npm keyword "ink" | none: not the dependency |

## Stuck states and recovery

| State | Who sees what | How it ends | Check |
|---|---|---|---|
| A report handler throws | The user sees one missed drag step or focus refresh | The tap ignores the error and returns the chunk; the next report works | Unit test: a throwing `onReport` still returns the chunk and later reports arrive |
| A report never completes | Nothing | The pending prefix is at most 27 characters and expires after 20 ms | Unit tests: split inside 20 ms gives one report; split after 21 ms gives none and no carry-over |
| Mouse release lost outside the pane | Width mode stays active | Unchanged from today: the next press, `Esc` or mode exit ends it | `test/pty/mouse.test.mjs:156` |
| Terminal handed to `gh repo create` | The child must get every key | Ink stops reading, so the tap sees nothing; the existing cleanup removes the listeners | `test/pty/mouse.test.mjs:271` and the remote setup tests |
| stdin is not a terminal | Keys are not advertised | `isRawModeSupported` is false through the Proxy; Ink never reads | `test/pty/keys.test.mjs` "keys are advertised only when stdin is interactive" |
| A screen wait times out | The test fails with the missing state named, where the test asserts that state | The stdin script continues and the assertion on `everShown` or the final frame fails | Mutation checks in Phase 1 |
| A byte-stream wait is split by Ink 8 later | Nobody: the test passes after a fixed sleep | The temporary wait log in the notes finds it; the wait is converted | Phase 2 step 4 |
| Phase 2 focused checks fail after the upgrade | Agent | Stop before the long gate; report; Phase 1 stays on `develop` and #185 stays open | Phase 2 step 4 |
| A row is misdrawn on Ink 8 (R1) | The user sees stale characters on one row until that row repaints in full | Not seen in Rex on the spike. If the Phase 2 repeat or a later terminal shows it: owner decision between `incrementalRendering: false` (more terminal traffic; commit `9fff503` measured about half with it on) and staying on Ink 7 | Phase 2 terminal check against an Ink 7 control |
| Hosted checks fail after the push | Owner and agent | Diagnose from the logs, fix locally, report. No rerun and no second push without authorization | `.claude/rules/push-accountability.md` |

## Risks

- **R1, glyph width.** A partial write starts at the column Ink computes with `string-width` for the unchanged prefix. If the terminal draws a glyph in that prefix with another width (some emoji, variation selectors), the tail lands one column off. Ink 7 rewrote the whole line, so the same disagreement only moved the right border. The PTY replay stores one code point in one cell and cannot detect this. VERIFIED in Rex 1.0.1 on the spike: rows with an emoji, an emoji with a variation selector, CJK text and a joined emoji received 42 partial writes after the title, and all 24 pane rows equal the Ink 7 control ([notes](2026-12-20-ink-8-migration-notes.md#terminal-check-for-glyph-width-r1)). Not tested: other terminals. Phase 2 repeats the check on its build.
- **R2, platform coverage.** The full PTY suite runs on macOS and Node 24 locally. Hosted runs on `develop` cover lint, units on Node 22 and 24, and the terminal smoke on Linux. Phase 2 adds the unit selection on Node 22.22.2 locally.
- **R3, latent byte-stream readers.** Whether Ink 8 splits a text depends on what the line showed before, so a reader excluded in the sweep can start to miss after a copy change or a timing change. A positive assertion then fails loudly. A wait then times out silently. Rule from Phase 1 onward, recorded in `CONTRIBUTING.md`: a new wait or assertion on displayed text reads the screen. The temporary wait log in the notes finds silent timeouts when a test turns slow.
- **R4, release age.** 8.0.0 was published on 2026-10-03 and has no patch release. Phase 2 rechecks the latest 8.x version and its notes before the install.
- **R5, invisible format characters.** Found by the Phase 2 review. Ink 8 does not send a standalone left-to-right or right-to-left mark (U+200E, U+200F) or another default-ignorable character to the terminal. INFERRED, not shown on a terminal: a mixed-direction title that needs such a mark can display in another order where the terminal reorders bidirectional text. The app cannot restore the marks without a patched Ink, which D1 rejected. Severity S4. Accepted by the owner as a known issue on 21 December 2026.

## Verification and acceptance

Each phase file lists its commands, expected results and stop conditions. Shared rules:

- Run checks one after the other and collect failures. A later pass does not erase an earlier failure.
- A PTY failure is a failure until its cause is shown from the capture. The known flakes in project memory need the same proof.
- Evidence is valid only for the tested source identity. Record the commit, the `ink` and `react` versions and the Node version with each receipt.

Manual criterion (Phase 2 only): the terminal check for R1. It is terminal specific. The agent runs it in two Rex panes and compares the pane text with an Ink 7 control. A person is needed only for a terminal other than Rex: the agent cannot read another terminal's screen.

## Planning handoff

- **Objective and scope.** Ink 7.1.1 to 8.0.0 with unchanged behavior. Approved on 2026-12-20: this plan, its commit to local `develop`, and Phase 1 then Phase 2 in local worktrees without a stop between them. The `develop` push and any release need their own authorization.
- **Overlay.** `.rpi/project/rpi-plan.md` does not exist. No overlay and no declared override applied.
- **Base.** `develop` = `origin/develop` = `37ef8a6264392ac0f41f9e1ba3debcb33e8aa84e`, clean, on 2026-12-20. PR #185 head `421c49c15db10276fff40ac4f3501dbbd21560a1`, state OPEN, `mergeable: CONFLICTING` against `develop`.
- **Evidence.** The [notes](2026-12-20-ink-8-migration-notes.md) hold the run results, the byte excerpts, the spike source, the wait-timeout table and the terminal check. Session logs under the scratchpad are temporary.
- **Review.** An independent read-only review checked every `file:line` reference and the consumer sweep on 2026-12-20. Its one wrong range, five weak citations, six missed readers and eight gaps are repaired in these files.
- **Local resources.** The two planning worktrees and the local branch `probe/ink8-2026-12-20` were removed on 2026-12-20 after the last run, and both Rex check tabs are closed. No planning resource remains. Each phase creates and removes its own worktree.
- **Next action.** Phase 1, then Phase 2, then a stop before the push of `develop`.
- **Implementation record.** The phase handoffs and every deviation from this plan are in the [notes](2026-12-20-ink-8-migration-notes.md#phase-1-implementation-handoff). The Design section and the consumer sweep above were corrected on 2026-12-20 to match the implemented Phase 1 (deviations P1-1 to P1-6). The Phase 2 review added the two paragraphs on full repaint bytes and invisible format characters, the corrected "No effect" paragraph, one sweep row and risk R5 (deviations P2-1 to P2-3).
