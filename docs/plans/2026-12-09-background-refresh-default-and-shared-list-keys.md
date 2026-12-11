# Background refresh by default and shared list keys: implementation plan

**All four phases implemented and verified locally on 2026-12-09.** Project: `juan294/gh-glance`. Worktree: `/Users/juan/code/gh-glance`. Baseline: local `develop` at `6df712f9df9585a24e09f7f6568c6a1fff3ab7a8` (v0.21.0 plus three documentation commits; `index.mjs` is unchanged since `8d3158e`, which was `origin/develop` at planning time). The baseline worktree was clean. Inputs: the [assessment](../research/2026-12-09-real-time-freshness-speed-and-memory-assessment.md) (items 1 and 2 of its recommendation and its "Owner decisions, 2026-12-09" table), the [research](../research/2026-12-09-real-time-freshness-speed-and-memory.md) and the [companion research](../research/2026-12-09-background-freshness-and-resource-cost.md). No project overlay exists at `.rpi/project/rpi-plan.md`.

Labels: VERIFIED means read or run in the planning session. INFERRED means derived from verified facts. Every `file:line` below was read on 2026-12-09 at the baseline.

## Outcome

1. **Background refresh is the default.** A pane started with no `--background` option refreshes Issues, Pull requests, Security and Actions without a tab selection and without `r`. `--background off` and `--background on-demand` stay available and keep their current behavior.
2. **Hidden Issues and PR lists follow a shared change signal (standalone mode).** For each access partition, one pane at a time reads the open count and the newest `(number, updatedAt)` pairs of both lists for every repository that has a live pane. The read is one governed GraphQL request. Each pane compares the result with the rows it holds. A difference, or a list with no rows, makes that list due, and the pane fetches its rows through the existing per-tab path at background priority. A tab switch then shows rows that are at most one read period plus one fetch old, when admission is open.
3. **Hidden Actions and Security refresh on their existing timers** (120 s and 300 s), with conditional requests that cost no point when nothing changed.
4. **The key read is advisory.** When it is missing, late or failing, nothing is blocked and no tab shows an error because of it. Hidden lists then use the timed cadence that `--background all` has today.

Owner decisions carried in (assessment, "Owner decisions, 2026-12-09"): background refresh of Issues, PRs and Security is the default; the shared key read is a governed operation with a governor protocol version change and ADR addenda; a changed hidden list gets its rows, not only a count. Owner requirement of 2026-12-09: cadence follows changing demand, and no constant comes from one morning's panes.

Not in this plan: key-driven refresh in collector, SSH, webhook and GitHub App modes (they get the new default with their existing timed refresh); the companion's shared full-row read; the Dependabot count inside the key read; the open total in the tab bar; a "changed since you last looked" marker; the ledger's two GraphQL counters (assessment item 3); memory items 4b and 4c; the lock path; persistent HTTPS; Ink 8.

## Verified basis

