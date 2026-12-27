# Runtime and outage recovery implementation

[Approved plan](2026-12-26-runtime-and-outage-recovery.md). Juan authorized phases 1 through 4 in order with verification at each boundary, local integration into `develop` and removal of this task's worktree. No publication or release. The optional project overlay `.rpi/project/rpi-implement.md` was absent. No overrides applied.

The integration checkout is `/Users/juan/code/gh-glance`. The implementation owner is Codex in `/Users/juan/code/gh-glance-worktrees/runtime-recovery-1226` on `fix/runtime-recovery-1226`, initially `aabf034831342782481c37f715a6bd6898477bbb`. Each phase commit includes this handoff. Its parent and the SHA-256 of `git diff --binary HEAD -- . ':!docs/plans'` before staging identify the tested code and tests. Recheck the refs and local status before resuming.

Private evidence is in `/Users/juan/.local/state/gh-glance-1226.XmWwyR`. The owner retains it outside the worktree for inspection. `results` records commands and exits. Gate labels correspond to log filenames. Each phase has a candidate patch and a validated assignment record. One implementer and one independent reviewer per phase. Reviewers read the plan, diff and source, returned cited objections or approval, owned no files and ran no services. Local tests use isolated fixtures and close their processes. There is no database stack or deployment. Local behavior and timing do not establish live GitHub speed or availability.

## Deviations

### Phase 1

The existing cell estimator counted ✅ as one cell. Ink counted two and clipped the consent text. The consent path uses conservative grapheme widths for the bounded JSON. The shared field sanitizer and other displays are unchanged. The new connected browser check also exercises the existing foreground collector fixture in `test/pty/collector.test.mjs:151-174`. Early focused runs used Node 24.22.3. The implementation gates use Node 24.24.0 and npm 11.21.3, matching the planning baseline.

### Phase 2

Local `develop` advanced to `f1ca382` during phase 1. Merged that change into the task branch at `d19b0b6` before phase 2. The earlier tests cover only their original candidate. A cold proof affects all tabs before a quota scope exists. A single pane-level hold keeps it out of per-resource journals and clears it on a verified scope. The narrow Events and Focus tests cover the review findings at the smallest supported width and at 45 columns.

### Phase 3

The old writer accepted invalid or oversized touched tabs into the file on the normalized path and stripped them only from the object it returned. Validating touched entries before the one final cap makes the file match the public result. The production merge also preserves unreadable cache documents. Until the file can be read in the current format, writes remain advisory failures and live rows stay in memory. The public raw and no-base routes keep their previous decoding. Lock time bounds the retry loop. It cannot interrupt a synchronous filesystem call that does not return.

### Phase 4

The old claim transaction cleared a hold before it could read the previous file. A file-backed claim now retains the existing hold through the read and cancellation. The existing publication path clears it. I repeated both sides of the comparison after this correction. The optional shortcut applies only to routine timer checks. Damage to a file already consumed can remain undetected until an actual read or doctor check. The timer result makes no health or freshness claim.

## Phase 1. Complete consent and recoverable opens

- [x] R5. The 80-column terminal omitted the final marker (`r5red.log`). Preserve the sanitized JSON and use one layout for paint, paging and send eligibility (`index.mjs:20784-20846`). Validate exact lines, wire state and resize behavior (`test/ci-observations.test.mjs:177-200`, `test/pty/ci-observations.test.mjs:110-170`).
- [x] R4. The injected opener failure exited with status 1 (`r4red.log`). Reuse the open registry, abort the pending child on exit and keep job state for a retry (`index.mjs:22288-22309`, `test/pty/ci-details.test.mjs:87-143`).
- [x] Independent review by `review_ci`. R5-1 and R4-1 reproduced with wide emoji and a delayed opener across scrolling (`p1reviewred.log`). The repaired handler checks the active job and binding instead of object equality after pagination. R4-2 reproduced a hidden quota hold (`p1holdred.log`). Both surfaces now share the hold and refresh on actual closure (`index.mjs:21801-21808`, `index.mjs:24604-24608`). The first repair still waited for a repaint (`p1reviewgreen.log`). The final seven focused PTYs passed without a key to release the hold (`p1lastcheck.log`). Reviewer approved the corrected diff.
- [x] Simplification. Reuse the existing key registry and panel for all readers. Keep the consent-specific splitter because ordinary wrapping changes text. Use the existing completion promise for a single repaint. No interval or new dependency. In a disposable copy `p1char.py` dropped the final E from ENDPROBE. `node --test --test-name-pattern='CI consent retains every' test/ci-observations.test.mjs` failed with `Expected values to be strictly equal`. The restored test passed. Trimming spaces failed the same check (`p1space.mutant`).

