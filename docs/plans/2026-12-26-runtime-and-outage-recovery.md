# Faster recovery and less repeated work in gh-glance

**Decision for approval, 26 December 2026.** Fix the two ways a user can lose control of CI evidence first. Make a paused first login recoverable without relaxing GitHub limits. Bound local lock waits. Keep only the performance changes that remove measured work and preserve the same results.

| Order | What a user can verify | Acceptance boundary |
| --- | --- | --- |
| [1. CI review and browser failure](2026-12-26-runtime-and-outage-recovery-phases/phase-1.md) | Every part of the submitted state can be reviewed. A failed open leaves the job on screen. | R5 and R4, through the real keyboard and terminal |
| [2. Recovery after a lost connection](2026-12-26-runtime-and-outage-recovery-phases/phase-2.md) | The user can distinguish a wait, a pause requiring `r` and a collector that declined the repository. | R2, R3 and C4, including cold restart and a later successful read |
| [3. Bounded local writes](2026-12-26-runtime-and-outage-recovery-phases/phase-3.md) | A bad lock cannot cause an endless retry. A one-tab edit preserves concurrent entries. | S2 required. Keep S1 optimization only on a measured win. |
| [4. Shared reads and recovery](2026-12-26-runtime-and-outage-recovery-phases/phase-4.md) | A failed snapshot read releases work that never started. Eligible readers can skip repeated row loads. | C1a cleanup required. Keep C1b only if it saves work across a full cycle. |

Run and accept the phases in order. All touch `index.mjs`, so there is one local integration owner and no parallel implementation. Phase 1 can start as soon as Juan approves it. A missed performance target cannot block delivery of an independently verified correctness fix.

## Constraints from the audit

The [audit](../research/2026-12-26-runtime-and-outage-audit.md) measured the terminal app, a private file store and opt-in collectors. No database server or site backend is part of this checkout. Source anchors below and in the phase files refer to `d787155`. Audit line references inside the report describe `1a6970c`. The newer update feature shares startup, focus and key handling (`index.mjs:22319-22327`, `index.mjs:22387`). Keep it working and isolate update traffic in unrelated fixtures (`test/pty/run.sh:111-116`).

**One invariant across the phases.** A local action can change what the pane shows or request another check. Only validated evidence for the current host, access, resource and operation can advance success, confirm a result or authorize a send. Preserve recorded source time, selected row, existing uncertainty and all future deadlines until the matching event resolves them. Losing the network must never turn an old observation into a fresh one.

| Evidence | Decision and preservation check |
| --- | --- |
| P1, P2 (`docs/research/2026-12-26-runtime-and-outage-audit.md:55-93`) | Keep immediate matching-cache display, fair leases and already-due manual starts. A saved first row was 10.46× faster in the sample. Moving the first legal slot changed fresh arrival by 6.22×. Neither is a new available speedup. Test cached, empty and cold screens separately. |
| P3, P4 (`docs/research/2026-12-26-runtime-and-outage-audit.md:94-125`) | Keep one producer per eligible query and the existing heartbeat and inspection schedule. Change population while testing. Same query, distinct queries and credentials are separate cases. A quiet pane count is a sample. No new daemon, forced collector, polling reduction or fixed pane assumption. |
| R1 and other operations (`docs/research/2026-12-26-runtime-and-outage-audit.md:163-174`, `docs/research/2026-12-26-runtime-and-outage-audit.md:233-249`) | Preserve local navigation, Help, Events, selection, preferences and explicit external actions. Use matched cached rows where already permitted. A new fetch, new identity proof, GitHub page or remote model response needs the relevant service. Never queue a send, browser launch or mutation for later replay. |
| C2, C3 (`docs/research/2026-12-26-runtime-and-outage-audit.md:265-277`) | Preserve in-process disconnect retention, separate local restart and SSH checkpoint behavior. Capture actual page demand after idle before attributing a page loss. Keep webhook invalidation, App renewal and provider checks. No change based on an unconfirmed idle or live-provider failure. |

