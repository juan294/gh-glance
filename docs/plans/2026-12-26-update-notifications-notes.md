# Notes for the update notifications plan

Implementation record for `docs/plans/2026-12-26-update-notifications.md` and its phase files. One section for each phase. Line numbers are left out on purpose, because later phases move them. Names of functions and tests stay valid.

## Authority, base and workspace

- **Approval.** On 26 December 2026 the owner asked for all phases without a stop between them, a merge into `develop` and removal of the worktree. That replaces the acceptance stop after each phase. Each phase still had to pass its gates before the next one started. The request does not authorize a push.
- **Base.** `1a6970ccc54a8de6693227fc6993e0f9a7395e4e` on local `develop`. The executable is identical to `226485c098117019c65636a0f2938e5147e355ee`. `origin/develop` was `c6352f98b725562510e8cbd9dfc602c791f8f466`.
- **Workspace.** Worktree `/Users/juan/code/gh-glance-worktrees/update-notifications` on branch `feat/update-notifications`, never published. Baseline worktree `/Users/juan/code/gh-glance-worktrees/update-baseline`, detached at `226485c`. One integration owner. No database, container or task service was allocated.
- **Overlay.** `.rpi/project/rpi-implement.md` is absent. No declared override was applied.
- **Host.** macOS arm64, Node 24.23.0. The Node 22 runs used 22.22.2. The machine carried other work, with a load average between 10 and 15.

## Phase 1. Check for an update on request

### Decisions that explain the code

- **One action table.** `UPDATE_ACTIONS` names each action with its key. The content, the key dispatch, the hints and the error text read it. A detail line that is built with an action also enables that action, so a visible key always works and a hidden key never does.
- **Painted, not drawn.** `createUpdateController` acts only on what `terminalReports` reported as written to the terminal. A key that arrives before the first frame, or between a new result and its frame, has no effect.
- **A held key belongs to the panel.** After the panel closes, repeats of the last key are consumed until another key arrives or the repeat stops. Without this, a held `Esc` closed the panel and then quit the dashboard.
- **A plain timer for the helper deadline.** `spawn`'s own `timeout` keeps the process alive after a missing program on Node 22. `AbortSignal.timeout` combined with `AbortSignal.any` can be collected before it fires on Node 22.12.0.
- **Desktop helpers get an allowlist of variables.** No token, `NODE_OPTIONS` or `BROWSER` command reaches them.

### Consumer sweep

The three searches of the plan returned 134, 343 and 129 lines on the base, and 139, 353 and 139 on the candidate. Every new line in `index.mjs` belongs to this feature: one `readBoundedText` call, one `openBrowserUrl` call with an injected runner, one `usePaste` call, one `StatusBar` view and the new help row. No other reader appeared. `withFileLock` and the path resolver are unused in this phase.

### Review findings

First independent review of the complete phase, with a repeat until approval. Second independent review of the restructured code.

| ID | Finding | Disposition |
| --- | --- | --- |
| P1-1 | The changelog claimed that pasted text never acts as keys. Help, Events and other views still read a paste as keys. | Fixed. The text and the comment name the ordinary tabs and the panel. |
| P1-2 | Input-guard and wiring tests passed with the feature broken. | Fixed with tests that failed against each wrong edit. |
| P1-3 | Copy could send a command that the user had not seen, after a change of installation. | Fixed. Copy detects again, shows the new command and needs a new choice. |
| P1-4 | A held `Esc` could still quit the dashboard. | Fixed with the held-key rule. |
| P1-5 | `r Retry` could be shown and do nothing. | Fixed. The view renders once when the retry becomes possible. |
| P1-6 | A very long npm prefix was cut. | Fixed. Long tokens wrap without loss. |
| P1-7 | Two statements in the manual were wrong. | Fixed. |
| P1-8 | Setup that closes the panel did not claim a held key. | Fixed. |
| P1-9 | A deliberate `Esc` was ignored after another key. | Fixed. Another key ends the hold. |
| P1-10 | Wrapping could cut one character in half. | Fixed. |
| P1-11 | High. A retry that ended while Copy was running replaced the installation, and the confirmation then read a missing command. The dashboard crashed. Introduced by the simplify pass. | Fixed. The panel keeps the copied command. Test: "a check that ends around a copy leaves the confirmation as it is". It failed first with the reported `TypeError`. The reviewer's probe and about 120,000 random operations then ran without an error. |
| P1-12 | Medium. The three-second helper deadline could disappear on Node 22.12.0. Introduced by the simplify pass. | Fixed with a plain timer. Checked with forced garbage collection on 22.12.0, 22.22.2 and 24.23.0: rejected after 603 to 604 ms with a 600 ms limit. |
| P1-13 | Low. The streamed size test used an invalid body, so it could not fail. | Fixed. The body is valid JSON padded to 64 KiB and to 64 KiB + 1. |