- [x] Tested on Darwin arm64, `aabf034831342782481c37f715a6bd6898477bbb+60f847ed7bcbbb1e30ffa07b96701c7f197cf242ffee8b199986933cc56b8bc6`. Lint and syntax passed. Unit tests passed 1,325/1,325. The full terminal run passed 371, skipped the optional installed 0.15.2 comparison and failed four. The npm install used stale `cacheable` metadata. The other failures were an absent final tab switch, a menu timeout and exit 130 on setup. All four passed with a private npm cache in a targeted retry on unchanged code (`p1retry.cmd` and `p1retry.log`). No assertion changed. The cause of the last three remains unconfirmed. Assignment validation passed (`p1.json`).

Next, integrate the separate local update-menu change `f1ca382` in this worktree for the phase 2 checks. Juan authorized continuation. Keep the primary checkout unchanged until final integration.

## Phase 2. First login and collector recovery

- [x] R2. Five cold cases failed on missing deadlines or the generic login reason (`p2coldred.log`). Share the window between admission and settlement (`index.mjs:4058-4086`, `index.mjs:4143-4164`). A failed check at 0, 60 or 180 seconds gives an earliest retry at 60, 180 or 900. At 181, 300 and 899 the count stays three. At 900 a fourth proof succeeds. A missing credential and HTTP 401 keep login guidance. The automatic wait stays separate from observer backoff. See `test/identity.test.mjs:885-929`.
- [x] R3. The fifth 429 pauses. Only an ordinary data-tab refresh can use the cold binding. Recheck it under the registry lock and clear only the host ladder (`index.mjs:4339-4351`, `index.mjs:4710-4728`, `index.mjs:22735`). A restart, early press, lock failure, competing panes and fresh proof on an enterprise host passed. The private registry matched the expected file after removing just the pause. The UI tests cover real keys, a preflight flash and the recovered row (`test/identity.test.mjs:932-988`, `test/pty/onboarding.test.mjs:308-365`). See `p2loginred.log` and `p2logingreen.log` for the failures.
- [x] C4. Four tests initially failed (`p2denyred.log`). A rejected repository keeps its own remedy on refresh and in Events. Ignore retired sockets. Clear only on a matching snapshot or teardown, including before readiness (`index.mjs:11552-11698`, `index.mjs:23645-23721`). The allowed control and corrected collector both produced a snapshot. No client GitHub call. The mixed peer proved one tab can recover while the other stays rejected (`test/pty/collector.test.mjs:317-410`). The first screen assertion expected two frames for simultaneous text. The mixed fixture initially returned a snapshot to unsolicited refreshes. Corrected both fixtures (`p2denygreen.log`, `p2mix.log`, `p2mix2.log`).
- [x] Independent review by `review_login`. Reproduced R2-01, R2-02 and R3-01. A competing proof hid the real deadline, deferred settlement lost a 401 and uppercase R escaped Attention. Fixed priority, remembered the result at durable settlement and used the existing ordinary-tab check (`p2adversaryred.log`, `p2adversarygreen.log`). R2/R3/C4-01 and R1-01 exposed clipped actions and a hidden Focus prompt. Reserve room for recovery and yield the panel to the editor. Verified 19 and 40 usable cells, the invalid calendar date across two lines and Esc (`p2narrowred.log`, `p2focusred.log`, `p2focusgreen.log`, `p2focuslast.log`, `test/notifications-view.test.mjs:160-193`). Reviewer approved the corrected diff.

