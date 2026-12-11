# Assessment: closer to real time, faster and smaller

Date: 2026-12-09. Repository: `juan294/gh-glance`, branch `develop`, commit `1bce35d87a07895bd385d92e4dc747024e874f9c`, version 0.21.0. Workflow: `rpi-assess`. No project overlay exists at `.rpi/project/rpi-assess.md`. Descriptive baselines: [second-pass research](2026-12-09-real-time-freshness-speed-and-memory.md) (called "research" below) and the [companion research](2026-12-09-background-freshness-and-resource-cost.md) from a parallel session (called "companion"). No product code, configuration or remote state was changed.

Labels: VERIFIED means seen in this session and recorded in the research with its evidence. INFERRED means derived from verified facts. UNCONFIRMED means no primary evidence was found.

## Decision to support

Can gh-glance keep Issues, Pull Requests and Security current in the background without a tab selection or `r`, as close to real time as the account's limits allow, and can it become faster and smaller with no loss of features? If so, which work should be planned, and in what order?

## Conclusion

Improvement is possible on all three goals. The account's quota is not the limit for any of them.

- **Freshness has the largest gain.** Today a hidden list is never refreshed, and 7 of 16 saved Issues and PR views are wrong (VERIFIED). One shared GraphQL read can detect a change in every Issues and PR list of the account for 1 point (VERIFIED for up to 50 repositories). Security and Actions already have free conditional checks (VERIFIED). A hidden list can then be at most one read period old, plus one fetch, when admission is open.
- **Memory has the next largest gain.** A new pane holds 56 MB after a full garbage collection, and the live panes hold 68 to 239 MB (VERIFIED). The difference is V8 new space and garbage: in the oldest pane 128 MiB of 239 MB was new space at its ceiling, and the pane fell to 84 to 88 MB after one collection (VERIFIED, research 6.1). A new-space limit at launch and an idle collection bound it.
- **Speed has small gains left.** The pane is idle 99% of the time and rendering is 2.4% of the rest (VERIFIED). Background refresh removes the wait on most tab switches. The remaining items are a shorter lock path in the coordination layer and, with the most work, a persistent HTTPS connection that saves about 0.16 s per request.
- **Three limits stay.** GitHub has no push channel for Issues or Security without a webhook receiver, so those surfaces stay on polling. A Node and Ink process does not go below about 56 MB. No client can promise zero rate-limit incidents on a shared account, because other tools can spend the allowance after the last observation and GitHub shows no secondary balance (companion, "GitHub's rate limits and change signals").

## Recommendation

Plan the work in this order. Items 1 and 2 are the owner's request. Item 3 protects it. Items 4 and 5 are independent and small. Item 6 is a later decision.

### 1. Refresh hidden Issues and PR lists from one shared key read

For each access partition, one pane (claimed in the same way as the budget observer) reads `totalCount` and the newest `(number, updatedAt)` pairs of open Issues and open PRs for every repository that has a live pane, and publishes the result in the shared store. Each pane compares these keys with the rows it holds, for every list, including hidden lists and lists it never opened. A difference, or no rows, makes that list due. The pane then fetches it through the existing per-tab path at background priority.