Keep `gh`, the existing CLI, storage versions, protocol, permissions, quotas, cutoff times and refresh meanings. No new runtime dependency, process, schema, per-pane cache, release or CI change. If GitHub later changes a bootstrap limit, update the claim calculation shared by settlement and admission in phase 2. Presentation reads its result. It must not recreate rate-limit policy.

## Consumer sweep

Run these searches from the repository root at the base and again after each applicable phase. Follow the returned callbacks through to the screen, file and next read. The phase files map the production calls, writers, error paths and focused checks. The remaining direct references below exercise the unchanged interfaces.

```sh
rg -n -w 'ciSemanticPanel|ciEvidenceLines|prepareCiSpans|buildCiQuestions|createOpenRequestRegistry|openInBrowser|GH_GLANCE_FIXTURE_OPEN_FAILURE_FILE' index.mjs test scripts
rg -n -w 'retryPausedTransport|retryThrottledTransport|claimIdentityBootstrap|finishIdentityBootstrap|createIdentityCoordinator|publishControlStatus|governorControlRetryAt|collectorDisplayDecision|createCollectorProtocolClient|createLocalCollectorClient|createSshCollectorClient|identity-unavailable|identity-backoff|throttle-paused|target-not-allowed|unknown-subscription' index.mjs test scripts
rg -n -w 'withPersistenceLock|mergeDashboardCacheSnapshots|saveDashboardCache|loadDashboardCache|serializeDashboardCache' index.mjs test scripts
rg -n -w 'createCollectorAcquisitionRuntime|createAcquisitionEngine|deliverCollectorSnapshot|collectorDeliveryKey|loadRecordSnapshot' index.mjs test scripts
rg -n -w 'ciDisplay|ciView|openRequests|panelCellWidth|wrapPanelText|wrapUnclippedText|JEV_ENDPOINT' index.mjs test scripts
rg -n -w 'NOTICE_LEVELS|RECOVERY_COPY|IDENTITY_COORDINATION_REASONS|recoveryCause|presentRecovery|noticeLevel|onReady|onError|onHold|updateStarting|updateFault|pauseCoordination|recordRuntimeRecovery|retryTransportAfterReset' index.mjs test scripts
rg -n -w 'updateListKeys|admitCollectorCanonicalOwnership|saveWidthPreferences|adoptPersistedSnapshot|recordRecoveryTransition|safeRecordRecoveryTransition|mergeDashboardCacheEntry|normalizeDashboardCache|normalizeDashboardCacheEntry|limitDashboardCache|samePersistedValue' index.mjs test scripts
rg -n -w 'lastDeliveryKey|lastDeliveredGeneration|readAcquisitionSnapshot|deliverQuerySnapshot|engine\.refresh|acquisitionEngine\.refresh|loadAcquisitionMetadata|resumeFreshSnapshot' index.mjs test scripts
```

| Phase | Other consumers retained as controls |
| --- | --- |
| 1 | Ordinary links, setup, selection, registry and abort behavior (`test/governor.test.mjs:1664-1668`, `test/runtime-remediation.test.mjs:385`, `test/pty/actions-setup.test.mjs:134`, `test/pty/selection.test.mjs:36`). Preserve the shared request builder used in `scripts/evaluate-jev.mjs:89-98`. No live evaluation. |
| 2 | Identity users outside the cold path (`test/identity-process.test.mjs:9`, `test/identity-transport.test.mjs:11`, `test/pty/fixtures/known-identity.mjs:6`, `test/governor-v8.test.mjs:10`, `test/governor.test.mjs:63`, `test/pty/governor.test.mjs:27`). Preserve other reasons and observers (`test/attention.test.mjs:7`, `test/ci-details.test.mjs:23`, `test/ci-owner-death.test.mjs:8`, `test/pty/ci-details.test.mjs:7`, `test/notifications.test.mjs:24`, `test/recovery.test.mjs:94`). Connected transport and simulation retain their own provider identity (`test/review-1031-collector.test.mjs:12`, `test/ssh-transport.test.mjs:16`, `scripts/measure-efficiency.mjs:38`). |
| 3 | All five lock users and all cache readers are covered in phase 3. Other lock families retain their existing owners and timeouts. No matching script calls. |
| 4 | Preserve acquisition defaults for workers, freshness, shared consumers and provider boundaries (`test/fixtures/acquisition-worker.mjs:47`, `test/freshness-monitor.test.mjs:8`, `test/review-1031-freshness.test.mjs:16`, `test/pty/hidden-lists-recovery.test.mjs:6`, `test/attention.test.mjs:7`, `test/review-1031-throttle.test.mjs:17`, `test/app-auth.test.mjs:11`, `test/ssh-transport.test.mjs:13`, `test/webhooks.test.mjs:12`). Keep both simulation readers (`scripts/measure-efficiency.mjs:744-773`, `scripts/sustained-recovery.mjs:223`). |

