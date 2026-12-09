# Phase 1: Foundations (no change in what a pane requests)

Baseline, decisions, stuck states and the consumer sweep are in the [main plan](../2026-12-09-background-refresh-default-and-shared-list-keys.md). Entry condition: the owner accepted the plan, and `index.mjs` still matches the cited lines. After this phase a pane sends exactly the requests it sends today. Every new function is exported for tests and has no caller in the pane yet.

## Changes

1. **Constants** beside `GRAPHQL_PAGE_SIZE` (`index.mjs:1087-1091`): `LIST_KEYS_SLOTS = 32`, `LIST_KEYS_PAIRS = 10`, `GRAPHQL_KEYS_POINTS = 2`. A comment gives the measured cost (1 point for 1 to 32 slots, 10 or 50 pairs, probe of 2026-12-09) and the reason for the margin (`index.mjs:6895-6897`). `LIST_KEYS_SLOTS` is a literal because `ACQUISITION_MAX_LIVE_TARGETS` is defined later in the file (`index.mjs:14398`); a test holds the two equal.
2. **Document.** A pure `listKeysQuery(slots)` builds the text once at module load, and `GRAPHQL_QUERIES` (`index.mjs:1175-1181`) gains `keys: { query: LIST_KEYS_QUERY, connection: null, points: GRAPHQL_KEYS_POINTS }`. Variables: `$k:Int!` and, for each slot `i`, `$o<i>:String!`, `$n<i>:String!`, `$u<i>:Boolean!`. Each slot is `r<i>:repository(owner:$o<i>,name:$n<i>) @include(if:$u<i>){issues(first:$k,states:OPEN,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{number updatedAt}} pullRequests(first:$k,states:OPEN,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{number updatedAt}}}`. The document ends with `rateLimit{cost limit used remaining resetAt}`, as every declared document does (`test/graphql.test.mjs:52`). The connection arguments are the ones the list pages use (`index.mjs:1101-1125`), so both reads order the same items the same way.
3. **Variables.**

```
@ listKeyVariables(repositories) -> { variables, slots }
pre: repositories are unique lowercase "owner/name" strings, at most LIST_KEYS_SLOTS
do:
  1. validate count and shape (throw on more than LIST_KEYS_SLOTS or a malformed name)
  2. compute slot i = { o: owner, n: name, u: true } in input order
  3. write each unused slot as { o: "-", n: "-", u: false }
  4. emit variables { k: LIST_KEYS_PAIRS, o0.., n0.., u0.. } and slots (index -> repository)
risk: every declared variable must be present, or GitHub answers 200 with errors for the whole document
```

4. **Parser for a full or partial answer.** It takes the result of `fetchGraphqlPage("keys", ...)` (`index.mjs:2372-2415`). It does not use `page.ok`, because that is false for every answer that carries an error (`index.mjs:1239`, `index.mjs:2404`).

```
@ parseListKeys(page, slots) -> { usable, repositories }
ctx: page.status, page.data, page.failure from fetchGraphqlPage
pre: slots from listKeyVariables
do:
  1. validate page.status === 200 and page.data is a record (else usable false)
  2. lookup data["r" + i] for each used slot
  3. parse issues and pullRequests: integer totalCount >= 0; nodes with integer number and string updatedAt
  4. write { state: "ok", issues: { total, pairs }, prs: { total, pairs } } or { state: "unavailable" }
br: page.failure is set but data is present -> still usable (gh exits 1 on a partial answer)
fail: null or malformed slot -> that repository is "unavailable", never an empty list
risk: at most LIST_KEYS_PAIRS pairs are kept for each list
```

5. **Comparison.** `held` is what the pane holds for one list: its rows, the open total that came with them, and the time of their last success.

```
@ listKeysVerdict({ entry, observedAt, held }) -> "changed" | "same" | "unknown"
pre: entry = { total, pairs } for one list of the pane's repository, or null
do:
  1. validate entry (null gives "unknown")
  2. compute "changed" when held.rows is null (never loaded)
  3. compute "same" when held.lastSuccessAt >= observedAt (the rows are newer than the keys)
  4. compute "changed" when held.total is not an integer or differs from entry.total
  5. lookup each key pair by number in held.rows; a missing number or another updatedAt gives "changed"
  6. emit "same"
risk: pairs are matched by number, because equal updatedAt values can change order between two reads
```