Simplify pass, four read-only reviewers. **Applied:** the action table, one ordinary-tab predicate, the frame edge and hints inside the view, the split of copy and browse, removal of two relay refs, one held-key variable, a shorter Homebrew path rule, reuse of `clampHelpPage` and of the panel height, no render for a key that moves nothing, detection only when it is needed, one duplicate terminal test and unused fixture branches removed. **Skipped:** reuse of `untilJevAbort`, a shared clock formatter, a shared environment filter and shared terminal-driver scaffolding, because each one changes code outside this feature. Renaming `clampHelpPage` breaks an existing import. **Tried and reverted:** a scanner that returns paste reports. An existing test fixes the scanner's contract, "terminal report scanner reports nothing for keys, pastes and malformed reports".

### Wrong edits that must fail

Each edit was applied to a disposable copy, one at a time. The unmodified code passes the same command.

| Wrong edit | Command | Failure |
| --- | --- | --- |
| Homebrew branch never chosen | `node --test --test-name-pattern='Homebrew' test/updates.test.mjs` | "a Homebrew keg offers brew only when the first brew on PATH owns it" |
| `U` without the ordinary-tab guard | `node --test --test-name-pattern='every view with its own keys' test/pty/updates.test.mjs` | "every view with its own keys keeps U for itself" |
| Panel keys also reach the tab | `node --test --test-name-pattern='U shows the lookup first' test/pty/updates.test.mjs` | the panel never closes |
| Keys act before the first frame | `node --test test/updates.test.mjs` | "a key acts only on what the terminal already shows" |
| Confirmation reads the current installation | `node --test --test-name-pattern='a check that ends around a copy' test/updates.test.mjs` | the reported `TypeError` |
| No size limit | `node --test --test-name-pattern='limited to 64 KiB' test/updates.test.mjs` | the oversized body is accepted |
| No helper deadline | `node --test --test-name-pattern='helper' test/updates.test.mjs` | "a helper that hangs or is cancelled is stopped" |
| Setup does not reach the panel | `node --test --test-name-pattern='repository setup keeps U out' test/pty/updates.test.mjs` | the panel stays open over the setup view |
| No cleanup on exit | `node --test --test-name-pattern='q quits at once' test/pty/updates.test.mjs` | "quit took 4992 ms" |
| Pasted text reaches the tab | `node --test --test-name-pattern='a text chunk or a paste' test/pty/updates.test.mjs` | the pasted `q` quits |

### Gates

Candidate `index.mjs` SHA-256 `d07eae94c0ec2982334fc0deeb1d19d2abe0ac6cfd16dd4c57ed6ece07e34716`. All gates ran one after another on 26 December 2026 between 10:50 and 12:17, on an unchanged worktree.

| Gate | Result |
| --- | --- |
| `npm run lint`, `node --check index.mjs` | exit 0 |
| `npm test` | 1,257 passed, 0 failed |
| `npm run test:efficiency` | 19 passed, 0 failed |
| Update tests, Node 24.23.0 | 50 fast and 16 terminal tests passed |
| Update tests, Node 22.22.2 | 50 fast and 16 terminal tests passed |
| Packed product | 16 passed, 0 failed |
| First paint against the baseline | baseline 142 to 154 ms, candidate 138 to 155 ms |
| Ordinary screens against the baseline | 20 of 20 identical |
| `npm run test:pty` | 329 passed, 1 failed, 1 skipped |

The skipped test needs an installed 0.15.2 and is skipped on the baseline too. The failed test was "aged v6 packed CLI renders queued, running, and completed Actions values". It installs the packed product with `--prefer-offline`, and the npm cache of this computer has old metadata without `cacheable@^2.6.0`. The unchanged baseline fails in the same way. With a private npm cache the baseline passes, and all 13 tests of `test/pty/governor.test.mjs` pass on the candidate. The user's cache was not changed. The gates of the later phases use a private cache.

