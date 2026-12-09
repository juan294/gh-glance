# Background refresh and shared list keys implementation

The owner authorized all four phases of `2026-12-09-background-refresh-default-and-shared-list-keys.md`, local integration into `develop` after completion, and removal of the task worktree. The baseline is `6df712f9df9585a24e09f7f6568c6a1fff3ab7a8`. The branch is `feat/shared-list-keys` in `/Users/juan/code/gh-glance-worktrees/shared-list-keys`. The project has no `.rpi/project/rpi-implement.md` overlay. The stock workflow applies.

The task owns its worktree, the dependency symlink inside it and its isolated configuration directory under `/private/tmp/gh-glance-shared-list-keys.SMPrFg`. The test suites own and remove their temporary fixtures. The existing dashboards and the primary checkout's dependencies belong to the owner. Check for additional files and remove only verified task resources after integration. The per-phase logs are outside the worktree.

## Deviations

The phase 1 partial-response fixture also needs `test/pty/fixtures/graphql.mjs`, the entry point of the stateless fixture binary. It must return the responder's exit status after writing the HTTP envelope. Both fixture binaries now have a regression test for that behavior.

## Phase 1

One implementer owned the product, unit tests and fixture changes. The first run failed all eleven new test cases. The fixture-only run still failed three cases after the production helpers landed. All 115 tests across the five directly affected files subsequently passed on Node 24.23.0. The independent coordinator review checked LK-01 to LK-05, ST-01 to ST-03, and FX-01 to FX-04 against source and the captured test results. The fixed query has no pane caller in this phase. The recovery script's price table serves its own operations and receives no key query.

The simplify review checked shared liveness rules, parser validation, snapshot adoption, transaction ordering and work per key comparison. The fixture grammar keeps an independent definition of the wire document. The PTY test now uses its existing static app import for the variable builder as well. The production and test tree submitted to the complete local gate is `36d22375459c40912fc6b818e93714f461f87c4b`. This is a Git tree object on the baseline, before phase documentation. Gate logs are in `/private/tmp/gh-glance-shared-list-keys.SMPrFg/phase1`.

Independent review found that an ordinary observer named `r0` was rejected by the fixture. The new regression reproduced the failure. Dispatch now recognizes `r0:` only at the root selection after parsing the operation name and variable declarations. The 16 oracle tests passed and the independent reviewer approved the correction. The first candidate passed lint, syntax, both unit runs and efficiency. Its terminal run was interrupted after 593 seconds for the correction. The original process group exited. The final phase 1 gate uses tree `dd0204582a183d6596db212f4b36622188d711cf`, with logs in `/private/tmp/gh-glance-shared-list-keys.SMPrFg/phase1-r2`.

For the live acceptance checks the owner selected a naturally occurring issue change and authorized pausing and resuming the installed dashboards during the measurement hour. Capture the original process identities at the time of the check and verify resumption afterward.

The owner subsequently authorized selecting another offered option for speed and effectiveness. Use a natural event when available. Otherwise open one labeled test issue in `juan294/gh-glance` for the first check, and close it for the second check. This gives both observations an exact event timestamp.

The second candidate's twelve-pane external-spend test timed out. Its Actions request succeeded at +15.6 s, leaving 2,001 core units against a reserve of 2,000. The post-reset GraphQL observer started at +26.8 s, after the fixture's only replacement epoch ended at +25 s. The fixture now keeps that epoch open to +60 s and its pane watchdog to +65 s so the observer and subsequent 11 s debit check can finish. The initial reset, injected external debit, required observer publications and reserve assertions are unchanged. The retained failure is `phase1-r2/governor-reset.tap` in the evidence directory.

Phase 1 accepted on source/test tree `bbc33ce6159884add1a2ea041fb3d4ecb6fe35d0`. Lint and syntax exited 0. Unit tests passed 1,159/1,159 on Node 22.22.2 and Node 24.23.0. All nine efficiency checks passed on Node 24.23.0. The final change touched only the terminal test fixture timing, so the unit, syntax and efficiency inputs retained their results. Lint and the full terminal suite ran again and exited 0. The suite passed 280 tests in 2,851 seconds and skipped its optional installed-0.15.2 reproduction. The focused case passed separately. The independent reviewer confirmed that every quota assertion was preserved. The final logs are in `phase1-r3`. Phase 2 enters with the opening behavior unchanged and the protocol at 8.

## Phase 2

The phase starts from `51b1abe0e6a7eaec05a5826dc042517c0c97d014`. The implementer owns product, fixture and measurement changes. The coordinator owns decision records, acceptance and integration. Tests and development builds use separate configuration roots.

Two findings from independent review required changes. P2-01 reproduced a started receipt after an observed three-point read exceeded a two-point reservation. The operation must settle as failed, record the meter and share the pause through the reset. A partial reply within its reservation still settles at the measured cost. P2-02 reproduced acceptance of a group-readable key file. The reader now checks the file's permissions and ownership before trusting it. A new claim can replace an unsafe file with a private document.

The first K5 simulation gave the replacement quota window an 80-minute duration after the reset at minute 40. The real governor correctly deferred work for that fixture, which did not model an hourly window. Changing the fixture to one hour restored reads after reset. The original run is preserved in `phase2-sim-run.log`. The 30-second minimum remains.

Independent review also required K4 and K10 to count each oracle row request and verify the corresponding published and adopted timestamp. K8 now requires all four repositories on each read and verifies the state of all four. K5 records scheduled reservations as well as dispatch starts, including reservations canceled without transport. The final focused case recorded 62 scheduled reservations, 90 starts and zero grants below reserve. The lock-error regression now requires an explicit `unwritable` result and preservation of the document. Red and green evidence is in `phase2-final-repair-red.log` and `phase2-final-repair-green.log`. The independent reviewer closed each finding. The reuse, quality and efficiency review identified no further required changes.

The full phase 2 verification uses Git tree `ce23f9f7079fe1aad97f8277e2f03c5b122e4a23`. Its logs are under `phase2` in the evidence directory. The dedicated measurement uses Node 24.19.0, the runtime recorded by the historical startup baseline. The other Node 24 checks use 24.23.0.

Both historical readers refused the newer format without writing to it. On Node 22.22.2 and 24.23.0, all 1,173 unit tests passed. Lint, syntax, compatibility and all 19 efficiency tests passed on Node 24.23.0. The independent measurement on Node 24.19.0 passed both its historical startup comparison and all ten new scenarios. The phase directory contains the complete `efficiency.json` and `efficiency.md`. A quiet 13-repository hour used 120 key requests and 26 initial row fetches. In the simulated reader-death case a replacement read brought the hour to 121 attempts.

The complete terminal suite passed 281 tests in 2,873 seconds and skipped its optional installed-0.15.2 reproduction. Every phase 2 command exited 0. The report and the three ADR addenda were delivered for owner inspection. Phase 2 is accepted with a 30-second minimum. Phase 3 can connect standalone panes to this reader under explicit `--background all`.