The last four searches check indirect readers in the same phase order. In phase 2 the existing callback, auth and notice controls also cover `test/app-auth.test.mjs:307`, `test/collector.test.mjs:356`, `test/governor-v9.test.mjs:57`, `test/onboarding.test.mjs:28`, `test/review-1031-freshness.test.mjs:105`, `test/webhooks.test.mjs:636` and `scripts/measure-efficiency.mjs:624`. The optional error handler does not alter their success or disconnect contract. Phase 3 keeps journal readers and width merging, and phase 4 keeps the default refresh calls at `scripts/measure-efficiency.mjs:1142` and `scripts/sustained-recovery.mjs:449`. For C1a, `rg -n 'claimNonce|retryPending\(|engine\.refresh\(|acquisitionEngine\.refresh\(' index.mjs test scripts` also covers claim ownership, retry and settlement.

## Stuck states and recovery

| Who is waiting | Visible state and exit to prove |
| --- | --- |
| CI reviewer | Text fits or the pane requests a resize and blocks Send. Page through to the last character, cancel or send the exact reviewed state once. Open failure keeps evidence and offers Enter again. Leaving cancels pending work. |
| Signed-out or offline user | A missing credential keeps the login instructions. An unavailable check shows its earliest retry. A persistent transport pause names the data-tab key. Reconnect alone resolves an automatic hold once eligible. A pause also needs an explicit retry. |
| Warm or cold reader | Keep only access-matched rows with their real age. Otherwise explain the wait with no rows. A successful current read ends the wait. Pressing refresh before the deadline cannot spend quota. |
| Collector client | A refusal identifies the repository policy. Use an allowed repository or reconnect to a corrected collector. A real outage follows transport recovery. Preserve the last permitted rows and wait for a valid snapshot. No local GitHub fallback. |
| Local writer | Busy or unwritable returns control to the caller. Keep the prior file and its persisted base. A later normal save can succeed once contention or the path problem ends. A required ownership write fails closed. |
| Collector follower | Unchanged data keeps its age. A failed snapshot read cannot clear a hold. Release a newly acquired unstarted claim. Once valid bytes are available, the next eligible producer can proceed. If the file stays damaged, keep the hold and use `--doctor` to identify the problem. |

## Execution and proof

1. Recheck `develop`, the phase base, outstanding edits and the cited readers. Use an isolated local implementation worktree or temporary branch. Read the applicable rules and phase in full. Record the base, candidate, machine, Node, workload and output with that phase. No credentials in evidence. Use unique disposable fixture roots, sockets and homes. Release only verified task resources under `.rpi/rules/resource-lifecycle.md`.
2. First reproduce the failure on the phase base. Use the paired preservation case and independent expectation in each phase. Record the command and failing assertion, apply the smallest fix and rerun. Where the original failure cannot test a preservation claim, show the check rejects a plausible wrong edit on a disposable copy. No mocked application logic or weakened assertions.
3. Review independently, repair, simplify and rerun affected checks. Run `npm run lint`, `node --check index.mjs` and `npm test` sequentially, then `npm run test:efficiency` for phases 2 to 4, then `npm run test:pty` for each phase. Retain all failures. Use the project's Node runner and PTY fixtures (`package.json:14-31`). No new framework. No manual gate is needed for these local behaviors. External availability and live latency remain unproved.
4. For performance claims compare the immediately preceding accepted tree and candidate on the same host, Node, fixture bytes, clock seed, deadlines and demand sequence. Alternate order. Record counts as counts and time in milliseconds. Use a same-tree control before timing. A noisy or unmatched comparison cannot justify keeping complexity. Report misses. Do not trade a slower first fresh row, missed generation, extra request or broader access for a smaller read count.
5. Preserve results and review decisions in the phase record. Integrate the verified increment locally on `develop` and stop for acceptance. On a regression isolate that increment, retain earlier fixes and rerun applicable checks. No format rollback, deleting user data, pushing, PR, tag or deployment is part of this plan.