## Phase 2. Share a daily check and offer the update once

### Decisions that explain the code

- **Claim before the request.** `claimUpdateCheck` writes the day's attempt under the lock, then releases the lock, and only then asks npm. A pane that loses the claim follows the record of the winner. No lock is held during HTTP.
- **One wake.** The next automatic look is at the next local midnight or after one hour, whichever comes first. The existing `createWakeScheduler` runs it. A follower reads the record again while a check of another pane is pending.
- **Own writer.** The record has a writer of its own that removes a temporary file only when its inode is the one it created. The acquisition writer stays as it was.
- **Two signals for readiness.** A tab counts only after a response in this session: a successful publication, a fresh snapshot of another pane, or a collector snapshot while connected. Rows from an earlier session do not count.
- **The footer spends only free space.** `statusBarLayout` computes the status and the keys first. The notice then takes the longest text that fits. Without an update the result is identical to the one before.

### Consumer sweep

The three searches return 145, 358 and 139 lines. Every new line in `index.mjs` belongs to the shared record, the reminder rules, the notice or the early activity check. No unexpected reader was found.

### Review findings

One fresh independent reviewer for this phase. It approved the third pass, and then the last small change on the final code: the spacing of the notice for screen readers, and a race in two terminal tests that waited for rows which the menu can cover.

| ID | Finding | Disposition |
| --- | --- | --- |
| P2-1 | High. The terminal tests of the automatic menu were random. The fixture chose pane IDs for a budget epoch that was `null`, so the IDs did not start early. | Fixed. The epoch now includes the observation time, and the fixture asserts that it exists. |
| P2-2 | Medium. Without a chosen ID, a new pane is too late for the three-second window in about half of the starts. | Decided by the owner after the merge: the limit is eight seconds now. See "The menu window after the merge". |
| P2-3 | Medium. An open panel that learned of another release kept the earlier choice, so `Enter` could skip a version that the user had not chosen to skip. | Fixed. The panel drops the choice and says that the published version changed. |
| P2-4 | Low. The manual did not say that a later `Esc` replaces a skip. | Fixed. |
| P2-5 | Low. A reply that arrived while the target was refused left the panel on "Checking". | Fixed. |
| P2-6 | Low. `Enter` on Copy exactly at midnight could raise a `TypeError`. | Fixed. The test moves midnight behind each of 60 clock reads. |
| P2-7 | Low. A record with mode 0400 was replaced. | Fixed. It counts as not writable and stays as it is. |
| P2-8 | Low. Two terminal tests leave little time on a loaded computer. | Accepted by the reviewer as a timing risk of the tests, not a product fault. |
| P2-9 | Low. A login that changed after the last render did not stop the automatic menu. The author had claimed that a pane notices this only at its next fetch. That claim was wrong. | Fixed. The login is looked up again before the menu is claimed and before it opens. Test: "a login that changed after the rows arrived keeps the menu closed". |
| P2-10 | Low. The test of an unchanged response passed without a request. | Fixed. It now requires the conditional request. |
| P2-11 | Low. The resize test contained the running version. | Fixed. The limit follows the length of the version. |
| P2-12 | Low. The message about a changed release could get lost after an early `Enter`, a finished helper or a failed save. | Fixed. |
| P2-13 | Medium, found by the first run of the gates. "the same rows as before are an answer when GitHub sent them now" failed on Node 22. The start slot of a pane depends on the reset time of the shared budget, and the test gave each pane another one. The menu opened in 4 of 8 measured runs. | Fixed in the tests: one reset time for the whole file. The menu then opened in 12 of 12 runs, within 205 ms. The tests that expect no menu became stricter by the same change, and their wrong edits were repeated. |

Tests added for gaps that the reviewer listed: clock rollback through the controller, a paste, help and a slow repository lookup during the window, an unchanged response in a new session, rows kept from an earlier SSH connection, and a live resize across each limit of the notice.

