# Start eligible standalone refreshes on the current turn

**Proposed for approval, 15 December 2026.** A user pressing `r` should see a changed row as soon as the governor and transport permit it. The standalone dashboard should attempt a due reservation once in the turn that discovers it, even when the clock advanced during registration or a pending read. Acceptance requires a faster time to the changed row under both fixture delays with no early start, duplicate work or extra charge.

[Runtime research](../research/2026-12-15-runtime-speed.md) found that all 12 recorded manual reservations could start at the decision. In one trace, the deadline was 7 ms after entry, the comparison ran at 8 ms and the reservation started at 1,012 ms. The 1,082 ms and 1,593 ms key-to-row medians were measured. The 12.1× and 2.7× ratios came from subtracting timer waits. No changed build was timed (`docs/research/2026-12-15-runtime-speed.md:36-70`).

## Phase 1

**One change and one acceptance decision.** Correct the clock at both standalone admission checks in `index.mjs:22932-22971` and `index.mjs:23264-23319`. Add one self-contained regression file, `test/pty/standalone-refresh-timing.test.mjs`. Record commands, measurements and review dispositions in `docs/plans/2026-12-15-standalone-refresh-timing-notes.md` during implementation. After approval, one owner works sequentially in an isolated local worktree based on the verified `develop` tip. The readers share one file and one pending queue.

The governor samples its clock under lock and can set the earliest permitted time to that sample (`index.mjs:6120-6135`, `index.mjs:3581-3589`). Use the existing effective clock at the last point where the dashboard decides whether to wait, following `index.mjs:16995-16998`. One extra clock read per scheduled decision avoids a needless wake. Checking only the first request leaves a second delay when a pending item becomes eligible during a read.

Keep the one-second guard for overdue work, the earlier timer rule, cold-start wake, lease phases, quotas, priority, polling intervals, cache and background defaults. Leave the collector, transport, rendering, storage formats, dependencies and release process alone. A deadline can still pass between the comparison and timer setup. Changing that general rule would affect unrelated retries (`index.mjs:16766-16776`, `index.mjs:16851-16881`, `index.mjs:22404-22410`). The separate speed of showing prefetched rows is outside this change (`docs/research/2026-12-15-runtime-speed.md:72-92`).

### Execution order

1. Recheck the approved revision and run the compatibility, scale and baseline checks below before editing the runtime. Pin an untouched baseline entry for the later paired experiment. Write the regression tests first and reproduce each failure independently on unchanged code. Preserve the observed events, including the case that must wait.
2. Make the two local changes below. The notation describes the order at each reader. It adds no new exported helper, timer, queue or persisted field.
3. Rerun the same checks, review independently, repair, simplify and run the complete verification sequence. Record the final source identity and repeat any check whose inputs changed.

```text
@ decideStandaloneStart(key, item, currentScope, nowMs, reader) -> wait, cleanup or one attempt
ctx: nowMs is the original request time or the beginning of this data wake
pre: keep the current scope, ownership, subscription, backoff and in-flight checks
do:
  1. requestTab: register with the original requestedAt and expiresAt. Resolve any
     coalescing or replacement and save the final pending item before the check.
     resumePending: validate each item and call readIntentDecision. Handle failure
     or an already-started item as today. Keep the final decision.value and lane evidence.
  2. br: if the final decision is not scheduled, defer and finish this item for now.
  3. Read startAt = governorEffectiveTime(currentScope, nowMs) for this item now.
     br: if decision.notBefore > startAt, defer and finish this item for now.
     fx: a real deferral keeps the item, marks wasDeferred, updates the visible
         wait and retains its probe, retry deadline and existing wake behavior.
  4. Call startReservation(currentScope, decision.reservationId, startAt) once.
     fail: take the current terminal cleanup or bounded retry path and stop this attempt.
     br: if the governor still reports a wait, retain the item, mark it deferred,
         publish the wait and rearm at the returned deadline or existing fallback.
  5. Only on started, clear waiting and pass startAt in the existing time argument
     to startPendingAcquisitionTransport. Keep the original receipt, force, signal,
     attachment and status rules. Settle this intent once.
risk: the lock can advance time again or reject a grant. Only its result authorizes a start.
```

