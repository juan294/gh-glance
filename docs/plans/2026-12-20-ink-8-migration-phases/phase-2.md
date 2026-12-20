# Phase 2: upgrade to Ink 8.0.0

Part of [Migrate the terminal renderer to Ink 8](../2026-12-20-ink-8-migration.md). Read the master plan first.

**Executed on 20 December 2026.** The steps below are the approved text. The results, the review findings Q1 to Q7 and the seven deviations (P2-1 to P2-7) are in the [notes](../2026-12-20-ink-8-migration-notes.md#phase-2-implementation-handoff).

**Outcome.** gh-glance runs on Ink 8.0.0 and React 19.3.1. Mouse column resizing and refresh on terminal focus work as on Ink 7. Changed lines send fewer bytes to the terminal.

**Depends on.** Phase 1 accepted and present on local `develop`.

**Owned files.** `package.json`, `package-lock.json`, `.sutura.json`, `CLAUDE.md` (line 12), `CHANGELOG.md`, and comments only in `index.mjs` (lines 274-281 and the two guard comments), `test/pty/terminal-focus.test.mjs` (lines 7-10 and 95-97), `test/pty/run.sh` (line 13) and `test/unit.test.mjs` (line 2614).

**Not touched.** Runtime code, the harness (the temporary wait log of step 4 is never committed), workflows, `.github/native-policy.json`, `.github/dependabot.yml`, ADRs.

**Workspace.** A local worktree `/Users/juan/code/gh-glance-ink8-p2` on a local branch `ink8-phase-2` from local `develop`. Removed after local integration. Nothing is pushed from the branch.

## Failing example and preservation case

- **Failing example.** At `37ef8a6` with only the dependency changed, six PTY tests fail (master plan table). Their independent expected results are already in the tests: the persisted preference `{ version: 1, tabs: { actions: { workflow: 7 } } }` after the split press (`test/pty/mouse.test.mjs:192-195`), exactly one request after a stale focus-in, the failed state shown before recovery, a running time between 14s and 19s, and a tab bar at 45 columns.
- **Preservation.** TF-01/02/03 (a report never reaches a key binding and never quits), the keys and selection files, the remote setup handoff, the screen-reader output tests and the unit test "importing the app selects React's production build" (`test/unit.test.mjs:2599`).

## Execution order

1. **Recheck the inputs.** Read PR #185 again (`gh pr view 185 --json headRefOid,state,mergeable`). Run `npm view ink versions --json` and `npm view ink@8 peerDependencies engines`. If a version later than 8.0.0 exists, read its release notes, use it, and record the version in the handoff. Expected today: head `421c49c15db10276fff40ac4f3501dbbd21560a1`, latest 8.0.0, peer `react >=19.3.0`, engines `node >=22`.
2. **Merge and install.** In the worktree: `git merge --no-ff --no-commit <PR #185 head>`. Resolve to `"ink": "^8.0.0"` and `"react": "^19.3.1"` in `package.json:57-58`. Take `develop`'s `package-lock.json`, then run `npm install` to regenerate it. Do not commit yet.
   - If the merge cannot be completed cleanly, abort it and make the same changes as an ordinary change with the message `chore: upgrade ink to 8.0.0`.
3. **Check the install.** `npm ci` then `npm ls ink react react-reconciler`. Expected: `ink@8.0.0`, `react@19.3.1`, no `invalid` and no unmet peer. Every added or changed `resolved` URL in the lockfile is on `registry.npmjs.org`. `git diff --stat` shows only the two package files so far.
4. **Focused check before the long gate** (about 18 minutes). Expected: every test passes. Stop if one fails.

   ```sh
   node --test --test-concurrency=1 test/pty/capture.test.mjs test/pty/mouse.test.mjs test/pty/terminal-focus.test.mjs test/pty/review-1031-clock.test.mjs
   node --test --test-name-pattern 'CX-05/11' test/pty/onboarding.test.mjs
   node --test --test-name-pattern 'narrower than the table minimum' test/pty/e2e.test.mjs
   ```

   Then check for silent wait timeouts. Apply the temporary wait log from the notes to `test/pty/capture.mjs` without committing it, and run:

   ```sh
   node --test --test-concurrency=1 test/pty/onboarding.test.mjs test/pty/adaptive-polling.test.mjs test/pty/status.test.mjs
   ```

   Expected: 58 of 58 pass, and the log holds one line only, for `status.test.mjs:649`, which also times out on Ink 7.1.1. On the unconverted tests this run logged 8 lines on Ink 8. Restore the file with `git checkout -- test/pty/capture.mjs` and confirm `git status` shows only the phase's own changes. Stop if a converted wait is in the log.

5. **Documents and digests.** `CLAUDE.md:12` reads "Ink v8 + React v19". Restate the comment at `index.mjs:274-281` for Ink 8.0.0: Ink now removes control characters other than tab and line feed from text (`node_modules/ink/build/sanitize-ansi.js:3-4`), so a carriage return or a bell no longer survives; OSC sequences, tabs and line feeds still pass, and the data-boundary sanitizer stays. Update the Ink 7 wording in the two guard comments and in `test/pty/terminal-focus.test.mjs:7-10` and `95-97`. In `test/pty/run.sh:13` the cited line becomes `App.js:126-127`. In `test/unit.test.mjs:2614` the comment names the React version that the phase installs. Add under `## [Unreleased]` in `CHANGELOG.md`, heading "Changed": "The terminal renderer is now Ink 8. Mouse column resizing and refresh on terminal focus work as before. A changed line now sends only its changed part to the terminal." Refresh the `package.json` and `package-lock.json` sha256 values in `.sutura.json:18-31` with `shasum -a 256`.
6. **Commit once.** One merge commit with the message `Merge pull request #185 from juan294/dependabot/npm_and_yarn/develop/ink-8.0.0`, the body naming the React floor, the digest refresh and the document changes, and the required attribution trailers.
7. **Review and gate.** Independent review against this file, repair, simplify pass, then the gate below.
8. **Terminal check for R1.** See below.
9. **Local integration.** Fast-forward local `develop`. Run the push security review. Stop for push authorization.

## Gate

Run in the worktree, one after the other:

```sh
npm run lint
node --check index.mjs
node scripts/test-select.mjs plan --base origin/develop
node scripts/test-select.mjs run fast package recovery efficiency pty --receipt <scratch>/phase-2-receipt.json
~/.nvm/versions/node/v22.22.2/bin/node scripts/test-select.mjs run fast
python3 /Users/juan/code/archy/scripts/quality/push-review.py /Users/juan/code/gh-glance --rev <candidate SHA> --base origin/develop
```

Expected: lint exits 0. Every selection passes; `pty` has 0 failures and 1 skipped. The plan command is expected to print the `broad` profile (`scripts/test-select.mjs:162-166`). Its `lint` and `syntax` entries are the first two commands here, and `pty:smoke` is part of `pty`; any other selection it names that the run line omits is added. Then run `node test/pty/readme-sample.mjs` once: it must exit 0 and print the frame with the selected sample row (`test/pty/readme-sample.mjs:36-43`). The push review exits 0; exit 2 or exit 1 stops the phase with a report to the owner. Record the commit, `ink` 8.0.0, `react` 19.3.1 and both Node versions with the receipt.

Durations measured on 2026-12-20: `package` 4 s, `fast` 26 s, `efficiency` 200 s, `recovery` 240 s, `pty` 4347 s on a loaded machine.

## Terminal check for R1

Purpose: confirm on the phase build that partial line writes land in the correct column in the terminal the owner uses. The PTY replay cannot show this because it stores one code point in one cell. The same check passed on the planning spike in Rex 1.0.1 (notes, "Terminal check for glyph width (R1)"). This is a repeat on the real build, about 2 minutes.

1. Create `make-state.mjs` and `launch.sh` from the notes in a scratch directory.
2. Open two background Rex tabs of the same size with the commands in the notes: the phase build, and the control, which is the Phase 1 commit on Ink 7.1.1 (the main clone before the fast-forward).
3. After 25 seconds read both panes with `rex capture`. Mask the spinner cell and the TIME cell. Expected: the two panes are equal in every row, and the recorded output of the phase build contains writes of the form `ESC[<column>G ESC[K` with a column of 40 or more.
4. Send `q` to both panes and confirm that both tabs closed.

If a row differs, stop before the push and report both row texts. The owner decides between `incrementalRendering: false` and staying on Ink 7. A terminal other than Rex is not covered; the owner's look at a live pane there is the acceptance for that terminal.

## After an authorized push

- Confirm `origin/develop` equals the pushed commit (full SHA).
- Observe the CI, CodeQL and Sutura repair monitor runs for that exact SHA. Expected CI jobs on a `develop` push: Plan, Lint, Test on Node 22 and 24, Smoke on Node 22 and 24, Terminal smoke, Push checks. The Terminal smoke job is the first Linux run of the PTY harness on Ink 8.
- Confirm PR #185 shows MERGED. If it stays open, report it. Closing or commenting needs authorization.
- A failed run is diagnosed from its log and fixed locally. No rerun and no second push without authorization.

## Stop conditions

- Step 3 shows an unmet peer, an `invalid` entry or a `resolved` URL outside `registry.npmjs.org`.
- Step 4 fails.
- A gate failure that the capture does not explain.
- The terminal check shows a row that differs from the Ink 7 control.
- A release. This phase ends at `develop`. A release follows `docs/release/release-playbook.md` under its own authorization.
