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

## Phase 3

The phase starts from `3147d24f377805bb1fa8979f8beb962970503b04`. One implementation owner handles product code and tests. The independent reviewer checks plan coverage, scheduling, capacity, teardown and diagnostics. The coordinator handles live checks and the complete local gate. The default remains on-demand in this phase.

A preliminary 161-second run used three separate development terminals on two real repositories, with two terminals on the same repository. All three showed their opening Issues count. The pair shared one initial row request. Doctor reported healthy shared keys. The harness counted 36 requests, including 12 measured GraphQL points, with no gaps in the HTTP trace. The terminals exited cleanly. The installed dashboards kept running. This run established the starting conditions and did not exercise an issue mutation.

Independent review found that a failed hidden tab could recover before its final test screenshot. The refusal cases now inspect a rendered frame while the hold is active and recognize both counted and unfilled tab labels. Additional findings cover a hidden request at the hard limit of 128 and an advisory document containing an out-of-range timestamp. The implementation owner is adding regressions and checking cancellation of a key request during an access change.

The real three-pane check used two panes for `juan294/gh-glance` and one for `juan294/retrofit`. Both repositories had zero open issues after their opening fetch. After the minimum interval passed, the coordinator opened temporary acceptance issue 198. Both gh-glance tab bars showed one issue 13.3 seconds after the create command returned. Neither pane received input before that observation. Both showed the new row in their first captured frame after switching to Issues (66 ms and 57 ms). The retrofit pane stayed on Actions and showed zero. Doctor reported healthy shared keys and 12 of 128 slots. Captures are under `live-tools/r685cceaf` in the private evidence directory. The observed product SHA-256 is `096b8038b424c117db24bc38207bbcdf767aa82b68c44622c67f046e8e6408d0`. Issue 198 remains open for the default-mode check. All three task terminals exited.

The comparison pane made another Issues and PR fetch with unchanged content after about three minutes. The request trace shows two different future GraphQL reset instants alternating across observer replies. Both budgets had more than 4,700 of 5,000 points remaining. The coordinator referred the unnecessary reads for investigation. The event did not show a read crossing the reserve.

The key-driven pane now keeps the deadline of an unchanged hidden list when the GraphQL observer changes between healthy quota windows. The previous code reset every list deadline. On that code, the alternating-window terminal fixture reproduced a row fetch after 112.818 seconds, before the 120-second minimum. The repair preserves recovery work that is actually due and keeps selected tabs on their existing policy. A second 280-second live run on product SHA-256 `dd4e61393ae7c079cddb06bb9a2383e17de12daf332d47ecddad6cd6f1102c4f` observed both future reset instants again. The three panes made nine shared key requests, two initial Issues requests, two initial PR requests, and zero subsequent row requests. All 18 GraphQL calls had a measured cost and all 84 HTTP requests were accounted for. The raw record is `live-tools/r9d579309`. Both repositories retained their displayed counts, and all test terminals exited.

The first full gate used tree `db6eb278071c7448608bf085155b249244c646a2`. Lint, syntax, all 1,182 unit cases on both Node 22.22.2 and 24.23.0, and all 19 efficiency cases passed. Four existing governor PTY cases failed with explicit background-all panes. Two included the shared key read in their count of tab fetches. The orphan case expected an unchanged hidden Issues list to fetch on the old 120-second cadence. The crash case could identify the independent keys transport as the owner of the Actions claim. The combined run was interrupted after the governor file, at 1,583 seconds, and all processes in its original group exited. The retained failures are in `phase3/pty.log`.

The revised tests classify actual Issues, PR, Actions and Security requests by operation or endpoint. All data requests, including keys, remain covered by reserve assertions. The startup and switch cases bound the additional key read. The orphan case changes a real fixture issue after the opening snapshot and requires the changed row after the minimum interval. The crash case follows the Actions transport through its claim. The independent reviewer also required the mixed Security pane to issue only recognized Security requests. These changes do not alter production code.

All five adjusted governor cases passed together in 280 seconds. The orphan case passed in 145 seconds and crash recovery in 117 seconds. The final gate uses tree `86522231335381e9c11ee57c2ccfb01a4eecc55d`. Its complete results are recorded in `phase3-r2`, with the focused check in `phase3-governor-r2.log`.