The scope clock defaults to wall time and respects the caller's time floor (`index.mjs:4164-4168`, `index.mjs:4810-4819`, `index.mjs:22586`). Never advance it to the deadline. Keep the original wake time for other items and poll planning. Pass the same attempt time on success so manual follow-up decisions and freshness calculations do not inherit an older request timestamp. The ledger's `startedAt` remains the actual locked start (`index.mjs:6933-6949`). If later traces show a material delay after the comparison, investigate timer setup in `armWake` (`index.mjs:22404-22410`) separately.

### Regression and preservation checks

Use the real CLI, quota file and fixture `gh`. For T1 through T3, launch an isolated Issues pane with `--refresh 300 --background off`. Wait for the first row and an open lane. Atomically replace the issue number, title and update time before pressing `r`. Trace the intent and reservation ID through the receipt. Fixture events have no reservation ID. Pair their starts and ends by `sequence`, then match the pane, operation, trigger window and unique title. Use `test/pty/capture.mjs:480-501`, `test/pty/capture.mjs:520-570`, `test/pty/fixtures/hidden-list-panes.mjs:13-29` and `test/pty/fixtures/gh-state.mjs:499-542`.

For these tests only, use `GH_GLANCE_CAPTURE_ENTRY` with a disposable copy of the exact entry, adjacent manifest and a link to the same dependencies (`test/pty/run.sh:83-93`, `test/pty/run.sh:136-142`, `test/lint-scope.test.mjs:23-29`). Add observations at unique, checked source anchors and control only the specified clock inputs. Fail setup if any anchor is missing or ambiguous. Leave comparisons, grant contents, wake logic and transport intact. Buffer observations until exit and remove only the test's own files. Keep production free of test switches.

| Case | Independent setup and first observable result | End result |
|---|---|---|
| T1, new request | Let one clock tick elapse after request capture and before real registration. Require the original time to be below the returned deadline and the observed decision time to have reached it. The first action must be a start attempt in `requestTab`, before any wait for that ID. | One started receipt, one new page read and the changed title. No false deferred status. |
| T2, pending item | Under the disposable ledger lock, place the GraphQL lane in the future before the keypress, following `test/pty/ci-admission.mjs:31-43`. Require a real scheduled wait. On the first real wake that reaches the saved deadline, supply only its opening time as deadline minus 1 ms (`index.mjs:23325`). Let the scope read real time. Require the first eligible `resumePending` read to attempt start in that iteration. | Earlier reads must wait. The same ID starts once at or after the deadline, retains true deferral history and produces one changed row. No second press. |
| T3, boundary | Repeat the two checks with the decision clock fixed once at the saved deadline and once 1 ms before it. Keep the entry sample earlier. Use a known integer slot for equality and compare unrounded values in traces. Let the locked start use the real clock. | Equality attempts start. A future slot must not even call start. Wait for the real deadline and require one successful retry. Pair with the probe and stale controls below. |
| T4, overlapping keys | On warm Actions with `--refresh 5 --background off`, delay the runs response. After an automatic conditional start, send `r` then `R` before it finishes. Send another `r` during the manual response. Verify all key events fall inside their intended intervals. | One forced follow-up without `If-None-Match`, no overlapping or trailing batch. Check commit time, per-tab cadence and the next automatic check at or after the replacement deadline (`test/pty/conditional-polling.test.mjs:38-45`, `test/pty/conditional-polling.test.mjs:160-192`, `index.mjs:22364-22372`). |