- **It answers the question the owner set on 2026-11-28** ("when a pane starts with stale rows, or a background fetch is deferred, can it still recognize which rows need refreshing, and catch up once admission resumes?", [2026-11-28 assessment](2026-11-28-intermediate-background-refresh-assessment.md), line 146). The comparison is against the rows the pane holds, and it repeats on every read. A pane that starts with old rows, or whose fetch is deferred, still differs on the next read and stays due. No stored event is needed. Three code conditions must change for this: the stored content must keep `totalCount`, which the fetcher returns but the content does not hold (`index.mjs:2622-2626`, `index.mjs:2644`; companion, "Can a cold or deferred pane catch up?"); a never-opened tab needs a subscription; and a hidden tab needs a finite deadline in the default mode (`index.mjs:16118-16119`).
- **The signal is sound for the fields the app shows** (VERIFIED on 591 items, research 3.4). Any update moves the item to the top of an `UPDATED_AT` order, and a close lowers `totalCount`. Known gaps are a label renamed at repository level, a changed branch rule and a renamed author. A long maximum age covers them.
- **Cadence must follow the budget, not a constant** (owner requirement of 2026-12-09, recorded in the companion). The read goes through the governor at background priority with a minimum period. The governor already stretches work when the reserve is near or when other tools spend the allowance (`index.mjs:2798-2799`, `index.mjs:3077-3078`). In this session the ledger measured other clients at 26 to 41 times the panes' own use, so this matters (VERIFIED, research 2).
- **Measured unit costs** (VERIFIED, research 3.2): 1 point per read for 13, 32 and 50 repositories, and 2 points for 75 and 100. The store allows 32 live targets (`index.mjs:14398`), so a read stays at 1 point. A 60 s minimum period is at most 60 points per hour for each access partition, and 30 s is at most 120. Each triggered fetch costs 1 point (2 reserved, `index.mjs:1087`). A minimum interval per list bounds the worst case at the cost of `--background all`. The total per hour depends on how often lists change and is not measured.
- **ADR fit.** The keys carry no row data and every tab keeps its own fetch and commit, so ADR 0001 holds (`docs/decisions/0001-keep-the-gh-cli-data-layer.md:22-30`). One read per access partition, with a failed repository left unknown, keeps ADR 0004 (`docs/decisions/0004-quota-and-acquisition-identities.md:28-30`, `:124-126`). A new priced operation is a governor protocol version change with its restart rule (`docs/decisions/0003-file-backed-api-coordination.md:327-337`). The read must stay advisory: when it is missing, old or failing, nothing blocks and lists fall back to the maximum age.
- **Fetch rows on a change, do not only update the count.** The tab switch then needs no request. This is the part that makes the tool feel faster.
- **A partial answer must not fail the whole read** (companion, "Partial results are a real integration boundary"). When one repository in a multi-repository query is missing or not accessible, GitHub returns the other repositories with a path-specific error and `gh` exits 1 (VERIFIED live by the companion). Today's parser marks any answer that has an error as unsuccessful (`index.mjs:1239`). The key read needs its own handling: valid repositories are used, the failed one stays unknown, and it is never shown as an empty list.
- **Default background demand uses store capacity** (companion, "How the workload changes the result"). A pane that subscribes to all four resources holds 4 subscriptions, so the limit of 128 is reached at 32 panes (`index.mjs:14398-14399`). More subscriptions also enlarge the metadata file that every pane reads each second. The plan must measure both, and the capacity state must stay visible to the user.
- **The companion's full-row read is the second step, not a competitor.** It returns all rows for 1 point only when each repository's Issue limit follows its open count, and a first read has no counts. The key read supplies them. When the key read works, a changed list can take its rows from one shared full-row read in place of one fetch per list. That step adds a second producer of rows, so it needs the generation and pagination rules that the companion lists.

### 2. Give Security and hidden Actions background demand in the default mode

