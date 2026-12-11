# Phase 2: The governed key read, ledger protocol 9 and the simulated hour

Baseline, decisions, stuck states and the consumer sweep are in the [main plan](../2026-12-09-background-refresh-default-and-shared-list-keys.md). Entry condition: phase 1 accepted. After this phase the key read exists as tested functions and as a priced operation, and the ledger protocol is 9. No pane calls the key read yet.

**Caution for every run from this phase on:** a protocol 9 build and the installed 0.21.0 panes cannot share one ledger, and a ledger that moved to protocol 9 does not go back (`docs/decisions/0003-file-backed-api-coordination.md:464-466`). Run the development build with a separate configuration root until the release: `XDG_CONFIG_HOME` set to a new absolute directory, and `GH_CONFIG_DIR` set to the existing `gh` configuration directory so `gh` keeps its login (`index.mjs:13700-13706`, `index.mjs:14045-14050`).

## Changes

1. **Operation price.** `OPERATION_COSTS` (`index.mjs:2757-2790`) gains `"keys:lists": { core: 0, graphql: GRAPHQL_KEYS_POINTS }`.
2. **Protocol 9** (same pattern as protocol 8, `docs/decisions/0003-file-backed-api-coordination.md:456-469`):
   - `GOVERNOR_STATE_VERSION = 9`; the receipt shape stays 7; `LEGACY_GOVERNOR_VERSIONS` gains 8 (`index.mjs:4422-4427`).
   - `migrateGovernorState` changes only the discriminator for versions 7 and 8, with `acceptVersion` set to the version found (`index.mjs:5041-5046`).
   - The live-lease gate in `readGovernorState` covers versions 7 and 8 (`index.mjs:5469-5472`).
   - The backup name follows the version that is left: 6 gives `.pre-v7.backup`, 7 gives `.pre-v8.backup`, 8 gives `.pre-v9.backup` (`index.mjs:5486`).
   - The `backup-conflict` action text stops naming `.pre-v8.backup` and refers to the reported backup path (`index.mjs:16698`; the path is already in the result, `index.mjs:5492`).
   - `scripts/check-governor-compatibility.mjs` keeps its version 7 baseline and gains a second one: the commit of tag `v0.21.0` (`cf9a388c085a39a5063420ac47802652d30d8b74`, protocol 8). That build must accept a version 8 ledger, must answer a version 9 ledger with `version-mismatch` from `readGovernorState` and from `registerLease`, and must leave the bytes unchanged (pattern of `scripts/check-governor-compatibility.mjs:27-48`).
3. **Key document.** Path: `coordination-v2/list-keys-<privateIdentityDigest("list-keys-v1", host, accessKey)>.json`, mode 0600, at most 256 KiB, written to a temporary file and renamed. Fields: `version: 1`, `generation`, `claim` (`null` or `{ pid, nonce, leaseUntil }`), `attemptedAt`, `observedAt`, `nextDueAt`, `outcome` (`"ok"`, `"deferred"` or `"failed"`), `reason`, and `repositories` (the map that `parseListKeys` returns). Constants: `LIST_KEYS_MIN_PERIOD_MS = 30_000`, `LIST_KEYS_STALE_MS = 150_000`, `LIST_KEYS_MAX_AGE_MS = 900_000`, `LIST_KEYS_CLAIM_TTL_MS = 45_000`, `LIST_KEYS_FAILURE_RETRY_MS = 60_000`.

```
@ readListKeys(scope, { now }) -> view
ctx: file read without the lock; writers replace the file by rename (pattern of index.mjs:17062-17093)
do:
  1. lookup the file (no file -> status "missing"; over the size cap -> "unreadable")
  2. parse and validate version, times, outcome, claim and each repository entry with exact keys
  3. emit { status: outcome, generation, observedAt, nextDueAt, claim, reason, repositories }
fail: invalid content -> status "unreadable" with no repositories; never throws
```

```
@ claimListKeys(scope, { now, pid, kill, createId }) -> claimed(nonce) | waiting(retryAt)
ctx: withPersistenceLock(path) (index.mjs:13717-13751)
do:
  1. lookup the document under the lock (missing or unreadable -> start from an empty document)
  2. validate due: now >= nextDueAt
  3. validate no live claim: leaseUntil > now and the owner pid is not dead
  4. write claim { pid, nonce, leaseUntil: now + LIST_KEYS_CLAIM_TTL_MS }, attemptedAt = now
br: not due -> waiting(nextDueAt); live claim -> waiting(leaseUntil)
fail: lock busy or write error -> { ok: false, reason }; the caller skips this tick
```