Phase 3 passed lint, syntax, both 1,182-case unit suites and all 19 efficiency cases. The full terminal run passed 290 cases, with one optional historical reproduction skipped, in 3,651 seconds. The four healthy-list cases took 488 seconds. The five recovery and cancellation cases took 374 seconds. The two files stay below the per-file timeout. The owner was sent the real before-switch and after-switch frames. Phase 4 can change the default.

## Phase 4

The phase starts from `9e99e30`. A private executable assertion failed first on the previous default. With the new default and help text, the same assertion passed for implicit all, explicit on-demand, and the help output. The code under classification is Git blob `b44699f94e68c67e772e7d3c9aa5470cc5c94159` for `index.mjs`. All tracked tests exactly matched the phase 3 commit when the complete unit and PTY classification sweep started. Logs are in `phase4-classify`. The user manual, contributing note and Unreleased changelog entry were updated. The published `v0.21.0` tag already contains its own release section below Unreleased.

The coordinator captured all 14 original dashboard frames, then checked process identities against the earlier inventory. Thirteen repositories and one setup pane were present. The private watchdog recorded the identities before suspension. The separate configuration root for the candidate hour is in `live-tools/r3dbf8c12`. All candidate dashboards started without a background option, using the existing working directories. Product SHA-256 `d015b2b7c8c2e9278d4e0b2229dc2bca17777f594edc918e284b578daa1f8de9` identifies this run.

The issue-check pane showed one open issue after its opening snapshot and remained on Actions. Once the hidden list was eligible, the coordinator closed issue 198. Its tab count dropped to zero within 14 seconds of the close command returning. After switching tabs, the first captured frame at 56 ms showed “No open issues”. The coordinator returned the pane to Actions. Doctor reported healthy shared keys, 52 of 128 slots, and a projected 256 to 360 reserved GraphQL points per hour for its displayed scope and mode. The controlled issue is closed. Phase 3 used the opening change and phase 4 used the closing change.

### Live fleet hour

The measured window ran from 15:41 to 16:41 Madrid time on 2026-12-09 (3,600.096 seconds). The 14 panes covered 13 repositories and one setup screen. The development dashboards made 2,822 HTTP requests. The historical 0.21.0 baseline was 1,720 requests per hour over 26 hours with 15 panes. The difference is 1,102 requests per hour (64.1%); the two samples have different pane counts and observation durations.

| GraphQL operation | Requests | Measured points |
| --- | ---: | ---: |
| Shared list keys | 112 | 112 |
| Issues rows | 53 | 53 |
| Pull request rows | 55 | 55 |
| Quota observer | 60 | 60 |
| Total | 280 | 280 |

Shared keys and rows used 220 points. The plan’s corresponding ceilings for 13 repositories are 224 in a quiet hour and 900 with continuous changes. The observer accounts for the remaining 60 points. The lowest balance reported by a list response was 4,048 points against a 1,000-point reserve. There were 2,542 REST requests. Every in-window request had a status and every GraphQL request had a measured cost. One pane request fell outside the window. No capture showed a new pause or tab error against the baseline. The setup pane stayed in setup. The private evidence includes the request trace, parsed aggregate, screen samples and fingerprints.

The watchdog resumed the same 14 process identities that it paused. Both controllers exited cleanly. The installed coordination files matched their original fingerprints before resumption, including the protocol 8 ledger. All 14 original terminal panes were available for capture after resumption.

### Classification of unchanged tests

The sweep used Node 24.23.0. The complete unit suite took 190 seconds and the complete terminal suite took 3,737 seconds. Both commands exited 1. Two unit tests and eight terminal tests failed. No tracked tests changed before the sweep finished. The terminal suite passed its other 282 cases and skipped its optional historical reproduction. Each failing assertion was assigned as follows.