### Outage exercises

All are local, synthetic observations. `p2delay2.log` records nine distinct changed rows per setting, each key, permit, fixture start, completion and observed row. Median key-to-row time was 74.4, 575.1 and 1,591.1 ms with 0, 500 and 1,500 ms added delay. Ten Actions calls per setting including startup. No failed request. In `p2timeout.log` Help opened at 4.19 s and closed at 4.44 s during the one-time 37 s delay. The timed-out child never recorded completion. With no refresh key the next start followed 31.829 s after the first start. The first row appeared 36.029 s after launch.

`p2warm2.log` ran each of Actions, Issues, Pull requests and Security with a known result, failed force refresh, Events, and changed result. The failed read kept the original row and success time. Only the changed result advanced time. The first probe versions failed on an optional fixture field and a missing private account file (`p2delay.log`, `p2warm.log`). These measurements preceded the presentation and review fixes. The focused and shared suites below cover the corrected candidate.

### Phase 2 verification

- [x] Simplification retained one eligibility calculation, the existing lock election, one pane-level failure and the existing per-subscription callbacks. No polling timer or protocol change. In a disposable copy `p2cooldown.py` also cleared the cooldown. `node --test --test-name-pattern='cold pause requires one explicit retry at 3841s' test/identity.test.mjs` failed with `Expected values to be strictly deep-equal`. Restoring the code passed.
- [x] Tested `d19b0b6d2ea88723998930e440b54408b636411e+dfe96dc86bb3bd07097c0988feb68da80d16e4447ce5b8e91c1550dd90fe97a6` on Darwin arm64, Node 24.24.0 and npm 11.21.3. Focused runs passed 141, 29 and 95 tests (`p2final0.log` to `p2final2.log`). Lint and syntax passed. Unit 1,336 passed, efficiency 19 passed, terminal 383 passed, zero failures. Only the optional installed 0.15.2 comparison skipped. Assignment validation passed (`p2.json`). Next is the local lock fix and measured save comparison.

## Phase 3. Bounded writes and cache cost

- [x] S2. A 60-second-old directory at the advisory lock path killed a real save at the 1.5 s watchdog (`p3s2red.log`). One monotonic 250 ms budget now covers every retry, including disappearing files and stale removals (`index.mjs:14302-14339`). Permanent errors and non-files return without removing the obstruction. The seven focused tests cover all five callers (`p3s2all.log`). Check contention, injected filesystem errors, backward wall time, stale files, links and successful release at `test/cache.test.mjs:510-612`.
- [x] A private PTY proved the width warning, live rows and exit. The first run checked the disk four seconds after a refresh that had not saved it (`p3warning.log`). Repeated with a confirmed new Issues result. Removing the two fixture obstructions let the next writes persist width 12 and both tabs. Actions appeared on restart with data calls blocked (`p3warning2.log`). No new save schedule.
- [x] S1. `p3s1red.log` caught an invalid tab in the v3 file. The locked reread still owns untouched entries. Merge changed targets and tabs once and normalize the touched entries before rename (`index.mjs:14370-14407`, `index.mjs:14921-14950`). Tests cover competing stale writers, independent expected results, field precedence, deletions, empty and invalid tabs, SSH age, limits, detachment, rename failure and the next successful merge (`test/cache.test.mjs:614-706`).
- [x] Independent review by `review_store`. S1-01 reproduced preservation failures on a locked read error and an unsupported version. Both previously reported success. The normalized save now preserves the file, pending live cache and prior base. Separate fault injection verifies rename cleanup after a successful read and the next merged write (`p3readred.log`, `p3readgreen.log`). Reran the measured comparison after repair. The pre-repair `p3bench.log` is superseded.

### Cache measurements

Keep S1. The median of five paired save ratios was 0.5463 at 32 × 170 rows. The S2-only control was 0.9950 there. All six controls passed the noise rule. All twelve median batch p95 comparisons met the plan's 10% or 1 ms allowance. Each A/B file matched byte for byte. This measures a synchronous local save. Network latency is separate.