Both use conditional REST, and an unchanged check costs a request but no point (VERIFIED: 98.8% of the store's REST answers are `304`; all three alert lists answered `304`). The mechanism exists in `--background all` at 300 s and 120 s (`index.mjs:162-167`). The Dependabot count can travel in the key read at no extra point (VERIFIED), which gives one of the three Security sources an earlier signal. Code scanning and secret scanning have no GraphQL list, so they stay on conditional REST.

Two companion findings set the limits of this item (companion, "Security has one tab-level freshness clock" and "Cost of unchanged Security data"). An unchanged Security sweep still parses 3 to 6 cached bodies in the pane, up to 82 KB at 100 rows for each lane, so the period should stay in minutes. A count cannot replace the sweep, because the coverage notes for each source (disabled, not accessible, checked and empty, truncated) are part of the Security result.

Items 1 and 2 together are a new default background behavior. This reverses the 2026-10-01 default (`docs/plans/2026-09-28-durable-freshness-and-recovery-notes.md:6-10`) and the 2026-11-28 deferral of hidden-tab prefetch, so it needs the owner's explicit decision. Until then, `--background all` gives 120 s and 300 s with no code change.

### 3. Make the ledger robust to GitHub's two GraphQL counters before GraphQL background use rises

GitHub answered meter queries from two counters with different reset times, and the shared ledger switches between them about once a minute. Each switch resets the lane time, the external factor and the known local use (VERIFIED, research 3.3; `index.mjs:6246-6267`). No failure was seen, because both counters were far above the reserve. Near exhaustion, admission could act on the fuller counter. The plan should first find the cause, then decide how the ledger keeps evidence for each window (for example, admit against the lower `remaining`). The observer query is also free in practice although the app declares it at 1 point (VERIFIED).

### 4. Bound the V8 heap

- **4a. Measurement of one old pane: done on 2026-12-09 with the owner's approval** (VERIFIED, research 6.1). The pane was 120.8 hours old and held 239 MB. Its V8 heap was 172 MiB, and 128 MiB of that was new space at the Node 24 ceiling. After the strongest collection the footprint was 84 to 88 MB and 27.7 MiB of heap stayed in use. So the difference between an old pane and a new pane is new space and garbage. It is not retained data, and no leak was found.
- **4b. Limit new space at launch. This is the main fix.** New space was 54% of the measured pane, and a launch limit removes it for the life of the pane. `--max-semi-space-size=1` lowered a 12-minute offline pane from 62 MB to 55 MB with no CPU change (VERIFIED, one run). The plan must choose the value (for example 1, 2, 4 or 8 MiB) with a CPU measurement under real render load, because a smaller new space means more frequent small collections. The flag has no effect when it is set at run time. It must be in the shebang (`#!/usr/bin/env -S node ...`, verified on macOS and coreutils 8.30 or later; BusyBox and the npm shim on Windows are UNCONFIRMED) or in the Homebrew wrapper.
- **4c. Request a collection when the pane is idle, with the right request.** A plain `gc()` call freed the objects in the old pane but kept the 128 MiB of new space, and the footprint moved only from 239 to 235 MB (VERIFIED). A `last-resort` request, `gc({ type: "major", execution: "sync", flavor: "last-resort" })`, released the new space in 30 ms on a test pane (VERIFIED on Node 24.23.0; Node 22 is UNCONFIRMED). The inspector's collection took 20 ms on the old pane. This item needs no launch flag, so it also covers installs where 4b cannot apply. Without 4b the new space grows again, so the request must repeat, for example when the terminal loses focus and at a long interval. The earlier figures of 79 to 56 MB and 62 to 46 MB came from the inspector's collection, which behaves like the `last-resort` request.
- **Expected result (INFERRED from one pane).** The measured pane fell from 239 MB to 84 to 88 MB, and held 100 to 114 MB in the next minutes with no limit in place. If the other panes behave the same way, the fleet would hold about 1.2 to 1.5 GB (14 panes at 84 to 110 MB) in place of about 2.2 GB. The level of a new pane, 56 MB, is the lower bound.
- **Ink 8 is not justified by memory.** Ink 7.1.1 keeps every measured string, but the 120.8-hour pane held 2,514 entries with 39,848 characters of keys, and a new pane added 3 strings in 6 minutes (VERIFIED). Ink 8 also failed three PTY cases on 2026-11-25 (historical). Keep that upgrade as its own plan.

### 5. Shorten the lock path of the coordination layer

The lock path is 77% of a pane's non-idle main-thread time (VERIFIED, research 5). The absolute cost is small: a pane uses 0.5 to 0.8% of a core, and input delay is under 6 ms at the 99.9th percentile (VERIFIED).

- **5a. Stop the repeated inspection of old ledger files.** Every governor operation in every pane reads and parses each `rate-governor-v1-*.json` file under the machine-wide lock and tries 7 schema versions (`index.mjs:3669-3683`). This machine has 7 such files. That is 7.8% of non-idle time, and it lengthens the lock hold for all panes. The result can be remembered while the directory is unchanged. This is the cheapest item in this document.
- **5b. Read without the two locks when nothing is written.** The ledger is replaced by a rename (`index.mjs:5528-5533`), so a reader always sees a complete file. Read-only inspection is the largest caller of the lock path (240 of 463 ms in the profile). Today the registry is pruned on every access under the lock (`index.mjs:3599-3603`), so this change needs a review against ADR 0003.

### 6. Persistent HTTPS for polls: decide after items 1 and 2 are measured

A kept-alive connection answers a conditional request in about 0.36 s against 0.52 s through `gh`, and it removes a child process that costs 40 ms of CPU and 22 MiB for each request (VERIFIED, research 4). The v0.20.0 sampler recorded about 1,700 requests per hour for 15 panes (historical), and each one is a child. The gain that the user sees is 0.16 s on `r`, on first paint and on the first open of a tab. After item 1, most tab switches need no request.

The cost is high. It changes ADR 0001's decision that `gh` is the data layer (`docs/decisions/0001-keep-the-gh-cli-data-layer.md:29-30`); native HTTPS is admitted only for failed-job logs and the App token (`docs/decisions/0003-file-backed-api-coordination.md:458-473`, `docs/decisions/0005-local-collector-and-provider-boundary.md:88-91`). The app would own proxy, custom CA, Enterprise Server and token-refresh behavior that `gh` handles now. It would parse the full `actions/runs` answer (738 KB for 60 runs) in the pane. Node's `fetch` closes idle connections after 4 s and has no HTTP/2 by default, so `node:https` would carry it. Do not plan it now. It becomes the right fix if background refresh raises request volume enough to delay Actions polls through the 3 shared HTTP permits.

### Not recommended

| Option | Reason |
| --- | --- |
| GitHub Event Streams now | Pull requests only, preview, one subscription per pull request, expiry after 24 hours, cannot discover a new pull request, and a subscription is remote state. The account has access (VERIFIED), so a short trial is possible later, with authorization, if updates in seconds are wanted for open pull requests |
| Webhooks through the collector as the default | Needs a receiver and repository administration. It stays the opt-in path for updates in seconds on all surfaces |
| Notifications or Events API as the signal | The inbox covers only threads the user receives. The Events API documents 30 s to 6 h of delay |
| A REST conditional check per repository as the main signal | It works and costs no points, but it is one request and one `gh` child per repository per period (780 per hour for 13 repositories at 60 s, against 60 for the shared read). Keep it as the fallback if the shared read cannot stay advisory |
| The companion's full-row read as the first step | It costs 1 point only when Issue limits follow open counts, which a first read does not have. It adds a second producer of rows, pagination handling and a 27 KB parse on every period. It is the second step of item 1, after the key read works |
| Actions polls faster than 5 s | No evidence of a need; request volume and children would grow |
| `--jitless`, `--lite-mode` | They remove WebAssembly, and Ink's layout engine does not load (VERIFIED) |
| Compile cache, start-up snapshot, single executable | 5 ms on `--version` and no measurable gain on a full import; the snapshot and the single executable cannot load an ESM entry file (VERIFIED) |
| A shared daemon or a client that is not Node | ADR 0003 rejects a daemon (`docs/decisions/0003-file-backed-api-coordination.md:161-163`), ADR 0005 keeps daemonization out of scope (`docs/decisions/0005-local-collector-and-provider-boundary.md:20-21`), and the project's stack is Node and Ink. It is the only way below the 56 MB floor |

## What this assessment takes from the companion

| Companion finding | Use here |
| --- | --- |
| All rows of Issues and PRs for 1 point when each Issue limit follows the open count | Second step of item 1 |
| Owner requirement: demand changes while the tool runs, so no constant comes from one morning | Criterion 3; the read period follows the governor's budget (item 1) |
| The stored snapshot drops the open total, and two matching watermarks do not prove that rows are current | Item 1 compares keys with the rows held and keeps `totalCount` |
| A partial multi-repository answer makes `gh` exit 1 | Condition of item 1 |
| Store limits of 32 targets and 128 subscriptions; metadata grows with subscriptions | Condition of item 1 |
| `--background all` for 13 repositories: 780 pages and 468 to 936 Security requests per hour | Alternatives table; the interim option |
| Security has one clock, three sources and coverage notes; an unchanged sweep still parses bodies | Limits of item 2 |
| Ink 7.1.1 retains 37.70 MiB for 50,000 distinct strings and Ink 8.0.0 retains 1.93 MiB; 6 PTY cases pass on Ink 8 | Item 4 weighs this against the 2,514 entries measured in a 120.8-hour live pane, the 3 strings in 6 minutes of a new pane, and the three historical PTY failures. Ink 8 stays a separate plan |
| The efficiency harness reports the RSS of the measuring process, not of a pane (companion, "Running panes") | The memory phase must measure the footprint of the pane itself |
| No client can promise zero rate-limit incidents | Conclusion, third limit |
| Collector and webhooks give earlier updates under a different feature contract | Stays opt-in |
| Event Streams eligibility not tested | Tested in the research: the account lists subscriptions |

One ranking differs from what the companion's headline suggests: this assessment puts the key read before the full-row read. No companion finding was set aside.

## Criteria

1. Freshness: the age bound of hidden and selected lists, and recovery after a missed or deferred fetch.
2. Quota safety: primary points, request rate, and behavior when other tools spend the allowance.
3. Changing demand: no constant taken from this morning's 14 panes and 13 repositories (owner requirement of 2026-12-09).
4. Perceived speed: no visible action waits on background work.
5. Memory and CPU for each pane and for the fleet.
6. Risk in the coordination layer and fit with ADR 0001, 0003, 0004 and 0005.
7. No feature loss.

## Alternatives for hidden lists

Unit costs are VERIFIED. Hourly figures are INFERRED from them for 13 repositories with nothing changing, and they are not predictions of spend.

| Option | Age of a hidden list | Cost when nothing changes | Grows with | Main weakness |
| --- | --- | --- | --- | --- |
| Status quo `on-demand` | No bound (seen: 842 h) | 0 | | The problem itself |
| `--background all` as the default | 120 s; Security 300 s | 780 one-point pages and about 470 conditional requests per hour, about 1,250 `gh` children | Panes times lists | Pays a point for each unchanged list |
| REST conditional check per repository | One period | 0 points; 780 requests per hour at 60 s | Repositories | Request volume; one signal for two lists; the `304` for the Issues list is observed, not documented |
| **Shared key read (item 1)** | One period plus one fetch | 60 points and 60 requests per hour at 60 s; 120 at 30 s | Flat to 50 repositories for each access partition | A new shared role and a governor protocol change |
| Shared full-row read (companion) | One period | 1 point per read when Issue limits follow open counts; 7 at a fixed 50 | Open issues (nested labels) | Second producer of rows; partial failures; pagination |
| Event Streams | Seconds, known pull requests only | 0 points, one open connection | Open pull requests, at most 100 | Preview; no Issues, no Security, no new pull requests |
| Webhooks and collector | Seconds | 0 | Repositories | Receiver and administration; opt-in |

## Speed and memory options

| Option | Measured effect | Effort and risk |
| --- | --- | --- |
| Prefetch of hidden lists (item 1) | A tab switch needs no request; a fetch through `gh` takes about 0.5 s today | Part of item 1 |
| New-space limit (4b) | New space was 128 MiB of a 239 MB pane; 62 to 55 MB on a 12-minute pane, CPU unchanged | Small code change; shebang portability; value needs a CPU check |
| Idle `last-resort` collection (4c) | 239 to 84 MB on the old pane with the inspector's collection (20 ms); a plain `gc()` gave 239 to 235 MB | Small; must repeat without 4b; Node 22 untested |
| Skip repeated old-ledger inspection (5a) | 7.8% of non-idle main-thread time, under the shared lock | Small |
| Lock-free read path (5b) | Up to about half of the lock path (INFERRED) | Medium; ADR 0003 review |
| Persistent HTTPS (6) | 0.16 s and one child process per request | Large; changes ADR 0001 |
| Source file stored with one byte per character | About 1.1 MiB per pane (INFERRED) | Trivial, and marginal |

## Counterevidence and what would change the conclusion

- The delay from a change on GitHub to a visible row is not measured for any design, and GitHub reads took 0.8 to 1.8 s for 13 repositories. A plan must measure it with the efficiency harness under changing demand before a default is chosen.
- Comparable tools are more conservative. gh-dash refetches every 30 minutes, the VS Code extension has auto-refresh off, GitHub Desktop refreshes status only while focused, and TanStack Query pauses polling without focus (research 9). Newman writes that "The ideal number of places to cache is zero" and that a shorter interval multiplies calls. The case for gh-glance to do more rests on the 1-point cost of the shared read. If that cost rises, for example above 50 repositories in one partition or through a GitHub pricing change, the per-list fallback at a period of minutes is the better design.
- If the two GraphQL counters cause a wrong admission near the reserve, GraphQL background use must wait for item 3.
- If the shared read cannot stay advisory in the coordination layer, which caused most past incidents, choose the REST conditional check at a period of 2 to 5 minutes.
- Item 4a measured one pane, and it held new space and garbage, not retained data. The other 13 panes were not measured. If some of them hold retained data, a limit and a collection return less there.
- The CPU gains are small in absolute terms. Item 5 is worth its cost only because 5a is cheap.
- If the owner uses terminals or platforms where `env -S` fails, the launch flag must stay in the Homebrew wrapper.

## Uncertainties

- Whether a `304` counts against GitHub's secondary limits (undocumented).
- The cause of the two GraphQL counters.
- The hourly spend of item 1 at real change rates, and the latency of foreground work while a background read holds one of the 3 HTTP permits.
- The memory composition of the 13 live panes that were not measured, how fast new space grows again after a collection, and Ink cache growth for each tab.
- Node 22 behavior of the run-time collection request and of its `last-resort` option, and the CPU cost of each new-space limit under real render load.
- All live figures come from one account, one host and one morning.

## Owner decisions, 2026-12-09

The owner answered three items of the list below after reading the summary of this assessment. The answers were "default", "ok" and "go with recommendation". The summary numbered the third question 3; it is item 4 of the list below.

| Item | Decision |
| --- | --- |
| 1 | Background refresh of Issues, PRs and Security becomes the default behavior. This supersedes the 2026-10-01 default and the 2026-11-28 deferral of hidden-tab prefetch |
| 2 | The shared key read is accepted as a governed operation, with the governor protocol version change and the ADR addenda |
| 4 | When a hidden list changes, the pane fetches its rows |
| 5, first part | One inspector session on one running pane: approved later the same day and run. The result is in research 6.1 and in item 4 above |
| 7 | Commit the research and this assessment to local `develop`: approved later the same day. No push was requested |

Item 3, the second part of item 5 (where a launch flag may live) and item 6 are open. The plan can propose the minimum read period and the maximum age (item 3) and confirm them with harness evidence.

## Decisions needed from the owner (original list; see the decisions above)

1. Make background refresh of Issues, PRs and Security the default behavior, which reverses the 2026-10-01 default and the 2026-11-28 deferral, or keep it opt-in.
2. Accept the shared key read as a governed operation, with a governor protocol version change and addenda to ADR 0001 and ADR 0004.
3. Choose the minimum read period to test (30 s or 60 s) and the maximum age for the safety net. The plan confirms both with harness evidence.
4. Fetch rows when a hidden list changes (recommended), or update only the count.
5. Approve one inspector session on one running pane for item 4a, and choose where a launch flag may live (shebang or Homebrew wrapper).
6. Confirm that persistent HTTPS stays out of scope for now.
7. Decide how to keep the three documents of 2026-12-09. The companion is committed locally on `develop`. The research and this assessment are not committed.

## Handoff

- Objective and scope: evaluative assessment only. No implementation, configuration, dependency or remote write. Evidence, methods, GitHub reads and delegated investigations are recorded in the research handoff.
- Baseline: `develop` at `1bce35d87a07895bd385d92e4dc747024e874f9c`, worktree `/Users/juan/code/gh-glance`. A parallel session committed the companion during this session, and `origin/develop` is at `8d3158e`. On resume, check `HEAD`, the cited lines, and the live figures again.
- Next phase: `rpi-plan` for items 1 and 2 of the recommendation, which the owner decided on 2026-12-09. Items 3 to 6 of the recommendation can follow as separate plans. Suggested phases: (1) keep `totalCount` in the snapshot, add the comparison against held rows, and give hidden lists default-mode demand, with the efficiency harness extended for changing demand; (2) Security and hidden Actions background demand; (3) the two-counter ledger behavior; (4) the new-space limit and the idle `last-resort` collection (the old-pane measurement is done); (5) the lock path. Each phase keeps `npm run test:efficiency` for acquisition changes and PTY coverage for rendering changes.
