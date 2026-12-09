# Real-time freshness, request transport and runtime cost in gh-glance (second pass)

Date: 2026-12-09. Repository: `juan294/gh-glance`, branch `develop`, commit `1bce35d87a07895bd385d92e4dc747024e874f9c` (local, two documentation commits ahead of `origin/develop` at `8d3158e`; `index.mjs` is identical at both commits), version 0.21.0. Workflow: `rpi-research`. No project overlay exists at `.rpi/project/rpi-research.md`, so the stock workflow applied. No product code, configuration, dependency or remote state was changed.

Companion document: [2026-12-09 background freshness and resource cost](2026-12-09-background-freshness-and-resource-cost.md). A parallel session wrote it the same morning from the same request. The two documents agree where they overlap. This one adds measurements the companion does not have: request transport, the CPU profile of a pane, V8 heap behavior, the GraphQL meter, the `updatedAt` signal and live validator behavior. The section "Relation to the companion document" lists the differences. Options and a recommendation are in the [assessment](2026-12-09-real-time-freshness-speed-and-memory-assessment.md).

Labels: VERIFIED means seen in this session (command output, file read or primary page) and the evidence is named. INFERRED means derived from verified facts. UNCONFIRMED means no primary evidence was found. Host: macOS 27.2.1, Apple M5 Ultra, Node v24.23.0, gh 2.106.1. Times are UTC.

## Question

How does gh-glance acquire and refresh data today, what do GitHub's limits and change signals allow, and where do a pane's time and memory go? The owner wants Issues, Pull Requests and Security to refresh in the background without a tab selection or `r`, as close to real time as the account's limits allow, with the highest speed and the lowest memory use.

## Summary

- In the default mode a hidden list is never refreshed, and a selected Issues, PR or Security list is fetched once and then ages. For the 13 repositories with a live pane, 7 of 16 saved Issues and PR views differ from GitHub, 10 more lists were never loaded, and the median saved check is 265 hours old (VERIFIED, section 2).
- GitHub offers cheap change signals for every surface. All 10 REST lists probed returned an ETag and a `304` that did not move the primary counter. One GraphQL request read the count and the newest 50 `(number, updatedAt)` pairs of open Issues and open PRs for 13 repositories for 1 point, and the same shape stayed at 1 point up to 50 repositories. In 591 sampled items, every change to a field that gh-glance renders had moved `updatedAt` (VERIFIED, section 3).
- A request through a `gh` child takes about 0.50 s, 40 ms of CPU and 22 MiB of transient memory. The same conditional request on a kept-alive connection takes about 0.36 s (VERIFIED, section 4).
- A pane's main thread is idle 99% of the time. Of the remainder, 77% is the file-lock path of the coordination layer and 2.4% is rendering (VERIFIED, section 5).
- A new pane holds 56 MB after a forced garbage collection and 69 to 81 MB in its first minutes. Live panes hold 68 to 239 MB. The difference is V8 heap. Ink's text cache grew by 3 entries in 6 minutes (VERIFIED, section 6).
- In the oldest and largest live pane (120.8 hours, 239 MB), 128 MiB of the 172 MiB V8 heap was new space at its ceiling, and 27.7 MiB of heap stayed in use after the strongest collection. A plain `gc()` request freed the objects but kept the new space; a `last-resort` request released it. Ink's text cache held 2,514 entries (VERIFIED, section 6.1, added after the owner approved one inspector session).
- GitHub answered GraphQL meter queries from two counters with different reset times, and the shared ledger switches between them (VERIFIED, section 3.3).

## 1. What refreshes today

| Surface | Request and validator | Selected tab | Hidden tab, default `on-demand` | Hidden tab, `--background all` |
| --- | --- | --- | --- | --- |
| Actions | REST `actions/runs`, ETag (`index.mjs:1569-1585`, `index.mjs:1028-1035`) | 5 s while a run is in progress, 30 s after 2 unchanged checks, else the 5 s floor (`index.mjs:77`, `index.mjs:148`, `index.mjs:152-159`, `index.mjs:16127-16129`) | none (`index.mjs:16118-16119`) | 120 s (`index.mjs:162-167`, `index.mjs:16121-16124`) |
| Issues, PRs | GraphQL page of 50, no validator (`index.mjs:1091`, `index.mjs:1101-1125`, `index.mjs:1186-1188`) | One fetch on selection or `r`. No periodic poll: a non-Actions tab that is not `requested` has an infinite interval (`index.mjs:16118-16119`, `index.mjs:21459-21467`) | none | 120 s |
| Security | 3 REST sources with ETag (`index.mjs:134`) | Same as Issues | none | 300 s |