Private `store.mjs` generates ordered Actions/Issues/PRs/Security rows in groups of 20/10/10/0, 60/50/50/10 or 60/60/60/60. It sets target zero's Actions `lastOk`, `meta.at` and target `updatedAt` from 1798309000000 through 1798309000030, one millisecond per save. Each case uses the prior persisted base. A is the S2-only module `9250cb6fcac074c65d04117ac04d04946ca710edbaa3d49c022b0814f60afc76`. B is `a406d80c81f28ca3632e8459c8a502121fb45bf74301f5784b3736e8c5cf04dc`. Both SHA-256 digests refer to `index.mjs` on phase base `50e81bb` plus the corresponding patch.

Run `node store.mjs s2` for A/A or `node store.mjs s1final` for A/B in the evidence directory with local dependencies available. `p3noise.jsonl` and `p3benchfinal.jsonl` contain every batch, row count, byte count, final timestamp and digest. `python3 summary.py p3benchfinal.jsonl experiment` computes the decision. Five paired batches alternated A/B then B/A. Each operation used five warmups and 25 timed samples. Columns show median batch p50 and nearest-rank p95.

| Targets × rows | File bytes | Median paired save ratio | Save p50/p95 ms, S2 → S2 + S1 | Load p50/p95 ms, S2 → S2 + S1 |
| --- | ---: | ---: | --- | --- |
| 1x40 | 10584 | 0.7829 | 0.425/0.680 → 0.319/0.485 | 0.039/0.072 → 0.041/0.044 |
| 1x170 | 41073 | 0.7460 | 0.690/0.976 → 0.583/0.848 | 0.108/0.113 → 0.108/0.114 |
| 8x170 | 328402 | 0.5791 | 2.861/3.340 → 1.671/2.108 | 0.807/0.907 → 0.803/0.941 |
| 32x170 | 1313552 | 0.5463 | 9.484/10.891 → 5.186/7.240 | 3.196/3.956 → 3.166/3.525 |
| 32x240 | 1721232 | 0.5349 | 12.360/14.538 → 6.612/8.330 | 4.262/5.752 → 4.300/5.972 |
| 1x240 | 53813 | 0.6723 | 0.959/1.184 → 0.644/0.922 | 0.145/0.215 → 0.141/0.176 |

<details>
<summary>Five paired batches in milliseconds, p50/p95</summary>

