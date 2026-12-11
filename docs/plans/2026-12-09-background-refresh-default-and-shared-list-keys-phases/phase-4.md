# Phase 4: `all` becomes the default mode

Baseline, decisions, stuck states and the consumer sweep are in the [main plan](../2026-12-09-background-refresh-default-and-shared-list-keys.md). Entry condition: phase 3 accepted, with the owner's visual check done. This phase changes one default value and makes every test and document agree with it. It adds no new mechanism.

## Changes

1. **Default.** `runtime.background` starts as `"all"` (`index.mjs:234`). The mode list and its order do not change (`index.mjs:12306`). The argument parser still returns `null` when the flag is absent (`test/args.test.mjs:292-300`), so "the user said nothing" stays distinct from "the user asked for `all`".
2. **Help text.** The option block (`index.mjs:12557-12567`) names `all` as the default and describes it first: every tab refreshes in the background, and in standalone mode Issues and Pull requests are fetched when a shared change check reports a difference. `on-demand` and `off` keep their descriptions. The cadence paragraph (`index.mjs:12596-12603`) states the default behavior first, then the two other modes, and keeps the sentence about the reserve unchanged.
3. **Classification sweep of existing tests.** Run the complete unit and PTY suites with the new default before any test edit, and record every failing case in the notes file. Each case goes into one of two classes:

```
@ classify(case) -> "keeps on-demand" | "follows the default"
pre: the case fails only because the default mode changed
do:
  1. lookup what the case asserts (a Cached label, a stop after one observation, a request count with no background work)
  2. write "--background on-demand" into the case's args when it tests on-demand behavior
  3. write new expected values when the case tests the default behavior itself
  4. validate that no assertion was removed or made weaker
fail: a case that fails for another reason is a defect in phases 1 to 3; stop and repair it there
risk: a count that rises because of hidden fills can hide a real regression; compare each new count with the policy table
```

   Known members of the first class, from the search in the main plan's consumer sweep: `test/pty/adaptive-polling.test.mjs:345-371` and `:373-379`, `test/pty/onboarding.test.mjs:302`, `test/pty/collector.test.mjs:155`. The cases that already name their mode need no edit: `test/poll-policy.test.mjs:410-422`, `test/unit.test.mjs:3757`, `test/collector.test.mjs:1239`, `test/collector-protocol.test.mjs:437`, `test/review-1031-freshness.test.mjs:344`, `test/pty/collector.test.mjs:240`, and the doctor cases at `test/doctor.test.mjs:878-902`. The smoke list keeps its entry and its count (`scripts/test-select.mjs:47-49`, `:111-114`), because the smoke case only gains an explicit flag.
4. **Connected modes.** A connected pane now asks its collector for background demand by default (`index.mjs:21558-21564`), and the collector serves it on its timed cadence (`index.mjs:10220-10227`). No collector code changes. The collector cases are part of the sweep, and the "sustained-hour" efficiency result must stay the same, because that workload states its demand itself (`scripts/measure-efficiency.mjs:642-720`).
5. **User manual.** `docs/user-manual.md:219-221` (saved views and `r`), `:432` (the option table row), `:888-894` (what refreshes by default), `:914` (the cadence table, which gains a row for hidden Issues and PRs under the default: on a change, no sooner than 120 s after the last fetch, and at least every 15 minutes), `:1076-1080` (the monitoring note, which now says that the default watches every tab). Add one short section that explains the shared change check in plain words: one small request for all panes of one account each period, what it costs, what a pane does when it fails (timed refresh), and how to turn it off (`--background on-demand` or `off`).
6. **CHANGELOG.** One entry under `## [Unreleased]` (`CHANGELOG.md:8`), checked against the last tag so it does not land in a published section: the new default; the shared change check and its cost ceiling from the main plan; the higher count of conditional REST requests for hidden Actions and Security; the instruction to restart every pane after the upgrade, because the ledger protocol moved to 9 and an older version then refuses the ledger; and how to keep the old behavior.
7. **Contributor note.** `CONTRIBUTING.md` gets one sentence where it describes PTY cases: a case that depends on a mode names the mode in its `args`.

## Tests (write first, see them fail)

- `test/args.test.mjs:329`: the help line reads `all or off or on-demand (default all)`. Add one case: with no flag the runtime mode is `all`; with `--background on-demand` it is `on-demand`.
- `test/doctor.test.mjs`: a report with no flag shows `background all` in the projected line and the keyed projection of phase 3.
- `test/pty/hidden-lists.test.mjs`:
  - HL-09 a pane started with no `--background` flag behaves as HL-01: a hidden Issues change arrives with no key press.
  - HL-10 a pane started with no flag fills hidden Issues, PRs and Security after start in the order and spacing of `openPollDeadlines` (`index.mjs:21863-21877`), and Security makes its conditional requests on its 300 s background interval (`index.mjs:162-167`) in a run long enough to see two sweeps.
  - HL-11 `--background on-demand` still gives the old behavior: the body of `test/pty/adaptive-polling.test.mjs:345-371` passes with the explicit flag, and no `lists.keys` request is made.
- The classification sweep list in the notes file, with each case's class and its new arguments or new expected values.

## Automated acceptance

The new and changed cases pass. Then the main-plan sequence: `npm run lint`, `node --check index.mjs`, `npm test` (Node 22 and 24), `node scripts/check-governor-compatibility.mjs`, `npm run test:efficiency`, `npm run test:pty`, and `npm run test:pty:smoke` with its expected count unchanged. Record the commit, the Node versions, the exit codes, and the PTY run time before and after the default change.

## Manual acceptance (owner, on real repositories)

The check uses the development build with the separate configuration root of the main plan ("Implementation and acceptance"), so the real ledger stays at protocol 8 and is not written. Stop the released panes for the hour of the check: two ledgers cannot see each other's spend, and the released panes would make the measured hour wrong.

1. Start the usual set of panes with no `--background` flag and leave them on Actions.
2. A new issue or a comment in one repository changes that pane's Issues count within about one minute, with no key press. A switch to Issues shows the new row with no wait.
3. `gh-glance --doctor` shows "shared list keys: ok" and a projected cost inside the ceiling of the main plan.
4. After one hour, the GraphQL use of the hour is at or below the main plan's ceiling for the number of repositories in view. Record the request rate beside the 0.21.0 baseline of 1,720 requests per hour (26 hours, 15 panes), so the rise is a known number.
5. No pane shows a hold or an error that it did not show with 0.21.0.

The move of the real ledger to protocol 9 is not part of this check. It happens when the released build is installed and every pane is restarted, and it is one-way (`docs/decisions/0003-file-backed-api-coordination.md:464-466`). The automated proof for that step is GV9-02 to GV9-06, GV9-PTY-01 and the compatibility script of phase 2.

## Completion

- [x] Default value and help text, with the args and doctor cases
- [x] Classification sweep recorded; every changed case in one of the two classes; no weaker assertion
- [x] HL-09 to HL-11 green
- [x] Manual, CHANGELOG and contributor note
- [x] Full sequence green on Node 24; `npm test` green on Node 22; smoke count unchanged
- [x] Independent review and simplify pass
- [x] Real-repository check executed on the owner’s behalf. The separate configuration root and the measured request rate are recorded in the implementation notes.
- [x] Stop. The release is a separate decision under `docs/release/release-playbook.md`