A terminal focus-in revalidates the selected tab when its last success is at least 15 s old, with a 15 s attempt throttle (`index.mjs:214-215`, `index.mjs:16179-16189`, `index.mjs:20185-20199`, `index.mjs:22701-22704`). The default mode is `on-demand` (`index.mjs:234`). The flag is `--background off|on-demand|all` (`index.mjs:12375-12376`, `index.mjs:12557`). The tab bar shows the number of loaded rows (`index.mjs:23131-23144`). A settled view shows a `Cached` age driven by a 1 s display clock (`index.mjs:23188-23194`).

Admission and pricing. A GraphQL page is declared at 2 points and an observer query at 1 (`index.mjs:1087-1088`). Settlement uses the cost GitHub reports (`index.mjs:2395-2397`). A REST `304` settles at 0 (`index.mjs:2345`), and unused reserved cost is returned to the pacing lane (`index.mjs:5915-5923`). The governor keeps a 20% reserve (`index.mjs:2798-2799`), ranks manual 0, tab-switch 1, active 2 and background 3 (`index.mjs:2850-2856`), allows 3 HTTP permits with 250 ms between starts (`index.mjs:3399-3401`), and divides its pacing rate by the measured use of other clients, capped at 4 (`index.mjs:2848`, `index.mjs:3077-3078`). The shared store allows 32 live targets and 128 subscriptions (`index.mjs:14398-14399`).

Periodic work that does not depend on the mode: a core observer and a GraphQL observer about every 60 s, run by one claimed pane per account (`index.mjs:2804`, `index.mjs:7116-7122`, `index.mjs:11633-11644`, `index.mjs:11709-11715`); a read of the shared acquisition metadata every 1 s and a heartbeat every 10 s in each pane (`index.mjs:14393-14394`, `index.mjs:15403-15413`); a governor heartbeat every 20 s (`index.mjs:2809`, `index.mjs:22955-22965`); a GitHub status check every 10 minutes (`index.mjs:17491-17494`).

## 2. Live state on 2026-12-09

- Fleet (VERIFIED, `ps` and `footprint`, about 06:50): 14 panes of the Homebrew 0.21.0 install, started with no flags. 13 show a repository and 1 has no origin. The installed entry file equals the checkout except for the shebang (VERIFIED, `diff`).
- Saved views against GitHub (VERIFIED, `dashboard-cache.json` compared with a live count-and-newest query at 06:57). Of the 26 Issues and PR lists of the 13 repositories, 16 have a saved view and 10 were never loaded. 7 of the 16 saved views differ from GitHub in row count or newest `updatedAt` (examples: 0 rows saved against 6 open, 6 against 10, 5 against 3). Saved check ages: minimum 0.3 h, median 264.8 h, maximum 841.9 h. The 10 lists that were never loaded hold 44 of the 87 open items. A matching count and newest timestamp does not prove that a view is current.
- Lifetime counters of the shared store (VERIFIED, `gh-glance --doctor`): 2,080,632 HTTP attempts, 1,742 failed; REST answers 24,419 `200` against 2,027,491 `304` (98.8% `304`); 24,416 core units and 26,995 GraphQL points proven; 213,785 observer calls.
- Shared account (VERIFIED, a read-only sample of the quota ledger every 15 s from 07:08:59 to 07:14:44, then one read at about 07:20). Core `used` rose from 111 to 351 in 5 min 45 s. The ledger recorded `lastExternalFactor` between 26 and 41 for core with `knownLocalUsed` 0, so the pacing divisor was at its cap of 4. Other tools on the same account were active, including this research and the parallel session.
- Shared files (VERIFIED, `stat`): `acquisition.json` 68,793 bytes, `registry.json` 7,796 bytes, `dashboard-cache.json` 744,574 bytes, 56 snapshot files. The configuration directory also holds 7 files named `rate-governor-v1-<hash>.json` (70,386 bytes together, dated 2026-08-18 to 2026-10-17).

## 3. GitHub behavior verified live

### 3.1 REST validators

Ten endpoints of one repository were read with Node `fetch` and then repeated with `If-None-Match` (VERIFIED, 06:54): `actions/runs`, `issues?state=open&per_page=50`, `issues?state=all&sort=updated&per_page=1`, `pulls?state=open&per_page=50`, the repository, `events`, `notifications`, and the code scanning, Dependabot and secret scanning alert lists. All 10 returned an ETag and all 10 answered `304`. 12 conditional requests on one kept-alive connection left `x-ratelimit-used` at 1440. A burst of 20 returned 20 `304` answers and the counter did not rise. `events` and `notifications` returned `x-poll-interval: 60`. The `notifications` request succeeded with the `gh` OAuth token. Responses carried `cache-control: private, max-age=60, s-maxage=60` (`events`: 300). The full `actions/runs` answer for 60 runs was 738,141 bytes. The app receives a projection because `gh` applies `--jq` (`index.mjs:1573-1583`).

