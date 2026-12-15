# Standalone refresh timing, Phase 1

**15 December 2026. A local manual Issues refresh was 11.25× faster with no added response delay.** Across both sets the median fell from 725 ms to 64 ms. Adding 500 ms to each GraphQL response put the median at 1,569 ms on the original and 570 ms on the reviewed build (2.75×). These figures measure the time between pressing `r` and seeing the changed row. The experiment does not measure live GitHub, startup, tab switching or whole-app speed.

| Added delay | Set | Original A | Reviewed B | Time saved | Speedup | Range of A medians |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 0 ms | First | 546.243 ms | 60.195 ms | 486.048 ms (89.0%) | 9.07× | 347.049 ms |
| 0 ms | Repeat | 731.925 ms | 67.061 ms | 664.863 ms (90.8%) | 10.91× | 2.199 ms |
| 0 ms | Combined | 725.296 ms | 64.442 ms | 660.854 ms (91.1%) | 11.25× | 360.306 ms |
| 500 ms | First | 1,471.264 ms | 565.354 ms | 905.910 ms (61.6%) | 2.60× | 182.376 ms |
| 500 ms | Repeat | 1,576.486 ms | 575.672 ms | 1,000.814 ms (63.5%) | 2.74× | 2.731 ms |
| 500 ms | Combined | 1,568.787 ms | 570.061 ms | 998.726 ms (63.7%) | 2.75× | 197.776 ms |

Each launch had six presses. Each set had two uninstrumented launches per build and delay. The combined rows use all four launch medians per build and delay. I averaged the middle pair for even counts and calculated the differences and ratios before rounding. This is why the combined ratio can fall outside the two individual ratios.

**How much confidence to put in the numbers.** Before running the reviewed build I chose to repeat the complete 16-launch experiment once, regardless of the first results (`verified/comparison-decision.txt`). The earlier clock-only build measured 7.30× and 2.16×. It lacked the priority and recovery changes. Its data remain in the original `matched.jsonl`. No earlier build enters the table.

All four comparisons cleared the plan's noise check. The median saving in each exceeded the difference between the two A launch medians. Even the slowest B launch median beat the fastest A launch median by 305 ms at zero added delay and 803 ms at 500 ms. The zero-delay sets measured 9.07× and 10.91×. A wake that happens to run earlier can hide part of the original delay. With four launch medians per build and delay, a fixed multiplier for every run would overstate the evidence.

## Change and scope

The owner authorized every phase of [2026-12-15-standalone-refresh-timing.md](2026-12-15-standalone-refresh-timing.md), local integration into `develop` and removal of the task worktree. The plan has one phase. There was no `.rpi/project/rpi-implement.md` overlay or declared override. The collector implementation, public CLI, dependencies, ledger format, polling intervals and CI routing are unchanged. When an operation is skipped, the caller retains its own request ID for cleanup. See QA-P1 and QA-M6. The separate prefetch and tab-switch study remains outside this phase. No publication was authorized.

- [x] Reproduced the wait on the unchanged entry before editing it. The original observation and timing estimate are in [the research](../research/2026-12-15-runtime-speed.md).
- [x] In `index.mjs:22759-22765`, `dueReservationTime` skips unscheduled decisions and reads the effective clock once for each scheduled decision. The request or wake timestamp remains the lower bound. A future reservation still waits. Equality proceeds to the locked check.
- [x] `requestTab` checks the final registration after any replacement. `resumePending` checks each final read independently. On success both paths pass the same attempt time into the transport (`index.mjs:22948-22998`, `index.mjs:23270-23347`). The ledger records the actual locked start, which can be later (`index.mjs:6902-6964`).
- [x] Kept the shared producer, claim and per-call permit checks (`index.mjs:795-865`, `index.mjs:4448-4457`, `index.mjs:22284-22358`). The existing admission failure, cleanup, probe, backoff and earlier-wake paths still govern blocked work. The original one-second guard still applies if a deadline expires between comparison and timer setup (`index.mjs:22422-22428`).
- [x] A background tab waits for an earlier slot on the same budget until dispatch or expiry. An unstarted slot holds priority for up to one five-second phase window. When a probe blocks the immediate start of a setup operation, the caller uses its own ID to release the slot (`index.mjs:3529-3540`, `index.mjs:3618-3629`, `index.mjs:18430-18433`, `index.mjs:18460-18469`).

### Identity and ownership

I based branch `fix/standalone-refresh-20261215` at `/Users/juan/code/gh-glance-worktrees/standalone-refresh-20261215` on local `develop` commit `77edd451fa04042505ab3989e189dab536c672d4`. Two unrelated RPI updates reached local `develop` while tests ran. I fast-forwarded the worktree to `ee8ded6735c339220e63da5dbf31787f62364b2e` and then `cc05d90fb8c4b1beaed0b65226e6c16a13e46bf2`. They affected tooling and other workflows. The pending two-file patch matched byte for byte across each update. I then corrected the setup and assertions in two existing tests as recorded below. I also added two safeguards for background priority and recovery after the reset test exposed an ordering problem. The implementation and test tree before adding this evidence file was `00424ce08791e3297efccb8963de70b18552db45`. The commit that adds this file identifies the final tracked tree. The existing `SECURITY.md` edit in `/Users/juan/code/gh-glance` stayed outside the worktree.

| Input | SHA-256 |
| --- | --- |
| A, original entry | `8b1a94ce060c7f6a5309e203f0fc26a7fc726c8e3820e71ad196a7347148bfd8` |
| B, reviewed entry | `766cdf9a92026347488083afb3311d89022069c5032ba19da81c9ae5a7e24f92` |
| Standalone timing regression file | `987c01b5b5b1760eeaf805b138f5705df6eb1068d1181d58861a1277edefd47f` |
| Governor tests | `fbca5d36923376d8f92208642a3693138ea28a706aad0d0df17f1c64028c97be` |
| Status tests | `88bb8ebc7d1716bf38510d20f87de9d9916d08f77dfeccc4fc53155fa01a3660` |

Private logs, source identity, exit codes and lifecycle records are in `docs/agents/2026-12-15-standalone-refresh-77edd45/` in the integration checkout. `EV` names that ignored directory unless a command creates a new one. The `verified/` and `replica/` subdirectories hold the final timing data and verification scripts. The committed tables and timing driver below are independent of this directory. The captures use disposable homes. The two dependency links point to the primary checkout. The task used no shared database, daemon or hosted service.

## Regression evidence

The first two separate failing commands used `--test-name-pattern='T1'` and `--test-name-pattern='T2'` on the original entry. They each saw a wait where an attempt was due. I repeated the final seven tests against A and B on Node 22.12.0, 22.22.2 and 24.24.0. On A each version failed the two due cases and the two equality cases, and passed the two future checks and the overlap case. All 21 cases passed on B. `verified-red-proofs.log` and `verified-green-traces.log` record the outcomes. These failures preceded the runtime edit. Test code and hooks live only in `test/pty/standalone-refresh-timing.test.mjs:21-308`. The real CLI ran in a temporary directory with a manifest and a link to the same installed dependencies. The observations used unique source anchors and buffered events until exit. No provider or production account was involved.

This is the Node 24.24.0 sample in `verified-green-24.24.0.log`. Times are in ms relative to each saved reservation deadline. The pending cases first waited on a real future slot. For a boundary check the test fixes the decision clock once and leaves the locked start clock alone.

| Reader and case | Opening | Decision | First action at that check | Locked start |
| --- | ---: | ---: | --- | ---: |
| T1 new | -4 | +1 | Attempt | +1 |
| T2 pending | -1 | +4 | Attempt | +4 |
| T3 new at equality | -3 | 0 | Attempt | +1 |
| T3 pending at equality | -1 | 0 | Attempt | +6 |
| T3 new before deadline | -4 | -1 | Wait | +1,005 on retry |
| T3 pending before deadline | -1 | -1 | Wait | +909 on retry |

Each manual Issues case kept one intent and reservation through the start and receipt. There was one additional page read costing two GraphQL units. The new row replaced the old title. T1 kept the immediate status. Genuine waits kept the deferred status. The two later starts above are expected because the boundary test forces the decision to see a future slot.

For T4, the first two keys arrived 115 and 311 ms into the conditional Actions call. The third arrived 90 ms into the forced response. Requests returned 200, 304, 200 and 304. Only the initial and forced calls spent a core unit. The per-tab start intervals were 6,573, 1,816 and 6,577 ms. The next automatic admission came 12 ms after the replacement deadline. There was no competing or trailing manual batch.