| Case | Batch | Save A | Save B | Load A | Load B |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1x40 | 1 | 0.450/0.753 | 0.314/0.485 | 0.057/0.072 | 0.043/0.105 |
| 1x40 | 2 | 0.509/0.680 | 0.365/0.525 | 0.050/0.074 | 0.039/0.043 |
| 1x40 | 3 | 0.374/0.546 | 0.293/0.383 | 0.038/0.116 | 0.037/0.039 |
| 1x40 | 4 | 0.337/0.597 | 0.319/0.419 | 0.037/0.048 | 0.041/0.092 |
| 1x40 | 5 | 0.425/0.713 | 0.362/0.773 | 0.039/0.042 | 0.041/0.044 |
| 1x170 | 1 | 0.677/0.954 | 0.505/0.708 | 0.117/0.137 | 0.112/0.166 |
| 1x170 | 2 | 0.771/0.976 | 0.634/0.848 | 0.106/0.109 | 0.110/0.163 |
| 1x170 | 3 | 0.626/0.744 | 0.583/1.007 | 0.108/0.113 | 0.108/0.114 |
| 1x170 | 4 | 0.690/1.143 | 0.461/0.549 | 0.105/0.111 | 0.104/0.109 |
| 1x170 | 5 | 0.916/1.411 | 0.648/0.937 | 0.109/0.215 | 0.107/0.109 |
| 8x170 | 1 | 2.668/3.277 | 1.545/1.846 | 0.857/1.011 | 0.807/0.941 |
| 8x170 | 2 | 2.894/3.340 | 1.671/2.225 | 0.817/0.895 | 0.790/0.894 |
| 8x170 | 3 | 2.910/3.668 | 1.684/2.108 | 0.807/1.103 | 0.854/1.252 |
| 8x170 | 4 | 2.736/3.290 | 1.663/1.791 | 0.797/0.907 | 0.803/0.974 |
| 8x170 | 5 | 2.861/3.566 | 1.854/2.554 | 0.795/0.882 | 0.787/0.886 |
| 32x170 | 1 | 9.445/10.314 | 5.191/7.547 | 3.252/3.956 | 3.309/3.488 |
| 32x170 | 2 | 9.484/10.891 | 5.181/7.240 | 3.196/3.517 | 3.166/3.346 |
| 32x170 | 3 | 9.504/12.055 | 5.053/6.628 | 3.143/3.645 | 3.175/3.525 |
| 32x170 | 4 | 9.325/10.750 | 5.214/7.562 | 3.417/4.503 | 3.145/3.861 |
| 32x170 | 5 | 9.694/11.758 | 5.186/6.379 | 3.108/4.330 | 3.116/3.683 |
| 32x240 | 1 | 12.781/14.627 | 6.885/8.665 | 4.492/7.226 | 4.300/5.990 |
| 32x240 | 2 | 12.357/14.200 | 6.732/8.537 | 4.357/6.031 | 4.295/5.994 |
| 32x240 | 3 | 12.360/13.756 | 6.612/8.330 | 4.257/4.563 | 4.331/5.072 |
| 32x240 | 4 | 12.302/14.538 | 6.521/7.894 | 4.262/5.752 | 4.240/5.474 |
| 32x240 | 5 | 12.977/15.694 | 6.600/8.219 | 4.220/5.050 | 4.466/5.972 |
| 1x240 | 1 | 1.022/1.514 | 0.803/1.032 | 0.146/0.230 | 0.146/0.185 |
| 1x240 | 2 | 0.821/1.184 | 0.606/0.820 | 0.165/0.253 | 0.147/0.197 |
| 1x240 | 3 | 0.794/1.075 | 0.534/0.644 | 0.138/0.141 | 0.135/0.137 |
| 1x240 | 4 | 0.959/1.532 | 0.644/1.177 | 0.145/0.213 | 0.141/0.176 |
| 1x240 | 5 | 0.966/1.167 | 0.649/0.922 | 0.142/0.215 | 0.139/0.166 |

</details>

### Phase 3 verification

- [x] Reviewer approved S1-01 after repair. Simplification retained one lock helper, one decoder and one merge algorithm. No format or flush cadence change. In a disposable copy `p3peer.py` replaced the locked snapshot with the stale base. `node --test --test-name-pattern='normalized stale writers' test/cache.test.mjs` failed with `Expected values to be strictly deep-equal`. The restored test passed.
- [x] Tested `50e81bbd9d5b0b1dc652b5a418ff527926f65226+37198e5ed2dc06554e52d680e2eab0e9654b63577145a361b03ecf6936af477c` on Darwin arm64, Node 24.24.0 and npm 11.21.3. Focused runs passed 104, 31 and 4 tests (`p3final0.log` to `p3final2.log`). Lint and syntax passed. Unit 1,346 passed, efficiency 19 passed, terminal 383 passed, zero failures. Only the optional installed 0.15.2 comparison skipped. Assignment validation passed (`p3.json`). Next is collector recovery and the read-cost decision.

## Phase 4. Collector recovery and repeated reads