### 3.2 GraphQL cost

13 repositories with 66 open issues and 21 open PRs (VERIFIED, 06:57 to 06:58, cost from `rateLimit.cost`, time by Node `fetch`):

| Query | Points | Bytes | Time |
| --- | ---: | ---: | ---: |
| Count and newest `updatedAt` of open Issues and PRs, 13 repositories | 1 | 1,883 | 0.84 to 1.36 s |
| Same with 10 `(number, updatedAt)` pairs per list | 1 | 4,531 | 1.30 s |
| Same with 50 pairs per list | 1 | 5,575 | 1.40 s |
| Full PR rows, 13 repositories | 1 | 9,069 | 1.61 s |
| Full Issue rows with `labels(first:1)`, 50 per repository | 7 | 19,436 | 0.91 s |
| One repository, Issues page in the app's shape | 1 | 265 | 0.44 s |
| One repository, PR page in the app's shape | 1 | 2,188 | 0.36 s |
| Count and newest, 32 and 50 repository aliases | 1 | 4,443 and 6,915 | 1.09 and 1.18 s |
| Count and newest, 75 and 100 repository aliases | 2 | 10,301 and 13,736 | 1.41 and 1.74 s |
| `vulnerabilityAlerts { totalCount }`, 13 repositories | 1 | 713 | 1.74 s |
| Count and newest plus Dependabot count plus `pushedAt`, 13 repositories | 1 | 2,837 | 1.83 s |

The nested `labels` connection is what prices the Issue rows. Lists without a nested connection stayed at 1 point for any list length. The companion document shows that the full rows also cost 1 point when the Issue limit follows each repository's open count.

### 3.3 The GraphQL meter

- The observer query `query { rateLimit { cost limit used remaining resetAt } }` (`index.mjs:1130`) reported `cost: 1`, but `used` did not rise across 12 consecutive calls. A query with one data field raised `used` by 1 each time (VERIFIED, `graphql-meter-probe`, 06:58).
- Consecutive answers came from two counters. One had `resetAt` 07:15:08 and `used` 726 to 730. The other had `resetAt` 07:10:12 and `used` 321 to 323. Body and headers agreed inside each answer (VERIFIED, same probe). The cause is UNCONFIRMED.
- The shared ledger follows whichever counter the observer saw last (VERIFIED, ledger sample 07:08 to 07:14): the stored GraphQL budget moved between `reset 07:15:08, used 856 to 950` and `reset 07:10:12, used 365`, then `reset 08:10:14, used 1 to 11`, so `remaining` moved by about 900 between samples. In code, only a claimed observer may change the window, and a move to an earlier reset is accepted when the observation is newer (`index.mjs:6219-6228`). Each change of window resets the lane time, the external factor, the factor baseline and the known local use (`index.mjs:6246-6267`). Recovery and visibility: no hold or message results, because both counters were far above the reserve. The behavior near exhaustion was not observed.

### 3.4 Does `updatedAt` move when a row changes?

591 issues and PRs from 8 repositories, open and closed, were read with their last timeline items (VERIFIED, `updatedat-probe`, 8 points). 79 had timeline activity more than 5 s after `updatedAt`. In all 79 the newest item was a `ReferencedEvent`, a `CrossReferencedEvent` or a `DeployedEvent`. None of these changes a field in the app's rows (`index.mjs:1101-1125`). Label, comment, close, merge and review activity always matched `updatedAt`. A check run that completes does not move a PR's `updatedAt` (12 cases), and checks are not a row field. Not tested: a label that is renamed at repository level, a `reviewDecision` that changes because a branch rule changes, and an author who changes login.

### 3.5 Event Streams

The installed `gh` has `gh event listen` and `gh event subscription` (VERIFIED, `--help`). `gh api -i /event-subscriptions` returned `HTTP/2.0 200` with `{"subscriptions":[]}`, charged to `core` (VERIFIED). The account can therefore list subscriptions. No subscription was created, because that changes remote state. Documented scope: preview, GitHub.com, pull requests only, one subscription per pull request, expiry after 24 hours, up to 100 active subscriptions per token, no replay; events for a submitted review, new commits, a merge conflict, merge or close, and a check suite change. Sources: https://github.blog/changelog/2026-11-17-github-event-streams-is-now-in-preview , https://github.blog/changelog/2026-11-18-wait-for-pull-request-events-with-github-cli , https://cli.github.com/manual/gh_event_listen (retrieved 2026-12-09).

