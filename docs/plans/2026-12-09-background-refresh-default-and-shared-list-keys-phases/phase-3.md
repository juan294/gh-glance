# Phase 3: Panes use the keys under `--background all` (standalone mode)

Baseline, decisions, stuck states and the consumer sweep are in the [main plan](../2026-12-09-background-refresh-default-and-shared-list-keys.md). Entry condition: phase 2 accepted, with the period decided by its rule. The default mode does not change in this phase; a pane uses the keys only when it is started with `--background all` and without `--connect`.

## Changes

1. **Policy.** `pollPolicyInterval` (`index.mjs:16109-16130`) gets a `keyed` input, default `false`. In the inactive branch, after the `off` test, a keyed Issues or PR tab returns `LIST_KEYS_MAX_AGE_MS`; every other case is unchanged. `pollSchedule` reads `states[key].keyed` and passes it (`index.mjs:16262`). `pollIntervalFor` passes `keyedTab(key)` (`index.mjs:21836-21846`). The publication deadline does not pass it (`index.mjs:21704-21711`), so the shared `nextDueAt` keeps the timed interval, and neither does the collector (`index.mjs:10220-10227`).
2. **Pane state in the standalone effect**, beside `requestedTabs` (`index.mjs:21459`): `keysView` (the last `readListKeys` result), `keyDue` (for each list, the `observedAt` of the keys that made it due), and:

```
@ keyedTab(key) -> boolean
pre: standalone effect; key is a tab key
do:
  1. validate key is "issues" or "prs", runtime.background === "all", and the tab has a subscription
  2. lookup the pane repository's entry in keysView
  3. emit listKeysServing(keysView, now) and entry.state === "ok"
risk: must be false before the first good read, so the opening fill and the timed cadence run as today
```

3. **Keys wake.** A new wake kind `"keys"` on the existing scheduler (`index.mjs:16443-16460`). It is armed when polling opens (`index.mjs:21863-21877`) at `now + 1 s + (pid % 2000) ms`, and again from the liveness wake when it is not armed (`index.mjs:22971-22995`).

```
@ runKeysWake() -> void
ctx: readListKeys, refreshListKeys, acquisitionEngine.liveTargets, governor scope and lease
pre: runtime.connect === null and runtime.background === "all"; polling is open; scope is current
do:
  1. lookup view = readListKeys(scope)
  2. retry refreshListKeys(scope, leaseId, signal, { targets }) when the view is due and has no live claim
  3. compute the verdict for issues and prs from the pane repository's entry and the held rows, total and lastOk
  4. write keyDue[key] = view.observedAt and pollDueAt[key] = min(current, keyedListDueAt(...)) for each "changed" list
  5. emit armWake("data", the earliest due list) and armWake("keys", max(view.nextDueAt, now + 5 s) + jitter)
br: verdict "same" or "unknown" -> no change to any deadline
fail: any error from the store or the read -> skip this pass; arm the next one in LIST_KEYS_MIN_PERIOD_MS
risk: never calls pauseCoordination and never sets a tab failure; the key read is advisory
```

   The held rows are `dataRef.current[key]`, the total is `listTotalsRef.current[key]` (phase 1), and the time is `lastOkRef.current[key]` (`index.mjs:21489`). The interval for `keyedListDueAt` is the timed hidden interval, `max(BACKGROUND_EVERY x floor, POLL_BACKGROUND_MS)` (`index.mjs:162-167`). After the pass, deadlines of hidden keyed lists are recomputed with `rescheduleTab` only when `keyedTab` changed its value, so a list moves between the maximum age and the timed cadence at once.
4. **The fetch.** `requestTab` (`index.mjs:22224-22225`) accepts `newerThan` and passes it to `acquisitionEngine.refresh` beside `force` (`index.mjs:22288-22293`). The data wake passes `keyDue[key]` for every tab it starts (`index.mjs:22829-22831`). The existing paths then apply without change: one hidden tab per wake, background priority (`index.mjs:22346`), waiting for a lane slot (`index.mjs:22396-22407`), follower adoption, and backoff. `keyDue[key]` is cleared when a snapshot with `lastSuccessAt >= keyDue[key]` is adopted (`index.mjs:21461-21467`) or published by this pane (`index.mjs:21256-21262`).
5. **Capacity.** `ACQUISITION_BACKGROUND_SUBSCRIPTION_LIMIT = 96` beside `index.mjs:14399`. `engine.subscribe` takes an option `backgroundLimit` in its existing options argument (`index.mjs:15417`). With it, a subscription whose demand is not active is refused with reason `background-capacity` when the store already holds 96 or more subscriptions (`index.mjs:15490-15492`). `ensureAcquisitionSubscription` sets the option (`index.mjs:21658-21666`); the collector does not (`index.mjs:10861-10863`). In `requestTab`, `background-capacity` does not pause the tab (`index.mjs:22283-22287`): the request returns with no retry flag, and the tab's deadline is set to `now + 30 s`. A selected tab is never refused by this rule, because its demand is active.

```
@ engine.subscribe(query, demand, callback, { backgroundLimit })   (index.mjs:15417-15529)
do:
  1. validate the 128 limit and the 32 live targets as today
  2. validate backgroundLimit and not demand.active and count >= 96 -> { ok: false, reason: "background-capacity" }
  3. write the subscription as today
risk: an existing subscription keeps its slot when its tab becomes hidden; the rule is only for new ones
```