Use a trace of the clock input, deadline, branch and attempt argument as the first assertion. A short elapsed time alone can pass on an unrelated wake. Verify the successful handoff receives the same sample, the ledger never starts early, and no title change comes from an old row. T1 and T2 must fail separately on the base because the respective reader waits again. Keep the future control passing. On disposable copies restore each stale comparison separately, then remove the future check. Save the command and expected assertion failure for each, restore the candidate and rerun. Missing activity, setup errors and timeouts cannot count as proof.

## Consumer sweep

Local Graphify identified the two readers. Source searches on the planning base followed the calls and writes.

```sh
rg -n 'requestTab|resumePending|fetchTabRef|focusRevalidateRef|startPendingAcquisitionTransport|wasDeferred|replaceActivePoll|admittedAt|dataWake|pending\.(set|clear|delete)|queuedManual\.' index.mjs test scripts
rg -n 'notBefore > nowMs|registerIntent\(|readIntentDecision\(|startReservation\(|admitGovernorOperation\(' index.mjs scripts
rg -l 'GH_GLANCE_CAPTURE_ENTRY|^(export )?(async )?function capture|function commandDelay|function holdCiAdmission|function discoverTests' test/pty scripts
```

| Reader or writer on the base | Phase 1 coverage or reason for exclusion |
|---|---|
| Standalone `fetchTabRef` forwards to `requestTab` after replacing the poll, updating the lease and cancelling displaced work (`index.mjs:23203-23231`). Inputs are pagination, CI retry, `r` or `R`, Attention lists and tab selection (`index.mjs:20859-20870`, `index.mjs:21120-21122`, `index.mjs:21162-21176`, `index.mjs:23008-23020`, `index.mjs:23622-23624`). | T1 and T2. Check conditional versus forced reads, width mode, one demanded page, list order and the switch into a healthy resource (`test/pty/adaptive-polling.test.mjs:208-238`, `test/pty/adaptive-polling.test.mjs:277`, `test/pty/conditional-polling.test.mjs:160`, `test/pty/ci-details.test.mjs:81`, `test/pty/attention.test.mjs:57`, `test/pty/governor.test.mjs:962`). |
| Other `requestTab` calls come from terminal focus, settlement, cleanup and the active or background batch (`index.mjs:20612-20625`, `index.mjs:23237-23240`, `index.mjs:21831-21835`, `index.mjs:22671-22688`, `index.mjs:23348-23376`). | Preserve throttle, backoff, one strongest queued follow-up, manual joins, independent background transport and retry on batch failure (`test/pty/terminal-focus.test.mjs:197-332`, `test/poll-policy.test.mjs:299-319`, `test/pty/background-progress.test.mjs:8`, `test/governor.test.mjs:1835`). |
| Pending state is local (`index.mjs:21857-21872`). Registration, failed registration, coalescing, replacement and queued manual work write it (`index.mjs:22752-22805`, `index.mjs:22877-22964`). `runDataWake` alone calls `resumePending` before planning more polls (`index.mjs:23242-23331`). Settlement, cleanup, scope reset and exit retire work (`index.mjs:22652-22731`, `index.mjs:22489-22498`, `index.mjs:23592-23614`). | T2 and T3. Verify identity, subscription and demand before start. A replacement must use the final decision. Preserve coalescing, cleanup and cancellation (`test/acquisition.test.mjs:1574-1667`). Probe publication and heartbeat can also schedule an intent (`index.mjs:6333`, `index.mjs:6726`). A reset alone cannot force T2. |
| Cold opening, key changes, shared snapshots, row failures, state inspection and liveness feed the same data wake (`index.mjs:22394-22401`, `index.mjs:21942-21950`, `index.mjs:21966-21984`, `index.mjs:21754-21761`, `index.mjs:22252-22263`, `index.mjs:22633-22650`, `index.mjs:23511-23536`). | Leave single-flight, rearming and overdue throttling intact (`index.mjs:23384-23416`). Check cold, warm, overlapping wake and held controls (`test/governor.test.mjs:1042-1074`, `test/governor.test.mjs:1589`, `test/governor.test.mjs:1725-1755`). |
| Both readers feed the same transport. It inspects the receipt, marks the claim, replaces the active poll for manual or tab-switch work and passes admission time to `commit` (`index.mjs:22266-22340`, `index.mjs:22733-22739`). This drives in-flight joins, cadence and freshness (`index.mjs:21527-21550`, `index.mjs:16592-16596`, `index.mjs:18983-18991`, `index.mjs:20386-20397`). | T1 to T4. Check joins, one replacement poll and actual completion time for published rows (`index.mjs:21685-21703`, `index.mjs:21719-21729`, `test/unit.test.mjs:1869-1885`). Retain the receipt, access, claim and per-call permit checks (`index.mjs:823-865`, `index.mjs:4433-4442`, `index.mjs:15609-15614`). |
| `wasDeferred` starts false, is set by the wait branches and feeds resumed status with `!item.force` (`index.mjs:22929-22936`, `index.mjs:22956-22970`, `index.mjs:23279-23318`). The body and footer read separate state (`index.mjs:20403-20413`, `index.mjs:23645-23658`). | Check both surfaces, manual loading, silent warm automatic checks, true deferred checking and screen-reader output (`test/pty/status.test.mjs:665`, `test/pty/status.test.mjs:1200-1244`). Control status reads a future slot for display and hold cleanup only (`index.mjs:21426-21454`). |