## Handoff

Juan requested a plan. The base is `develop` at `d787155edb8898fb99e632adcf1e1a0a0e25f7b5` in `/Users/juan/code/gh-glance`. Identify the plan commit with `git log -1 --diff-filter=A --format=%H -- docs/plans/2026-12-26-runtime-and-outage-recovery.md`. The input report has Git blob `e16d65921b2c57fc24a950f79a7bd1ba3885b875`. The project overlay was absent at `.rpi/project/rpi-plan.md`. The next decision is approval to start phase 1.

**Planning checks on the base.** Node 24.24.0, npm 11.21.3. Lint and syntax passed. `npm test` passed 1,324 tests with zero failures or skips. This checks the unchanged runtime. The phase gates remain future work. Local reruns used fixture GitHub responses, isolated homes and disabled update checks in PTYs.

| Probe | Rechecked result before implementation |
| --- | --- |
| R1, R2, R3 | Matching cached Actions stayed selectable after a failed request. A changed fixture credential showed none. Empty proof output led to login advice then a budget message. The five-429 probe stayed paused with five calls before and after restart. |
| R4, R5 | Opener failure kept the ordinary row alive and exited the detail process with status 1. The real panel function omitted the long marker at 50, 80, 150 and 500 columns. All short controls retained it. |
| S1, S2 | The 32 × 170-row file was 1,313,552 bytes. Median save was 9.746 ms, p95 11.208 ms in 25 measured saves. Busy returned in 255 ms. A stale file took 1 ms. The stale directory hit the 1.5-second watchdog. |
| C1, C4 | Five pre-deadline wakes counted 5 and 50 payload reads with 1 and 10 subscribers. There was no additional source call or delivery. At 30 seconds both cases produced once more. A running collector rejected one repository as a generic disconnect in Events and served the allowed control. |

A separate C1a check during review restored a missing or truncated snapshot immediately after a failed due poll. In both runs the next poll reported `shared-wait` and the unstarted claim remained on disk after runtime close. A healthy control delivered generation 2 at the deadline and left no claim. The [fourth phase](2026-12-26-runtime-and-outage-recovery-phases/phase-4.md) gives the reproduction and expected cleanup.

The planning owner verified source and ran local checks. The login and persistence investigators each had one read-only slot for four minutes, no owned files, services, tests or external calls, and returned cited reader and preservation checks. The login investigator traced R2 and R3. The persistence investigator traced C1 and C4 and challenged failure visibility after file damage. Phase 4 records the tradeoff. The local fixture collector (PID 63823, private socket under `/tmp/ggr-pty-jrf2ou1p`) exited 0. Fixture processes ended and temporary homes were removed. No task service is retained. No live provider, remote SSH session, browser destination, real outage or field performance was tested.

## Independent review and disposition

After the complete draft, one adversarial reviewer had one read-only slot, the five plan files and local source. The assignment allowed three minutes for cited objections and excluded test runs, edits and external calls. All three assignments returned. The planning owner checked the objections and made these decisions.

| ID | Final disposition |
| --- | --- |
| C1a | Accepted the newly found claim leak after reproducing it. Use existing pre-start cancellation and its retry path, independently of any speed gain. |
| C1b | Accepted the query-remap and active-claim objections. Require positive evidence of the original delivery and reject the optimization if it saves no measurable full-cycle time. Keep metadata-only checks within the scope of ADR 0004. |
| R2, R3 | Accepted. Check the first failure and the immediate post-key state, including explicit denial through later backoff. |
| S1, C1 measurement | Accepted. Define noise before timing, count excluded polls separately, and distinguish worker election from a rendered PTY row. |