```
@ publishListKeys(scope, nonce, result, { now }) -> { ok }
ctx: withPersistenceLock(path)
do:
  1. validate claim.nonce === nonce (else { ok: false, reason: "stale" }, no write)
  2. write ok: generation + 1, observedAt, repositories, nextDueAt = observedAt + LIST_KEYS_MIN_PERIOD_MS
  3. write deferred or failed: keep the last observedAt and repositories; nextDueAt = result.retryAt
  4. write claim = null and replace the file
risk: a late publisher whose lease was taken over must not overwrite the newer document
```

4. **Two pure helpers**, used by the simulation here and by the pane in phase 3:

```
@ listKeysServing(view, nowMs) -> boolean
do:
  1. emit true when status is "deferred" (a budget hold is not a failure)
  2. emit true when status is "ok" or "failed" and nowMs - observedAt <= LIST_KEYS_STALE_MS
  3. emit false for "missing", "unreadable", no good read yet, and a last good read older than LIST_KEYS_STALE_MS
risk: one failed read must not start the timed fallback for every pane; a deferred read must not start it at all
```

```
@ keyedListDueAt({ nowMs, lastOkAt, intervalMs, selected }) -> epoch ms
pre: called only for a list whose verdict is "changed"
do:
  1. emit nowMs when the list is selected or has no lastOkAt
  2. emit max(nowMs, lastOkAt + intervalMs) for a hidden list
risk: lastOkAt moves on adoption too, so the limit holds for the repository, not only for one pane
```

5. **The read.**

```
@ refreshListKeys(scope, leaseId, signal, { targets, admit, fetchPage, now, ... }) -> view
ctx: runAdmittedOperation (index.mjs:18035-18103); fetchGraphqlPage("keys") (index.mjs:2372-2415)
pre: targets = engine.liveTargets({ host, accessKey }); the caller wants keys
do:
  1. validate targets non-empty (else return the current view: no demand, no read)
  2. retry claimListKeys; anything but claimed returns the current view
  3. emit admit({ operation: "keys:lists", priority: "background", waitMs: GOVERNOR_ADMISSION_WAIT_MS, run })
  4. parse with parseListKeys and compute the outcome
  5. write publishListKeys
br: admission skipped -> "deferred", retryAt = max(now + 5 s, decision retry time or now + period); unusable answer or thrown error -> "failed", retryAt = now + LIST_KEYS_FAILURE_RETRY_MS; cost above the declared points -> "failed" with reason "overrun" and pauseOperation until the reset (index.mjs:2608-2613)
fx: one reservation of 2 GraphQL points settled at the measured cost; one document write
risk: returns and never throws; touches no tab state; a partial answer settles as a measured success
```

   `run` returns the page with `requestMetrics` from `graphqlPageRequestMetrics` (`index.mjs:2218-2228`) and `budgetObservations` from `page.observations`, as the settlement path expects (`index.mjs:17836-17852`, `index.mjs:18063-18072`). When the answer is usable, `run` reports success even if `gh` exited 1, so the ledger records the measured cost.
6. **Simulated hour.** A new exported `runListKeysMeasurement()` in `scripts/measure-efficiency.mjs` reuses the virtual scheduler, the oracle and the scope setup of `runTopology` (`scripts/measure-efficiency.mjs:642-720`). Its workload is a new file, `test/fixtures/workloads/hidden-list-keys-v1.json`, so the existing manifest and its tests do not change (`test/efficiency.test.mjs:97-102`, `test/request-oracle.test.mjs:173`). Each simulated pane has its own acquisition engine with its own pid, a governor lease, hidden subscriptions for Issues and PRs, and a 5 s tick that calls the real `readListKeys`, `refreshListKeys`, `listKeysVerdict`, `listKeysServing` and `keyedListDueAt`. On a "changed" verdict the pane model fetches rows as one `page:issues` or `page:prs` nested operation (the price of a tab fetch) and publishes through `engine.refresh(id, { newerThan, acquire })` (`index.mjs:15903-15935`). The oracle answers `lists.keys` and the list pages from one source, so they agree. The maximum-age fetch is not in the model; the policy table in phase 3 covers it. The report of `npm run measure:efficiency` gains a "Hidden list keys" section, and the script exits 1 when a criterion fails (`scripts/measure-efficiency.mjs:1731-1739`).