### Deliberately broken copies

The command `EV="$EV/verified" python3 -B "$EV/verified/mutate.py"` made one change at a time to a disposable entry and ran `GH_GLANCE_CAPTURE_ENTRY="$copy/index.mjs" NODE_DEBUG=refresh node --test --test-concurrency=1 --test-name-pattern="$pattern" test/pty/standalone-refresh-timing.test.mjs`. Each copy used the same manifest and installed dependencies. Each selection ran one case and exited 1 at the assertion shown. Removing the override and running the entire file restored the seven cases. The script checked the failures and exited 0. Each case has a named log in the local evidence directory, such as `verified/mutation-requestTab.log`.

| Case | Deliberate error | Pattern | Observed failure in the test file |
| --- | --- | --- | --- |
| `requestTab` | Compare with request entry time | `T1 ` | Wait instead of attempt at line 228 |
| `resumePending` | Compare with wake opening time | `T2 ` | Wait instead of attempt at line 228 |
| `future` | Return the sample without checking the deadline | `T3 requestTab before deadline` | Attempt instead of wait at line 228 |
| `pending-future` | Ignore the pending deadline | `T3 resumePending before deadline` | Attempt instead of wait at line 228 |
| `direct-handoff` | Give transport the original time | `T1 ` | Admission timestamp 6 ms too early at line 246 |
| `resumed-handoff` | Give transport the original wake time | `T2 ` | Admission timestamp 4 ms too early at line 246 |
| `force` | Discard the queued force flag | `T4 overlapping` | The third call kept its validator at line 288 |

### Commands and identity