Simplify pass, four read-only reviewers. **Applied:** the existing wake scheduler and `unlinkMatchingInode` replace own versions, a busy pane reads the record before it retries the lock, a follower renders only after a change, one function decides about the reminder, the first `sync()` opens the window, one follower function, a shorter directory check, fewer guards in `open()`, the notice as text plus version, one helper for connected test panes. **Skipped:** a shared `fitMandatory` (it touches the hint loop, which stays unchanged on purpose), `retire()` in place of `collectorLostRef` (no gain), an explicit `reminders` flag (the offered actions already say it), one fake clock for both unit files (outside this feature).

### Wrong edits that must fail

| Wrong edit | Test that fails |
| --- | --- |
| No claim before the request (required by the plan) | "one request and one menu a day, for any number of panes, accounts and versions" and "two new panes share one request and one menu, and both keep the notice" |
| No minimum gap between checks | "a claim respects a live attempt and the shared minimum gap" |
| The lock name is not checked | "a live lock is reported as busy, and the lock of a dead process is recovered" and three more |
| An earlier key does not count | "a fault or a key during startup ends the chance for good" and two more |
| A changed login is not looked up again | "a login that changed after the rows arrived keeps the menu closed" |
| No limit for the menu | "the menu waits for a confirmed tab and an answer, but not longer than eight seconds" and two more |
| A superseded check publishes | "only the attempt that is still live can publish, and nothing else changes" and one more |
| A pane that lost the claim takes the lock again | "a pane that lost the claim while the lock was busy follows without taking the lock" |
| Rows from an earlier session count as an answer | "rows from an earlier session are not an answer" and "rows kept from an earlier SSH connection wait until the same rows arrive" |
| The choice survives a change of release | "an open panel that learns of another release asks for a new choice" |
| A read-only record is replaced | "a record or folder that is read-only stays as it is and says so" |
| Copy assumes a release at midnight | "Copy when the day has just changed copies nothing and asks again" |
| The request runs under the lock | "one request and one menu a day...", assertion "a request ran under the pane's own lock" |
| The notice ignores the essential keys | "the update notice replaces the version and never costs a status or an essential key" |
| The version is shown beside the notice | the same test, assertion "the version is shown once" |

The first failing case ran against the phase 1 executable: two new panes sent 0 automatic requests, and the test requires 1. On phase 2 the same panes send exactly one.

### Gates

Candidate `index.mjs` SHA-256 `f508b9f10b4b432a4cb963377c36b4c8390dcec34b6a4c8b848054d6ca1d6afb`. All gates ran one after another on 26 December 2026 between 12:56 and 14:35, on an unchanged worktree.

| Gate | Result |
| --- | --- |
| `npm run lint`, `node --check index.mjs` | exit 0 |
| `npm test` | 1,311 passed, 0 failed |
| `npm run test:efficiency` | 19 passed, 0 failed |
| Update tests, Node 24.23.0 | 102 fast and 39 terminal tests passed |
| Update tests, Node 22.22.2 | 102 fast and 39 terminal tests passed |
| Packed product | 39 passed, 0 failed |
| First paint against the baseline, five pairs | median 135 ms for the baseline, 138 ms for the candidate, within the allowance |
| Ordinary screens against the baseline | 20 of 20 identical |
| `npm run test:pty`, private npm cache | 353 passed, 0 failed, 1 skipped |

The skipped test is the same one as in phase 1. A first run of the gates on the same `index.mjs` stopped at the terminal tests on Node 22 with 38 passed and 1 failed (finding P2-13). Only the tests changed after that, and every gate was repeated from the start.

## Phase 3. Clicks on request

### Decisions that explain the code

- **Off means absent.** `App` creates the click tracker once at the start, and only with `GH_GLANCE_UPDATE_MOUSE=1`, an interactive terminal and no linear reader output. Without it no box is added to the frame, nothing is measured and no listener is registered.
- **Drawn boxes are the targets.** Each clickable text is an `UpdateTarget` with a box of its own that is measured when a report arrives. The cells before a choice, the version in the footer and empty cells belong to no target.
- **The scene.** A click needs the same content, page, version and dimensions from press to release, and that content must already be on the screen. An animation does not end it.
- **What a read held.** The scanner reports whether a read also held keys, text or a paste (`rest`), and whether an earlier start of a report turned out to be a key (`stalled`). The click tracker decides what that means. All bytes still reach Ink.
- **One demand for the mouse.** One effect after each commit asks whether width mode or a drawn target needs the mouse. The existing lifecycle writes only when the answer changes, so the notice and its panel share one switch.
- **A run of quick clicks on one row counts once.** A click can move the choices, for example when "Copying the command" adds a line, so the next press of a double click could be above a choice that the user did not choose. Each press within 500 ms of the last one on that row does nothing and extends the run. A key ends it.