| Id | Topology (one simulated hour unless stated) | Criterion |
| --- | --- | --- |
| K1 | 13 panes, 13 repositories, nothing changes | 100 to 121 key reads (a read starts on the first 5 s tick after it is due); charged units for `lists.keys` equal the read count; no row fetch after the first fill |
| K2 | No pane for 10 minutes; one pane from minute 10 to minute 40 | 0 reads before minute 10; first read within 35 s of the join; 0 reads that start more than 90 s after the pane left |
| K3 | 2 panes on 2 repositories; one new pane with a new repository every 5 minutes up to 8; then one leaves every 5 minutes | Each new repository is in a good read within 35 s of its join; a repository with no pane is absent from every read that starts more than 90 s after its last pane left |
| K4 | 13 repositories; 40 single changes at seeded times; one list that changes every 10 s for 20 minutes | Delay from a change to a "changed" verdict: 95th percentile at most 35 s, maximum at most 40 s; one row fetch for each single change; at most 11 row fetches of the busy list in its 20 minutes |
| K5 | 5 panes; at minute 20 other spend leaves the GraphQL remainder under the reserve until the reset at minute 40 | 0 key reads start in that window; the document outcome is "deferred"; `listKeysServing` stays true; the first read is within 40 s after the reset; no reservation is granted under the reserve |
| K6 | 5 panes; the GraphQL observer fails from minute 10 to minute 13 | No key read is admitted while the observer outcome is failed; reads resume within 65 s of its recovery |
| K7 | 3 panes; the pane that holds the lease is killed during its read at minute 15 | Another pane reads within 85 s; at most 121 reads in the hour |
| K8 | 4 repositories; one is missing from minute 10 to minute 20 | The other three stay "ok"; the missing one is "unavailable" and then "ok"; every read settles at its measured cost |
| K9 | 32 panes, 32 repositories | Every read has 32 slots on and costs 1; at most 121 reads |
| K10 | 10 panes, one repository, 6 single changes | At most 121 reads in total; one row fetch for each change |

7. **Decision records.** Addenda dated with the implementation day:
   - ADR 0003, after `:456-474`: "Amendment: list key read and protocol 9". The discriminator moves from 8 to 9 for the new priced operation `keys:lists`; the receipt shape stays 7; a live version 7 or 8 lease blocks migration; the backup is `.pre-v9.backup`; the key document is advisory and holds no accounting.
   - ADR 0001, after its decision (`docs/decisions/0001-keep-the-gh-cli-data-layer.md:27-30`): the key read is a change signal with no row data. Every tab keeps its own fetch and commit, so no completion barrier returns.
   - ADR 0004, beside `docs/decisions/0004-quota-and-acquisition-identities.md:124-126`: one key document per access partition; a repository that fails in a read stays unknown; a document with two connections is allowed here because it publishes no tab.
   - `CONTRIBUTING.md:385`: the compatibility script now checks two baselines.

## Tests (write first, see them fail)

- New `test/governor-v9.test.mjs`, with the helpers and cases of `test/governor-v8.test.mjs` as the model (`:12-13`, `:53-58`):
  - GV9-01 `GOVERNOR_STATE_VERSION === 9`, and `operationCost("keys:lists")` is `{ core: 0, graphql: 2 }`.
  - GV9-02 a version 8 ledger with no live lease migrates with only the discriminator changed, and the complete populated shape is kept.
  - GV9-03 a live version 8 lease gives `restart-required` with `retryAt` at the last lease expiry and writes nothing; after the expiry the same read migrates.
  - GV9-04 `.pre-v9.backup` holds the exact original bytes before the first upgraded write, including a rejected mutation; an identical backup is reused; another content gives `backup-conflict` with the path, and the recovery text names that path.
  - GV9-05 a version 7 ledger still migrates (to 9) with `.pre-v8.backup`, and a live version 7 lease still holds.
  - GV9-06 version 10 on disk gives `version-mismatch` and the file is untouched.
  - GV9-07 `keys:lists` passes intent, dispatch and terminal receipt round trips at background priority, and a measured cost of 1 against the reservation of 2 returns one unit of pacing credit.
  - GV9-08 with a failed GraphQL observer, a `keys:lists` background intent is paused with `probe-failed` (`index.mjs:5963-5969`).