6. **The open total stays with the rows.** The snapshot normalizer (`index.mjs:14826-14865`) reads `raw.totalCount` (a safe integer at or above 0, else `null`) and returns it as a top-level field. It does not enter `rows`, `raw` or `contentDigest` (`index.mjs:14841-14842`), and it stays out of `pageInfo` (`index.mjs:14805-14811`). `acquisitionSnapshotPayload` copies it to the artifact with the other fields (`index.mjs:14885-14889`). In the pane, the commit keeps `result.totalCount` on the acquisition object beside `index.mjs:21170-21174`, `acquisitionPublication` adds `totalCount` to its result (`index.mjs:21694-21723`), and a new `listTotalsRef` is set in two places: when a snapshot is adopted, beside `lastOkRef` (`index.mjs:21486-21494`), and after the pane's own publication succeeds (`index.mjs:21256-21262`). The collector's publication writer (`index.mjs:10183`) does not change.
7. **Store: fetch only when the snapshot is older than a given time.**

```
@ engine.refresh(id, { force, newerThan, ... })   (index.mjs:15817-15856)
pre: newerThan is epoch ms or undefined
do:
  1. lookup the record's snapshot reference inside the transaction (lastSuccessAt, index.mjs:14904)
  2. compute stale = newerThan is finite and (no snapshot, or lastSuccessAt < newerThan)
  3. compute requestedGeneration as force does today, when force or stale
  4. emit the existing follower or producer result
br: a claim is open -> follower "claimed" (unchanged); snapshot at or after newerThan -> follower "fresh"
risk: the comparison must run inside the transaction, or two panes raise two generations for one change
```

8. **Store: repositories with a live pane in one access partition.**

```
@ engine.liveTargets({ host, accessKey }) -> string[]
ctx: metadata load without the lock (index.mjs:15307-15309)
do:
  1. lookup subscriptions that are not both expired and owned by a dead pid (rule of index.mjs:15207-15215)
  2. lookup each subscription's query (host, repository, accessKey; index.mjs:14756-14768)
  3. compute the unique repositories whose host and accessKey match
  4. emit them sorted
fail: store not readable -> []
```

9. **Fixtures.** The grammar in `test/fixtures/request-oracle.mjs` accepts the exact key document as a second special shape, in the way it accepts the attention document (`test/fixtures/request-oracle.mjs:124-151`): the root has exactly the 32 `r<i>` slots and `rateLimit`, each slot has the `@include` directive on its own `u<i>` variable and exactly the two connections with the declared arguments, and the declarations and the variable types match. It returns `{ operation: "lists.keys", repositories }` with the repositories whose `u<i>` is true. Any other alias or directive still fails closed (`test/fixtures/request-oracle.mjs:162`), and the existing rejection list stays as it is (`test/request-oracle.test.mjs:206-220`). Both price tables get `"lists.keys": 1` (`test/fixtures/request-oracle.mjs:272`, `test/pty/fixtures/graphql-response.mjs:33`). `graphqlResponseFor` (`test/pty/fixtures/graphql-response.mjs:73-142`) answers the operation from the same row sources as the list pages, so keys and rows agree by construction. The file that `GH_GLANCE_ATTENTION_FILE` names may carry `repositories: { "<owner/name>": { sources: { issues, prs }, unavailable: true } }` for per-repository rows and for a missing repository. A missing repository gives `data.r<i> = null`, an error with `type: "NOT_FOUND"` and `path: ["r<i>"]`, HTTP 200, and exit code 1, as `gh` does (companion, "Partial results are a real integration boundary"). The stateful fixture gets a third failure selector, `graphql-keys`, beside `graphql-observer` and `graphql-data` (`test/pty/fixtures/gh-state.mjs:326`), and its event log records `graphqlOperation: "lists.keys"`. Confirm that `scripts/sustained-recovery.mjs:123` needs no entry, because that script sends no key read.