### Consumer sweep

The three searches return 149, 359 and 143 lines. Every new line in `index.mjs` belongs to the click tracker, its targets or the shared demand for the mouse. No unexpected reader was found.

### Review findings

One fresh independent reviewer for this phase. It asked for changes in its first and third pass, and approved the final code.

| ID | Severity and finding | Disposition |
| --- | --- | --- |
| P3-1 | Medium. A double click on Copy could run "Remind me tomorrow" or "Skip this version", because the first click moved the choices and a slow helper kept the panel open. | Fixed with the rule for quick clicks above. The reviewer proposed the same cell; the row was chosen, because a double click can slip sideways. Tests: one unit test and "a second click right after the first one never runs a choice that moved there". |
| P3-2 | Low. Without the setting, reader output had two spaces in the lines of the panel. | Fixed. Without the setting each line is one text again. The same cause existed in the phase 2 notice and was fixed there. |
| P3-3 | Low. The terminal test of a mixed read could not fail. | Fixed. It now presses on "Skip this version" and reads the saved record. |
| P3-4 | Low. Two guards had no test. | Fixed. Tests: a width drag with the setting on, and "a click while an answer waits for the lock changes nothing". |
| P3-5 | Low. A resize away and back during a click still clicked. | Fixed. Painting changed content ends the click. |
| P3-6 | Low. A click on Copy during another helper moved the selection without showing it. | Fixed. Test: "a click on Copy while a helper runs does not move the selection". |
| P3-7 | Low. One sentence in the manual was too narrow, and one test compared a number with itself. | Fixed. The mouse is off during the confirmation of a copy on purpose: nothing can be clicked then, and the contract ties the mouse to a visible target. |
| P3-8 | Low. Five quick clicks still reached the moved choice, because the half second was not extended. | Fixed. |
| P3-9 | Low. The test "Retry stays a key" used a state in which Retry was not enabled. | Fixed. It now uses a damaged record, where `r` works and a click does not. |
| P3-10 | Low, left to the author. A double click on Release notes could open two browser tabs. | Changed. The rule for quick clicks no longer looks at the target, which also made it shorter. |
| P3-11 | Medium. The new rule also blocked a click after `Esc`, which an existing terminal test needs. | Fixed. A key, text or paste ends the run. Without that, the terminal test and a unit test fail. |

### Simplify review

Four report-only reviewers covered reuse, simplification, efficiency and depth.

**Applied.** The setting is read once, at the start. The tracker owns its targets. A line without clicks is one text. The Retry line names no action, so a special case for keys disappeared. A click on the notice checks the same tab rule as `U`. A second effect that cleared the width drag was redundant and was removed. The click tests share one helper.

**Not applied, with reasons.**

- One mouse parser for clicks and width drags. It would accept a release coded as a drag, which the contract refuses.
- Removing the `panel.copied` check in `click`. It covers the time between a finished copy and its frame.
- One callback for each read instead of two. It would rewrite accepted phase 1 code and its tests.
- A ref callback in `UpdateTarget`, and one string to compare press and release. Neither is shorter or clearer.
- `onRead` inside a `try`. Its only listeners cannot throw.
- Computing the notice once for each render. The efficiency reviewer found no measurable cost.
- Demand cases in `test/runtime-remediation.test.mjs`. That file is outside the owned files, and the terminal tests cover the same behavior.

### Wrong edits that must fail

| Wrong edit | Test that fails |
| --- | --- |
| A click runs on press (required by the plan) | "a click with anything else in it does nothing, and the next one works" and four unit tests |
| No rule for quick clicks | "a run of quick clicks on one row counts once, also when the targets move" and "a second click right after the first one never runs a choice that moved there" |
| Keys in the same read are ignored, at press or at release | "anything but a plain left click on one target ends the click" |
| Content that is not on the screen can be clicked | "a click needs the same target, in the same place, on a screen that did not change" |
| Changed content does not end a click | the same test |
| A target is one cell too wide | "a click runs on release, on every cell of the target and on no cell beside it" |
| The setting is not needed | "without the setting no click is asked for or acted on, and width mode keeps its drags" |
| The tracker takes the reports of width mode | "mouse reporting follows the views and writes nothing while the pane is idle" |
| A key does not end the run | the same unit test, and "a click on the notice opens what U opens, and only a click on the label does" |
| A click starts a second helper | "clicks on the choices and the notes do what their keys do". This proof first passed with the wrong edit, because the progress line had moved the link away from the pointer. The test now finds the link again. |
| The Retry line can be clicked | "without a command the link and the choice both open the guide, and Retry stays a key" |
| Boxes are drawn without the setting | "the panel is complete with linear reader output" |