| Fact | Evidence |
| --- | --- |
| The default mode is `on-demand`. In that mode a tab that is not selected, or a selected non-Actions tab with no request, has no deadline | `index.mjs:234`, `index.mjs:16109-16130` |
| `--background all` gives a hidden tab `max(12 x floor, 120 s)`, and Security 300 s. At most one hidden tab starts per wake | `index.mjs:162-167`, `index.mjs:16241-16302`, `index.mjs:22787-22844` |
| When polling opens, hidden tabs with a finite interval are placed one slot apart (`slot x 4 x refresh`) | `index.mjs:21863-21877` |
| A connected client sends `background: runtime.background === "all"`, and the collector serves a demand that is active or background | `index.mjs:21558-21564`, `index.mjs:10599-10601`, `index.mjs:10220-10227` |
| The list fetcher reads and returns `totalCount`. The commit keeps `raw`, `parse`, `limit` and staged entities only, so neither the pane nor the snapshot holds the total | `index.mjs:2565`, `index.mjs:2644`, `index.mjs:21169-21174`, `index.mjs:21686-21724` |
| The snapshot normalizer builds its result from named fields and computes the content digest from the rows. `pageInfo` rejects any key other than `loadedPages` and `hasNextPage` | `index.mjs:14841-14864`, `index.mjs:14805-14811` |
| Issue and PR rows keep `number` and `updatedAt` | `index.mjs:2423-2441` |
| A subscriber is a follower of a "fresh" snapshot until `nextDueAt` unless it raises the requested generation with `force`. A tab switch does not force | `index.mjs:15844-15856`, `index.mjs:22288-22293`, `index.mjs:22667-22696` |
| Store metadata holds `host`, `repository` and `accessKey` for each query. The limits are 32 live targets and 128 subscriptions, and the normalizer rejects a store above them | `index.mjs:14751-14769`, `index.mjs:15490-15496`, `index.mjs:14398-14399`, `index.mjs:15026-15027` |
| A store entry that fails normalization makes the whole store `corrupt` for that reader. Unknown top-level fields are dropped when the store is read | `index.mjs:14969-14973`, `index.mjs:15031-15035`, `index.mjs:14915-14924` |
| GraphQL documents are a fixed registry with declared points, and an undeclared document or operation is refused | `index.mjs:1175-1181`, `index.mjs:1190-1195`, `index.mjs:2373-2374`, `index.mjs:2757-2794` |
| A fixed aliased document with `@include` slots already exists (attention details, 25 slots) | `index.mjs:1143-1150` |
| A GraphQL answer with any error is marked not ok, but the fetcher still returns `data`, the meter and the cost. `gh` exits non-zero and its output is kept | `index.mjs:1221-1240`, `index.mjs:2375-2414` |
| Later list pages use `runAdmittedOperation` at background priority with a 2 s wait and settle from their own request metrics | `index.mjs:2579-2586`, `index.mjs:18035-18103`, `index.mjs:17836-17852`, `index.mjs:2218-2228` |
| A measured cost above its reservation is rejected as `corrupt`. A page overrun pauses the operation until the reset | `index.mjs:6895-6897`, `index.mjs:2608-2613` |
| A background tab intent is not given a future lane slot. A failed GraphQL observer pauses background GraphQL intents | `index.mjs:3332-3341`, `index.mjs:5963-5969`, `index.mjs:5993-5997` |
| The ledger protocol is version 8. Version 7 migrates by discriminator only, a live version 7 lease gives `restart-required`, and a higher version on disk gives `version-mismatch` with no write | `index.mjs:4422-4427`, `index.mjs:5038-5046`, `index.mjs:5462-5478`, `index.mjs:5486`, `docs/decisions/0003-file-backed-api-coordination.md:456-469` |
| A new priced operation is a protocol change | `docs/decisions/0003-file-backed-api-coordination.md:327-337` |
| The persistence lock waits 250 ms and removes a lock older than 5 s. The recovery journal is read without a lock | `index.mjs:13714-13751`, `index.mjs:17062-17093` |
| The pane has a liveness wake at most every 5 s, a data wake, and a scheduler that keeps one timer per kind | `index.mjs:22971-22995`, `index.mjs:16443-16460` |
| The app reads three environment switches (`GH_GLANCE_ICONS`, `GH_GLANCE_NO_ANIMATION`, `GH_GLANCE_REFRESH`). No switch shortens a period for tests | `grep -an "process.env.GH_GLANCE_" index.mjs`: lines 266, 12668, 12864 |
| The efficiency harness drives the collector runtime, not the standalone pane | `scripts/measure-efficiency.mjs:642-720` |
| The fixture GraphQL grammar accepts one `repository` root with at most one connection, and the only aliases are the attention slots. Fixture prices are a table | `test/fixtures/request-oracle.mjs:124-189`, `test/fixtures/request-oracle.mjs:272`, `test/pty/fixtures/graphql-response.mjs:33` |
| Tests pin the current default | `test/args.test.mjs:292-300`, `test/args.test.mjs:329`, `test/pty/adaptive-polling.test.mjs:345-371` |
| Live cost of the planned document (VERIFIED 2026-12-09 08:15 UTC, 6 points, read-only): a fixed 32-slot document costs 1 point with 1, 13 or 32 slots on, with 10 or 50 pairs, and with all slots off. One missing repository gives HTTP 200, `data.r1 = null` and an error with `path: ["r1"]` | Planning probe; the script is not a project artifact. The unslotted variants are in research 3.2 (`docs/research/2026-12-09-real-time-freshness-speed-and-memory.md:53-67`) |

