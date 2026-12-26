# Phase 3. Add opt-in clicks without changing default selection

**Implemented, 26 December 2026.** Evidence, review findings and deviations: [implementation notes](../2026-12-26-update-notifications-notes.md).

[Master plan](../2026-12-26-update-notifications.md) · Depends on accepted [phase 2](phase-2.md). Keep all network, reminder, keyboard and installation decisions unchanged.

**Outcome.** The default user selects terminal text normally and opens Updates with `U`. A user who starts the app with `GH_GLANCE_UPDATE_MOUSE=1` can click the notice, the Release notes link and visible choices. The terminal may then require its selection bypass modifier while reporting is active. Include the installation guide when it replaces Copy. No row, unrelated link, background area or hidden choice becomes clickable.

**Owned files.** Edit `index.mjs`, `test/updates.test.mjs`, `test/unit.test.mjs`, `test/pty/updates.test.mjs`, `test/pty/mouse.test.mjs`, `docs/user-manual.md`, `CONTRIBUTING.md` and `CHANGELOG.md`. Update `--help` and both mouse-selection descriptions (`docs/user-manual.md:380-388`, `docs/user-manual.md:1117-1120`). Extend the existing contributor instruction for the new opt-in case while keeping width tests intact (`CONTRIBUTING.md:167-175`).

## First failing case

In `notify` mode, provide a new version and wait for the real replayed notice. With the opt-in set, send a left press and release on a cell of the visible label. Phase 2 ignores the click. Expect the same Copy-only action list as `U` for Homebrew, with notes and zero extra GETs. In `prompt` mode type a navigation key before the result, open the footer and expect Copy, Remind and Skip. In the matched default capture, assert no mouse enable bytes, no action for the same injected report, successful keyboard access and working `w` divider drags.

## One terminal owner

Only trimmed `1` opts in. Keep width mode's existing behavior when the setting is absent, invalid or disabled. Use one combined demand flag with the existing lifecycle. Mouse reporting is global to a terminal, even for one link. OSC 8 alone cannot dispatch a click to this app. An ordinary terminal link to a browser would miss the requested in-app menu (`docs/research/2026-12-26-lazygit-update-notifications.md:32-41`).

```text
@ syncMouse(interactive, widthMode, optedIn, visibleTargets) -> reporting
do:
  1. Invalidate outdated targets and gestures. Width mode owns all drags. Otherwise require opt-in and a live, enabled update action. Exclude linear screen-reader output from update mouse capture.
  2. Compute reporting demand as interactive AND (widthMode OR update target available). Drive the existing 1002 and 1006 lifecycle once per change in that boolean. Do not bounce modes between a notice and its menu.
  3. When demand ends, clear gestures and disable reporting. Preserve independent 1004 focus ownership and bracketed-paste teardown. Disable modes before restoring the primary screen or handing stdin to a child.
fail: no trustworthy geometry -> no pointer action, keyboard remains available.

@ handleReport(bytes, activeMode, renderedTargets) -> at most one existing action
do:
  1. Reuse the phase 1 transparent tap and paste exclusion. Retain a possible split report prefix for at most 20 ms. Until it resolves, dispatch no click from those bytes. Cancel the gesture on expiry.
  2. Mark reported activity before filtering buttons or wheel events. Preserve the width path exclusively in width mode. Never flush widths on update clicks.
  3. For Updates, inspect the entire read before dispatch. Cancel any gesture and reject update clicks in a read mixed with text, key, paste or ambiguous bytes. Return every original byte to Ink.
  4. For an eligible unmodified left press record visible action, release version, view generation, page, live dimensions and measured rectangle. Do not act on press.
  5. Cancel on drag, unrelated input, wheel, unsupported report, focus loss, resize, changed content, mode switch, unmount or missing target. A bare release does nothing.
  6. On matching left release inside the same current rectangle consume the gesture first. Invoke exactly the keyboard action for that target. Recheck the version before any side effect.
fx: opening notes keeps the menu. Skip, Remind and Copy have the same acknowledgement, persistence and recovery as keyboard choices.
```

Use rendered boxes around the exact label or action line. Exclude right-alignment space, the running version, borders and blank cells. Measure after layout and again at activation. Convert from the same origin as the guarded live frame. Ink measures live-region coordinates and returns zeros during render (`node_modules/ink/build/measure-element.js:10-24`). No fixed row or character offsets. Recompute target identity on a page or geometry change, independent of animation ticks. Keep the existing raw scanner and measured width path as the only dispatch route (`index.mjs:13315-13399`, `index.mjs:20854-20913`, `index.mjs:23978-23996`). The tap runs before Ink sees ordinary keys. A pasted or incomplete report must never open a browser, write the clipboard or set a reminder.

## Automated acceptance and stop

Run `node --test --test-concurrency=1 test/updates.test.mjs test/unit.test.mjs`, then `node --test --test-concurrency=1 test/pty/updates.test.mjs test/pty/mouse.test.mjs test/pty/terminal-focus.test.mjs` and the [master gates](../2026-12-26-update-notifications.md#verification-for-every-phase). Keep the runner sequential.

- Derive expected coordinates from text in the replayed screen, independent of the production hit test. Check both edges and one cell outside, short and full labels, 24×10 pagination with all three selected markers including `>Remind me tomorrow`, resizing during a click, stale releases, click after dismissal and repeat activation. Compare the recorded GET, URL, stdin bytes and persisted preference with the keyboard path.
- Send one timed write per report, a split inside and outside 20 ms, unrelated text, non-left and modified reports, wheel, drag and release elsewhere. A single write with press, `q` and release must quit without activating Updates. For press, Esc and release together, prove unchanged bytes and no click. Ink can merge Esc with the following control sequence (`node_modules/ink/build/input-parser.js:85-100`, `node_modules/ink/build/components/App.js:203-209`). Check return with an isolated Esc after the parser timeout. Pair with a clean press and release in one write. Use actual bracketed paste envelopes containing a press, release, `U`, Enter and focus sequences. Split the delimiters too. Preserve valid editor paste and the next genuine click. A wrong edit that activates on press must fail the drag-away test.
- With no update and no panel target, default selection, width entry, focus refresh and state files match the baseline. Verify transitions between normal view, menu, width, help, consent, Events and loss of eligibility. Check balanced enables and disables before primary-buffer restoration on `q`, Ctrl+C, SIGINT, SIGTERM, SIGHUP, crash and repository handoff. Preserve the setup child's first input and expected post-restore diagnostic (`test/pty/mouse.test.mjs:201-317`, `index.mjs:24359-24422`, `index.mjs:24458-24485`).
- Confirm no extra terminal writes for an idle settled frame. Inspect raw control sequences and replayed content independently. Native text selection remains a separate desktop check.

**Stop** when these checks pass and default selection, opt-in clicks and the phase 2 reminder policy coexist. Record the tested tip and limits. No push or release.