## Tests (write first, see them fail)

- New `test/list-keys.test.mjs`:
  - LK-01 document: 32 slots; 1 + 96 declared variables; both connections in every slot with `first:$k` and the open, updated-descending arguments; the meter selection; `LIST_KEYS_SLOTS === ACQUISITION_MAX_LIVE_TARGETS`; `GRAPHQL_QUERIES.keys.points === 2`; text under 12,000 bytes (the probe document was 10,648).
  - LK-02 variables: 0, 1, 13 and 32 repositories; unused slots are `"-"`, `"-"`, `false`; 33 repositories and a name with no slash throw; `graphqlInput("keys", variables)` keeps `k` as a number and `u<i>` as booleans.
  - LK-03 parser: a full answer; a partial answer with `failure` set, status 200 and `data.r1 = null` (r1 is `unavailable`, the others are `ok`, `usable` is true); `data` null and status 502 (`usable` false); a slot with a non-integer total or a node with no `updatedAt` (`unavailable`); 12 nodes returned (10 kept); an empty list (total 0, no pairs, `ok`).
  - LK-04 verdict, one row for each line: never loaded; rows newer than keys; total differs; held total `null`; a key number missing from the rows; another `updatedAt` for a key number; equal data with 50 rows and 10 pairs; two pairs with one `updatedAt` in swapped order (same); `entry` null (unknown); both empty (same).
  - LK-05 agreement: build keys with `parseListKeys` and rows with the existing row mappers (`index.mjs:2423-2441`) from the same fixture responses. The verdict is "same" for Issues and for PRs. Change one fixture row's `updatedAt`, read keys again: "changed". Close one item (remove it): "changed" through the total.
- `test/acquisition.test.mjs` (helpers at `:59-154`, several engines on one box as in `:458-478`):
  - ST-01 `newerThan` below `lastSuccessAt`: follower "fresh", no fetch. Above it: producer. Two engines with the same `newerThan`: one producer; after its publication the other gets follower "fresh" with no second fetch.
  - ST-02 `liveTargets`: two repositories in partition A, one in partition B, another host, and one expired subscription with a dead pid. The result is the two repositories of A, sorted.
  - ST-03 total: a publication with `totalCount: 7` is adopted with 7; without the field, `null`; `-1` and `1.5` give `null`; the content digest is the same with and without the field.
- `test/request-oracle.test.mjs`:
  - FX-01 the exact document is accepted as `lists.keys`, priced at 1, with the repositories whose flag is true.
  - FX-02 each deviation is refused before any charge: 31 slots, a slot with no `@include`, a third field in a slot, a literal `first:10`, no meter selection, a string for `u0`. The case at `:206-220` passes unchanged.
- `test/pty/fixture-api.test.mjs` or `test/pty/graphql-budget.test.mjs` (helpers at `test/pty/graphql-budget.test.mjs:18-37`):
  - FX-03 the fixture answers a key read from the per-repository sources; an `unavailable` repository gives the partial answer and exit code 1.
  - FX-04 with `failure.selector = "graphql-keys"` only the key read fails, and the event log has `graphqlOperation: "lists.keys"`.

## Automated acceptance

The new cases pass. Then the main-plan sequence: `npm run lint`, `node --check index.mjs`, `npm test` (Node 22 and 24), `npm run test:efficiency`, `npm run test:pty`. The efficiency report and every existing PTY case are unchanged, because no pane behavior changed and the fixture only learned a new document. Record the commit, the Node versions and the exit codes.

## Manual acceptance

None. This phase has no visible behavior.

## Completion

- [x] Constants, document, variables, parser and verdict, with LK-01 to LK-05
- [x] `totalCount` in the snapshot and in the pane ref, with ST-03
- [x] `newerThan` and `liveTargets` in the store, with ST-01 and ST-02
- [x] Fixture grammar, prices, answers and the `graphql-keys` selector, with FX-01 to FX-04
- [x] Full sequence green on Node 24; `npm test` green on Node 22; efficiency report unchanged
- [x] Independent review and simplify pass