### Gates

Candidate `index.mjs` SHA-256 `6b8bf584141f80a6f5573ec98ae4b9ef6a4f966e9c43687419942a21e91025d0`. All gates ran one after another on 26 December 2026 between 14:35 and 16:20, on an unchanged worktree.

| Gate | Result |
| --- | --- |
| `npm run lint`, `node --check index.mjs` | exit 0 |
| `npm test` | 1,324 passed, 0 failed |
| `npm run test:efficiency` | 19 passed, 0 failed |
| Update tests, Node 24.23.0 | 115 fast and 52 terminal tests passed |
| Update tests, Node 22.22.2 | 115 fast and 52 terminal tests passed |
| Packed product | 52 passed, 0 failed |
| First paint against the baseline, five pairs | median 133 ms for the baseline, 134 ms for the candidate, within the allowance |
| Ordinary screens against the baseline | 20 of 20 identical |
| `npm run test:pty`, private npm cache | 366 passed, 0 failed, 1 skipped |

The skipped test is the same one as in phase 1.

## Integration

Merged into local `develop` as `09242b1`. The merge differs from the tested branch only by `docs/research/2026-12-26-runtime-and-outage-audit.md`, and `index.mjs` has the same hash. Lint, the syntax check and all 1,324 unit tests passed on the merged tree.

The cleanup after the merge found that each run of `test/updates.test.mjs` left three empty `gh-glance-updates-unit-*` folders in the temporary directory. Three tests end while a pane still waits for a reply. The real five-second request limit then ended after the folder was removed, and the open pane saved its failed check as designed. The test helper now closes every pane. The suite passes on Node 24.23.0 and 22.22.2 (115 tests each) and leaves nothing. `index.mjs` did not change.

## The menu window after the merge

On 26 December 2026 the owner changed the limit for the automatic menu from three to eight seconds. gh-glance can hold back the first request of a pane for up to five seconds, and GitHub then needs time to answer. Only `UPDATE_MENU_MS` changed in the executable, with two comments. A key, a paste, lost focus or a fault still ends the chance.

Measured with random pane IDs, ten cold panes for each cell:

| Limit | GitHub answers at once | GitHub answers after 1.5 seconds |
| --- | --- | --- |
| Three seconds | 4 of 10 opened the menu | 0 of 10 |
| Eight seconds | 10 of 10 | 10 of 10, the last one after 6.8 seconds |

Two terminal tests are new: "a pane whose first request comes last still opens the menu" and "an answer that takes some seconds still opens the menu". Both fail with the old limit. The npm request ends after five seconds, so in a real pane the answer cannot arrive after the window. That case moved from the terminal test to the unit test, which has a clock of its own. The other tests that wait for the end of the window now wait for eight seconds. Without any limit, the unit test, "a late tab and lost focus leave only the notice" and "rows from an earlier session are not an answer" fail.

The terminal suite ran in the four CI shards side by side, on a computer with a load average between 45 and 72 from other work. That exposed faults in the update tests, not in the executable:

- Two keys written without a pause reach the app as one read, which it ignores. One test failed because of this, and two checks could pass without proof. They now wait between the keys.
- "a row that is gone cannot be opened" had never removed the row, because the fake collector repeated its generation number and a pane ignores a repeated one. The number now rises, the row disappears, and `Enter` opens nothing.
- A focus report was sent before the pane had asked for one, and `Ctrl+C` could arrive while a finished setup was still closing. Both tests now wait for the event itself.

