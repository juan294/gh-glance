# Phase 3. Bound persistence retries and remove redundant cache work

[Plan and shared checks](../2026-12-26-runtime-and-outage-recovery.md) · S2 and S1 · After phase 2 acceptance. Keep the lock fix independent of the timing experiment.

**Outcome.** An invalid advisory lock returns control. Healthy saves still merge changes from other panes. The optional optimization reduces the time spent saving a populated display cache.

**Owned changes.** One local implementer owns `index.mjs:14238-14275`, `index.mjs:14304-14344` and the normalized merge path at `index.mjs:14851-14886`. Extend the cited persistence tests. Keep benchmark code local to the comparison and record the runnable command, input generator, results and exact revisions with the phase. Use the existing test runner.

## S2. Check the deadline on every retry

[The failed save](../../research/2026-12-26-runtime-and-outage-audit.md#what-the-local-data-store-costs) never reached its deadline after a failed stale unlink. The present catch also retries any failed stat immediately. Bound the retry loop itself. A synchronous system call on a hung filesystem can still take longer than the wait budget.

```text
@ withPersistenceLock(path, operation) -> existing result, busy or write error
do:
  1. Set one monotonic deadline 250 ms ahead. Attempt exclusive creation immediately.
  2. On acquisition run the operation once and close and release in the existing finally path.
  3. On a conflict inspect without following links. Use wall time only for the existing stale age of more than 5 seconds.
  4. A non-regular path or permanent stat or unlink error returns a write error. Preserve the path. Only an eligible stale regular lock takes the current reclaim path.
  5. Treat a disappearing path as a race. Check remaining time on every route back to creation, including successful reclaim. At expiry return busy.
  6. For contention or repeated races wait at most the lesser of 10 ms and remaining time. Recheck before retrying. Never restart the budget.
fail: no operation without acquisition, no recursive removal, no retries on permanent errors
```

Leave quota, identity, acquisition and update coordination alone (`index.mjs:15720-15742`, `index.mjs:18840`). This is the five-caller advisory helper. Keep its failure shape because callers have different duties.

| Caller | Check at the actual consumer, then remove only the fixture obstruction and repeat |
| --- | --- |
| List-key claim and update (`index.mjs:1328-1369`) | Retain busy vs unwritable. No invented successful claim or changed key file. Exercise normal eligibility after recovery (`test/list-keys.test.mjs:122-164`). |
| Collector ownership (`index.mjs:8328-8354`, `index.mjs:10870-10885`) | No binding or production through a failed write. A subsequent valid bind works and an existing provider conflict still fails (`test/collector.test.mjs:726`). |
| Widths (`index.mjs:14417-14437`, `index.mjs:21286-21310`) | Preserve the warning, prior persisted values and later retry. Quit still restores the terminal (`test/preferences.test.mjs:163-171`). |
| Dashboard (`index.mjs:14856-14885`, `index.mjs:21342-21359`) | Failure is advisory. Keep live rows, do not advance the persisted base. A subsequent successful save and restart show the merged result (`test/cache.test.mjs:481-497`, `test/pty/cache.test.mjs:130-174`). |
| Recovery journal (`index.mjs:17737-17780`, `index.mjs:22704-22718`) | A journal error cannot deny a valid read or erase previous evidence. Record and read the next valid transition (`test/recovery.test.mjs:184-203`, `test/notifications.test.mjs:17`, `test/doctor.test.mjs:42`). |

Start with a subprocess watchdog of 1.5 seconds around a real save with a 60-second-old directory at the lock path. Require a returned error and intact directory. A watchdog kill fails. Check an untouched symlink, real stale file, ordinary busy file, released contention, disappearing file, failed inspection, failed removal and backward wall time. Use a controlled monotonic clock for exact retry accounting and real elapsed time as a hang detector. Check that the normal path invokes the operation once and failures do not leak handles, temp files or newly acquired locks.

## S1. Pay for the merge once

The writer already normalizes the new target (`index.mjs:22627-22652`, `index.mjs:14807-14810`). The locked disk read parses and normalizes all targets, the merge clones the whole disk, and the return value normalizes the whole result again (`index.mjs:14812-14849`, `index.mjs:14304-14337`, `index.mjs:14859-14871`). Keep the locked reread. It protects edits from other panes.

```text
@ saveDashboardCache(path, next, normalized=true, base) -> committed snapshot or failure
pre: base is present and the production writer supplied normalized entries
do:
  1. Acquire the lock. Read and validate a private disk snapshot using today's decoder.
  2. Start from that private snapshot. Compare base with next using current equality. Reuse unchanged disk entries. Copy only changed branches.
  3. Preserve existing deletion, per-tab and security-field merge rules. Normalize touched merged entries as needed to detach caller-owned data and reject invalid tabs.
  4. Apply the existing final target ordering and cap. Serialize the bounded result once. Use the existing private temporary file and atomic rename.
  5. Return the committed, detached result to both refs only after success. No second full normalization. Leave pending live state and the prior persisted base alone on failure.
br: raw input or missing base keeps the existing public behavior
fail: use the existing cleanup and error path. Never make a failed write look durable.
```

Retain one merge algorithm. No dirty-key ledger, incremental on-disk format, watcher, new flush schedule or background worker. Keep the width comparator separate (`index.mjs:14277-14292`). Retain per-tab limits, invalid-tab rejection, known-empty results, tie order, collector checkpoint and security metadata (`index.mjs:14745-14810`). Verify the returned object and the reloaded file against independent expected rows, not each other alone. Include two readers of the same base editing different targets and different tabs of one target, explicit deletion, stale fields, same-field precedence, invalid input, 33 targets, 61 rows, failed rename, mutation after save, disposal and a current v3 fixture and rejection of unsupported versions (`index.mjs:14560-14562`, `index.mjs:14819-14826`). Check the coalesced reader on restart (`index.mjs:21331-21359`, `test/cache.test.mjs:101-497`, `test/runtime-remediation.test.mjs:208-220`, `test/review-1031-freshness.test.mjs:220-224`).

## Automated acceptance

```sh
node --test test/cache.test.mjs test/list-keys.test.mjs test/preferences.test.mjs test/recovery.test.mjs test/collector.test.mjs
node --test test/runtime-remediation.test.mjs test/review-1031-freshness.test.mjs
node --test --test-concurrency=1 test/pty/cache.test.mjs
```

Run separately, then the shared checks. For S1 compare with the accepted S2 fix alone. Use the [audit workload](../../research/2026-12-26-runtime-and-outage-audit.md#what-the-local-data-store-costs) in isolated homes. Seed all four tabs in Actions, Issues, PRs, Security order. Use 1 target with 20/10/10/0 rows, 1, 8 and 32 with 60/50/50/10, and 1 and 32 with 60/60/60/60. Keep the payloads identical within pairs. For each save change only target zero's Actions `lastOk`, `meta.at` and target `updatedAt`. Feed the successful persisted base into the next call. Time the entire synchronous save, including acquisition, reread and rename. Measure loads separately.

**Proposed decision threshold.** After a same-tree noise check, run five paired batches alternating order, five warmups then 25 measured operations per case per revision per batch. Report median and nearest-rank p95 per batch, row counts, bytes and last timestamp. Keep S1 only if the median paired save-time ratio (candidate divided by baseline) is at most 0.80 at 32 × 170 rows. In every case the median batch p95 for both read and save must stay within the larger of 10% or 1 ms of baseline. Treat a same-tree control as noisy if its median ratio meets the 20% keep threshold in either direction or its p95 difference exceeds that same budget. Repeat a noisy control once. If still inconclusive or outside budget, omit the optimization and keep the lock fix. These are local decision thresholds, not claims about user machines.

**Stop** when S2 and all five recovery paths pass, S1 has a measured keep or omit decision, and the shared checks pass on the retained tree. Obtain acceptance before phase 4.