## Design choices

| Decision | Choice | Alternatives considered and why rejected |
| --- | --- | --- |
| Default mode | `all` becomes the default value. No new mode name | A new `auto` value: a fourth mode for the same intent, and users of `--background all` would not get the cheaper signal. An environment or preference switch: the owner decided the default |
| Scope of the key read | Standalone mode only | The collector runtime is a second scheduler (`index.mjs:10240`) with its own demand model. Doing both doubles the work, and the measured fleet is standalone. Connected modes still get the new default through `collectorDemand` |
| Where the keys live | One small document per access partition, `coordination-v2/list-keys-<digest>.json`, replaced by rename and read without a lock | A query in the acquisition store: a query needs a tab resource and one repository, and an unknown resource makes a 0.21.0 pane reject the whole store. A top-level store field: any reader that does not know it drops it. The ledger: it is per quota principal, the keys are per access partition, and it is the most contended file |
| Who reads | A lease inside the key document, taken under the persistence lock. The first due pane wins, and a dead reader's lease expires after 45 s | The budget observer's claimant also reads keys: the observer belongs to the quota principal, and two tokens of one user are two access partitions (`docs/decisions/0004-quota-and-acquisition-identities.md:28-30`). Folding the keys into the observer query: the observer runs outside data admission, so data errors would reach the budget read |
| Document shape | A fixed text with 32 `@include` slots and 10 pairs per list, declared in `GRAPHQL_QUERIES` | A document built per request: the registry, the price and the fixture grammar all assume fixed texts |
| Price | Declared at 2 points, like a list page. Measured cost is 1 | Declared at 1: a measured cost above the reservation is rejected as `corrupt` (`index.mjs:6895-6897`), so a declaration with no margin turns a GitHub pricing change into a ledger fault |
| Comparison | Changed when the pane holds no rows, or the keys are newer than the rows and either the totals differ or a key pair is missing from the rows or has another `updatedAt`. Pairs are matched by number | Matching by position: the row list and the key list have different lengths, and equal `updatedAt` values can swap order |
| Forcing the row fetch | A new `newerThan` option, checked inside the store transaction against the snapshot's `lastSuccessAt` | `force`: two panes that see the same change would each force a new generation, and the second fetch would be wasted |
| Where the total lives | A top-level `totalCount` field of the snapshot payload and a pane-local ref | Inside `pageInfo`: a 0.21.0 pane rejects unknown `pageInfo` keys. Inside the content text: it would change the unchanged-content test and the content version |
| Minimum read period | 30 s, stretched by governor admission. Phase 2 confirms it with the rule in "Cost ceiling and cadence" | 60 s: half the points, twice the delay. It is the stated fallback |
| Maximum age of a keyed hidden list | 15 minutes | 5 minutes: three times the unchanged cost for gaps that are rare (a renamed label, a changed branch rule, a renamed author; assessment item 1). 60 minutes: a wrong label could stay for an hour |
| Minimum interval between key-driven fetches of one hidden list | The existing hidden interval, `max(12 x floor, 120 s)` | One read period: a list that changes all the time would cost four times what `--background all` costs today |
| Shared `nextDueAt` of a hidden publication | Unchanged (the timed interval). Only the pane's local deadline moves to the maximum age | Publishing the maximum age: a newly selected tab would follow a "fresh" snapshot for up to 15 minutes (`index.mjs:15852-15856`) |
| Store capacity | A subscription with no active demand is refused when the store holds 96 or more subscriptions. A hidden tab that is refused stays quiet and tries again at the timed interval | Raising the limit of 128: a 0.21.0 pane rejects a store above it. No change: a refused hidden tab would retry every second and show a failure, and the selected tab of a new pane could find no slot |
| Period in tests | No test-only switch. PTY cases wait for the real 30 s period; the simulated hour uses an injected clock | An environment switch for tests: the app has no test-only switch today, and a hidden switch that changes request cadence is a risk in a released build |