- `test/pty/ci-details.test.mjs`, beside the live version 7 cases (`:44-50`): GV9-PTY-01, a seeded live version 8 lease. The pane shows the restart text, makes no API call while the lease lives, and recovers on an ordinary control wake after the lease expires. The ledger then has version 9, and `.pre-v9.backup` holds the seeded bytes.
- Version assertions that move: `test/governor-v8.test.mjs:14` and its migrated-version expectations, `test/pty/governor.test.mjs:372`, `test/pty/ci-details.test.mjs:46-47`. Search `test/governor.test.mjs`, `test/scheduling-policy.test.mjs` and `test/freshness-monitor.test.mjs` for a literal 8 that means the protocol, and change only those.
- `test/list-keys.test.mjs` (key store, with a temporary `XDG_CONFIG_HOME` and an injected clock, pid and `kill`):
  - KS-01 no file: `missing`. A written document reads back equal. Unknown key, wrong version, 300 KiB: `unreadable`, no throw.
  - KS-02 claim: the first caller is claimed and a second gets `waiting` until `leaseUntil`; not due gives `waiting(nextDueAt)`; a claim whose owner pid is dead, or whose lease passed, is taken over.
  - KS-03 publish: ok raises the generation and sets `nextDueAt` to `observedAt + 30 s`; deferred and failed keep the last repositories and set `nextDueAt` to the retry time; a publisher with an old nonce writes nothing.
  - KS-04 an unreadable document is replaced by the next claim and publish. A lock file older than 5 s is removed and the claim succeeds; a fresh lock gives a busy result and no write.
  - KS-05 `listKeysServing` table: ok at 150 s (true) and at 150,001 ms (false); failed with the last good read 100 s ago (true), 151 s ago (false) and with no good read (false); deferred at any age (true); missing and unreadable (false).
  - KS-06 `keyedListDueAt` table: selected; no `lastOkAt`; hidden with `lastOkAt` 10 s ago and interval 120 s (now + 110 s); hidden with `lastOkAt` 200 s ago (now).
  - KS-07 `refreshListKeys` with injected `admit` and `fetchPage`: no targets (no claim, no request); claimed and good answer (ok, one request, variables for exactly the targets); partial answer (ok, one repository `unavailable`, success reported to the settlement); admission skipped (deferred with the decision's retry time, no request); thrown transport error and status 502 (failed, retry in 60 s); cost 3 (failed "overrun", operation paused); a second pane during the first pane's lease (no request).
- `test/efficiency.test.mjs`: cases `E2E-KEYS-01` to `E2E-KEYS-10`, one for each row K1 to K10, on `runListKeysMeasurement()`. They carry the `E2E-` prefix so `npm test` skips them and `npm run test:efficiency` runs them.

## Automated acceptance

The new cases pass. Then: `npm run lint`, `node --check index.mjs`, `npm test` (Node 22 and 24), `node scripts/check-governor-compatibility.mjs`, `npm run test:efficiency`, `npm run test:pty`. The existing "sustained-hour" results do not change. Save the JSON and Markdown of `npm run measure:efficiency` with the notes. If K4 or K5 fails for a reason that the 30 s period causes, apply the rule in the main plan ("Cost ceiling and cadence"): set 60 s, run again, record both runs.

## Manual acceptance

None in the terminal. The owner reads the "Hidden list keys" section of the efficiency report and the three ADR addenda.

## Completion

- [x] `keys:lists` priced; protocol 9 with migration, gate, backup name and copy; GV9-01 to GV9-08 and GV9-PTY-01; moved version assertions
- [x] Compatibility script with the 0.21.0 baseline, green
- [x] Key document read, claim, publish and the two helpers, with KS-01 to KS-06
- [x] `refreshListKeys` with KS-07
- [x] Simulated hour with K1 to K10 green; report saved; period decided by the rule
- [x] ADR 0001, 0003, 0004 addenda and `CONTRIBUTING.md`
- [x] Full sequence green on Node 24; `npm test` green on Node 22
- [x] Independent review and simplify pass
