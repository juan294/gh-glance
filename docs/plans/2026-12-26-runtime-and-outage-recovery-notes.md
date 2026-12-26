# Runtime and outage recovery implementation

[Approved plan](2026-12-26-runtime-and-outage-recovery.md). Juan authorized phases 1 through 4 in order with verification at each boundary, local integration into `develop` and removal of this task's worktree. No publication or release. The optional project overlay `.rpi/project/rpi-implement.md` was absent. No overrides applied.

The integration checkout is `/Users/juan/code/gh-glance`. The implementation owner is Codex in `/Users/juan/code/gh-glance-worktrees/runtime-recovery-1226` on `fix/runtime-recovery-1226`, initially `aabf034831342782481c37f715a6bd6898477bbb`. Each phase commit includes this handoff. Its parent and the SHA-256 of `git diff --binary HEAD -- . ':!docs/plans'` before staging identify the tested code and tests. Recheck the refs and local status before resuming.

Private evidence is in `/Users/juan/.local/state/gh-glance-1226.XmWwyR`. The owner retains it outside the worktree for inspection. `results` records commands and exits. Gate labels correspond to log filenames. Each phase has a candidate patch and a validated assignment record. One implementer and one independent reviewer per phase. Reviewers read the plan, diff and source, returned cited objections or approval, owned no files and ran no services. Local tests use isolated fixtures and close their processes. There is no database stack or deployment. Local behavior and timing do not establish live GitHub speed or availability.

## Deviations

### Phase 1

The existing cell estimator counted ✅ as one cell. Ink counted two and clipped the consent text. The consent path uses conservative grapheme widths for the bounded JSON. The shared field sanitizer and other displays are unchanged. The new connected browser check also exercises the existing foreground collector fixture in `test/pty/collector.test.mjs:151-174`. Early focused runs used Node 24.22.3. The implementation gates use Node 24.24.0 and npm 11.21.3, matching the planning baseline.

## Phase 1. Complete consent and recoverable opens

- [x] R5. The 80-column terminal omitted the final marker (`r5red.log`). Preserve the sanitized JSON and use one layout for paint, paging and send eligibility (`index.mjs:20784-20846`). Validate exact lines, wire state and resize behavior (`test/ci-observations.test.mjs:177-200`, `test/pty/ci-observations.test.mjs:110-170`).
- [x] R4. The injected opener failure exited with status 1 (`r4red.log`). Reuse the open registry, abort the pending child on exit and keep job state for a retry (`index.mjs:22288-22309`, `test/pty/ci-details.test.mjs:87-143`).
- [x] Independent review by `review_ci`. R5-1 and R4-1 reproduced with wide emoji and a delayed opener across scrolling (`p1reviewred.log`). The repaired handler checks the active job and binding instead of object equality after pagination. R4-2 reproduced a hidden quota hold (`p1holdred.log`). Both surfaces now share the hold and refresh on actual closure (`index.mjs:21801-21808`, `index.mjs:24604-24608`). The first repair still waited for a repaint (`p1reviewgreen.log`). The final seven focused PTYs passed without a key to release the hold (`p1lastcheck.log`). Reviewer approved the corrected diff.
- [x] Simplification. Reuse the existing key registry and panel for all readers. Keep the consent-specific splitter because ordinary wrapping changes text. Use the existing completion promise for a single repaint. No interval or new dependency. In a disposable copy `p1char.py` dropped the final E from ENDPROBE. `node --test --test-name-pattern='CI consent retains every' test/ci-observations.test.mjs` failed with `Expected values to be strictly equal`. The restored test passed. Trimming spaces failed the same check (`p1space.mutant`).

- [x] Tested on Darwin arm64, `aabf034831342782481c37f715a6bd6898477bbb+60f847ed7bcbbb1e30ffa07b96701c7f197cf242ffee8b199986933cc56b8bc6`. Lint and syntax passed. Unit tests passed 1,325/1,325. The full terminal run passed 371, skipped the optional installed 0.15.2 comparison and failed four. The npm install used stale `cacheable` metadata. The other failures were an absent final tab switch, a menu timeout and exit 130 on setup. All four passed with a private npm cache in a targeted retry on unchanged code (`p1retry.cmd` and `p1retry.log`). No assertion changed. The cause of the last three remains unconfirmed. Assignment validation passed (`p1.json`).

Next, integrate the separate local update-menu change `f1ca382` in this worktree for the phase 2 checks. Juan authorized continuation. Keep the primary checkout unchanged until final integration.