### 3.6 Documented rules (retrieved 2026-12-09)

| Rule | Source |
| --- | --- |
| 5,000 REST requests and 5,000 GraphQL points per hour for a user, in separate buckets | https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api , https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api |
| Secondary limits: 100 concurrent requests, 900 REST points per minute, 2,000 GraphQL points per minute, 90 s of CPU per 60 s. The page does not say whether a `304` counts (UNCONFIRMED) | same REST page |
| A `304` to an authorized conditional request does not count against the primary limit. "Make requests serially instead of concurrently." Obey `x-poll-interval` | https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api |
| GraphQL cost is the number of connection requests divided by 100, rounded, minimum 1. A timed-out query is charged extra | GraphQL page above; https://github.blog/changelog/2025-07-21-including-timeouts-in-primary-rate-limits |
| The Events API "is not built to serve real-time use cases" (30 s to 6 h) | https://docs.github.com/en/rest/activity/events |
| The Notifications API is documented for classic tokens and asks clients to obey `X-Poll-Interval` | https://docs.github.com/en/rest/activity/notifications |
| `gh api --cache` is a time-based file cache and does not revalidate | https://cli.github.com/manual/gh_api |

## 4. Request transport

One conditional `304`, median of 12 (VERIFIED, `transport-probe`, 06:55 to 06:56):