Neither local reader has a direct external caller. Connected panes use their own handle (`index.mjs:22136-22149`). Collector and diagnostics use separate admission (`index.mjs:10670-10683`, `index.mjs:12310-12316`). The other time comparisons pace background work and return credit (`index.mjs:3605-3613`, `index.mjs:6217-6221`). The collector assembly map, timer test and simulated polls have unrelated pending collections (`index.mjs:9907-9915`, `test/governor.test.mjs:1654-1666`, `scripts/measure-efficiency.mjs:403-415`).

The existing clock unit and simulated workloads exercise different admission calls (`test/governor.test.mjs:635-657`, `scripts/measure-efficiency.mjs:1183-1191`, `scripts/measure-efficiency.mjs:1383`, `scripts/measure-efficiency.mjs:1820-1828`, `scripts/sustained-recovery.mjs:358-364`). Keep them as safeguards. The new PTY test is discovered automatically (`scripts/test-select.mjs:59-65`, `scripts/test-select.mjs:94-109`). Its local entry override must stay inside its own capture. No shared fixture, release entry or interaction benchmark changes (`scripts/release-candidate.mjs:600`, `scripts/measure-feature-interaction.mjs:34-36`).

## Stuck states and recovery

| State and visible effect | Required safety and evidence of progress |
|---|---|
| Future slot, shared producer or no grant yet. The pane retains existing rows or shows a wait. | Never start early. Preserve the advertised retry and earlier wakes. The same eligible ID starts once, or the follower adopts the producer's result. Check T2, T3 and the held manual producer and follower (`index.mjs:22838-22864`, `test/pty/governor.test.mjs:838-918`). |
| A probe, failed observer, reserve, reset or unpublished block holds a resource. The pane can show Watching or Paused. | Zero affected dispatches. Keep the healthy resource live. Require the control retry, publication or reset to resume the held tab without repeated keys. Preserve the one-second overdue guard (`index.mjs:6896-6931`, `index.mjs:23435-23480`, `test/governor.test.mjs:1912`, `test/pty/governor.test.mjs:749-779`, `test/pty/governor.test.mjs:995`). |
| Busy local coordination, failed admission or cleanup. The pane may show Paused or a queue notice. | Retry transient failures at the existing bounded deadline. Retain the pending item until cleanup succeeds. For stale, already-started or mismatched receipts, retire the old claim. Retry only valid demand under the current identity. Check one queued handoff, no replay after exit or account change and no spin (`index.mjs:16943-16945`, `index.mjs:22657-22723`, `test/governor.test.mjs:2535-2562`, `test/governor.test.mjs:2604-2648`, `test/acquisition.test.mjs:1937`). |
| Claim persistence or transport fails after the governor starts. Old data can remain stale or show a failure. | A failed claim must issue zero HTTP calls. Keep the accounting result and never reuse that receipt. Verify a later allowed observation clears the hold and publishes once. For a repeated throttle pause, check the hold and press `r`. Persistent local storage or account problems retain the existing `gh-glance --doctor` or `gh auth status` guidance (`index.mjs:22327-22340`, `index.mjs:21170-21174`, `index.mjs:17102-17122`, `test/acquisition.test.mjs:1459`, `test/governor.test.mjs:1234`). |

