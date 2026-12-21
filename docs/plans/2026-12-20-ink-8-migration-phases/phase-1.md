# Phase 1: independent of Ink's report delivery

Part of [Migrate the terminal renderer to Ink 8](../2026-12-20-ink-8-migration.md). Read the master plan first: it holds the decisions, the pseudocode and the consumer sweep.

**Executed on 20 December 2026.** The steps below are the approved text. The results and the nine deviations (P1-1 to P1-9) are in the [notes](../2026-12-20-ink-8-migration-notes.md#phase-1-implementation-handoff).

**Outcome.** On Ink 7.1.1 the app handles mouse and focus reports through its own channel, and the terminal tests that Ink 8 would break or weaken read the replayed screen. The user sees no change. No dependency changes.

**Depends on.** `develop` at `37ef8a6264392ac0f41f9e1ba3debcb33e8aa84e` or later with `index.mjs` and `test/pty/capture.mjs` unchanged. If either file moved, reread the cited lines before editing.

**Owned files.** `index.mjs`, `test/unit.test.mjs`, `test/pty/capture.mjs`, `test/pty/wait-screen.mjs` (new), `test/pty/capture.test.mjs`, `test/pty/onboarding.test.mjs`, `test/pty/review-1031-clock.test.mjs`, and one sentence in the harness section of `CONTRIBUTING.md` (lines 74-83). For steps 6 and 7 only, at the listed lines: `adaptive-polling`, `status`, `ci-observations`, `collector`, `identity-switch`, `keys`, `notifications`, `remote-collector` and `runtime-remediation` (each `test/pty/<name>.test.mjs`).

**Not touched.** `package.json`, `package-lock.json`, workflows, `.sutura.json`, other documents, every other test, and every other line of the test files named for steps 6 and 7.

**Workspace.** A local worktree `/Users/juan/code/gh-glance-ink8-p1` on a local branch `ink8-phase-1` from `develop`, with `npm ci`. The worktree and branch are removed after local integration. Nothing is pushed from the branch.

## Execution order

Each step runs its test before the code that makes it pass. Keep the failing output of steps 2, 8 and 10. Run PTY files one at a time: every `node --test` command that names more than one PTY file carries `--test-concurrency=1`, as the selector does (`scripts/test-select.mjs:30`). Line numbers below are from the base commit. After an edit moves lines in a file, locate later targets in that file by symbol or by the quoted text.

1. **Baseline.** Confirm `develop` equals `origin/develop` and the tree is clean. Confirm `node -p 'require("./node_modules/ink/package.json").version'` prints `7.1.1`.
2. **Harness tests, red.** Add to `test/pty/capture.test.mjs`:
   - H1. A 45x20 capture whose first frame starts with the PTY EOF echo (`^D`, backspace, backspace) followed by the tab bar `[1] 2 3 4 5`, and whose count update is the partial write `ESC[19A ESC[3G ESC[K (4)] 2 3 4 5`. Expected: `finalFrame.lines[0]` is `[1(4)]  2   3   4   5` and `hasTabBar` is `true`. Today `hasTabBar` is `false` for these bytes.
   - H1 preservation. The same capture with the tab bar line replaced by plain text. Expected: `hasTabBar` is `false`.
   - H2. An 80x24 capture that shows "Checking Actions", then the partial write `ESC[4G ESC[K ould not load Actions`, then a frame without that text. Expected: `everShown(/Could not load Actions/)` is `true`, the final frame does not contain the text, and `everShown(/Never displayed/)` is `false`.
   - H2 order. For the same capture, `everShown([/Checking Actions/, /Could not load Actions/])` is `true` and `everShown([/Could not load Actions/, /Checking Actions/])` is `false`. Two patterns that match only the same frame give `false`.
   - H3. `node test/pty/wait-screen.mjs` against a file with all the H2 bytes exits 0 for `Could not load Actions`, although the last frame no longer shows it. With a pattern that never matches and 2 attempts it exits 1 in under 1 second.
   Use byte strings in the test file. Take them from the excerpts in the notes. Run `node --test test/pty/capture.test.mjs`. Expected: H1 fails on its `hasTabBar` assertion; H2 and H3 fail because the functions do not exist.
3. **Harness, green.** In `test/pty/capture.mjs`: record in `replayTerminal` whether any dashboard frame had a tab bar and let it call an optional observer with each frame; set `hasTabBar` from the replay when dimensions are known and keep the raw test as the fallback (`capture.mjs:475`); add `everShown` to the parse result as the pseudocode states (one pattern or an ordered list), replaying only when it is called so that the drivers that poll `parseCapture` pay nothing; export `waitForScreen`. Add `test/pty/wait-screen.mjs`, which polls `everShown`. Add to `CONTRIBUTING.md:74-83`: a wait or assertion on displayed text uses the replayed screen (`waitForScreen`, `everShown`, `finalFrame`), because Ink 8 does not write a changed line whole. Rerun step 2. Expected: all capture tests pass, including the 7 existing ones.
4. **Convert the two tests.** CX-05/11 (`test/pty/onboarding.test.mjs:52-56`): both waits use `waitForScreen` with `{ cols: 80, rows: 24 }`; the raw assertion becomes `everShown(/Could not load Actions/)`. RT-04 (`test/pty/review-1031-clock.test.mjs:43-52`): the wait uses the screen pattern `/clock probe.*[^0-9m]1[4-9]s/` with `{ cols: 100, rows: 20 }`. The first assertion is `everShown(/clock probe/)` with the message "the collector row was never displayed". The second is `everShown` of the wait pattern and keeps the message "running TIME did not advance". Run both tests. Expected on Ink 7.1.1: pass.
5. **Prove the converted tests can fail.** Use disposable copies only.
   - RT-04: copy `index.mjs` and `package.json` to a scratch directory, link the worktree's `node_modules`, and stop the display clock in collector mode in the copy (the #171 defect that RT-04 names in its header). Run the test with `GH_GLANCE_CAPTURE_ENTRY` set to the copy (`test/pty/run.sh:85`). Expected: the first assertion passes and the second fails with "running TIME did not advance". Remove the copy and rerun. Expected: pass.
   - CX-05/11: copy the test file to `test/pty/onboarding-mutation.test.mjs` (the copy must stay in `test/pty/` because it imports `./capture.mjs`), keep only CX-05/11 and remove the `failure` field from its fixture state. Expected: "the failed Actions state was never displayed". Delete the copy before the gate.
6. **Convert the waits that time out only on Ink 8.** Each replaces one byte-stream wait with `waitForScreen` and keeps its attempt count. Use the capture's own size.
   - `test/pty/adaptive-polling.test.mjs:290`: `/Issues \(50\+\)/`. `:295`: `/Issues \(100\+\)/`. Size 80x24.
   - `test/pty/onboarding.test.mjs:185` (CX-13/14): `/Could not load/` at 24x10. Call `waitForScreen` here; the file's `waitFor` helper at line 21 stays for its other callers.
   - `test/pty/status.test.mjs:101`: for 45 columns and wider, "Paused" and "reset" on one screen line; for 24 columns, `/Paused/`. Size `cols` x 20.
   - `test/pty/status.test.mjs:922` (24 columns): an ordered list of three patterns on the tab bar line: a line with `[1(` and `5(`, then a line with `[1(` and no `5(`, then a line with `[1(` and `5(` again. Size 24x24.
   Run `node --test --test-concurrency=1 test/pty/adaptive-polling.test.mjs test/pty/onboarding.test.mjs test/pty/status.test.mjs`. Expected on Ink 7.1.1: 58 of 58 pass, as today. Then show that the new waits end by a match: in each of the three files, temporarily set one converted wait to a pattern that cannot match and confirm that its test takes about attempts x 0.1 seconds longer; restore the pattern.
7. **Screen assertions beside the "never appeared" assertions.** At each line in the consumer sweep row "Assertions that a text never appeared", keep the byte assertion and add `assert.equal(<result>.everShown(<the same pattern>), false, <the same message>)`. For `test/pty/adaptive-polling.test.mjs:343-345` add `everShown([/Issues \(100\+\)/, /Issues \(50\+\)/])` is `false`. The mechanism is proven by H2 and H2 order; no mutation for each line. Run the ten files that changed. Expected on Ink 7.1.1: every test passes. If a new screen assertion fails on Ink 7, stop: either the app shows a state that the byte assertion missed, or the pattern was copied wrongly. Report which.
8. **Scanner and tap tests, red.** Add beside the SGR mouse test at `test/unit.test.mjs:2002`:
   - U1. One chunk `ESC[<0;34;4M` at time 0 gives one report `{ type: "mouse", input: "[<0;34;4M" }`, and `parseSgrMouse` of that input is `{ x: 33, y: 3, action: "press" }`.
   - U2. `ESC[<0;34;` at time 0 gives no report; `4M` at time 1 gives the U1 report. This is the split in `test/pty/mouse.test.mjs:169`.
   - U3. The same two chunks at time 0 and time 21 give no report. A whole report at time 22 still gives one report.
   - U4. One chunk `q ESC[<0;1;1M ESC[I x` (no spaces) gives a mouse report then a focus-in report, in that order.
   - U5. `ESC[I` gives focus-in. `ESC[O` gives focus-out. `ESC` at time 0 and `[I` at time 5 give focus-in.
   - U6. No report for: `ESC[A`, `ESC[200~`, `ESC[<0;1M`, `[<0;1;1M` without `ESC`, and `ESC[<` followed by 30 digits. After the last input a following `;1;1M` gives no report.
   - U7. The tap on a real `stream.PassThrough` with `setEncoding("utf8")`: `read()` through the Proxy returns the same string the stream holds; the reports arrive; `addListener("readable", fn)` through the Proxy raises `listenerCount("readable")` on the real stream; `isTTY` and `"isTTY" in proxy` equal the real stream's values; `read()` that returns `null` gives no report; an `onReport` that throws still returns the chunk, and the next report arrives.
   Run `node --test test/unit.test.mjs`. Expected: U1 to U7 fail because the functions do not exist.
9. **Scanner and tap, green.** Add `createTerminalReportScanner` and `observeTerminalReports` after `parseSgrMouse` (`index.mjs:13324`) as the pseudocode states, and export both in the block at `index.mjs:24393`. ESLint rejects a control character in a regular expression literal: use the disable comment form already at `index.mjs:20965`. Rerun step 8. Expected: pass.
10. **Dispatch, red.** Change the two guards at `index.mjs:20957-20969` to return without a dispatch. Run `node --test --test-concurrency=1 test/pty/mouse.test.mjs test/pty/terminal-focus.test.mjs`. Expected: "a split press stops resizing after an outside-header release", TF-10/11/12 and TF-13/16 fail; the other 11 pass. This is the failure set recorded on Ink 8. If these three do not fail, stop: another dispatch path exists.
11. **Dispatch, green.** Create the `terminalReports` subscription object and the tapped stream beside `render()` (`index.mjs:24334`), pass both, add the `terminalReports` prop to `App` (`index.mjs:19876`) and the ref and the effect before `useInput`. The effect lists `terminalReports` as its dependency. Update the two guard comments. Rerun step 10. Expected: 14 of 14 pass.
12. **Review and gate.** Independent review against this file, repair, simplify pass, then the gate below.

## Gate

Run in the worktree, one after the other:

```sh
npm run lint
node --check index.mjs
node scripts/test-select.mjs run fast package recovery efficiency pty --receipt <scratch>/phase-1-receipt.json
~/.nvm/versions/node/v22.22.2/bin/node scripts/test-select.mjs run fast
```

Expected: lint exits 0 with no warning. `fast` passes every test (1193 today plus U1 to U7) on Node 24.23.0 and on Node 22.22.2. `package`, `recovery` and `efficiency` pass (about 7.5 minutes together). `pty` passes every test (301 today plus the new capture tests) with 1 skipped, as today. This is the `broad` profile of `scripts/test-select.mjs:162-166`; its `lint` and `syntax` entries are the first two commands and `pty:smoke` is part of `pty`. Record the commit, `ink` 7.1.1, `react` version and Node version with the receipt.

## Invariants to check at each reader

| Promise | Reader | Check |
|---|---|---|
| A report is dispatched at most once | the tap and the `useInput` guards, both active on Ink 7 | The step 10 red set: with return-only guards and no tap, nothing is dispatched, so the guards are not a second path. TF-10/11/12 cannot prove this alone, because `handleTerminalFocusIn` rejects a repeated call (`index.mjs:20641-20642`) |
| A report never reaches a key binding | `useInput` guards | TF-01/02/03: no view changes and no quit, including the split `ESC` |
| Ink receives its input unchanged | the Proxy `read` | U7, plus the keys, selection and notifications PTY files in the gate |
| The child process gets the terminal | remote setup handoff | `test/pty/mouse.test.mjs:271` and the other remote setup tests in the gate |
| Negative tests are not vacuous | mouse no-op tests, TF-14, TF-15, TF-17, TF-18 | each file also has a positive test that needs delivery: the split press, TF-10/11/12 |

## Stop conditions

- Step 10 does not go red, or step 11 does not go green on Ink 7.1.1. Report the output. Phase 2 does not start.
- A screen assertion added in step 7 fails on Ink 7.1.1.
- A gate failure that the capture does not explain.
- Any need to edit a file outside the owned list.

## Acceptance and integration

Present the gate receipt, the red outputs of steps 2, 8 and 10, the two mutation results of step 5 and the three timing results of step 6. After owner acceptance, commit on the work branch as two commits and fast-forward local `develop`:

- `test: read the replayed screen in terminal waits`
- `refactor: read mouse and focus reports from the input stream`

Pushing `develop` needs the owner's authorization. The recommended point is one push after Phase 2. Phase 1 is safe to push alone if Phase 2 is delayed.