- [x] C1a. On the phase base both a missing and a truncated file left an unstarted claim through shutdown (`p4damage-before`, `p4red.log`). Record ownership before reading. Cancel only this producer's nonce and generation on failure. Preserve the original error. Reuse the existing heartbeat for retry (`index.mjs:16342-16367`, `index.mjs:16593-16616`). Both damaged cases returned disconnected at second 30. After restoration, both delivered generation 2 once at second 31. Intact control delivered at 30. No extra source start or surviving claim (`test/review-1031-collector.test.mjs:550-575`).
- [x] C1a-01. The reviewer and a separate damaged-file probe found the lost hold (`p4holdred.log`). The repaired code keeps its exact reason and time even if cancellation cannot write. Heartbeat preserves a successor's nonce and newer hold. A follower read failure cannot cancel an already started request (`test/acquisition.test.mjs:2722-2787`). See `p4reviewred.log`, `p4reviewgreen.log` and `p4holdgreen.log`.
- [x] C1b. Before the change the timer tests counted 5 and 50 redundant reads (`p4bred.log`). Offer delivery evidence only for a stable, enabled one-page timer after provider refresh. Check binding, demand, query, generation, success time and deadline in the existing paths (`index.mjs:11081-11100`, `index.mjs:11225-11228`, `index.mjs:15974-15993`, `index.mjs:16221-16224`, `index.mjs:16541-16555`). A hold, claim or pending work prevents the shortcut. A timing result schedules the next check and cannot deliver rows. Tests cover a remap to the same generation, unchanged demand, changed pages, resume and explicit inspection (`test/acquisition.test.mjs:2789-2818`, `test/review-1031-collector.test.mjs:577-651`).
- [x] C1b-01. Added the missing first-use check. A late reader rejected different bytes of the same length and then delivered the restored generation without producing it again (`test/review-1031-collector.test.mjs:653-671`). The independent reviewer `review_collector` approved both repairs.

### Collector measurements

Keep C1b. Each comparison used five alternating paired batches, five warmups then 25 measurements per batch. For each of 125 samples per side, sum the six timer rounds from dispatch to settlement. Exclude initialization and clock advances. Retain all slow samples. The table shows the median of those sums and the absolute difference between the two matching baseline medians. Time measures polling work across 30 simulated seconds.

| Active Issues readers | Baseline noise, ms | Full cycle, ms | Reads before deadline | Payload bytes before deadline | Reads at deadline |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.144 | 4.481 → 4.144 | 5 → 0 | 32,085 → 0 | 2 → 2 |
| 10 aligned | 0.631 | 34.880 → 28.892 | 50 → 0 | 320,850 → 0 | 11 → 11 |
| 10 staggered | 0.330 | 27.130 → 22.977 | 50 → 0 | 320,850 → 0 | 11 → 2 |

The first control's median batch p95 for staggered timers differed by 7.108 ms. I used the planned repeat for that workload (34.944 vs 34.799 ms). The first controls passed for the other two. The repeat also recorded the other workloads, including a noisy single-reader p95. The timing decision holds against the larger median difference from either control for every workload. The median of the five batch medians also improved by 0.400, 4.472 and 5.384 ms respectively.

Each run started with 50 Issues at 1800000000000, one production and one delivery per reader. Ten readers made 18 initial payload reads (115,506 bytes) on each side including the late readers. The five 5-second wakes kept 5 or 50 metadata reads and equally many provider checks. No extra delivery or start. Every reader received the same second generation at 30 seconds with a 60-second deadline. All runs preserved source counts, row ages, holds and next timers. A staggered timer after a peer's publication can skip reading the generation it just received.

Private files `c1a.mjs` (SHA-256 `cbf9d1700fc129e9595e9e01224faaf07b58e1ec7a7839290d70d85df36f3386`) and `c1b.mjs` (`d3eec2b24bfa84523b48c3e69d6ddb30497960f9849111a77d0c8d16c908e542`) isolate the optional change. With the local dependencies available, `node collector-cycle.mjs c1a` reproduces the control and `node collector-cycle.mjs c1b` the comparison. `p4actl.jsonl`, `p4actl2.jsonl` and `p4btest.jsonl` retain the raw data. `cycle.py` and `summary4.py` report batch and pooled results.