| Transport | `actions/runs` | repository |
| --- | ---: | ---: |
| `gh api -i`, one child and one TLS connection per request (the app's path, `index.mjs:862-869`) | 519 ms | 561 ms |
| `node:https`, new TLS connection per request | 495 ms | 523 ms |
| `node:https`, kept-alive connection | 356 ms | 370 ms |
| `fetch`, warm | 368 ms | 394 ms |
| 6 requests in parallel on 6 warm sockets, wall time | 442 ms | 377 ms |

One `gh api` child used 30 to 50 ms of CPU (median 40 ms) and 22 MiB of peak footprint in 0.48 to 0.52 s (VERIFIED, `/usr/bin/time -l`, 6 runs). `gh --version` takes 24 ms. `curl` reported TCP connect at 142 ms, TLS complete at 327 ms and first byte at 469 ms; api.github.com negotiated HTTP/2 (VERIFIED). Reading (INFERRED): of about 520 ms, the `gh` process is 25 to 40 ms, the TLS handshake about 150 ms, and about 350 ms is the round trip and GitHub's own time. Node's built-in `fetch` closes an idle connection after 4 s and does not use HTTP/2 by default on Node 22 or 24; `node:https` keeps connections alive by default since Node 19 (VERIFIED by the delegated runtime investigation: https://github.com/nodejs/undici/blob/v7.30.2/docs/docs/api/Client.md , https://github.com/nodejs/node/blob/v24.x/doc/api/http.md ). Native HTTPS exists today only for failed-job logs, the App token, the status page and Jev (`docs/decisions/0003-file-backed-api-coordination.md:458-473`, `docs/decisions/0005-local-collector-and-provider-boundary.md:88-91`).

## 5. Where a pane's time goes

A test pane ran the checkout against the live shared state with the real `gh`, with the Node inspector attached. Its CPU was 4.5 to 8.4 ms per second between minutes 1 and 7 (VERIFIED), which matches the live panes' 5-day average of 0.64 to 0.85% of a core (VERIFIED, `ps`). A 60 s CPU profile at minute 6 gave (VERIFIED, `S.cpuprofile`; the profiler raises CPU while it runs):

| Category | Time in 60 s | Share of non-idle |
| --- | ---: | ---: |
| Idle | 59.4 s | |
| Work under a file lock, except the two rows below | 212 ms | 35.3% |
| Waiting for a file lock (the thread sleeps) | 205 ms | 34.1% |
| Native program time | 61 ms | 10.1% |
| Re-inspection of old ledger files | 47 ms | 7.8% |
| Read of the acquisition metadata | 37 ms | 6.1% |
| Rendering (Ink, React, Yoga) | 14 ms | 2.4% |
| Garbage collector | 10 ms | 1.7% |

A profile of the first two minutes of another test pane showed the same order: 915 ms lock wait, 817 ms other work under a lock and 164 ms old-ledger inspection in 2,028 ms of non-idle time (VERIFIED, `L.cpuprofile`).

How the lock path works at this commit:

- Every governor read or write takes two file locks in sequence: the machine-wide registry lock, then the account ledger lock (`index.mjs:5822-5842`, `index.mjs:3579-3582`). A read-only inspection takes both (`index.mjs:7018-7026`). Graphify lists 8 callers of `withGovernorLock`; the frequent ones are the data wake, the control wake, the budget refresh and the 20 s heartbeat (`index.mjs:22787`, `index.mjs:22881`, `index.mjs:7141`, `index.mjs:22955-22965`).
- Under the registry lock each call reads and parses `registry.json` and serializes it to detect a change (`index.mjs:3588-3603`). It then lists the configuration directory and, for every `rate-governor-v1-*.json` file, reads it, parses it and tries each of 7 schema versions (`index.mjs:5831`, `index.mjs:3669-3683`, `index.mjs:4427`). This machine has 7 such files.
- Acquiring a lock lists the lock directory for recovery markers before and after the claim (`index.mjs:5648-5657`, `index.mjs:5770`, `index.mjs:5778`), creates the file with `open("wx")`, writes, sets the mode and reads it back (`index.mjs:5591-5610`). Release reads, renames and unlinks (`index.mjs:5622-5646`). The acquisition store uses the same lock function for its own file (`index.mjs:15172`).
- When the lock is held, the caller sleeps 5 ms in `Atomics.wait` on the main thread and tries again for up to 250 ms (`index.mjs:4452`, `index.mjs:5763-5767`).
- Failure and recovery, as coded: after 250 ms the call returns `busy` (`index.mjs:5771`). `busy` and `stale` show "Coordinating with your other panes" with "Retry automatically" (`index.mjs:16627`, `index.mjs:16647-16648`), and the budget refresh retries inside its deadline (`index.mjs:7098`). A lock whose owner process is dead, or whose record is unreadable for 10 s, is quarantined and taken (`index.mjs:4460`, `index.mjs:5576-5582`, `index.mjs:5804-5817`). Other storage failures show "Local coordination unavailable" and point to `--doctor` (`index.mjs:16702`).

Input-loop delay in a third test pane over 6 minutes, sampled every 2 ms (VERIFIED, `perf_hooks.monitorEventLoopDelay`): mean 2.3 ms, 99th percentile 2.55 ms, 99.9th percentile 5.97 ms, maximum 148 ms. Lock waits therefore rarely delay input by more than one 5 ms sleep.

`gh` children add CPU outside the pane: at the 1,720 requests per hour recorded for 15 panes on v0.20.0 ([2026-11-28 assessment](2026-11-28-intermediate-background-refresh-assessment.md), alternative E) and 40 ms each, that is about 19 ms of CPU per second for the fleet (INFERRED).

## 6. Memory

- Live panes (VERIFIED, `footprint`, about 06:50): 89 to 239 MB of physical footprint per pane with a repository, 68 MB for the pane without an origin, about 2,228 MB in total. Their ages were 1 to 5 days.
- Region types (VERIFIED, `vmmap` on 4 panes, read-only): the V8 heap held 166 MB of dirty memory in the 235 MB pane, 52 MB in a 117 MB pane, 50 MB in a 97 MB pane and 34 MB in the pane without an origin. `malloc` held 22 to 35 MB and kernel page tables 19 to 27 MB (6.5 MB in the idle pane). Small and large panes differ in V8 heap.
- A new pane on the live state (VERIFIED, inspector samples): 89 MB at 20 s, then 69 to 81 MB for 7 minutes. After a forced full collection: 56 MB, with 22.8 MiB of heap in use and 22.6 MiB external. Every forced collection in this section and in the table below is the inspector's `HeapProfiler.collectGarbage`, which is V8's low-memory collection (section 6.1 compares it with the requests an app can make). An earlier pane went 71 MB, 99 MB and back to 71 MB after a collection, while its new space grew from 4 to 32 MiB with no growth in live data.
- The 26-hour v0.20.0 sampler (historical, `~/.local/state/gh-glance-sampler/2026-11-25-v0.20.0-overnight/`) recorded panes that levelled off at 225 to 255 MiB and some that fell back to about 110 MiB without a restart.
- Node 24 raised V8's default new-space ceiling. On this 96 GiB host the young generation can reach 192 MiB on Node 24 against 48 MiB on Node 22 (VERIFIED by the delegated runtime investigation: `heap_size_limit` minus `--max-old-space-size`; source https://github.com/nodejs/node/blob/v24.x/deps/v8/src/flags/flag-definitions.h ). The default depends on the memory limit, so other hosts differ.
- Flags, four offline panes for 12 minutes on one private state directory with the fixture `gh` (VERIFIED, one run each):

| Launch flags | Footprint, minutes 3 to 12 | CPU | After a forced collection |
| --- | ---: | ---: | ---: |
| none | 62 MB (maximum 64) | 2.3 ms/s | 46 MB |
| `--max-semi-space-size=1` | 55 MB (56) | 2.1 ms/s | 44 MB |
| `--optimize-for-size` | 50 MB (53) | 2.6 ms/s | 48 MB |
| `--max-semi-space-size=1 --max-old-space-size=64` | 56 MB (59) | 2.5 ms/s | 47 MB |

- How flags can be set (VERIFIED by the delegated investigation unless noted): `v8.setFlagsFromString("--max-semi-space-size=1")` at run time had no effect. `NODE_OPTIONS` accepts `--max-semi-space-size`, `--max-old-space-size` and `--expose-gc`, and rejects `--optimize-for-size`. A shebang `#!/usr/bin/env -S node <flags>` works on macOS and on coreutils 8.30 or later; BusyBox is UNCONFIRMED. `--jitless` and `--lite-mode` remove WebAssembly, and Ink's Yoga layout then fails to load. A full collection can be requested at run time with `v8.setFlagsFromString("--expose-gc")` and `vm.runInNewContext("gc")` (VERIFIED in this session on Node 24.23.0; Node 22 not tested). A plain call frees objects but does not release a grown new space; section 6.1 has the measurement.
- Heap snapshot of a 2-minute pane (VERIFIED, 45.6 MiB of self size): 16.5 MiB native (16.4 MiB of array buffer data), 11.5 MiB strings, 9.7 MiB code. The source of `index.mjs` is one 2.2 MiB string: the file is 1,175,046 bytes and holds 55 code points above U+00FF, so V8 stores it with two bytes per character (VERIFIED count; the cause of the two-byte form is INFERRED).
- Ink's text-measure cache has no size limit in 7.1.1 (`node_modules/ink/build/measure-text.js:2`; https://github.com/vadimdemedes/ink/issues/986 ). In a pane that showed the Actions tab it held 119 entries at 20 s and 122 after 6 minutes (VERIFIED, inspector `queryObjects`). The wrap cache, other tabs and a view with a `Cached` clock were not measured.
- Start time (VERIFIED, 9 runs each): `node index.mjs --version` has a median of 43.6 ms, and 38.5 ms with `NODE_COMPILE_CACHE`. The delegated investigation measured no gain from the compile cache for an import of Ink and React (108 ms against 110 ms). A V8 start-up snapshot cannot load an ESM entry file (https://github.com/nodejs/node/blob/v24.x/doc/api/cli.md ).

### 6.1 Inspector session on one live pane (added later on 2026-12-09)

The owner approved one inspector session on one running pane. All figures in this subsection are VERIFIED from that session, at about 08:04 UTC, unless a label says otherwise.

Target and method: the oldest and largest pane, with 120.83 hours of uptime, 239 MB of footprint, a 90 by 51 terminal, Node v24.23.0, no launch flags, the installed 0.21.0 copy. `SIGUSR1` opened the inspector on `127.0.0.1:9229`. A script read `v8.getHeapSpaceStatistics()` and `process.memoryUsage()`, requested a plain collection, then the inspector's low-memory collection, then waited 30 s. It closed the inspector with `inspector.close()` after 38 s, and the port was checked closed. `vmmap -summary` ran before the session and at the end of the 30 s wait. The script ran twice on a disposable offline pane first.

| Stage | Footprint | Heap total | Heap in use | New space, used of size | Old space in use |
| --- | ---: | ---: | ---: | ---: | ---: |
| Before | 239 MB | 172.4 MiB | 68.6 MiB | 28.2 of 128 MiB | 24.0 MiB |
| After a plain `gc()` request (5.9 ms) | 235 MB | 166.9 MiB | 29.2 MiB | 0 of 128 MiB | 17.2 MiB |
| After the low-memory collection (20 ms for the inspector call) | 84 MB | 31.2 MiB | 27.7 MiB | 0 of 1 MiB | 16.9 MiB |
| 30 s later, nothing else done | 88 MB (94 and 95 MB in between) | 33.4 MiB | 30.0 MiB | 0 of 1 MiB | 18.7 MiB |

- Composition of the footprint (`vmmap`, dirty memory): the V8 heap region held 172.2 MiB before and 39.1 MiB after, `malloc` 38.2 and 28.4 MiB, kernel page tables 26.8 and 18.6 MiB. External memory was 22.6 MiB at every stage.
- New space was 128 MiB, which is two 64 MiB semi-spaces. That is the Node 24 ceiling on this host. It was 54% of the footprint.
- Retained data is small. After the strongest collection 27.7 MiB of heap was in use, against 19.0 to 19.9 MiB in an offline pane a few minutes old with the same binary. The offline pane shows 4 fixture rows, so the two are not the same workload. No heap snapshot was taken on the live pane: the retained heap was under the 32 MiB threshold set for it, and a snapshot raised a test pane from 56 MB to 87 MB.
- Ink's text-measure cache held 2,514 entries with 39,848 characters of keys after 120.83 hours. A new offline pane held 63 entries, and the new live pane in section 6 held 119 to 122. Which tabs this pane showed in 5 days is not known.
- CPU over the pane's life: 2,714 s user and 971 s system in 120.83 hours, which is 0.85% of one core (`process.cpuUsage()`).
- After the session the footprint was 87 MB when the inspector closed, 110 to 114 MB during the next 90 s, and 100 to 102 MB 3 to 5 minutes later. The redraw described below ran in that period.
- Side effect on the pane: Node wrote 5 lines to the pane's terminal ("Debugger listening", "For help", "Debugger attached", "Debugger ending", "For help"). Ink updates lines in place, so the frame was displaced until a full redraw. A one-column resize of the pane's terminal device (89 columns, then 90 again) forces that redraw. On the disposable pane a screen capture showed a clean frame after it. The live pane's size was restored to 51 by 90 (VERIFIED); its screen was not captured, so its redraw is INFERRED from the rehearsal.

Which collection request releases new space (VERIFIED on the disposable offline pane, Node v24.23.0). A loop that kept a sliding window of 400,000 live objects grew new space to 128 MiB. Then:

| Request | Duration | New space size after | Heap total after | RSS after |
| --- | ---: | ---: | ---: | ---: |
| `gc()` | 17.6 ms | 128 MiB | 156.5 MiB | 600 MiB |
| `gc({ type: "major", execution: "sync" })` | 3.2 ms | 128 MiB | 150.8 MiB | 600 MiB |
| 8 s wait, no request | | 128 MiB | 150.8 MiB | 600 MiB |
| `gc({ type: "major", execution: "sync", flavor: "last-resort" })` | 30 ms | 1 MiB | 22.8 MiB | 80 MiB |

The `gc` function came from `v8.setFlagsFromString("--expose-gc")` and `vm.runInNewContext("gc")`, and the flag was reset afterwards. Node 22 was not tested.

## 7. Relation to the companion document

| Topic | Companion | This document |
| --- | --- | --- |
| Event Streams access | Not tested | The account lists subscriptions (`200`). Creating one was not tried |
| Issues and PR read for 1 point | Full rows, with a per-repository Issue limit | Keys only (`number`, `updatedAt`, count): 1 point for any list length, up to 50 repositories |
| REST `304` for the Issues list | Documentation does not promise it | Observed for `issues` with `state=open` and with `state=all&sort=updated` |
| Saved check age | Median 755 h (Issues) and 644 h (PRs) over 32 cache entries, including old targets | Median 265 h over the 13 repositories with a live pane |
| Ink text caches | 37.70 MiB retained for 50,000 distinct strings in Ink 7.1.1, 1.93 MiB in Ink 8.0.0 | A live pane on the Actions tab added 3 strings in 6 minutes |
| Ink 8 | 6 PTY cases passed | Historical: on 2026-11-25 three other PTY cases failed on Ink 8 and passed on Ink 7 (mouse column resize, RT-04, CX-05/11; PR #185). Not re-run today |
| Memory unit | RSS of fresh imports (93.2 MiB for the app module) | Physical footprint of running panes (56 MB after a collection) |

## 8. The Archy architecture library

All 28 ePUB titles in the library folder were searched as text, and each quotation below was checked as an exact substring (VERIFIED by the delegated investigation; text inside images is not covered). The library has material on cache trade-offs, shared quotas and duplicated per-process state. It has none on prefetching, adaptive polling, request coalescing, lock files or fencing.

- Newman, *Building Microservices* 2e, ch. 13: with a shorter polling interval "our window of staleness is reduced to one-fifth of what it was, but we’ve made five times as many calls to the origin". The same chapter: "The ideal number of places to cache is zero."
- Bellemare, *Building Event-Driven Microservices*, ch. 4: "Specific queries can be executed more frequently to meet tighter SLAs (service-level agreements), while other more expensive queries can be executed less frequently to save resources."
- Keeling in *Software Architecture Metrics*, ch. 10: "Since the Foo Service’s rate limit is a shared budget for the whole software system, this affected multiple components simultaneously." The team tracked "% API quota remaining for each component".
- Wells, *Enabling Microservice Success*, ch. 12: "you might limit the requests per hour, but also look at burst protection, so the full hour’s worth of requests can’t come in 1 second".
- Burns, *Designing Distributed Systems*, ch. 5: "With 10 replicas, you will store every page 10 times". Ford et al., *Software Architecture: The Hard Parts*, ch. 8, on a shared service: "if the shared service becomes unavailable, services requiring the shared functionality are rendered nonoperational".
- Ford et al., *Building Evolutionary Architectures* 2e, ch. 2: "when run holistically, enabling caching makes data too stale to pass the security fitness function, and the holistic test fails".

## 9. How comparable tools refresh (retrieved 2026-12-09)

| Tool | Behavior | Source |
| --- | --- | --- |
| gh-dash 4.27.0 | Refetch every 30 minutes by default; GraphQL search; no validator | https://www.gh-dash.dev/configuration/defaults/ |
| GitHub Desktop | Pull requests every 30 minutes; commit status every 3 minutes and only while the app has focus; fetch interval from `x-poll-interval`; an internal push channel | https://github.com/desktop/desktop/blob/development/app/src/lib/stores/helpers/pull-request-updater.ts , https://github.com/desktop/desktop/blob/development/app/src/lib/stores/commit-status-store.ts , https://github.com/desktop/desktop/blob/development/app/src/lib/stores/helpers/background-fetcher.ts |
| VS Code GitHub Pull Requests | Query auto-refresh is off by default; notifications every 60 s, then `x-poll-interval` | https://github.com/microsoft/vscode-pull-request-github/blob/main/package.json , https://github.com/microsoft/vscode-pull-request-github/blob/main/src/notifications/notificationsManager.ts |
| `gh run watch`, `gh pr checks --watch` | 3 s and 10 s | https://github.com/cli/cli/blob/trunk/pkg/cmd/run/watch/watch.go , https://github.com/cli/cli/blob/trunk/pkg/cmd/pr/checks/checks.go |
| TanStack Query | No interval by default; polling pauses without focus; prefetch is tied to an expected need | https://github.com/TanStack/query/blob/main/docs/framework/react/guides/polling.md |

## 10. Unresolved questions

1. Whether the composition measured in one old pane (section 6.1: new space and garbage, with little retained data) holds for the other panes, and how fast new space grows again after a collection. Only one of the owner's running panes had an inspector attached.
2. Why GitHub answers the GraphQL meter from two counters, and how admission behaves when one is near the reserve.
3. The delay from a change on GitHub to a visible row for any background design. No change was made on GitHub in this session.
4. Whether a `304` counts against the secondary limits.
5. Whether a renamed label, a changed branch rule or a renamed author moves `updatedAt`.
6. Event Streams: subscription creation, event delay and behavior at the 24-hour expiry.
7. The size of Ink's wrap cache, and cache growth for each tab (section 6.1 has one total for one pane).
8. Flag and collection behavior on Node 22 in this app, including the `flavor: "last-resort"` option (local tests used Node 24.23.0).

## Handoff

- Objective and scope: descriptive research only. No implementation, configuration, dependency or remote write. GitHub reads: about 60 GraphQL points and about 40 core units, plus the requests of three short test panes. No Event Streams subscription was created.
- Baseline: `develop` at `1bce35d87a07895bd385d92e4dc747024e874f9c` in `/Users/juan/code/gh-glance`; `index.mjs` unchanged since `8d3158e`. Before reuse, check the cited lines again and repeat the live measurements, because pane count, list sizes and other clients change the results.
- Test processes: three panes ran the checkout on the live shared state as ordinary panes for 2, 8 and 7 minutes with the inspector on a loopback port, and four ran offline on a private state directory with the fixture `gh`. All were stopped by their driver. The owner's running panes were sampled with `ps`, `footprint` and `vmmap` only, until the owner approved one inspector session on one of them (section 6.1). That session changed no file and no setting; the pane kept running. One more disposable offline pane ran in a terminal window for the rehearsal and was closed.
- Delegated read-only investigations, all returned and inspected: scheduling and request costs; transport, governor and providers; runtime and memory code paths; GitHub documentation and changelog; the Archy library; Node, V8, Ink and comparable tools. Graphify supplied the caller list for the lock path. The code lines cited here were read again in the parent session.
- Raw evidence stays outside the repository in the session scratchpad `/private/tmp/claude-501/s/715530026042/scratchpad/` (`live/` probes and outputs, `mem/` profiles and series, `archy-library/` checked quotations). It is reproducible from the methods above and can be cleared by the system.
- Next phase: the owner's decisions in the assessment, then `rpi-plan` for the chosen direction.