| Case | Classification | Change |
| --- | --- | --- |
| Help describes refresh as a shared-governor floor | Follows the default | Expect all as the default. Keep the floor and shared-grant checks. |
| Projected hourly demand is a policy-derived range | Follows the default | Use the standalone-all range for the no-flag case and retain explicit on-demand comparisons. |
| On-demand tabs stop after opening and refresh again with r | Keeps on-demand | Pass `--background on-demand`. Keep the request counts and verify zero shared key reads. |
| Cached secondary age advances while no new observation is requested | Keeps on-demand | Pass `--background on-demand`. Keep the existing smoke case and its age assertions. |
| COL on-demand, real collector refreshes secondary data exactly on request | Keeps on-demand | Pass `--background on-demand` to the client. Keep its exact refresh count and cached/shared display assertions. |
| TF-18 connected terminal focus-in sends no collector refresh | Keeps on-demand | Pass `--background on-demand`. Preserve the cached view, one Issues read and zero client GitHub calls. |
| P1-F09 future source clock renders Cached without a fabricated footer age | Keeps on-demand | Pass `--background on-demand` in the shared arguments for warm and restarted panes. Keep the source-clock checks. |
| TF-10/11/12 focus-in checks a stale selected tab once and only when stale | Keeps on-demand | Pass `--background on-demand`. Retain the one-shot secondary observation and focus timing assertions. |
| TF-13/16 quiet Actions focus-in is a free conditional check | Keeps on-demand | Pass `--background on-demand`. Keep the four Actions checks and the absence of hidden-page requests. |
| Twelve held panes share one block probe | Keeps on-demand | Pass `--background on-demand`. The held Actions panes still must make zero data requests and show the shared reset. |

The reviewed product uses Git blob `bd082376706765a9aa670ed8f06cbe80647552ca`. Its difference from the live hour is help text that identifies the four data tabs and distinguishes timed polling from change-triggered checks. The no-flag connected test verifies the collector’s background demand, and the explicit-off test verifies its absence. The old runtime failed all three new no-flag witnesses. On Node 24 the final focused checks passed 216 unit and 11 terminal cases. The new Security test observed the three opening slots and then three conditional 304 responses on the five-minute cadence with zero core units. Review and simplification findings are closed. The complete final gate uses tree `6ce37d48f25c06483275349b42b7e6dbc03f7609` before handoff documentation. Checks and versions are retained in `phase4-final/results.json`.

The first final terminal run had one failure in 4,159 seconds. TF-01/02/03 passed during classification, but an independent scheduled `lists.keys` read landed inside its 400 ms focus-report comparison on the final run. The trace showed the Actions selection and visible view stayed intact. The test’s strict global zero-call assertion needs explicit on-demand mode. TF-17 uses the same global assertion while Notifications is open, so it now selects that mode as well. Neither assertion was weakened. TF-14 and TF-15 count only Issues requests and needed no change. The independent reviewer approved both repairs. The initial final gate also passed all seven smoke cases.

Only those two terminal test arguments changed after tree `6ce37d48f25c06483275349b42b7e6dbc03f7609`. On corrected tree `f9b292f2a72def10737b51bcaba106694e5632bb`, the coordinator reran the focus cases, lint, the entire terminal suite and smoke. The product, unit selection, compatibility script and efficiency inputs retained their results from the initial final gate.

Phase 4 passed all required checks. Node 22.22.2 and Node 24.23.0 each passed 1,184 unit tests. Compatibility, lint, syntax and all 19 efficiency cases passed. The final complete terminal suite passed 292 cases in 4,214 seconds. It skipped one optional installed-0.15.2 reproduction. All seven smoke cases passed in 45 seconds. The final suite took 563 seconds longer than the phase 3 run of 3,651 seconds. The added coverage includes a real five-minute Security revalidation and the no-flag hidden Issues refresh. The optional historical skip is the same one recorded in previous phases.

The deliverable is local integration into `develop`. During verification, the remote-tracking branch acquired the independent CI pin `9313991`. The implementation is based on the owner’s local integration branch. The installed dashboards have resumed and the controlled test issue is closed. Retain the private evidence directory for this acceptance record. It contains request summaries, terminal frames and the original untracked plan files. The task worktree, its dependency symlink, and its temporary branch can be removed after verifying the local fast-forward.

### Shared row age across panes

For a keyed hidden list, the scheduler requests rows observed at or after the later of the change signal and the 15-minute age boundary. A publication exactly 15 minutes old is due for refresh. A pane that receives a fresh shared snapshot schedules its next quiet check from the snapshot’s observation time. Independent validation of `55a6fa5` showed that the acquisition store still applied the shorter timed deadline to these requests. The repair lets the explicit age requirement govern reuse. A regression with two staggered panes on one list requires four fetches in the hour after the initial fill.