6. **Doctor.** The "Acquisition metrics" section (`index.mjs:12171-12197`) gains two fields. "shared list keys": `ok, read Ns ago` / `deferred until <time>` / `failed (<reason>)`, with `, timed refresh in use` when the keys no longer serve / `unreadable` / `not in use` (other mode or connected). "background refresh": `<n> of 128 coordination slots in use`, with `limited` when n is 96 or more. `projectedHourlyCost` (`index.mjs:11769-11790`) adds the key read (2 reserved points for each period) and uses the keyed maximum age for the slow end and the timed interval for the fast end of hidden Issues and PRs, only for standalone `all`.
7. **Teardown.** The cleanup of the effect (`index.mjs:23050-23062`) aborts a read in flight through the controller's signal. A lease that the pane still holds expires by itself after 45 s.

## Tests (write first, see them fail)

- `test/poll-policy.test.mjs`:
  - PP-01 `pollPolicyInterval` with `keyed: true`: inactive Issues and PRs under `all` give 900,000 ms; Actions and Security ignore it; `off` and `on-demand` ignore it; an active tab ignores it.
  - PP-02 `pollSchedule` passes `states[key].keyed`, still starts at most one hidden tab per wake, and a held resource still defers the tab.
  - PP-03 `acquisitionPublicationDeadline` gives the timed interval for a hidden list whether or not the pane is keyed.
- `test/acquisition.test.mjs`:
  - ST-04 with 96 subscriptions, a `backgroundLimit` subscription with inactive demand is refused with `background-capacity`; one with active demand is accepted; one without the option is accepted up to 128; after one unsubscribe the refused call succeeds.
- `test/doctor.test.mjs`: the projections at `:885` and `:894` get the keyed figures, the `off` case at `:902` is unchanged, and new cases cover the two fields for a good, a failed and an absent key document and for 96 seeded subscriptions.
- New `test/pty/hidden-lists.test.mjs` (stateful fixture and helpers as in `test/pty/governor.test.mjs:67-94`, `:207`, `:230`; all panes with `--background all --refresh 2` unless stated). The stdin program of a case copies a prepared sources file over the one in use to change rows mid-run.
  - HL-01 one pane on Actions. After the opening fill and the first key read, a new issue is added at about 35 s. With no key press, a second `issues.page` follows no later than 30 s after the list becomes eligible (120 s after its fill), and the Issues count in the tab bar rises by one. `pulls.page` stays at 1. Every `lists.keys` event costs 1, and their count matches one read per period.
  - HL-02 two panes on two repositories, one configuration root. Only one repository changes. Its pane fetches Issues again; the other pane does not. The key reads of both panes together match one read per period, and each read has both repositories switched on.
  - HL-03 two panes on one repository. One change gives one `issues.page` after the fill, and both tab bars show the new count.
  - HL-04 key reads fail from the start (`failure.selector = "graphql-keys"`, enough repeats for the first 150 s). No tab shows an error or a hold. Hidden Issues fetch again on the timed cadence (second `issues.page` about 120 s after the first), and key read attempts are about 60 s apart. After the failures end, the next read is good and the doctor field returns to `ok`.
  - HL-05 the fixture's GraphQL remainder is under the reserve. No `lists.keys` and no hidden `issues.page` or `pulls.page` starts, and hidden tabs show no error. After the fixture budget is restored, key reads start again with no key press.
  - HL-06 a pane on Issues with `--refresh 60`. A change at about 10 s is on screen before the 60 s floor poll: the second `issues.page` starts within 45 s of the change.
  - HL-07 the store is seeded with 96 live subscriptions owned by the test's pid. The pane's selected tab loads; its hidden tabs make no request and show no failure text. After the seeded entries are removed, the hidden tabs fill within 40 s.
  - HL-08 `--background on-demand` and `--background off` panes make no `lists.keys` request in 60 s. One existing collector case in `test/pty/collector.test.mjs` also asserts that a connected pane makes none.
- `npm run test:efficiency`: the "sustained-hour" results and K1 to K10 are unchanged.

## Automated acceptance

The new cases pass. Then: `npm run lint`, `node --check index.mjs`, `npm test` (Node 22 and 24), `npm run test:efficiency`, `npm run test:pty`. Record the commit, the Node versions, the exit codes and the added run time of `test/pty/hidden-lists.test.mjs`.

## Manual acceptance (owner, visual)

With the development build and the separate configuration root of the main plan ("Implementation and acceptance"): start three panes with `--background all` on two repositories and leave them on Actions. Open or comment on an issue in one repository from the browser. Within about one minute, the Issues count of the panes on that repository changes with no key press, and a switch to Issues shows the new row with no wait. `gh-glance --doctor` shows "shared list keys: ok".

## Completion

- [x] Policy input and wiring, with PP-01 to PP-03
- [x] Keys wake, `keyDue`, `newerThan` on the fetch path, teardown
- [x] Capacity rule in the store and in the pane, with ST-04
- [x] Doctor fields and projection, with the doctor cases
- [x] HL-01 to HL-08 green; efficiency unchanged
- [x] Full sequence green on Node 24; `npm test` green on Node 22
- [x] Independent review and simplify pass
- [x] Visual check executed on the owner’s behalf. The live frames and times were delivered for inspection.