- Three local runtimes, two repositories and two access partitions produced three independent streams. Five stable readers skipped all payloads. A page change caused one full read. Reopening, promotion and a forced request queued during provider resolution used normal reads. Concurrent publication kept one producer per partition (`p4holdgreen.log`). The initial harness passed the wrong target argument (`p4mixed.log`). The corrected harness uses the provider callback's target field.
- The controlled terminal runs used real local collector sockets, one active Actions tab and three inactive subscriptions, one fixed lease seed and budget epoch, and decoded complete frames. Twelve alternating pairs of the same version differed by 10.48 ms. In twelve matched pairs the first fresh row took 1,614.80 vs 1,606.72 ms. Median request starts were 1,591.5 vs 1,586.0 ms. Each run had one Actions fetch, seven collector fixture calls, zero client calls and no initial payload reads. No startup gain established. The first smoke run lacked a common seed. Earlier five-pair and twelve-pair comparisons had later source starts and rows on the old candidate. The revised 48-run comparison supersedes them (`p4ptyfinal.jsonl`, `p4rowfinal.log`).
- The accelerated hour for ten duplicates, ten distinct queries and two machines matched exactly across versions. Both made 708 data requests and 184 observer calls, with zero duplicate producers or remote client requests (`scripts/measure-efficiency.mjs:1553-1593`). The first isolated copy omitted a PTY fixture. The corrected copy included the complete fixture tree (`p4sim2.log`). Simulated SSH and GitHub cannot establish live service behavior.

### Phase 4 verification

- [x] Simplification retained one collector fixture and reused the delivery key, metadata transaction, cancellation and retry paths. No extra timer, row cache, schema or protocol change. Removing the nonce check on a disposable copy failed `node --test --test-name-pattern="heartbeat and fences replacement=true" test/acquisition.test.mjs` with a missing successor nonce. Restoring the premature hold clear failed the corresponding `replacement=false` check. Both restored tests passed (`p4nonce.mutant`, `p4holdprotect.mutant`).
- [x] Tested `c93608dc35d6dabdf3ed78ed6a19677923585023+29f2995ce39ceefa138a2516c06c9262ced13a35e26692d470c36193ccf0b925` on Darwin arm64, Node 24.24.0 and npm 11.21.3. Focused runs passed 141, 97 and 15 tests (`p4final0.log` to `p4final2.log`). Lint and syntax passed. Unit 1,357 passed. Efficiency 19 passed. Assignment validation passed (`p4.json`).
- [x] The full terminal run passed 382 tests, timed out on the sustained coordination notice and skipped the optional comparison with an installed 0.15.2 (`p4.pty.log`). The second capture timed out after 50 seconds. Replaying the saved frames showed Watching and continued fixture calls without a visible pause (`status-proof/capture-048`, `test/pty/status.test.mjs:1074-1132`). The exact reason the fault did not appear remains unconfirmed. On unchanged inputs the isolated test passed with 1,004 ms badge latency, then the full suite passed 383 with zero failures and the same optional skip. The notice appeared after 1,458 ms (`p4notice.log` and `p4again.pty.log`). No assertion or timeout changed.

## Local integration handoff

The four approved phases are complete on the task branch. The phase 4 candidate includes local `develop` at `f1ca3820c471d5afd94750989659b06f7fc70009`, also the fetched integration tip on 27 December. The merge must keep the tested tree. Find the phase commits with `git log --format="%h %s" -- docs/plans/2026-12-26-runtime-and-outage-recovery-notes.md`. The private evidence directory records exact commit IDs, the integration receipt and cleanup in `ownership`. Remove only the verified task worktree, local branch, temporary dependency links and npm test cache after checking the merged tree and consumers. Keep the primary checkout, private proof and test failure records. No task services are needed. No push, pull request, deployment or release is authorized.

## Release follow-up, 27 December 2026

The v0.24.0 release review found that the phase 3 rule for unreadable cache documents was too wide. A damaged, empty or older-format `dashboard-cache.json` blocked every later save without a message, while 0.23.0 replaced it. A save now keeps the file only after a failed read or when a newer version wrote it. Five cases in `test/cache.test.mjs` ("a normalized save replaces ...") failed before the repair and pass after it. The cases for a failed read, a failed rename and a future version are unchanged. `docs/user-manual.md` describes the rule.

The independent release review approved the code and reported three S4 findings, all repaired before the release. C-1: a save over a damaged file now starts from the rows that the pane had saved, not from an empty store. I-1: while another pane checks the same first login, a pane reports the shared check again, not a failed one. A login that GitHub rejected keeps its login guidance during that check (N-3). R2-01 is unchanged, because it concerns another credential. M-1 is in the update notes. Each has a test that failed first.