## Verification and acceptance

### Automated checks

Use Node 24.24.0 on macOS arm64 for the matched measurements. First run the following in order on the base, then on the candidate. Run the new file with the same test source on Node 22.12.0, 22.22.2 and 24.24.0. The installed 22.12.0 lacks `node:module.registerHooks`, so the historical hook cannot be a dependency. Check for actual executed cases in every selection.

```sh
node --test --test-concurrency=1 --test-name-pattern='query identity partitions|aggregate demand takes|distinct repositories publish|join, leave, and resize|pending replay rejects|old-account cleanup' test/acquisition.test.mjs
node --test --test-concurrency=1 --test-name-pattern='remain lane paced|distinct stable startup phases' test/unit.test.mjs
node --test --test-concurrency=1 --test-name-pattern='twelve real panes share|twelve mixed active panes|mixed panes join one Actions query|manual refresh wins a held lane|held core pane switches' test/pty/governor.test.mjs
node --test --test-concurrency=1 test/pty/standalone-refresh-timing.test.mjs
```

The first three commands must pass before changing runtime behavior. Check demand changes as panes join, switch and leave. Separate distinct repositories, access keys and cursors (`index.mjs:14935-14959`, `test/acquisition.test.mjs:158-169`, `test/acquisition.test.mjs:574-605`, `test/acquisition.test.mjs:627-657`). Check phase stability and spacing in `test/unit.test.mjs:3083-3106` and `test/unit.test.mjs:3397-3426`. Require one producer per identical authorized generation, no starts before the saved slot, both reserves and release of held work (`test/pty/governor.test.mjs:487-569`, `test/pty/governor.test.mjs:571-648`, `test/pty/governor.test.mjs:838-918`, `test/pty/governor.test.mjs:962-993`). Six and twelve panes are fixture sizes. Only the specific new regression assertions should fail on the base.

On the final implementation run the following sequentially, recording each exit code and every failure. Require all applicable cases to pass, report skips and resolve missing coverage. The efficiency suite checks simulated demand. The PTY suite checks the real input, status, sharing and terminal paths (`package.json:16-30`, `test/efficiency.test.mjs:120`, `test/efficiency.test.mjs:270`).

```sh
npm run lint
node --check index.mjs
npm test
npm run test:efficiency
npm run test:pty
```

### Matched timing experiment

Use an offline driver and preserve its runnable command and raw per-press results in the implementation notes. A is the verified unchanged entry. B is the final candidate. Use fresh private homes, identical dependencies, 120 × 22 terminals, animation off, default background mode, `acme/widget`, one issue, empty PRs and 10,000 units per resource resetting 600 seconds ahead. Launch `node index.mjs --repo acme/widget --tab actions --refresh 5`. Send `2` at 8 seconds, then change the issue atomically and press `r` six times, each 1,800 ms after the preceding title appears. Run separately with 0 and 500 ms added to `graphql-data` (`docs/research/2026-12-15-runtime-speed.md:100-108`, `test/pty/fixtures/gh-state.mjs:319-327`, `test/pty/fixtures/gh-state.mjs:349-355`).

