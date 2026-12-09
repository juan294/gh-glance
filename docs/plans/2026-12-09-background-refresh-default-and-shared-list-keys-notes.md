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