### Cost ceiling and cadence

All figures are per access partition per hour, at the 5 s refresh floor. Measured costs come from the live probe and research 3.2. Hourly figures are INFERRED from them.

- **Key read:** at most 120 requests and 120 points (1 point measured; 2 are reserved while the request is in flight and 1 returns as pacing credit). The number of repositories does not change this, up to the store's 32 live targets.
- **Row fetches:** 1 point measured for each fetch (2 reserved). With nothing changing, 4 per hidden list (the maximum age). With a list that changes all the time, at most 30 per hidden list, which is what `--background all` costs today for every list.
- **Example for 13 repositories:** 120 + 26 x 4 = 224 points when nothing changes, and at most 120 + 26 x 30 = 900 points. `--background all` at the baseline costs 780 points in both cases. The primary limit is 5,000 points, and the governor keeps 20% of it (`index.mjs:2798-2799`).
- **Actions and Security:** conditional REST. For 13 repositories this is 390 Actions requests and 468 to 936 Security requests (companion, "Freshness and cost at different scales"). An unchanged answer costs no point, but each request is a `gh` process and uses one of the 3 HTTP permits for its duration.
- **Cadence follows demand in three ways.** The key read and every hidden fetch go through the governor at background priority, so they wait when the reserve is near, when other tools spend the allowance, or when the observer fails. The read costs the same for 1 or 32 repositories, so pane count does not multiply it. No read happens when no pane wants it.
- **Rule for the period.** 30 s stays if the Phase 2 simulation passes K1 to K10 (phase 2 file). If K4 (detection delay) or K5 (behavior under pressure) fails for a reason that the period causes, set `LIST_KEYS_MIN_PERIOD_MS` to 60,000, run the simulation again, and record both runs in the notes. No other value is in scope.

## Phases

| Phase | Work | Primary acceptance evidence |
| --- | --- | --- |
| [1](2026-12-09-background-refresh-default-and-shared-list-keys-phases/phase-1.md) | Foundations with no change in what a pane requests: the open total in the snapshot, the key document and its parser, the comparison, two store additions, and fixture support | Unit tables for the parser and the comparison; store tests for `newerThan` and `liveTargets`; fixture grammar tests; existing suites unchanged |
| [2](2026-12-09-background-refresh-default-and-shared-list-keys-phases/phase-2.md) | The governed read: operation `keys:lists`, ledger protocol 9, the shared key document with its lease, and the simulated hour for changing demand | Protocol tests and the compatibility script; key store tests; simulation criteria K1 to K10; ADR 0001, 0003 and 0004 addenda |
| [3](2026-12-09-background-refresh-default-and-shared-list-keys-phases/phase-3.md) | Panes use the keys under `--background all` in standalone mode, with the timed fallback, the capacity rule and the doctor report | PTY cases HL-01 to HL-08 on real panes; policy unit table; efficiency gate unchanged |
| [4](2026-12-09-background-refresh-default-and-shared-list-keys-phases/phase-4.md) | `all` becomes the default; tests, help, manual and CHANGELOG follow; owner check on real repositories with a separate configuration root | Default-mode PTY cases; full PTY suite after the classification sweep; owner check |

Phases run in order, and each one ends with its own acceptance. No unit is `[batch-eligible]`: every product change is in `index.mjs`, so two implementers would write the same file. Test and fixture work inside a phase can be written first by the same implementer, as the phase files state.

## Implementation and acceptance