I ran the three focused commands in the [approved verification section](2026-12-15-standalone-refresh-timing.md#automated-checks) on A and B in order. The selected tests passed on both builds with six acquisition, two pacing and five multi-pane cases, including joins, query changes, startup phasing, priority and reserve protection. The base ran before editing the runtime. These selectors do not read the new test file. The final PTY suite also exercises the full governor file.

To repeat the comparison, set `EV` to a new temporary directory from the repository root and run the following. On the baseline, require failures only for T1, T2 and both equality checks. Both future controls and T4 must pass. Check each test name and assertion, since exit 1 can also indicate a setup error.

```sh
EV=$(mktemp -d)
mkdir "$EV/A"
git show 77edd451fa04042505ab3989e189dab536c672d4:index.mjs > "$EV/A/index.mjs"
git show 77edd451fa04042505ab3989e189dab536c672d4:package.json > "$EV/A/package.json"
ln -s "$PWD/node_modules" "$EV/A/node_modules"
for version in 22.12.0 22.22.2 24.24.0
do
  runtime="$HOME/.nvm/versions/node/v$version/bin/node"
  GH_GLANCE_CAPTURE_ENTRY="$EV/A/index.mjs" NODE_DEBUG=refresh "$runtime" --test --test-concurrency=1 test/pty/standalone-refresh-timing.test.mjs
  NODE_DEBUG=refresh "$runtime" --test --test-concurrency=1 test/pty/standalone-refresh-timing.test.mjs
done
```

The paths in the loop reflect the local NVM installation. Only the baseline test process receives the original entry path. The temporary entry used for each capture sits beside a copy of the manifest with a link to the same installed dependencies. The parent test uses the unchanged lock and write helpers in the checkout to prepare T2.

## Matched timing experiment

I ran two complete sets of 16 launches on macOS arm64 with Node 24.24.0, identical dependencies, private homes, 120 × 22 terminals, Unicode icons, animation off and default background polling. Each launch opened Actions, switched to Issues with `2` at eight seconds, then received six `r` keys. Before each press I atomically replaced the issue number, title and update time. A monotonic timer ran from the key write to the first terminal output with that unique title. A redraw of the old row could not finish the timer.

I used the plan's original, candidate, candidate, original order at each added delay. I timed the untouched executables separately from traced launches. A is the original entry and B the reviewed entry. Launches 1 to 16 are the first set and 17 to 32 the repeat. I kept all 192 presses. Only the 16 uninstrumented launches determined the speed ratios.

The driver targeted 1,800 ms after the preceding title, or 4,965 ms in the control. Scheduling and the file replacement added some time. The observed gaps had medians of 1,807.716 and 4,972.140 ms, with maxima of 1,811.764 and 4,976.161 ms. The raw JSON retains every interval.

### Uninstrumented key-to-row measurements

Times are in ms. Page counts and charges cover the full launch.

| Launch | Delay | Presses 1 to 6 (ms) | Median | Range | Pages | Core | GraphQL |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1A | 0 | 196.213, 182.047, 1073.591, 366.206, 1069.091, 379.23 | 372.718 | 182.047 to 1073.591 | 7 | 2 | 16 |
| 2B | 0 | 64.063, 55.892, 60.384, 65.039, 61.554, 63.059 | 62.3065 | 55.892 to 65.039 | 7 | 2 | 16 |
| 3B | 0 | 50.803, 52.779, 63.583, 57.121, 59.045, 61.211 | 58.083 | 50.803 to 63.583 | 7 | 2 | 16 |
| 4A | 0 | 380.369, 1061.665, 321.724, 1059.165, 329.483, 1061.979 | 719.767 | 321.724 to 1061.979 | 7 | 2 | 16 |
| 9A | 500 | 1571.302, 1188.85, 748.651, 627.087, 1579.92, 1573.864 | 1380.076 | 627.087 to 1579.92 | 7 | 2 | 16 |
| 10B | 500 | 567.038, 564.412, 583.396, 563.827, 563.012, 569.523 | 565.725 | 563.012 to 583.396 | 7 | 2 | 16 |
| 11B | 500 | 596.764, 585.031, 560.146, 568.438, 558.461, 561.529 | 564.9835 | 558.461 to 596.764 | 7 | 2 | 16 |
| 12A | 500 | 1564.761, 990.437, 1563.434, 1578.636, 1429.756, 1561.471 | 1562.4525 | 990.437 to 1578.636 | 7 | 2 | 16 |
| 17A | 0 | 1086.029, 532.908, 915.912, 545.738, 919.362, 527.211 | 730.825 | 527.211 to 1086.029 | 7 | 2 | 16 |
| 18B | 0 | 53.068, 54.477, 58.804, 74.353, 80.415, 75.366 | 66.5785 | 53.068 to 80.415 | 7 | 2 | 16 |
| 19B | 0 | 66.303, 65.066, 83.845, 68.785, 63.118, 76.163 | 67.544 | 63.118 to 83.845 | 7 | 2 | 16 |
| 20A | 0 | 1084.36, 568.798, 876.833, 570.823, 877.369, 589.215 | 733.024 | 568.798 to 1084.36 | 7 | 2 | 16 |
| 25A | 500 | 1594.014, 1579.148, 1576.556, 1571.53, 1584.695, 1570.414 | 1577.852 | 1570.414 to 1594.014 | 7 | 2 | 16 |
| 26B | 500 | 565.062, 560.44, 591.717, 580.242, 594.984, 573.653 | 576.9475 | 560.44 to 594.984 | 7 | 2 | 16 |
| 27B | 500 | 571.884, 590.362, 583.843, 563.185, 576.909, 570.694 | 574.3965 | 563.185 to 590.362 | 7 | 2 | 16 |
| 28A | 500 | 1589.101, 977.445, 1598.781, 1570.052, 1417.984, 1580.19 | 1575.121 | 977.445 to 1598.781 | 7 | 2 | 16 |

### Request and quota checks

Each launch had one initial Issues page and six additional pages, each costing two GraphQL units. Each of the 192 press windows contained one new `issues.page` start, no Issues call already in flight and one matching end before the title appeared. There were no overlaps or ambiguous Issues results, including the 4,965 ms control. The fixture pairs starts and ends by sequence, pane and operation, without a reservation ID. For the 96 observed presses I independently matched the reservation to the attempt, locked start, permit and dispatch. All 32 processes exited 0 and restored the alternate screen.

| Total across 16 launches per build | Original A | Reviewed B |
| --- | ---: | ---: |
| Elapsed time, seconds | 497.862 | 432.049 |
| Manual Issues pages | 96 | 96 |
| Initial Issues pages | 16 | 16 |
| GraphQL units for manual Issues reads | 192 | 192 |
| GraphQL units for initial Issues reads | 32 | 32 |
| GraphQL units for observers, list keys and two background PR pages | 16 + 20 + 4 | 16 + 20 + 4 |
| Core units for user lookups and initial Actions reads | 16 + 16 | 16 + 16 |
| Conditional Actions checks with a 304 response, zero units | 20 | 25 |
| Total GraphQL units | 264 | 264 |
| Total core units | 32 | 32 |

The reviewed build made five more conditional Actions checks across the runs. All five occurred before the switch to Issues. A made four such checks before the switch and B made nine. After the switch each made one per launch. Every conditional check returned 304 and cost zero units in the fixture. The measurements support equal calls and charges per manual refresh. They do not establish equal background request rates.

### Separate clock traces

All 96 traced requests were due at the first decision. A deferred all 48. B deferred none of its 48. There were no early or duplicate starts. In the 1,800 ms test the reviewed build started 1 to 2 ms after each slot. In the 4,965 ms control an earlier scheduled wake often masked the original delay.

The table reports median durations for due requests, in ms. Each cell covers 12 requests. Lag is locked start minus deadline. Permit is the elapsed time in the per-call permit acquisition. Page is the fixture's response time.

| Key gap | Added delay | A lag | B lag | A permit | B permit | A page | B page |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,800 | 0 | 652.5 | 1 | 1 | 1 | 1 | 1 |
| 1,800 | 500 | 1,005.5 | 1.5 | 1 | 1 | 504 | 504 |
| 4,965 | 0 | 19 | 2 | 1 | 1 | 1 | 1 |
| 4,965 | 500 | 16.5 | 2 | 1 | 0 | 504 | 504 |

For press 5A.2 the deadline was +2 ms and the decision ran at +3 ms. The timer moved the wake to +1,003 ms. The locked start occurred at +1,005 ms. For 6B.2 the deadline was +2 ms. The decision and locked start both occurred at +3 ms. No wake was needed. No traced press had a genuine future deadline. T2 and T3 separately exercised genuine waiting on both builds.

<details>
<summary>All 96 observed presses and reservation decisions</summary>

| Launch | Delay | Gap | Presses 1 to 6 (ms) | Median | Pages | Core | GraphQL |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 5A | 0 | 1800 | 368.221, 1058.918, 323.112, 1073.805, 316.412, 1063.448 | 713.5695 | 7 | 2 | 16 |
| 6B | 0 | 1800 | 56.786, 55.897, 64.337, 61.608, 74.54, 77.276 | 62.9725 | 7 | 2 | 16 |
| 7A | 0 | 4965 | 88.003, 87.053, 90.017, 99.94, 79.147, 85.238 | 87.528 | 7 | 2 | 17 |
| 8B | 0 | 4965 | 61.631, 74.966, 58.895, 65.4, 69.754, 65.15 | 65.275 | 7 | 2 | 17 |
| 13A | 500 | 1800 | 1567.909, 1591.344, 1588.925, 1586.509, 1509.283, 1562.823 | 1577.209 | 7 | 2 | 16 |
| 14B | 500 | 1800 | 563.596, 568.347, 583.705, 577.264, 581.245, 571.266 | 574.265 | 7 | 2 | 16 |
| 15A | 500 | 4965 | 588.75, 584.394, 600.275, 598.402, 589.678, 851.306 | 594.04 | 7 | 2 | 19 |
| 16B | 500 | 4965 | 594.524, 574.005, 578.153, 588.813, 577.226, 570.282 | 577.6895 | 7 | 2 | 19 |
| 21A | 0 | 1800 | 1065.941, 380.923, 1084.822, 373.027, 1077.039, 376.496 | 723.432 | 7 | 2 | 16 |
| 22B | 0 | 1800 | 61.663, 231.346, 64.405, 60.687, 55.96, 75.833 | 63.034 | 7 | 2 | 16 |
| 23A | 0 | 4965 | 177.689, 84.116, 84.563, 97.946, 86.642, 86.272 | 86.457 | 7 | 2 | 17 |
| 24B | 0 | 4965 | 78.508, 76.482, 71.931, 58.912, 71.789, 65.496 | 71.86 | 7 | 2 | 17 |
| 29A | 500 | 1800 | 1628.118, 965.854, 1583.418, 1597.72, 1421.832, 1597.374 | 1590.396 | 7 | 2 | 16 |
| 30B | 500 | 1800 | 567.821, 580.232, 589.709, 583.82, 580.081, 573.984 | 580.1565 | 7 | 2 | 16 |
| 31A | 500 | 4965 | 601.316, 586.487, 583.64, 583.737, 583.62, 593.605 | 585.112 | 7 | 2 | 19 |
| 32B | 500 | 4965 | 589.492, 588.586, 593.055, 561.992, 580.909, 587.467 | 588.0265 | 7 | 2 | 19 |

All clock values use ms from the original request time (zero). The ID column gives the unique eight-character prefix of each reservation UUID. Seq is the matched fixture sequence. Read is the observation immediately before the decision. Timer lists the requested deadline, guarded deadline, prior timer and retained timer in that order. Resume lists the opening time and the next observation. Attempt is the time argument supplied to the governor. Start is the locked time. Lag, Permit and Page are durations.

| Press | ID | Seq | Due | Read | Timer | Resume | Attempt | Start | Lag | Permit | Page |
| --- | --- | ---: | ---: | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |
| 5A.1 | 36ccd991 | 8 | 4 | 5 | 4/1005/3186/1005 | 308/309 | 308 | 310 | 306 | 1 | 0 |
| 5A.2 | fd5e8629 | 9 | 2 | 3 | 2/1003/3184/1003 | 1003/1005 | 1003 | 1005 | 1003 | 0 | 1 |
| 5A.3 | 8a132036 | 10 | 4 | 5 | 4/1005/313/313 | 266/267 | 266 | 268 | 264 | 1 | 1 |
| 5A.4 | 2bc50c6d | 11 | 3 | 4 | 3/1004/3183/1004 | 1005/1006 | 1005 | 1007 | 1004 | 1 | 2 |
| 5A.5 | c5d76e4a | 12 | 3 | 3 | 3/1003/299/299 | 255/257 | 255 | 257 | 254 | 0 | 2 |
| 5A.6 | 25e1139d | 13 | 2 | 3 | 2/1003/1060/1003 | 1005/1007 | 1005 | 1007 | 1005 | 0 | 1 |
| 6B.1 | c1a05926 | 8 | 2 | 3 | none | none | 3 | 3 | 1 | 1 | 1 |
| 6B.2 | ee408455 | 10 | 2 | 3 | none | none | 3 | 3 | 1 | 0 | 1 |
| 6B.3 | cc391f38 | 11 | 4 | 5 | none | none | 5 | 5 | 1 | 1 | 1 |
| 6B.4 | e3dd7783 | 12 | 4 | 4 | none | none | 4 | 5 | 1 | 1 | 1 |
| 6B.5 | 3cc8d2e4 | 13 | 6 | 8 | none | none | 8 | 8 | 2 | 1 | 1 |
| 6B.6 | 8c63690d | 14 | 7 | 8 | none | none | 8 | 9 | 2 | 1 | 2 |
| 7A.1 | f8477c33 | 9 | 6 | 7 | 6/1007/18/18 | 19/21 | 19 | 21 | 15 | 0 | 1 |
| 7A.2 | d80e58c2 | 10 | 4 | 5 | 4/1005/18/18 | 19/20 | 19 | 21 | 17 | 0 | 1 |
| 7A.3 | 0732c33d | 11 | 5 | 6 | 5/1006/23/23 | 25/26 | 25 | 26 | 21 | 1 | 1 |
| 7A.4 | 675d1f93 | 12 | 7 | 9 | 7/1009/17/17 | 17/19 | 17 | 20 | 13 | 1 | 1 |
| 7A.5 | c11e1da7 | 14 | 5 | 6 | 5/1006/14/14 | 14/16 | 14 | 16 | 11 | 1 | 1 |
| 7A.6 | ab9b1050 | 15 | 3 | 3 | 3/1003/20/20 | 22/23 | 22 | 24 | 21 | 1 | 1 |
| 8B.1 | 250c2b6e | 9 | 6 | 7 | none | none | 7 | 7 | 1 | 0 | 1 |
| 8B.2 | 7d9d3363 | 10 | 6 | 7 | none | none | 7 | 8 | 2 | 1 | 1 |
| 8B.3 | eacb2770 | 11 | 3 | 3 | none | none | 3 | 4 | 1 | 0 | 1 |
| 8B.4 | 052c6008 | 12 | 5 | 6 | none | none | 6 | 7 | 2 | 1 | 2 |
| 8B.5 | 11c55351 | 13 | 6 | 6 | none | none | 6 | 7 | 1 | 1 | 1 |
| 8B.6 | eb377343 | 15 | 6 | 7 | none | none | 7 | 8 | 2 | 0 | 2 |
| 13A.1 | fdb497f6 | 8 | 4 | 4 | 4/1004/3191/1004 | 1006/1008 | 1006 | 1008 | 1004 | 0 | 504 |
| 13A.2 | f1f8c80f | 9 | 4 | 5 | 4/1005/3193/1005 | 1007/1011 | 1007 | 1012 | 1008 | 1 | 502 |
| 13A.3 | e4abad07 | 10 | 7 | 9 | 7/1009/3182/1009 | 1010/1012 | 1010 | 1013 | 1006 | 1 | 505 |
| 13A.4 | 814ffad1 | 11 | 2 | 3 | 2/1003/3192/1003 | 1003/1005 | 1003 | 1007 | 1005 | 1 | 504 |
| 13A.5 | b441fc97 | 12 | 3 | 4 | 3/1004/3183/1004 | 949/950 | 949 | 951 | 948 | 1 | 504 |
| 13A.6 | 618dcfcf | 13 | 2 | 3 | 2/1003/3182/1003 | 1003/1005 | 1003 | 1005 | 1003 | 1 | 503 |
| 14B.1 | 1883311c | 8 | 2 | 3 | none | none | 3 | 3 | 1 | 1 | 504 |
| 14B.2 | 276120e1 | 9 | 2 | 3 | none | none | 3 | 3 | 1 | 1 | 504 |
| 14B.3 | 0ed08ed2 | 10 | 5 | 7 | none | none | 7 | 7 | 2 | 1 | 502 |
| 14B.4 | a9e715fb | 11 | 4 | 4 | none | none | 4 | 5 | 1 | 1 | 505 |
| 14B.5 | d02f7c14 | 12 | 3 | 4 | none | none | 4 | 5 | 2 | 1 | 505 |
| 14B.6 | 62fee854 | 13 | 6 | 7 | none | none | 7 | 7 | 1 | 1 | 504 |
| 15A.1 | 483f4a89 | 8 | 4 | 5 | 4/1005/17/17 | 19/21 | 19 | 21 | 17 | 1 | 503 |
| 15A.2 | 37b35cce | 9 | 3 | 4 | 3/1004/22/22 | 22/23 | 22 | 24 | 21 | 1 | 504 |
| 15A.3 | b8a005a8 | 10 | 8 | 9 | 8/1009/20/20 | 22/23 | 22 | 23 | 15 | 1 | 502 |
| 15A.4 | 6f63263f | 11 | 6 | 7 | 6/1007/26/26 | 29/30 | 29 | 31 | 25 | 0 | 504 |
| 15A.5 | 95d3c419 | 13 | 3 | 4 | 3/1004/20/20 | 20/21 | 20 | 22 | 19 | 1 | 503 |
| 15A.6 | 6f1ba10b | 15 | 4 | 5 | 4/1005/19/19 | 21/25 | 21 | 25 | 21 | 262 | 502 |
| 16B.1 | 2031c742 | 8 | 9 | 9 | none | none | 9 | 10 | 1 | 5 | 505 |
| 16B.2 | dfaf753f | 9 | 4 | 5 | none | none | 5 | 5 | 1 | 0 | 503 |
| 16B.3 | ff0185cf | 10 | 5 | 6 | none | none | 6 | 7 | 2 | 0 | 504 |
| 16B.4 | e6c4e938 | 11 | 4 | 5 | none | none | 5 | 6 | 2 | 0 | 505 |
| 16B.5 | 6d814421 | 12 | 4 | 5 | none | none | 5 | 6 | 2 | 0 | 503 |
| 16B.6 | 79e69f6d | 15 | 3 | 4 | none | none | 4 | 5 | 2 | 1 | 504 |
| 21A.1 | 2e459c04 | 8 | 3 | 4 | 3/1004/3192/1004 | 1005/1008 | 1005 | 1009 | 1006 | 0 | 1 |
| 21A.2 | 6dbaa689 | 9 | 7 | 8 | 7/1008/313/313 | 315/317 | 315 | 317 | 310 | 0 | 1 |
| 21A.3 | 7dde44f8 | 10 | 7 | 9 | 7/1009/996/996 | 996/1000 | 996 | 1002 | 995 | 1 | 1 |
| 21A.4 | 9351aef8 | 11 | 7 | 9 | 7/1009/293/293 | 295/297 | 295 | 299 | 292 | 1 | 1 |
| 21A.5 | 53efc4dd | 12 | 6 | 7 | 6/1007/998/998 | 999/1002 | 999 | 1003 | 997 | 1 | 2 |
| 21A.6 | 895a545e | 13 | 6 | 7 | 6/1007/293/293 | 295/299 | 295 | 300 | 294 | 2 | 1 |
| 22B.1 | 3d14c8c5 | 8 | 5 | 6 | none | none | 6 | 6 | 1 | 0 | 1 |
| 22B.2 | 85137b61 | 10 | 3 | 3 | none | none | 3 | 4 | 1 | 157 | 1 |
| 22B.3 | c6365ad4 | 11 | 3 | 3 | none | none | 3 | 4 | 1 | 0 | 1 |
| 22B.4 | 46949992 | 12 | 5 | 6 | none | none | 6 | 7 | 2 | 0 | 1 |
| 22B.5 | ef5010ca | 13 | 3 | 3 | none | none | 3 | 4 | 1 | 1 | 1 |
| 22B.6 | 10912b17 | 14 | 4 | 5 | none | none | 5 | 5 | 1 | 1 | 1 |
| 23A.1 | ff04be56 | 9 | 3 | 4 | 3/1004/18/18 | 18/19 | 18 | 20 | 17 | 104 | 0 |
| 23A.2 | d16dbff9 | 10 | 3 | 4 | 3/1004/29/29 | 31/32 | 31 | 32 | 29 | 0 | 1 |
| 23A.3 | d29cc11a | 11 | 2 | 3 | 2/1003/23/23 | 24/26 | 24 | 27 | 25 | 0 | 1 |
| 23A.4 | 43f9ccd6 | 12 | 4 | 5 | 4/1005/26/26 | 28/30 | 28 | 30 | 26 | 0 | 1 |
| 23A.5 | 681bfbf3 | 13 | 4 | 5 | 4/1005/28/28 | 29/31 | 29 | 31 | 27 | 1 | 1 |
| 23A.6 | 0d835fce | 15 | 5 | 7 | 5/1007/16/16 | 17/19 | 17 | 20 | 15 | 1 | 1 |
| 24B.1 | adda9545 | 9 | 5 | 6 | none | none | 6 | 7 | 2 | 1 | 1 |
| 24B.2 | 64d8d230 | 10 | 9 | 11 | none | none | 11 | 11 | 2 | 0 | 1 |
| 24B.3 | 76526a61 | 11 | 4 | 5 | none | none | 5 | 6 | 2 | 1 | 1 |
| 24B.4 | 422d784c | 12 | 3 | 4 | none | none | 4 | 4 | 1 | 0 | 1 |
| 24B.5 | ffbdcd1c | 13 | 4 | 5 | none | none | 5 | 6 | 2 | 1 | 2 |
| 24B.6 | 6c42d338 | 15 | 5 | 6 | none | none | 6 | 7 | 2 | 1 | 1 |
| 29A.1 | 3de65331 | 8 | 6 | 7 | 6/1007/3184/1007 | 1008/1021 | 1008 | 1022 | 1016 | 1 | 514 |
| 29A.2 | f8d931de | 9 | 6 | 7 | 6/1007/3181/1007 | 384/388 | 384 | 388 | 382 | 0 | 502 |
| 29A.3 | 28248515 | 10 | 6 | 7 | 6/1007/3182/1007 | 1008/1011 | 1008 | 1012 | 1006 | 1 | 502 |
| 29A.4 | 5329e221 | 11 | 4 | 6 | 4/1006/3188/1006 | 1006/1010 | 1006 | 1011 | 1007 | 1 | 504 |
| 29A.5 | 21ffdd93 | 12 | 6 | 7 | 6/1007/3191/1007 | 838/840 | 838 | 841 | 835 | 1 | 504 |
| 29A.6 | bfc72fd8 | 13 | 4 | 5 | 4/1005/3189/1005 | 1007/1011 | 1007 | 1012 | 1008 | 1 | 503 |
| 30B.1 | d71ecb81 | 8 | 2 | 3 | none | none | 3 | 3 | 1 | 1 | 503 |
| 30B.2 | a308bbd8 | 10 | 4 | 5 | none | none | 5 | 6 | 2 | 1 | 503 |
| 30B.3 | 7f06f7d1 | 11 | 7 | 8 | none | none | 8 | 9 | 2 | 1 | 505 |
| 30B.4 | c927cb8e | 12 | 5 | 6 | none | none | 6 | 6 | 1 | 1 | 504 |
| 30B.5 | 6d608a47 | 13 | 6 | 8 | none | none | 8 | 8 | 2 | 0 | 504 |
| 30B.6 | 7a43a32c | 14 | 5 | 6 | none | none | 6 | 7 | 2 | 1 | 503 |
| 31A.1 | 3dde1926 | 8 | 7 | 9 | 7/1009/10/10 | 14/15 | 14 | 16 | 9 | 1 | 506 |
| 31A.2 | 4c006ac5 | 9 | 6 | 7 | 6/1007/16/16 | 18/19 | 18 | 19 | 13 | 1 | 505 |
| 31A.3 | 4bfff247 | 10 | 5 | 7 | 5/1007/18/18 | 19/20 | 19 | 21 | 16 | 1 | 502 |
| 31A.4 | f884468a | 11 | 6 | 6 | 6/1006/17/17 | 18/19 | 18 | 19 | 13 | 0 | 504 |
| 31A.5 | b86bfc29 | 13 | 6 | 7 | 6/1007/17/17 | 19/20 | 19 | 20 | 14 | 1 | 504 |
| 31A.6 | 99fcb500 | 15 | 7 | 8 | 7/1008/23/23 | 25/26 | 25 | 27 | 20 | 0 | 504 |
| 32B.1 | cde69227 | 8 | 7 | 9 | none | none | 9 | 10 | 3 | 1 | 504 |
| 32B.2 | 88fe84b5 | 9 | 6 | 7 | none | none | 7 | 8 | 2 | 1 | 505 |
| 32B.3 | a03b0c8b | 10 | 6 | 7 | none | none | 7 | 7 | 1 | 0 | 505 |
| 32B.4 | ba39557a | 11 | 2 | 3 | none | none | 3 | 3 | 1 | 0 | 502 |
| 32B.5 | fa1736eb | 12 | 6 | 7 | none | none | 7 | 8 | 2 | 0 | 504 |
| 32B.6 | 76e94de0 | 15 | 3 | 4 | none | none | 4 | 5 | 2 | 0 | 505 |

</details>

### Reproduce the timings

Use the repository root with its locked dependencies, Node 24.24.0 on PATH and Python 3 on macOS. Run the following block twice, using the new output directory it creates each time. It reads the A commit and B Git blob, creates a new private home per launch and writes JSON Lines to a new temporary directory. The first four launches at each delay use the exact entry bytes. The next four add observations only. The local copies of the Python body are identical. Each wrote its own `matched.jsonl` in `verified/` or `replica/`. In each record, `keys` contains the key timestamp, unique title, actual interval and elapsed time. `events` contains the fixture's sequence numbers, operations and costs. `rows` contains the clock samples, IDs, timer choices, permits and starts.

<details>
<summary>Run one set of 16 offline launches</summary>

```sh
out=$(mktemp -d)
python3 - > "$out/matched.jsonl" <<'PY'
from pathlib import Path
from statistics import median
import errno, fcntl, hashlib, json, os, pty, select, shutil, struct, subprocess, tempfile, termios, time

repo = Path.cwd()
fixtures = repo / "test/pty/fixtures"
template = json.loads((fixtures / "issues.json").read_text())[0]
node = Path(shutil.which("node")).resolve()
assert subprocess.check_output([node, "-v"]).strip() == b"v24.24.0"
def git(obj):
    return subprocess.check_output(["git", "show", obj])
entries = {"A": git("77edd451fa04042505ab3989e189dab536c672d4:index.mjs"), "B": git("f63a160f2fa5b80117dddfb47b5a560cb793a988")}
manifest = git("77edd451fa04042505ab3989e189dab536c672d4:package.json")
assert (repo / "package.json").read_bytes() == manifest
assert (repo / "node_modules").is_dir() and os.access(fixtures / "gh", os.X_OK)
def observed(raw):
    source = raw.decode()
    def inject(anchor, before="", after=""):
        nonlocal source
        assert source.count(anchor) == 1, anchor
        source = source.replace(anchor, before + anchor + after)
    inject("const IS_MAIN = detectMainModule();", after="""
const rows = [];
let last;
function record(type, more) { rows.push({type, at: Date.now(), ...more}); }
function decisionAt(origin, key, manual, d, original) {
  last = null;
  if (key !== "issues") return;
  last = d.reservationId;
  record(origin, {manual, id: last, original, due: d.notBefore, status: d.status});
}
process.on('exit', () => writeFileSync(process.env.HOME + '/trace', JSON.stringify(rows)));
""")
    inject("const request = manualRefreshRequest(refreshIntent(input));", after='record("key", {input});')
    inject("...sharedLaneEvidence(decision),\n      });",
           after='decisionAt("new", key, manual, decision, nowMs);')
    inject("Object.assign(item, sharedLaneEvidence(decision.value));",
           after='decisionAt("resume", key, item.manual, decision.value, nowMs);')
    inject("wakeScheduler.arm(kind, wakeAt, run);", before="const previous = wakeScheduler.at(kind);",
           after="""if (kind === "data") {
  record("timer", {id:last, requested:at, previous, wakeAt, retained:wakeScheduler.at(kind)});
  last = null;
}""")
    inject("function startReservation(scope, reservationId, nowMs) {",
           after='record("attempt", {id:reservationId, sample:nowMs}); last=null;')
    inject("reservation.startedAt = at;", after='record("start", {id:reservationId, locked:at});')
    inject("const permit = identityCoordinator && !local", before="const queued = Date.now();\n")
    inject("const startedAt = requestNow();",
           after='record("permit", {id:bound?.receiptCapability?.reservationId, operation, queued, acquired:startedAt});')
    inject('const pending = executeChild("gh", args, {',
           before='record("dispatch", {id:dispatchCapability?.reservationId, operation});')
    return source.encode()

def wall():
    return time.time_ns() / 1e6
def mono():
    return time.monotonic_ns() / 1e6
def run(home, build, delay, spacing, trace):
    raw = entries[build]
    (home / "index.mjs").write_bytes(observed(raw) if trace else raw)
    (home / "package.json").write_bytes(manifest)
    (home / "node_modules").symlink_to((repo / "node_modules").resolve())
    state, src = home / "state.json", home / "sources.json"
    def publish(issue):
        temp = home / "next"
        temp.write_text(json.dumps({"repositories":{"acme/widget":{"sources":{"issues":[issue],"prs":[]}}}}))
        temp.replace(src)
    publish(template)
    now = int(wall())
    budget = dict(limit=10000, remaining=10000, used=0, resetMs=now+600000)
    state.write_text(json.dumps(dict(createdAt=now, core=budget, graphql=budget,
        events=[], delayByCommand={"graphql-data":delay})))
    env = dict(HOME=str(home), GH_CONFIG_DIR=str(home), XDG_CONFIG_HOME=str(home),
        PATH=f"{fixtures}:{node.parent}:/usr/bin:/bin:/usr/sbin:/sbin", TERM="xterm-256color",
        LANG="en_US.UTF-8", GH_GLANCE_FIXTURE_STATE=str(state), GH_GLANCE_ATTENTION_FILE=str(src),
        GH_GLANCE_FIXTURE_LOG=str(home / "calls"), GH_GLANCE_FIXTURE_PANE="timing",
        GH_GLANCE_ICONS="unicode", GH_GLANCE_NO_ANIMATION="1", GH_GLANCE_GITHUB_STATUS="off")
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 22, 120, 0, 0))
    stream = bytearray()
    def read(until, target=None, offset=0):
        while mono() < until:
            if not select.select([master], [], [], max(0, until-mono())/1000)[0]:
                break
            try:
                data = os.read(master, 65536)
            except OSError as e:
                if e.errno != errno.EIO: raise
                break
            if not data: break
            stream.extend(data)
            if target and stream.find(target.encode(), offset) >= 0:
                return mono()
        if target:
            raise RuntimeError(target, stream[-400:])
    def press(key, title):
        offset = len(stream)
        at = wall()
        start = mono()
        assert os.write(master, key) == 1
        end = read(start + 30000, title, offset)
        return end, dict(at=at, title=title, ms=round(end-start, 3))
    start = mono()
    proc = subprocess.Popen([node, "index.mjs", "--repo", "acme/widget", "--tab", "actions", "--refresh", "5"],
        stdin=slave, stdout=slave, stderr=slave, cwd=home, env=env, start_new_session=True)
    os.close(slave)
    try:
        read(start + 8000)
        end, switch = press(b"2", template["title"])
        keys = []
        for i in range(1,7):
            read(end + spacing)
            title = f"Updated row {i:03d}"
            publish(dict(template, number=9100+i, title=title, updatedAt=f"2026-09-10T00:00:0{i}Z"))
            previous = end
            end, record = press(b"r", title)
            keys.append(dict(record, interval=round(end-record["ms"]-previous, 3)))
        read(end + 1100)
        os.write(master, b"q")
        read(mono()+10000)
        code = proc.wait(timeout=5)
        enter, leave = (stream.count(b"\x1b[?1049" + c) for c in (b"h", b"l"))
        assert code == 0 and enter == leave and enter > 0, (code, enter, leave)
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=10)
        os.close(master)
    fixture = json.loads(state.read_text())
    events = fixture["events"]
    for event in events:
        argv = event.pop("argv", [])
        event["operation"] = event.get("graphqlOperation") or next(
            (v for v in argv if v.startswith("repos/") or v in ("user","rate_limit")), argv[0])
    rows = json.loads((home / "trace").read_text()) if trace else []
    return dict(build=build, sha256=hashlib.sha256(raw).hexdigest(), delay=delay, trace=trace, spacing=spacing,
        switch=switch, keys=keys, median=median(k["ms"] for k in keys), elapsed=round(mono()-start, 3),
        code=code, enter=enter, leave=leave, events=events, rows=rows,
        charged={r:fixture[r]["used"] for r in ("core","graphql")})

for delay in (0, 500):
    for spacing, trace, builds in ((1800, False, "ABBA"), (1800, True, "AB"), (4965, True, "AB")):
        for build in builds:
            with tempfile.TemporaryDirectory(prefix="timing-") as root:
                result = run(Path(root), build, delay, spacing, trace)
            print(json.dumps(result, separators=(",",":")), flush=True)
PY
printf '%s\n' "$out/matched.jsonl"
```

</details>

To calculate the six comparison rows, set `first` and `repeat` to the two output directory paths. Run the following in the same shell.

```sh
python3 - "$first/matched.jsonl" "$repeat/matched.jsonl" <<'PY'
from pathlib import Path
from statistics import median
import json, sys

first, repeat = [[json.loads(line) for line in Path(name).read_text().splitlines()] for name in sys.argv[1:]]
for delay in [0, 500]:
    for label, runs in [("First", first), ("Repeat", repeat), ("Combined", first + repeat)]:
        a, b = [[median(k["ms"] for k in r["keys"]) for r in runs
                 if r["build"] == build and r["delay"] == delay and not r["trace"]] for build in "AB"]
        original, candidate = median(a), median(b)
        print(delay, label, original, candidate, original-candidate, original/candidate, max(a)-min(a))
PY
```

## Review and decisions

- **P1, PR1, PR2 and PR3 resolved.** The planning reviews resulted in portable Node 22 entry instrumentation, the overlap check, real multi-pane controls and separate attribution of events, reservation IDs and launch medians. These requirements remained in the implementation.
- **QA-M1 resolved.** One independent reviewer read the staged diff against `77edd45` before the implementation explanation. The first candidate tree was `df7660b445732cfa97fe4a7f01d3cfda3e724acf`. The reviewer approved the runtime and identified a test race. An earlier liveness wake can cross the deadline during the read (`index.mjs:23539-23564`). In `early-wake-red.log`, the test probe missed a wake that opened 3 ms early. The probe now selects the first eligible observation or sample and keeps the original early time when the crossing happens naturally (`test/pty/standalone-refresh-timing.test.mjs:30-57`, `test/pty/standalone-refresh-timing.test.mjs:216-246`). The two replay cases in `early-wake-green.log` passed. The reviewer rechecked the staged tree and approved the full change. I reran the new file on both entries on all three Node versions. The initial test file's results are historical.
- **QA-L1 resolved.** Lint found an unused argument when the test omitted command arguments from debug output. The test now skips formatting unless debugging is enabled and explicitly discards that argument (`test/pty/standalone-refresh-timing.test.mjs:182`). The lint and syntax checks passed after the repair. The reviewer approved tree `daaeaf44e48c07e833eed161e4c219410598161d` and confirmed that the integration update changed no task inputs. This edit required new test-file checks. The measured executable did not change.
- The reviewer had one read-only slot, a five-minute initial budget, a three-minute recheck and two further two-minute reviews of the lint repair and the combined checkout. The status tests received a four-minute review and a three-minute recheck. The reviewer used a further five-minute budget for the priority change and four minutes for its recovery check. A final five-minute review covered the change to how the caller retains a request ID. The assignment covered the source and test diff, plan, research, callers, recovery and local contracts. It ended with cited findings and a decision. No reviewer edits, services or test execution. One owner implemented, verified and integrated locally.
- **Simplification.** I checked the complete change for reuse, quality and efficiency. Both readers use one named decision and the existing governor clock. Their wait and failure actions remain separate because a new request and a queued item have different cleanup and wake responsibilities. The PTY tests reuse the capture, condition wait, ledger lock, core hold and text count helpers. The observation code stays in the tests. The changed hot path has one clock read for a scheduled result and none for an unscheduled result. The new governor tests use the shared fixture and the public receipt dispatch operation. I removed the test-specific wrapper around admission. The scheduler checks for an earlier owner only for a due standalone background tab. It caches the result per resource for the current pass. This adds no file read and avoids repeated scans of up to 512 reservations (`index.mjs:3529-3540`, `index.mjs:4732-4734`). After the last review I checked the four-file diff again. The final pass needed no more edits. A skipped request uses the existing ID argument and cancellation path. The default allocator still creates one ID per request. The executable change invalidated the earlier measurements, compatibility, mutation and suite results.

## Deviations

- The plan sets the wake opening time to the deadline minus 1 ms when an eligible wake arrives. QA-M1 also accepts a genuinely earlier opening when the read itself crosses the deadline. The assertions still require an early opening, a reached deadline and the correct first action.
- During fixture setup I corrected two assumptions before changing the runtime. An Issues page costs two GraphQL units, and a successful fixture end can omit `failed`. The first T3 and T4 setup failures were excluded from the timing proof. The first shared deadline can cap the local poll until publication (`index.mjs:16755-16758`). T4 therefore checks the effective poll at admission and the replacement deadline after publication. The running Actions fixture keeps the five-second schedule.

### Pagination replay and historical control

**QA-M2, rejected as a clock regression.** The first full run with coverage reported 299 passes, one failure and one skip. The failure was the missing cursored call at `test/pty/adaptive-polling.test.mjs:277-319`. I kept the original failure in `phase-pty.log` and the saved terminal, final screen and calls in `pty-evidence/adaptive-polling.test.mjs-67078/capture-008/`.

The test sent 45 writes at 80 ms intervals. The terminal showed only the 40 successive selections from `#1000` to `#1039`, ending on index 39 in the first 50 rows. The first page loaded and the process exited 0. No request reached the new admission check for page two. Demand begins at index 40 (`index.mjs:2716`, `index.mjs:2728-2754`, `index.mjs:20839-20888`). The capture does not establish why five writes did not produce visible movements.

- I repeated the original test with V8 coverage using A, the clock-only build, the clock-only build, A. All four passed. Their individual V8 reports each recorded 45 calls to `moveSelection` and `demandPages`, with two calls to `fetchIssues`. The selection was `node --test --test-concurrency=1 --test-timeout=900000 --test-name-pattern='PAGE-01 scrolling toward the end' test/pty/adaptive-polling.test.mjs`, with a fresh `NODE_V8_COVERAGE` directory per run. Only A used the entry override.
- I also ran a local boundary control (`node "$EV/boundary.mjs"`). Both builds stayed on page one after 40 movements. A single additional `j` reached `#1040`, fetched the next cursor once and showed `Issues (100+)`. I left the scrolling test and input handling unchanged.
- The skip at `test/pty/governor.test.mjs:381-412` required the historical CLI. I extracted the unmodified entry, manifest and lockfile from `v0.15.2` at `631c991b86fc735101b551ad56b8a1ed2d2b59c0` into a private directory. I ran `npm ci --offline --omit=dev --ignore-scripts --no-fund --no-audit` there and confirmed version 0.15.2. The historical negative control passed separately. The complete rerun supplied its entry through `GH_GLANCE_BASELINE_ENTRY`.

### Two status tests needed a real future slot

**QA-M3, resolved.** The second full run passed 300 of 301 cases, including pagination and the historical control. The failure in `integrated-pty.log` showed a warm Actions request with an `If-None-Match` header and a transition from “Watching probing” to “Watching”. The check at the original `test/pty/status.test.mjs:618` expected “Watching next”. The saved capture did not record the deadline. The original fixture let a random startup phase decide whether it was in the future (`index.mjs:3363-3375`, `index.mjs:3594-3602`). An already eligible automatic refresh of warm data stays quiet (`index.mjs:21557-21573`, `index.mjs:22993-22998`).

In this section B denotes the clock-only build under diagnosis. I replayed both status views through disposable copies. The probe selected a valid lease UUID with a known offset in the actual epoch and saved observations on exit. It left the clock, grant and dispatch logic intact. With a zero offset, A encountered a check 1 ms past its deadline and started 1,005 ms late. That false wait made the original display assertion pass. B encountered a check 2 ms past its deadline and started in the same turn. The original assertion failed in exactly the way seen in the full run. The matching screen-reader test also failed on a due slot. At 3,000 ms the original display test passed on B with 1,969 ms left to wait.

The plan expected both tests to exercise a future reservation. I added setup in `test/pty/status.test.mjs:599-600` and `test/pty/status.test.mjs:1219` using the existing 4.5-second core hold under the fixture ledger lock (`test/pty/ci-admission.mjs:31-43`). This keeps the original assertions and checks for exactly one Actions request in the first case. Both views passed at both ends of the startup range, 0 and 5,000 ms. All four automatic reservations started 4 or 5 ms after their deadlines in the first replay. The traces and commands are in the private evidence directory (`probe-status.py`, `check-status-traces.log`, `before-*.json`, `after-*.json`). The independent reviewer confirmed the setup fix on tree `6370ca9e730bb4654e25443d45453cfdee9ac17e`.

**QA-M4, resolved.** Review of the screen-reader test found that an earlier automatic “Checking” could satisfy its assertion for the later manual key. I confirmed that a disposable executable showing automatic loading to screen readers passed that test (`mutation-reader-pre-fix.log`). The test now counts that word in the capture immediately before sending `r`, requires zero and retains the original positive assertion (`test/pty/status.test.mjs:1226-1249`). Both test adjustments are confined to the two scenarios that exercise deferred status. No shared fixture, status rendering or timing policy changed.

I ran `python3 -B "$EV/mutate-status.py"` against the revised tests. Each isolated mutation failed its intended assertion. Publishing automatic loading to a screen reader gave one occurrence before the key at line 1247. Discarding the deferred status removed “Checking” after the wait at line 622. Suppressing manual loading failed the positive assertion at line 1249. Both cases passed on the candidate and the original build without these mutations using `node --test --test-concurrency=1 --test-name-pattern='a future adapted check|linear screen-reader polling omits' test/pty/status.test.mjs`. For A, I also supplied `GH_GLANCE_CAPTURE_ENTRY="$EV/A/index.mjs"`. The final screen-reader case passed with both startup extremes. The reviewer approved the status corrections on the staged source tree `0406bfb41170a277be815ebc6c9da38980d284c7` and confirmed QA-M1, QA-M3 and QA-M4 were resolved.

On the reviewed build, all three broken copies failed at the same assertions, and both restored tests passed. I repeated both views at 0 and 5,000 ms phase offsets. The actual decisions were 3,177 to 3,968 ms early. All four automatic requests waited and started 4 to 7 ms after the deadline (`verified-status-check.log`). The timing tests and these checks used only the local CLI fixtures.

### Preserve the first active request after a reset

**QA-M5, resolved.** The third full terminal run passed 300 of 301 cases, including all earlier failure cases. Three Security requests preceded the shared active Actions request on the same core budget after reset (`final-pty.log`, `test/pty/throttle.test.mjs:340-355`). The plan called for a clock change at the two readers and required active priority to survive. The check on that priority exposed an assumption in the scheduler. Once a prior request has a reservation, it is absent from the next priority pass. The lane can open while that request is still waiting for its pane to wake. Changing just the clock exposes that gap.

I reproduced the sequence with the original reset fixture (`test/pty/throttle.test.mjs:243-364`). A disposable entry selected valid lease IDs with a zero phase in the new epoch and recorded events. With no artificial pause, both builds granted Security a slot while Actions still had an earlier scheduled slot. On the clock-only candidate, Actions received the first core slot 1 ms after publication, Security took the next slot at 903 ms and sent the first request at 911 ms. Actions sent its request at 1,717 ms. On A the stale comparison delayed Security and the active request won. Holding the Actions pane for 1,700 ms before start made both builds fail. Holding it after the locked start on the clock-only build also failed. The receipt was still empty. See `reset-{A,B}-0-{0,1700}.log`, `reset-transport-B-3500-1700.log` and the matching pane traces.

The existing contract puts active requests ahead of background work (`docs/decisions/0003-file-backed-api-coordination.md:112-117`, `docs/decisions/0003-file-backed-api-coordination.md:171-174`). I kept the original test. In the existing background admission check, an earlier live slot in the same epoch now keeps its turn through the first charged dispatch. A different resource stays available. A genuinely future slot still uses its own deadline. A due background intent that yields retains its identity and gets a one-second retry. Any earlier planning pass can schedule it as soon as the condition clears (`index.mjs:3529-3540`, `index.mjs:3618-3629`, `index.mjs:6990-7019`). There is no new queue or stored field.

I ran `node --test --test-concurrency=1 --test-name-pattern='a due background tab waits' test/governor.test.mjs`. Before the change the second tab was already scheduled (`priority-red.log`). After the change it waited until dispatch, with no delay for the response. A concurrent GraphQL request could proceed. The original CLI test and three replays passed on the first repair and the reviewed build.

| Reviewed replay | Actions first dispatch | Next Security grant | First Security dispatch |
| --- | ---: | ---: | ---: |
| Zero startup phase | 1,024 | 1,067 | 1,716 |
| Same phase, 1,700 ms pause before locked start | 2,732 | 2,775 | 3,486 |
| 3,500 ms phase, 1,700 ms pause after locked start | 2,870 | 2,883 | Capture ended after the grant |

Times are ms from the new core budget observation. The added observations and pauses stayed in private copies. The commands in the original worktree were `python3 -B "$EV/probe-reset.py" C 0 0 verified-C-0-0`, then the same command with `C 0 1700 verified-C-0-1700`, then `python3 -B "$EV/probe-reset-transport.py" C 3500 1700 verified-transport-C-3500-1700`. In these scripts A denotes the original, B the clock-only build and C the build under verification after the priority change. The same offset is selected at each launch. The observer publication time within a second still varies. The untouched run used `node --test --test-concurrency=1 --test-name-pattern='a real reset gets one fresh probe' test/pty/throttle.test.mjs`.

### Recover from a lost reservation

**QA-P1, resolved.** Review of tree `0a832b7d145ad27f1cb38b5b35e6e324fcdf79b2` found a problem with the first priority repair. A setup request refused by a live probe could lose the ID required for cancellation. A heartbeat could keep that unused slot ahead of background work for the whole hour. Two tests failed because Security remained waiting, one after publication within the same epoch and one after a heartbeat (`priority-recovery-red.log`).

The first repair passed the intent ID through the shared admission response. QA-M6 below explains why the final version keeps it with the caller that needs to cancel (`index.mjs:18430-18433`, `index.mjs:18460-18469`). The refusal test uses the real setup operation and probe. It observes no setup call, one live Security reservation and no leftover charge from setup. The heartbeat test leaves an unused slot in the ledger. Its priority expires after one phase window. Its charge remains (`test/governor.test.mjs:445-489`).

The five-second limit reuses the startup phase window (`index.mjs:3088`). A live pane that falls more than five seconds behind before starting may lose its turn to background work. This bounds the effect of a missed cancellation. A started request keeps its turn until the first dispatch, expiry of the receipt or loss of the live lease. No background request skips the budget, lane or locked start checks.

The independent reviewer approved the initial repair on tree `127d8bbf60e9689ecf1832a614cc0cc017071194` after checking the real callers and the failure evidence. The 14 focused priority, cancellation and retention checks passed without skips (`priority-recovery-controls.log`).

All 22 additional scheduling checks passed (`node "$EV/verified/lane-checks.mjs"`). These include the 4,999 and 5,000 ms boundary, a stale epoch, a rollback, receipt expiry, lease expiry and release, and manual, active and tab-switch progress.

I ran `EV="$EV/verified" python3 -B "$EV/verified/mutate-priority.py"` against private copies. Ignoring scheduled work failed at `test/governor.test.mjs:425`. Holding the unrelated quota failed at line 431. Ignoring the empty receipt failed at line 437. Waiting for the response failed at line 440. Dropping the cancellation ID failed at line 465. Letting a renewed lease keep priority forever failed at line 485. After removing the overrides, all 14 cases passed again (`verified-restored-lanes.log`).

### Preserve the collector retry limit

**QA-M6, reproduced.** All 1,195 unit tests and 301 terminal tests passed on tree `127d8bbf60e9689ecf1832a614cc0cc017071194`. The two accelerated hour checks failed at 1,526,102 ms, after the simulated secondary hold. There were 11 timers and 8 polls at the 1,000-step guard (`test/efficiency.test.mjs:120-129`, `test/efficiency.test.mjs:243-264`, `scripts/measure-efficiency.mjs:402-429`, `accepted-efficiency.log`). That failure blocked acceptance.

The ten-repository replay failed at exactly the same instant with and without the priority check. Exposing an intent ID after an immediate refusal allowed the collector to inspect the scheduled slot again. The observer stayed unavailable. The trace counted 99 waits and 911 short observer timers during the hold. Exposing the reservation ID instead caused the same failure. Cancelling for all callers changed the timing of the collector's next attempts. Restoring the original admission result alone reproduced the original workload byte for byte but failed the setup cleanup test. I used disposable copies and `python3 -B "$EV/efficiency-replay.py" full:sample full:trace no-id:trace no-priority:trace reservation:trace cancel:trace no-id:paired reservation:paired cancel:paired baseline:sample`. The timer limit, workload and assertions stayed fixed.

**Correction.** `resolveGovernorAdmission` allocates the same single intent ID at the call site and passes it through the existing optional argument. It uses that ID only to cancel a wait if no returned ID is available (`index.mjs:16996-17013`, `index.mjs:18416-18433`, `index.mjs:18460-18470`). The caller doing this cleanup does not retain a request while the observer recovers. I restored the shared admission result and left the collector's retained path unchanged.

The 14 cleanup controls passed. I repeated `python3 -B "$EV/efficiency-replay.py" working:sample working:trace` and compared the two ten-repository output files against A. All three SHA-256 values were `f0af90b000f2bca1b442508ef3fbe0e8afde4e5dd7ef1e6efb0b033b767cec15`. Each sample recorded 652 requests, 80 core units, zero duplicate producers per generation and progress after reset (`m6-compare.log`). All 19 efficiency tests passed (`m6-efficiency.log`).

**Existing collector limit.** I also tested both builds with `node "$EV/retained-comparison.mjs"` using the real lease, probe and ledger (`m6-retained.log`). All four cases matched. If admission already returned a future reservation, the collector started that reservation when the claim stayed current and cancelled it when the claim changed. If a probe blocked the first immediate start, the retained collector deferred after one wait and the unstarted reservation remained scheduled at inspection on both builds (`index.mjs:18325-18368`). The added priority check gives an unstarted reservation at most five seconds of precedence. Reworking collector retries or releasing such a slot early would change the established workload. Both are outside the approved scope.

The independent reviewer approved the corrected tree `00424ce08791e3297efccb8963de70b18552db45`. The reviewer confirmed that the request ID returned with an admission still takes precedence, a started request cannot be removed by cancellation and all four retained collector comparisons match A. **QA-M6 is resolved.** The previous results on `127d8bbf60e9689ecf1832a614cc0cc017071194` remain in the private logs. I excluded that build's timing sets, which measured 13.90× and 1.85× combined, from the final comparison.

## Final verification and handoff

The implementation and tests were staged as tree `00424ce08791e3297efccb8963de70b18552db45` on `cc05d90fb8c4b1beaed0b65226e6c16a13e46bf2`. The following local commands ran in order on macOS arm64 with Node 24.24.0 and npm 11.21.3. The coverage wrapper runs `npm run test:pty` and returns that process's failure status (`test/runtime-coverage.mjs:74-89`). The historical entry came from the private installation described under QA-M2.

| Command | Exit | Result | Private log |
| --- | ---: | --- | --- |
| `npm run lint` | 0 | No warnings | `certified-lint.log` |
| `node --check index.mjs` | 0 | Syntax passed | `certified-syntax.log` |
| `npm test` | 0 | 1,195 passed | `certified-unit.log` |
| `npm run test:efficiency` | 0 | 19 passed | `certified-efficiency.log` |
| `GH_GLANCE_BASELINE_ENTRY="$EV/v0152/index.mjs" GH_GLANCE_TEST_EVIDENCE_DIR="$EV/certified-pty-evidence" RUNTIME_COVERAGE_SUMMARY="$EV/certified-pty-coverage.md" npm run test:coverage:runtime` | 0 | 301 passed | `certified-pty.log` |
| `npm run test:coverage` | 0 | 1,195 passed again | `certified-coverage.log` |

There were no skips, cancellations or pending tests. The 1,515 cases exclude the repeated coverage run and all focused reruns. The simulated 72-hour test reconciled 12,100 admissions, 1,340 interruptions and 408 resets. Unit coverage for `index.mjs` was 78.66% of lines, 86.20% of branches and 92.97% of functions. Separately, the terminal run observed 1,903 of 2,210 functions (86.11%) in 520 V8 reports.

- [x] Confirmed that the only pending changes before this handoff were the reviewed entry and three test files. The staged patch matched the copy saved before verification. The base, branch, candidate, dependency fixture and unrelated working edit were checked again.
- [x] Checked the test counts and all 16 deliberate failures at their expected assertions (`certified-proof.log`). The earlier runs and nonzero exits remain in `exits.tsv`. The first three full runs exposed QA-M2, QA-M3 and QA-M5. The fourth ran all terminal cases successfully but failed the efficiency suite and its aggregate check. QA-M6 records the repair.
- [x] Checked the reported launch medians, original and revised entry hashes, timing driver, 192 key windows, 96 unique reservation traces, request costs, terminal restoration and document references (`certified-evidence.log`). The minimum interval between Actions starts was 5,531 ms on A and 5,050 ms on B (`certified-traffic.log`).
- [x] Reviewed the original evidence and checked the assignment record with `python3 -B .agents/skills/rpi-implement/scripts/rpi-dispatch.py "$EV/dispatch.json" --expect-phase implement --current-candidate "$(git write-tree)"`. The first invocation rejected the reviewer's label QA-P1. The schema accepts B, H, M, L or S after the dash. I kept QA-P1 in the notes and mapped it to QA-H1 in the record. The corrected record passed (`certified-dispatch-corrected.log`).

**Phase 1 complete.** This is the only approved phase. The handoff file is the only tracked addition to the measured tree. No remote action, release or production change is part of the task. The user authorized local integration and cleanup. After the fast-forward, the integration owner verifies the committed files on `develop` and reruns the affected checks there. The owner then removes the verified historical installation, the two task dependency links, the local worktree and its merged branch. The integration checkout retains the ignored evidence directory and `receipt.txt` for local review. That receipt records the resulting commit and actual cleanup. The primary dependencies and unrelated working edit remain in place.