- Time the uninstrumented binaries in A, B, B, A order per delay. Use a monotonic timer from the actual key write to the first new unique title. Keep all presses, including future slots and overlaps. Show each six-press launch median and range. For each delay divide the median of A launch medians by the median of B launch medians. Average the two central values for even counts. The launch is the comparison unit.
- Separately trace one matched pair per delay at 1,800 ms and repeat at 4,965 ms as the earlier-wake control. Observe without changing clocks. Record original time, deadline, decision time, timer requested and retained, and actual locked start by reservation ID. Match fixture events as in T1. Report start minus deadline in ms for already-due grants separately from true future waits. Record remaining permit time separately from the page response. The short probe in `docs/research/2026-12-15-runtime-speed.md:110-169` is tied to base line numbers and does not measure paint.
- Require zero extra deferrals for eligible, startable decisions and zero early or duplicate starts. Expect one new `issues.page` per isolated manual refresh. Mark overlapping automatic work separately, especially at 4,965 ms. Keep ambiguous attribution visible. Check each unique title, exit code and terminal restoration. Compare requests and charged units per completed refresh, separating background and control traffic over differing run lengths.
- Require a lower primary key-to-row median at both delays when the base reproduces the wait. If the improvement is no larger than the difference between the two A launch medians or the trace misses the path, repeat the whole affected block once. Include all launches and report unresolved noise or absent baseline exposure as inconclusive. Report 10× only for a workload where the uninstrumented candidate median is at most 10% of its matched baseline. Make no whole-app or live GitHub speed claim.

### Manual criteria and stop

No human timing or live GitHub access is needed. The fixture records titles, calls, quota and terminal restoration. Stop for phase acceptance after the local evidence, independent implementation review, repairs and verification are complete. A missing regression, unverified recovery, extra charge or inconclusive primary comparison remains open. No working branch push, pull request, release or production change is authorized.

## Planning handoff

Planning only in `/Users/juan/code/gh-glance` on `develop`. The planning base and inspected tip were `f0db69682b8c16ace98895222010ea5a6cd678a7`. Its only change from research runtime `f05c9aed7155d72ba682ed0613c2c6f99d68cc42` is the report. Verified entry SHA-256 `8b1a94ce060c7f6a5309e203f0fc26a7fc726c8e3820e71ad196a7347148bfd8`. The unrelated local edit to `SECURITY.md` is excluded. No `.rpi/project/rpi-plan.md` was present and no override applied.

**P1, resolved.** One independent read-only reviewer checked both readers, the PTY harness and Node compatibility on the planning base. The assignment allowed local inspection only, one slot for up to five minutes, ending with source evidence and a contrary case. I confirmed the missing hook on 22.12.0 and the risk that a reset schedules work before the wake. T2 therefore uses a known future reservation with a controlled opening sample. No reviewer edits or services.

A separate reviewer checked the full draft against the research, source and test selection on the same base. One read-only slot, no edits, services or test execution, with a four-minute limit and a single pass ending in cited findings. I checked the evidence and resolved all three findings.

- **PR1, resolved.** Added T4 to exercise the actual automatic-to-manual handoff and cadence.
- **PR2, resolved.** Selected actual leave, switch, startup and phase checks before the runtime edit.
- **PR3, resolved.** Distinguished fixture sequences from reservation IDs, separated overlaps and specified how to compare launches.

**Baseline verification.** On the inspected tip with Node 24.24.0, lint, syntax and all 1,192 cases in `npm test` passed. The first three focused commands above passed 6 acquisition, 2 pacing and 5 terminal cases, with zero skips. The first two selections repeat unit coverage. The offline capture in `docs/research/2026-12-15-runtime-speed.md:126-169` reproduced the delay. The first reservation had about 89 ms left to wait and started 3.15 ms after its deadline. The next two were due at comparison and started 1,006 and 1,008 ms after their deadlines. These are reservation timings only. The commands completed without a retained task service.

The plan is ready for owner review. No runtime, test or published artifact changed. The new regressions, candidate measurements and full implementation checks await Phase 1 approval. Recheck the checkout, approved tip and source hash before reusing baseline evidence.