- Work in one local worktree on a temporary branch from the baseline. Do not push the branch. Symlink `node_modules`, because an isolated worktree starts from `origin/HEAD`.
- Each phase follows the atomic loop: failing tests first, implement, independent review, repair, simplify, verify. Stop after each phase for owner acceptance.
- Automated commands, run one after the other: `npm run lint`, `node --check index.mjs`, `npm test`, `npm run test:efficiency`, `npm run test:pty`. Run `npm test` on Node 22 and Node 24. Phase 2 adds `node scripts/check-governor-compatibility.mjs`. A later success does not erase an earlier failure.
- No workflow file changes. Sutura owns CI routing. No dependency or `package.json` change is planned.
- A phase stops and reports when a cited line no longer matches, when a criterion fails for a reason this plan did not foresee, or when the ledger's two GraphQL counters (research 3.3) cause a reserve breach in a test or in the owner check. In the last case, assessment item 3 must be planned first.
- From phase 2 on, every run of the development build uses a separate configuration root: `XDG_CONFIG_HOME` set to a new absolute directory, and `GH_CONFIG_DIR` set to the existing `gh` configuration directory so `gh` keeps its login (`index.mjs:13700-13706`, `index.mjs:14045-14050`). The owner's real ledger then stays at protocol 8 until the release. That move is one-way: the protocol 8 record says that deleting, replacing or downgrading a ledger discards accounting evidence (`docs/decisions/0003-file-backed-api-coordination.md:464-466`).
- Deviations go to `docs/plans/2026-12-09-background-refresh-default-and-shared-list-keys-notes.md`.

## Stuck states and recovery

| State | Who sees what | How it ends | Proof |
| --- | --- | --- | --- |
| A 0.21.0 pane reads a protocol 9 ledger | That pane: "Coordination protocol requires an update", with "Update gh-glance. Restart all gh-glance panes with the new version; keep the shared quota ledger" (`index.mjs:16699`). The ledger is not written | The user restarts the pane with the new version, as the copy says | Phase 2: compatibility script (0.21.0 build refuses version 9 and leaves the bytes); `test/governor-v9.test.mjs` |
| A new pane finds a version 7 or 8 ledger with a live lease | The new pane: "Older session still uses coordination", with "Restart all gh-glance panes with this version; keep the shared quota ledger" (`index.mjs:16663`) | Automatic when the old leases expire (90 s after the old panes close); the pane retries | Phase 2: GV9-03; PTY case GV9-PTY-01 beside `test/pty/ci-details.test.mjs:45-48` |
| A `.pre-v9.backup` exists with other content | The pane: "Governor backup conflicts", and the action names the reported backup path | The user archives the named file; the next retry migrates | Phase 2: GV9-04, with the exact path in the copy |
| The key read is not admitted (reserve, pacing, reset wait, failed observer) | No message on a hidden tab. Hidden lists keep their rows and age. The selected tab shows the existing hold copy for its own request | Automatic at the next slot or reset. The document records `deferred` and the retry time, and lists do not switch to the timed fallback | Phase 2: K5 and K6. Phase 3: HL-05 |
| The key read fails (transport, HTTP status, unparseable body, cost overrun) | No message on any tab. `gh-glance --doctor` shows "shared list keys: failed" with the reason, and "timed refresh in use" when the fallback is active | Automatic. After 150 s without a good read, hidden lists use the timed cadence; the next good read restores the keyed cadence | Phase 2: KS-03, KS-05, KS-07. Phase 3: HL-04 |
| The pane's repository is missing from a good read (renamed, deleted, not accessible) | That pane's lists use the timed cadence. The tab's own fetch shows its own error, as today | Automatic when a later read returns the repository | Phase 1: LK-03. Phase 2: K8 |
| The reading pane dies with the lease | Nothing. The read is late by at most the lease time | The lease expires after 45 s and the next due pane reads | Phase 2: KS-02 with an injected pid; K7 |
| The key document is corrupt or too large | Nothing on any tab. Doctor shows "shared list keys: unreadable" | The next due pane replaces the document with a new one | Phase 2: KS-01, KS-04 |
| The key document's lock file is left behind | Nothing. One tick is skipped | The lock is removed when it is older than 5 s (`index.mjs:13727-13729`) | Phase 2: KS-04 |
| The keys and the rows never agree for one list | Nothing visible. The list fetches at the timed interval | Bounded by the minimum interval: the cost equals `--background all` for that list | Phase 1: LK-05 on fixture data. Phase 2: K4 with a list that changes all the time |
| The store holds 96 or more subscriptions | Hidden lists of the panes that came later are not refreshed in the background. Their selected tab works. Doctor shows "background refresh: limited" with the count | Automatic when panes close; the hidden tab tries again at the timed interval | Phase 3: ST-04; HL-07 |
| A hidden fetch waits behind active work | Existing behavior: "Background refresh waiting its turn" only when that tab is selected (`index.mjs:16673`) | Automatic at the next slot | Existing governor tests; HL-05 |