| Gate, `index.mjs` SHA-256 `0f726d99a6660156b8909397a94b95177b9cc9a8291abb9553d06db552cb818b` | Result |
| --- | --- |
| `npm run lint`, `node --check index.mjs` | exit 0 |
| `npm test` | 1,324 passed, 0 failed |
| `npm run test:efficiency` | 19 passed, 0 failed |
| Update tests, Node 24.23.0 and 22.22.2 | 115 fast and 54 terminal tests passed on each |
| The other terminal tests, with updates off | All passed. Four failed once under the load and passed when they ran alone: HL-03, TF-15, "a split press stops resizing after an outside-header release" and "a timed walk that misses page two keeps the scrolled rows until the next complete walk". |

The author checked this change without a second reviewer.

## Deviations

| Plan | Discovery | Choice and reason |
| --- | --- | --- |
| Phase 2: the menu may open only in the first three seconds. The master plan expects that an untouched new pane shows it. | gh-glance spreads the first GitHub request of each pane over up to five seconds. A single new pane therefore misses the window in about half of the starts and shows only the footer notice. The reviewer measured 4 of 8 starts without a menu. | First kept at three seconds, because the approved contract stated it. The owner then chose eight seconds. See "The menu window after the merge". |
| Phase 1: owned test files. | Bracketed paste is on in every ordinary view, so two existing readers needed proof: the line-range editor of CI details, and the handoff to repository setup. | One test was added to `test/pty/ci-details.test.mjs` and one assertion to `test/pty/mouse.test.mjs`. No existing assertion changed. |
| Phase 2: owned test files. | A terminal test has to know the budget epoch in advance to choose a pane ID that starts early. | `test/pty/fixtures/gh` accepts a fixed reset time from the test. The default is unchanged. |
| Phase 3: owned test files. | The fixture `gh` answered `repo create` from its state file, so no test could hand the terminal to setup after a pane had data. | `test/pty/fixtures/gh` sends `repo create` to its interactive branch in every case. |

## Limits that remain

- A paste starts with an `ESC` byte. If a terminal sends that byte alone and the rest more than 20 ms later, Ink reports an `Esc` key.
- A paste that never ends makes Ink hold all later input, including `Ctrl+C`. Only a terminal that breaks the paste protocol can cause this.
- The held-key rule covers repeats that follow each other within one second.
- With `GH_GLANCE_UPDATE_MOUSE=1`, and only while the notice or the panel is visible, text selection needs the terminal's bypass modifier and the wheel does not scroll the list. Native selection was not tested in a real terminal application.
- An unfinished first check of a day that dies with its pane uses the day's automatic slot. `U` or `r` asks again after one minute, and other panes at the next midnight.

## Incidents during the work

- **One file written to the real user configuration, removed.** At 10:43 on 26 December 2026 a scratch test used the default path and created `~/Library/Application Support/gh-glance/updates/state.json` with synthetic data. No released gh-glance uses that folder. Exactly that file and its new folder were removed, and later checks confirmed that they are gone. The other files of that directory were not changed. Tests now always name a private path.
- **Fourteen temporary directories of another session deleted.** The phase 1 reviewer removed `/var/folders/h7/*/T/rv-*` with a wildcard and deleted 14 directories that it had not created (seven `rv-bin-*`, seven `rv-probe-*`). They cannot be restored. INFERRED from names and dates: leftovers of a test run in the `summon` project on 8 December 2026. Later reviewers were told to delete nothing outside their own folder.
- **One unplanned registry access.** The same reviewer ran `test/package-boundary.test.mjs`, which installs the packed product and sent 40 GET requests to registry.npmjs.org. Nothing was published.

## Release follow-up, 27 December 2026

The v0.24.0 release review was the first second review of the eight-second menu limit. It found no wrong moment to open the menu, but one S4 fault (M-1): a key meant for the list could answer a menu that had just opened, for example copy the command. A menu that opens by itself now ignores every click, and every key except `Esc`, `q` and `Ctrl+C`, for 500 ms after its first frame. A panel opened with `U` answers at once. The test "a key meant for the tab does not answer a menu that just opened by itself" failed before the repair.

The nightly Coverage run of 27 December failed two update tests on Linux. Both were faults of the tests. GNU `script` copies its command line, with the text `EXITCODE=`, into the capture header, so three waits for the end of gh-glance ended too early. With a delay of 0.5 seconds before the exit, the old test failed 3 of 3 times on Linux with exit code 130 and the repaired test passed 3 of 3. Node also adds `NODE_V8_COVERAGE` to every child while coverage is measured.