## Consumer sweep

Search commands (run at the baseline): `grep -an "pollPolicyInterval(" index.mjs`, `grep -an "runtime\.background" index.mjs`, `grep -rn "on-demand" test scripts --include='*.mjs'`, `grep -rln "GOVERNOR_STATE_VERSION\|pre-v8" test scripts`, `grep -rln "lastSuccessAt" test scripts`, `grep -rn "issues.page" test scripts`, and the Graphify query `affected pollPolicyInterval` (depth 1).

| Consumer | Coverage |
| --- | --- |
| `pollPolicyInterval` callers: `index.mjs:10220` (collector publication), `:11780-11783` (doctor projection), `:16135-16136` (publication deadline), `:16262` (`pollSchedule`), `:21837` (`pollIntervalFor`) | Phase 3 adds the `keyed` input. Only `pollIntervalFor`, `pollSchedule` and the doctor projection pass it. The collector and the publication deadline do not, by design |
| Tests that import `pollPolicyInterval`: `test/poll-policy.test.mjs`, `test/runtime-remediation.test.mjs`, `test/attention.test.mjs`, `test/pty/runtime-remediation.test.mjs` | Phase 3: new rows in `test/poll-policy.test.mjs`. The others call it with no `keyed` input and keep their results |
| `runtime.background` readers: `index.mjs:11771`, `:12128`, `:19980`, `:21466`, `:21560-21561`, `:21626`, `:21710`, `:21844`, `:21866`, `:22675`, `:22702`, `:22819`, `:23179` | Phase 4 changes the default at `index.mjs:234`. Every `=== "on-demand"` branch keeps its meaning for the explicit option. `:21561` now sends background demand by default (decided) |
| Tests and scripts that name `on-demand`: `test/args.test.mjs:292-300`, `:329`; `test/poll-policy.test.mjs:410-422`; `test/unit.test.mjs:3757`; `test/collector.test.mjs:1239`; `test/collector-protocol.test.mjs:437`; `test/review-1031-freshness.test.mjs:344`; `test/pty/collector.test.mjs:155`, `:240`; `test/pty/adaptive-polling.test.mjs:345`; `test/pty/onboarding.test.mjs:302` | Phase 4. Cases whose subject is on-demand behavior pass `--background on-demand` and keep their assertions. `test/args.test.mjs:329` changes to the new help text. Unit cases that pass the mode as an input do not change |
| PTY cases that start a pane with no `--background` option (`test/pty/capture.mjs:513-526` takes `args` per case) | Phase 4 classification sweep: run the full suite with the new default, then give each failing case the explicit mode it was written for or new expected counts. No assertion is weakened |
| `scripts/test-select.mjs:47-49` (smoke list names "cached secondary age advances while no new observation is requested") and `:111-114` (expected test count) | Phase 4: the case keeps its name and gets `--background on-demand`. A new smoke case would change the expected count; none is added |
| Snapshot payload writers and readers: `acquisitionPublication` (`index.mjs:21686-21724`), `normalizeAcquisitionSnapshot` (`index.mjs:14826-14865`), `collectorPublicationFromResult` (`index.mjs:10183`) | Phase 1 adds `totalCount` to the first two. The collector writer is excluded: connected modes do not use keys, and an absent field normalizes to `null` |
| Tests and scripts that build or read snapshots (20 test files and 3 scripts from the `lastSuccessAt` search, including `test/acquisition.test.mjs`, `test/collector.test.mjs`, `scripts/sustained-recovery.mjs`, `scripts/freshness-monitor.mjs`, `scripts/measure-efficiency.mjs`) | Excluded with a reason: the new field is optional and defaults to `null`. Phase 1 adds one store test for a snapshot with the field and one without |
| GraphQL price tables: `test/pty/fixtures/graphql-response.mjs:33`, `test/fixtures/request-oracle.mjs:272`, `scripts/sustained-recovery.mjs:123` | Phase 1 adds `lists.keys` to the first two. The third has its own table for its own requests and makes no key read (confirm in phase 1, then exclude) |
| Fixture grammar and its tests: `test/fixtures/request-oracle.mjs:38-189`, `test/request-oracle.test.mjs:206-220` | Phase 1 accepts the exact key document only. The existing rejection of a free two-repository alias query stays and must still pass |
| `GRAPHQL_QUERIES` and `OPERATION_COSTS` tests: `test/graphql.test.mjs:43-65`, `test/pty/graphql-budget.test.mjs` | Phase 1 (document) and phase 2 (operation price) add rows. GQL-03 already requires the meter selection in every document |
| Ledger version consumers: `test/governor-v8.test.mjs:14`, `test/pty/governor.test.mjs:372`, `test/pty/ci-details.test.mjs:46-47`, `scripts/check-governor-compatibility.mjs:27-48`, `test/governor.test.mjs`, `test/scheduling-policy.test.mjs`, `test/freshness-monitor.test.mjs` | Phase 2. Version assertions move to 9, backup names follow the original version, and the script gains a 0.21.0 baseline |
| Efficiency manifest tests: `test/efficiency.test.mjs:97-102`, `test/request-oracle.test.mjs:173` | Not changed. Phase 2 puts the new scenario in its own workload file |
| Documents: `docs/user-manual.md:219`, `:432`, `:892-893`, `:914`, `:1076`; help text `index.mjs:12557-12567`, `:12596-12603`; `CHANGELOG.md:8`; `CONTRIBUTING.md:385`; ADR 0001, 0003, 0004 | Phase 2 (ADRs, CONTRIBUTING) and phase 4 (manual, help, CHANGELOG). `README.md` has no statement about the mode |

## Implementation and validation handoff

The four phases reached `develop` at `55a6fa5`. Independent validation found three S3 issues on that commit. The validation report and original traces are in `docs/agents/validation-report.md` and `docs/agents/validation-2026-12-09-shared-list-keys/` in the primary checkout. The repair scope covers scroll demand during shared key reads, failed hidden-row retries, and recovery of both hidden lists after a reserve hold. Quiet maximum-age fetches are shared across panes watching the same list with the same access.

### Original planning handoff

- **Objective and scope:** implement items 1 and 2 of the assessment as decided by the owner on 2026-12-09. Planning only so far: no product code, test, configuration or remote state was changed.
- **Baseline:** `develop` at `6df712f9df9585a24e09f7f6568c6a1fff3ab7a8`, worktree `/Users/juan/code/gh-glance`, clean, three commits ahead of `origin/develop` (documents only). On resume, check `HEAD`, confirm that `index.mjs` still matches the cited lines, and repeat the consumer searches.
- **Decisions the plan makes, open to change at acceptance:** `all` as the default value with no new mode; 30 s minimum read period with the stated rule; 15 minute maximum age; key-driven refresh in standalone mode only; a release note that tells the user to restart all panes at the upgrade.
- **Evidence limits:** the live cost figures come from one account and one morning. The fixture prices a list page at 2 points while GitHub charged 1. The simulated hour runs the real key store, governor and acquisition store with a model of the pane's row fetch; the real pane path is covered by PTY cases at real time, not for a full hour. The request rate of the fleet after the change is not measured until the phase 4 owner check.
- **Delegated assignments:** three read-only investigations (acquisition store, governor, scheduler and tests) ran during planning and all three returned. Every lead used here was read again in source.
- **Entry conditions for implementation:** the owner accepts this plan; `rpi-implement` starts with phase 1 in a local worktree; the plan files are committed only when the owner asks.
- **Overlay:** none (`.rpi/project/rpi-plan.md` does not exist).
