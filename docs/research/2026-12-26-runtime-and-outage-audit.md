# How long gh-glance waits for fresh data and what survives an outage

26 December 2026, Madrid · `juan294/gh-glance` · `develop` · `1a6970ccc54a8de6693227fc6993e0f9a7395e4e` · v0.23.0

**Where can a user see a 5× to 10× difference, and which operations still work when the network fails?**

At startup the dashboard can show a saved row immediately. A fresh row has to pass identity, quota and scheduling checks, reach GitHub, then return to the current pane. The dashboard can share one source request across matching readers. The terminal keeps its own display and local state. This project has no application database server or hosted site. The storage audit covers its local files, coordination and the boundary with GitHub. `CLAUDE.md:5-15`, `package.json:5-15`, `index.mjs:20103-20148`, `index.mjs:22375-22419`.

**The evidence supports large differences in specific operations. I found no verified 5× to 10× gain for the whole application under equivalent work.** The measurements separate time to see saved rows, time to get permission to start and time to receive a fresh response.

| What changed | Measured effect | What the comparison can establish |
| --- | --- | --- |
| First useful display after restart, P1 | 3.448 s cold to 0.330 s saved, 10.46× | Old data was readable much sooner. The changed row took 5.100 s on restart. |
| Assigned start time, P1 | 0.860 s to 5.345 s, 6.22× | Same cold data, different scheduling offsets at the extremes. No delay after eligibility of that size was demonstrated. |
| Fresh manual update, P2 | 575 ms with 500 ms added delay | With that round trip unchanged, eliminating all other work would give at most about 1.15×. |
| Ten readers, P3 and P4 | 59 Actions calls for one repository, 590 for ten in the collector simulation | Shared reads already prevent duplicate network work. Each pane still uses memory and checks local state. |
| One changed tab, S1 | 0.70 ms to 9.81 ms, 14.1× | Retained unrelated targets affect the cost of the same edit. The measured difference was about 9 ms. |
| One collector query, C1 | 5 to 50 snapshot reads between updates | Ten readers caused 10× the read count. Time per check for the group increased 4.45×. |

**Offline boundary.** A verified returning reader can navigate prior rows and use local views. A first login, a new page, live details, fresh interpretation and repository creation require their external services. After three failed attempts, a first login in the simulation had to wait 719 seconds after connectivity returned (R2). A separate throttled login stayed paused after the hold, manual retry and restart (R3). A failed browser opener closed the dashboard from CI details (R4). The CI consent view hid part of a long line (R5). A rejected collector repository looked disconnected (C4). An abnormal lock could stall the terminal (S2).

[Request path](#what-happens-between-a-key-and-a-row) · [Timings](#measurements-and-their-limits) · [Storage](#what-the-local-data-store-costs) · [Recovery](#which-failures-recover) · [Other operations](#work-outside-the-four-row-feeds) · [Collectors](#collectors-remote-readers-and-event-delivery) · [Verification](#verification-and-handoff)

## What happens between a key and a row

1. A standalone launch validates the options, starts UI imports alongside preflight, checks `gh --version` and resolves the repository. Explicit `--repo` or `GH_REPO` skips local Git discovery. Without them the remote and host matter. A missing executable or invalid checkout can stop startup before any saved rows appear. The check tests whether `gh` runs, without enforcing the advertised minimum version. `index.mjs:8097-8120`, `index.mjs:11890-11922`, `index.mjs:12990-13012`, `index.mjs:13022-13115`, `test/pty/startup.test.mjs:34-60`.
2. The pane tries to recover an access identity locally for up to one second. A matching display cache can paint immediately. Otherwise the bootstrap can recover that cache later. The active subscription can supply a richer saved snapshot before the new budget check completes. A first-time credential needs a successful `/user` response with valid rate-limit data. `index.mjs:3713`, `index.mjs:4150-4155`, `index.mjs:4240-4293`, `index.mjs:20103-20148`, `index.mjs:22707-22725`, `index.mjs:23662-23688`.
3. A key, focus event or timer requests work. Matching readers share a query. An elected producer needs an account reservation, a current ownership claim and permission to start HTTP work on that host. Each request records its potential charge before starting. The dashboard can still refuse a forced refresh. `index.mjs:16646-16687`, `index.mjs:22900-22943`, `index.mjs:16289-16386`, `index.mjs:22375-22419`, `index.mjs:789-810`, `index.mjs:841-886`.
4. The producer parses the response, accounts for its cost and publishes a generation. Changed rows update the tab and schedule a cache save. Unchanged rows can advance the success time without replacing the table. Followers check generation before reading rows. The tabs publish separately, so a slow Security check need not delay the first Actions row. `index.mjs:21663-21716`, `index.mjs:21732-21846`, `index.mjs:15760-15779`, `index.mjs:22075-22142`, `docs/decisions/0001-keep-the-gh-cli-data-layer.md:27-34`.

A normal tab’s age warning uses the greater of 30 seconds or six times the measured interval between admitted starts, with the refresh floor as fallback. A pending grant in a matching epoch can extend that deadline to its start plus the child timeout. A cached view can show age immediately. A configured five-second floor therefore says little about how long an unchanged row can stay on screen. `index.mjs:208`, `index.mjs:19052-19084`, `index.mjs:20476-20492`, `index.mjs:23840-23855`, `index.mjs:24160-24165`.

### Work per observation

These counts exclude login, quota observers, error diagnostics and retries. A request, a process launch and a charged point have different costs. `index.mjs:3028-3071`, `index.mjs:2484-2506`.

| Operation | Work performed | Slow or incomplete result |
| --- | --- | --- |
| Actions | One conditional REST request for up to 60 runs, independent of pane height. A missing name can trigger one separately admitted catalog read. The catalog has a 15-minute freshness test. | A usable 304 still goes through the child process and parses the held body. A 304 without a usable body drops its validator. The next admitted request can recover. A missing catalog can leave a name blank. `index.mjs:107-118`, `index.mjs:2353-2370`, `index.mjs:2388-2441`, `index.mjs:2541-2608`. |
| Issues or Pull requests | One GraphQL page of 50. Approaching the last 10 rows increases demand up to three pages. A walk starts on page one. Each additional cursor depends on the previous answer and needs its own grant. | A failed first page cannot certify new rows. An interrupted walk shorter than the previous result keeps the wider result and its time. Other incomplete walks can show a marked subset. Three successful walks for 1, 2 and 3 pages cost 6 page calls in total if all pages exist. `index.mjs:1101-1106`, `index.mjs:2724-2763`, `index.mjs:2821-2928`, `index.mjs:18620-18654`. |
| Security | The scheduler starts three source tasks together. Host permits still space the HTTP starts. A full newest page of 100 can trigger one extra Dependabot and two extra code-scanning requests. Admission covers up to six. | The tab waits for the source group. A transient failure can retain the prior set with a coverage warning. An unavailable source can leave notes beside other sources and back off for 1, 5, 30 and then 60 minutes. Empty, disabled and unknown have different meanings. `index.mjs:124-134`, `index.mjs:194`, `index.mjs:2954-3005`, `index.mjs:4461-4469`, `index.mjs:7675-7693`, `index.mjs:7709-7752`, `index.mjs:7811-7853`, `index.mjs:7889-7959`, `index.mjs:21746-21781`. |
| Shared list check | Standalone `all` asks for counts and the ten most recently updated number/time pairs per list for up to 32 repositories. A detected difference schedules a separate row read. | The check cannot certify the entire list. An edit outside the observed pairs with unchanged count and top ten is invisible to this comparison. Change detection and row display have separate deadlines. `index.mjs:1105-1116`, `index.mjs:1200-1215`, `index.mjs:1252-1259`, `index.mjs:1404-1448`, `index.mjs:22018-22069`. |

### Timing and quota

- At the default 5-second floor, two unchanged observations move a quiet active tab to 30 seconds, or 60 for Security. Running Actions stay at 5 seconds. An hour at those steady intervals has 720, 120 or 60 opportunities respectively. The 6× and 12× differences reflect different freshness policies. They exclude startup, time spent waiting for grants, failures and manual actions. `index.mjs:77`, `index.mjs:148-167`, `index.mjs:16596-16639`.
- With `all`, each scheduling pass considers at most one due inactive tab. Ordinary hidden checks use the greater of 12 floors and 120 seconds (300 for Security). A serving list check can move the routine hidden list read to 900 seconds. Normal checks are at least 30 seconds apart. A failed read has a 60-second retry. Successful and failed checks can serve a good entry for 150 seconds from observation. When admission defers the check, a previously good entry can still serve past that age. A changed hidden list still respects its own minimum interval. `index.mjs:1367-1415`, `index.mjs:1436-1440`, `index.mjs:16596-16618`, `index.mjs:16742-16794`, `index.mjs:22039-22068`, `test/list-keys.test.mjs:188-212`.
- `off` confines timed data work to the selected tab. `on-demand` continues active Actions, with explicit demand for secondary tabs. A standalone focus-in can recheck old data after 15 seconds, subject to a 15-second attempt gap. `r` keeps validators. `R` drops them and can clear capability backoff only on start. A press during work can coalesce into one follow-up. `index.mjs:214-215`, `index.mjs:7696-7707`, `index.mjs:16596-16618`, `index.mjs:16646-16692`, `index.mjs:22914-22938`, `test/pty/standalone-refresh-timing.test.mjs:280-291`.
- The account guard reserves about 20% per resource, accounts for work already issued and watches external use. A 5,000-unit fixture refused another unit at 1,000 remaining. A held REST budget can coexist with usable GraphQL. A host-wide throttle can affect both. A shared host allows at most three unexpired request permits and spaces starts by at least 250 ms. A queued waiter can revisit the registry every 50 ms. `index.mjs:3079-3096`, `index.mjs:3166-3169`, `index.mjs:3244-3284`, `index.mjs:3315-3355`, `index.mjs:3695-3701`, `index.mjs:4443-4479`, `test/efficiency.test.mjs:155-164`.
- A failure to read quota can block new work even after the data endpoint recovers. Budget evidence expires after 65 seconds for REST core and 125 seconds for GraphQL. A reset also requires a new check. The dashboard can show an automatic retry while a grant remains unavailable. A failed authentication on an established tab has its own 30-second delay. First login follows R2 and R3. `index.mjs:201`, `index.mjs:3085-3101`, `index.mjs:3252-3259`, `index.mjs:6946`, `index.mjs:7676-7681`, `index.mjs:17175-17186`, `index.mjs:21877-21888`, `test/unit.test.mjs:2880-2881`.
- A normal `gh` child has a 30-second timeout and a 16 MiB buffer limit. Once the acquisition starts, it has a separate 199-second abort deadline (3 × (35 + 30) + 2 × 2). Work can wait before that clock starts. Closure and accounting can continue afterwards. A timeout does not establish that GitHub received nothing. Unconfirmed charges can survive a restart and wait for reconciliation. `index.mjs:178-186`, `index.mjs:876-965`, `index.mjs:3698-3705`, `index.mjs:14775-14785`, `index.mjs:22408-22415`, `test/sustained-recovery.test.mjs:6-30`.

## Measurements and their limits

### P1. A saved row, a new row and an eligible request have different clocks

**Ordinary launches.** I ran six cold launches, each followed by a restart in the same private configuration. Only the Actions response had an added 500 ms delay. Before restart I changed the title and timestamp on the fixture server. The first matching text measured the old row. A separate marker identified the new response. Every first restart row was old.

| Time after launch, ms | Six observations in launch order | Median |
| --- | --- | ---: |
| Cold, first source row | 1,527 · 5,073 · 1,976 · 4,574 · 5,438 · 2,322 | 3,448 |
| Restart, saved row | 235 · 235 · 536 · 421 · 322 · 337 | 330 |
| Restart, changed source row | 5,620 · 4,613 · 4,810 · 3,747 · 5,390 · 5,412 | 5,100 |

A saved row appeared **10.46×** sooner using the unrounded medians. A user waiting for the change still waited seconds. These were default launches with different random scheduling offsets. The restarts do not establish that caching makes fresh data slower. The fixture recorded median Actions starts about 2.90 s and 4.57 s after the two launches, before the added delay. `index.mjs:20103-20148`, `index.mjs:22697-22736`, `test/pty/fixtures/gh-state.mjs:129-148`.

**Controlled check.** The governor computes a stable offset from the lease seed and the budget epoch, up to 5,000 ms. Other constraints can postpone the start further. I fixed the reset and selected two valid lease IDs near opposite ends. Each condition had four cold runs with `--background off`, alternating the order of the pair. Every launch made exactly one Actions runs request by the observed row. No such request preceded the scheduled time. `index.mjs:3096-3097`, `index.mjs:3158-3163`, `index.mjs:3371-3384`, `index.mjs:3602-3619`, `index.mjs:4784-4786`, `index.mjs:21948`, `index.mjs:22726-22735`.

| Added delay | Selected offset | Median earliest start from ledger | Median fixture start | Median first row (range) |
| ---: | ---: | ---: | ---: | ---: |
| 0 ms | 3 ms | 575 ms | 833 ms | 860 ms (830 to 890) |
| 0 ms | 4,999 ms | 5,279 ms | 5,328 ms | 5,345 ms (5,326 to 5,355) |
| 500 ms | 3 ms | 667 ms | 910 ms | 1,439 ms (1,347 to 1,478) |
| 500 ms | 4,999 ms | 5,317 ms | 5,384 ms | 5,917 ms (5,843 to 6,034) |

The two extremes differed by **6.22×** without added delay and **4.11×** with 500 ms. This isolates an existing source of variation. It does not show a safe saving of that size. The late request was still waiting for its assigned time. The experiment included no competing tenants. Changing the distribution would also affect when other readers can start.

For this check only, a Node preload substituted `randomUUID` at the dashboard lease allocation site and read the first matching reservation after the quota file rename. The epoch was `10000:1798273516000`. The two UUIDs had the prefix `00000000-0000-4000-8000-` and suffixes `0000000005f7` and `0000000003b4`. With another future reset, search sequential suffixes with the exported `governorPhaseOffset` and verify the actual epoch, lease and `notBefore`. The terminal measurements used monotonic elapsed time. Fixture and ledger offsets used the wall clock sampled immediately before launch. The controls differ from the ordinary launches in background mode and instrumentation.

### P2. How quickly a changed row appears after pressing r

I launched a fresh pane per delay with `--background off --refresh 300`. For each of nine presses I replaced the fixture entity with an updated timestamp and a distinct first character in its new title. I waited about 320 ms after each visible row. I timed from writing the key to seeing the changed title on the PTY, using a monotonic clock. Each case had exactly ten Actions runs calls including startup. `test/pty/fixtures/gh-state.mjs:129-148`, `test/pty/fixtures/gh-state.mjs:349-359`, `test/pty/fixtures/gh-state.mjs:493-542`.

| Added Actions delay | Median, ms | Observed range, ms | Upper limit on speedup if this delay stays |
| ---: | ---: | ---: | ---: |
| 0 ms | 80.4 | 68.5 to 84.9 | No useful limit from this experiment |
| 500 ms | 575.1 | 566.5 to 587.3 | 1.15× |
| 1,500 ms | 1,574.1 | 1,563.1 to 1,581.3 | 1.05× |

**Calculation.** A 5× gain requires removing 80% of elapsed time. A 10× gain requires removing 90%. The same fresh, synchronous response cannot finish before its injected delay. Even if all other time vanished, 575.1 / 500 is about 1.15. The no-delay result still includes starting the fixture and reading its answer. It is not a measurement of pure rendering time. A saved answer, an earlier request or a different freshness contract changes the comparison.

The December 15 trace on v0.22.0 showed a full second lost after eligibility. Commit `f238c12` changed that check. The current path takes the effective time again and checks the scheduled start under the lock. No nine-press series here reproduced the old extra second. `docs/research/2026-12-15-runtime-speed.md:5-19`, `index.mjs:22852-22856`, `index.mjs:6920-6927`, `test/pty/standalone-refresh-timing.test.mjs:233-254`.

### P3. How much work follows the number of readers

**Historical comparison.** The exact 8 s startup workload used 70 × 20 terminals, `--refresh 40`, the default background policy and 100 ms fixture delay. I ran the same capture on the baseline runtime, Node 24.19.0, using today's checkout. The comparison covers counts within the window. It does not check whether every pane received fresh rows.

| Panes / repositories | September 5 Actions calls | Current Actions calls | Current fixture starts | Current aggregate peak sampled RSS, KiB |
| --- | ---: | ---: | ---: | ---: |
| 1 / 1 | 1 | 1 | 5 | 175,280 |
| 2 / 1 | 2 | 1 | 6 | 324,784 |
| 7 / 1 | 7 | 2 | 11 | 1,141,216 |
| 10 / 1 | 10 | 1 | 13 | 1,630,944 |
| 10 / 10 | 10 | 9 | 22 | 1,632,336 |

The sum fell from 30 to 14 (53.33%) and passed the request-count comparison. The ten identical readers show a **10× historical reduction** in one case. Seven identical readers made two requests, and nine calls for ten distinct repositories cannot demonstrate complete service in eight seconds. Different generations, start phasing and a short window limit attribution. Aggregate peak sampled RSS sums processes and can count shared pages more than once. Sampled CPU for ten identical panes rose from 4.86 to 5.21 seconds. The sampler can miss short-lived processes and one run cannot establish a regression. The comparison did not show a proportional memory or CPU reduction. `docs/plans/2026-09-05-multi-instance-efficiency-phases/phase-1-baseline.json:1-118`, `test/fixtures/capture-request-baseline.mjs:10-57`, `test/fixtures/capture-request-baseline.mjs:61-106`, `scripts/measure-efficiency.mjs:1469-1540`.

**Sustained countercheck.** Each simulated hour ran subscriptions in one process with the production collector, an injected clock and a fixture provider. I counted 59 Actions runs requests each for 1, 2, 7 and 10 readers on one repository, 590 across ten distinct repositories, 241 in the eight-reader mixed case and 59 in the two-machine scenario. The producer counter detected zero overlapping starts. Each simulated request advances the clock and completes synchronously. That counter cannot prove concurrent safety or exclude sequential repeats. The independent barrier test started twelve Node worker processes. One became the producer, eleven followed and all read the same result. The separate seven-client bridge check delivered seven snapshots with zero direct GitHub requests by those clients. This exercises the fixture transport. The nonmixed demand uses a 60 s floor. Mixed readers use 5 s and change active tabs. The counts do not predict the default live rate. `test/fixtures/workloads/multi-instance-v1.json:16-76`, `scripts/measure-efficiency.mjs:386-390`, `scripts/measure-efficiency.mjs:446-506`, `test/pty/shared-acquisition.test.mjs:67-88`, `scripts/measure-efficiency.mjs:539-655`, `scripts/measure-efficiency.mjs:685-703`, `scripts/measure-efficiency.mjs:744-759`, `scripts/measure-efficiency.mjs:804-844`, `scripts/measure-efficiency.mjs:968-969`, `scripts/measure-efficiency.mjs:875-925`, `scripts/measure-efficiency.mjs:976-983`, `scripts/measure-efficiency.mjs:1565-1588`.

- Across all seven scenarios there were 2,017 simulated requests, including 489 observers and 1,528 data calls. The oracle counted 453 REST core and 425 GraphQL units. Observers accounted for 467 of those 878 units. A separate outstanding core charge stayed visible. The 1,299 data responses with status 304 still involved requests. I used the counter definitions because the Markdown formatter labels all data 304s as Actions. `scripts/measure-efficiency.mjs:1395-1411`, `scripts/measure-efficiency.mjs:1599-1607`, `scripts/measure-efficiency.mjs:2056-2072`.
- The reported median and p95 from a source change to a callback were 3.597 and 19.002 s. The callback accepts the first Actions row with a database ID greater than one after a change. It does not require the exact expected version or observe terminal paint. Follower callbacks were 100 ms at both percentiles. The largest eligible overdue interval was 61.1 s and still passed. The test allows the greater of 15 s and twice the policy interval, discounting the union of reported injected holds. A pass cannot promise a five-second screen update. `scripts/measure-efficiency.mjs:103-162`, `scripts/measure-efficiency.mjs:826-840`, `scripts/measure-efficiency.mjs:1625-1644`.
- In the separate hidden-list hour, 13 quiet repositories used 120 checks and 26 initial row reads. With 32 repositories, the counts were 120 and 64. Ten duplicates with six changes needed 120 checks and eight row reads. Forty isolated changes in the 13-pane busy scenario were detected at p95 27.287 s and maximum 28.848 s. The busy list fetched ten times during 120 injected updates. Detection precedes any wait for row admission. The first checks after a budget reset, observer restoration and reader loss took 1.459, 5.000 and 1.641 s respectively in three different scenarios. All ten scenarios passed with no below-reserve grants. `test/fixtures/workloads/hidden-list-keys-v1.json:1-15`, `scripts/measure-efficiency.mjs:1712-1726`, `scripts/measure-efficiency.mjs:1955-1970`, `scripts/measure-efficiency.mjs:1985-2021`.

### P4. A quiet terminal still reads shared metadata

I used private profiles and simultaneous real PTYs with `--background off --refresh 300`. Once all panes had rows, I waited another 1.3 s, then continuously drained their output for 24 s. A preload counted successful synchronous reads and renames for acquisition metadata, snapshots, identity registry, quota ledgers and display cache. It sampled per-process CPU and resident memory every 250 ms. Windows spanned 23.817 to 24.086 s per pane. Every process advanced across its window and exited normally.

| Panes / repositories | Startup Actions calls | Acquisition metadata reads / replacements | Bytes read from tracked files | Total pane CPU in window | Final RSS per pane |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 / 1 | 1 | 24 / 2 | 52,930 | 86 ms | 102 MiB |
| 6 / 1 | 1 | 144 / 13 | 579,990 | 443 ms | 99 to 102 MiB |
| 6 / 6 | 6 | 144 / 13 | 1,357,386 | 490 ms | 99 to 102 MiB |

No new fixture API calls, snapshot file reads or display-cache reads occurred during these windows. Every second the acquisition engine inspects membership and generation or runs its 10 s heartbeat. An independent lease heartbeat runs every 20 s. Across each group I measured one registry read, one quota read and one quota replacement per pane on average. A shorter 12 s sample caught 12 metadata reads per pane and missed the quota heartbeat entirely. This sample includes the measurement hook and excludes child CPU. It does not measure a leak, OS-private memory or a long-term average. A producer shared across six panes does not remove their renderers or file checks. `index.mjs:3090`, `index.mjs:14788-14789`, `index.mjs:15760-15788`, `index.mjs:15842-15851`, `index.mjs:20124-20125`, `index.mjs:23614-23624`.

## What the local data store costs

The npm package ships a terminal executable. Its production dependencies are Ink, React and the optional interpretation SDK. I found no application SQL schema, database driver, migration or hosted site in the tracked tree. The optional HTTP listener accepts webhook events for a user-run collector. GitHub owns the source records. `package.json:5-15`, `package.json:52-59`, `CLAUDE.md:5-15`, `index.mjs:9448-9461`, `index.mjs:9525-9529`.

A clean checkout contains none of the user's saved data. A second checkout can still see the same files because the paths follow the user configuration root. Explicit targets include host, repository and account. Inferred targets include working directory and remote. Two credentials for one GitHub account can share a quota budget while keeping their rows separate. `index.mjs:14090-14102`, `index.mjs:14436-14438`, `index.mjs:14491-14504`, `index.mjs:4152-4155`, `test/identity.test.mjs:40-54`.

| Stored state | What survives and what happens on failure |
| --- | --- |
| Display rows | Version 3 keeps the 32 most recently updated targets and at most 60 rows per tab. Trimming marks the tab incomplete. Unsupported versions and unreadable files yield no entry. A tab with an invalid row is skipped. A separately valid shared snapshot can still restore more rows. `index.mjs:14431-14437`, `index.mjs:14616-14719`, `test/cache.test.mjs:128-151`. |
| Shared acquisition | Version 2 reads legacy v1. The metadata references validated row files and paired validators. A mismatch fails validation. A file replaced during a read can trigger a metadata reload, with up to 24 attempts within a 1.5-second loop budget. Subscription admission caps live targets at 32 and subscriptions at 128. Standalone background enrollment defers at 96 occupied slots and retries in 30 seconds. These limits count different things. `index.mjs:14788-14797`, `index.mjs:15327-15348`, `index.mjs:15450-15498`, `index.mjs:15928-15940`, `index.mjs:22923-22930`, `test/acquisition.test.mjs:740-768`, `test/acquisition.test.mjs:988-1004`. |
| Identity and quota | The identity registry and per-account v9 ledgers carry charges, attempt limits and recovery state. Recognized older formats have migration paths, including v1. Active incompatible writers can require a coordinated restart. An unexpected backup can block migration. The diagnostic directs preservation of the ledger and conflicting backup. A display cache never grants permission to spend. `index.mjs:3689-3705`, `index.mjs:4684-4691`, `index.mjs:4722`, `index.mjs:5338-5364`, `index.mjs:5750-5816`, `test/pty/ci-details.test.mjs:72-76`. |
| Local preferences and history | Width changes merge with saved preferences. The recovery journal keeps at most 128 entries and 128 KiB. A pane can seed previous transitions as history. This does not reconstruct the full session or queue remote commands for later execution. `index.mjs:14152-14174`, `index.mjs:14271-14319`, `index.mjs:17146-17148`, `index.mjs:17573-17649`, `index.mjs:22697-22706`. |

**S1. A single tab update pays for the whole display cache.** At 08:51 CET I counted 32 targets, 2,054 saved rows and 755,141 bytes in this user's display cache. The acquisition metadata had 70 query records and 65 subscriptions in 97,676 bytes. These counts describe one sample. They include retained state and cannot establish the number of active users or panes. I read aggregate counts only for the report. I never used private rows as test input.

The writer combines nearby saves over 200 ms. Unchanged standalone results have a 60-second checkpoint test. A flush with a base still reads and normalizes the entire file, clones and merges it, serializes and renames a replacement, then normalizes the merged result again. The merge preserves unrelated changes from other panes. The synchronous work runs on the input and rendering thread. `index.mjs:14175-14215`, `index.mjs:14321-14365`, `index.mjs:14722-14767`, `index.mjs:20127-20144`, `index.mjs:21332-21356`, `index.mjs:21810-21846`.

| Targets | Rows per target | Bytes | Load p50 / p95 (ms) | Save p50 / p95 (ms) |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 40 | 10,584 | 0.07 / 0.18 | 0.43 / 0.97 |
| 1 | 170 | 41,073 | 0.15 / 0.17 | 0.70 / 1.00 |
| 8 | 170 | 328,402 | 0.86 / 1.12 | 3.41 / 5.67 |
| 32 | 170 | 1,313,552 | 3.41 / 4.34 | 9.81 / 12.96 |
| 32 | 240 | 1,721,232 | 4.36 / 5.78 | 12.53 / 13.49 |
| 1 | 240 | 53,813 | 0.14 / 0.27 | 0.83 / 1.10 |

For the 170-row case, the same change to the timestamp of one Actions tab took **14.1×** as long with 32 retained targets as with one (9.811 / 0.697). The extra median work was 9.1 ms. The two profiles store different amounts of data. This ratio describes sensitivity to history size. It does not show that the full cost is removable while preserving every saved target and concurrent update.

I used the production load and save functions on private temporary files. Each size had five warm-ups then 25 timed calls per operation. Synthetic rows per tab in Actions, Issues, PRs and Security order were 20/10/10/0, 60/50/50/10 or 60/60/60/60. I passed the last persisted object as `base`, set `normalized: true`, changed only one tab's timestamps and its target time, then checked row totals and the final timestamp. No contention, UI scheduling or disk durability guarantee is included.

**S2. A damaged advisory lock can block the terminal.** A current display-cache lock returned busy after 252 ms. A stale regular file was reclaimed in 1 ms. With a directory at the lock path aged 60 seconds, an isolated save process had to be stopped by the 1.5-second test deadline. The error branch for a failed stat or unlink continues before checking the nominal 250 ms wait limit. I reproduced this with the display cache. Width preferences, list keys, collector ownership and the recovery journal use the same helper. I verified those other callers in source only. The separate quota and acquisition locks have owner checks. I found no evidence that the damaged directory state occurs routinely. `index.mjs:1327-1347`, `index.mjs:8327-8349`, `index.mjs:14109-14145`, `index.mjs:14288`, `index.mjs:17606-17619`, `index.mjs:14727`, `index.mjs:6055-6126`, `index.mjs:15591-15598`.


**What a failed save looks like.** Width persistence reports a warning. A display-cache save has no equivalent result handler here. The writer keeps a failed generation dirty for a later flush or disposal. An on-screen success therefore does not prove that the same rows will be available after restart. A busy acquisition store can retry. An unwritable store points to permissions and corrupt metadata points to Doctor. Those are different paths from the malformed display lock in S2. `index.mjs:14360-14402`, `index.mjs:20076-20091`, `index.mjs:20127-20144`, `index.mjs:18264-18272`, `index.mjs:21455-21472`, `index.mjs:22923-22930`.

## Which failures recover

### R1. Saved rows remain useful through a network outage

I ran the real terminal with `--background off` and made every fixture `gh api` invocation fail with a DNS lookup error. The fixture still supplied the local token. The result depended on what the pane knew before the failure. `test/pty/fixtures/gh:148-172`, `index.mjs:22651-22695`, `index.mjs:22707-22725`, `index.mjs:17193-17196`.

| Starting state | Visible result and recovery |
| --- | --- |
| New profile | The first `/user` call failed. The pane reported “GitHub login unavailable” and a failed budget check. I saw no data. Pressing `r` after 3.2 s produced no additional API call in the next 1.2 s. The message alone cannot distinguish this case from invalid credentials. |
| Same profile after a healthy run | The old Actions row appeared at 204 ms. The pane showed failure, `R` produced another failed Actions attempt, and `j` still selected the row. A separate clock test recovered the local identity after 24 hours with no second bootstrap. Local identity reuse cannot prove GitHub still grants access. |
| Different token, same directory | The new `/user` failed. The old row never appeared during 2.5 s of observation. The access partition and the check against late responses matter here. `test/pty/identity-switch.test.mjs:91-112`, `test/pty/cache.test.mjs:135-180`. |

**A stalled child and a failed login have different clocks.** With a new profile, successful identity, `--refresh 5` and a one-time 37 s Actions delay, Help opened and closed during the wait. I sent no refresh. The fixture logged Actions starts at +2.071 s and +35.616 s from its initialization, no normal completion of the first call, and completion of the second at +35.617 s. A row appeared 35.631 s after launch. This is one recovery trace with a 30 s child timeout, not a bound for other failures. `index.mjs:178-186`, `index.mjs:876-909`, `test/pty/fixtures/gh-state.mjs:493-542`.

### R2. Restoration of connectivity can precede permission to try again by minutes

The coordinator caps bootstrap attempts at three per credential and resource and twelve per host in 15 minutes. The control loop can wake again in a second without starting a request. I ran two private clock tests. A throwing provider left its attempts marked `uncertain`. On the normal CLI path the failed `gh` fixture returned empty stdout. The parser supplied a result with no status, the registry marked the attempts `finished` and the coordinator still rejected the identity. Both histories counted toward the cap. The first three calls failed at seconds 0, 60 and 180. I restored the provider at 181. Checks at 181, 300 and 899 made no call. At 900 the fourth call succeeded. The measured clock difference from link restoration was **719 seconds**. This depends on time already spent in the window and attempt history. `index.mjs:984-1002`, `index.mjs:3690-3694`, `index.mjs:3726-3728`, `index.mjs:4056-4077`, `index.mjs:4135-4155`, `index.mjs:4259-4293`, `index.mjs:16932-16933`, `index.mjs:23548-23591`, `test/identity.test.mjs:161-179`.

### R3. A first login can remain paused after GitHub's hold ends

**Reproduced with a synthetic throttle.** I returned five 429 responses with `Retry-After: 60` to `/user` at seconds 0, 960, 1920, 2880 and 3840. These intervals kept the bootstrap attempt window out of the way. I then changed the stub to success. At second 4800, the resume function returned `resumed: false`. Refresh returned `throttle-paused` with the old deadline at second 3900. Reopening the coordinator at 8400 produced the same result. There was no sixth call.

I also seeded this history starting 80 minutes before the live test clock, then launched the CLI against a healthy fixture. The Events guidance said “Press r to retry after checking the hold”. Neither `r` nor `R` on Actions produced an API call. In Events those keys only check the public status monitor. The pause lives on the host. The resume helper looks up the host through the current identity. The failed login never supplied one. The primary reset recovery path also expects a scope. A pane that already has an identity can resume the shared transport under the right conditions. The verified-identity tests cover that counterexample. I found no recovery through the displayed keys or restart in the single unverified profile. Occurrence in real accounts is unknown. `index.mjs:4062`, `index.mjs:4144-4151`, `index.mjs:4505-4509`, `index.mjs:4565-4573`, `index.mjs:4583-4593`, `index.mjs:4668-4682`, `index.mjs:17193`, `index.mjs:21115-21138`, `index.mjs:21279-21283`, `test/review-1031-throttle.test.mjs:171-184`, `test/review-1031-throttle.test.mjs:227-238`.

The following minimal reproduction uses the exported coordinator, an empty temporary configuration and a fake provider. Run from the repository root with `node --input-type=module` on standard input.

```js
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdentityCoordinator, retryPausedTransport } from './index.mjs'

const dir = mkdtempSync(join(tmpdir(), 'glance-bootstrap-'))
let at = Date.now()
let calls = 0
const now = () => at
const boot = () => createIdentityCoordinator({
  host: 'github.com', pathOptions: { env: { XDG_CONFIG_HOME: dir } },
  env: { GH_TOKEN: 'synthetic-only' }, now,
  requestIdentity: async () => ++calls <= 5
    ? { status: 429, retryAfter: '60' }
    : { status: 200, body: { id: 1, login: 'fixture' },
        rateLimit: { resource: 'core', limit: 5000, used: 1, remaining: 4999, resetMs: at + 3600000 } }
})
let c = boot()
try {
  for (let i = 0; i < 5; i++) {
    await c.refresh()
    at += 960000
  }
  for (const restart of [false, true]) {
    if (restart) {
      c.close()
      at += 3600000
      c = boot()
    }
    console.log(retryPausedTransport(c, { now }).value, (await c.refresh()).reason, calls)
  }
} finally {
  c.close()
  rmSync(dir, { recursive: true })
}
```

### R4. A failed browser launch has two outcomes

With the fake opener set to fail, I used `--background off --refresh 300`, selected the same run with `j j` and pressed Enter. A normal row displayed failure and the pane stayed open until `q` exited with status 0. In a second launch I pressed `d`, waited for “2/2 jobs loaded” and pressed Enter. The rejected job launch reached the unhandled rejection handler and the dashboard process exited with status 1. The ordinary row, Attention and Actions setup paths handle errors. The details path discards the promise. A relaunch can recover dashboard rows. The test stops at the operating system handoff. A browser that accepts a URL and later loses the network is a different case. `test/pty/fixtures/open:8-11`, `test/pty/ci-details.test.mjs:32-35`, `index.mjs:8035-8058`, `index.mjs:20993-21025`, `index.mjs:21189-21193`, `index.mjs:21221-21224`, `index.mjs:24301-24315`, `index.mjs:24345`.

### R5. The CI consent preview can omit text present in the request

The manual describes an exact preview. A prepared CI span can contain 512 bytes. The view wraps each line through `safe`, which limits its length to 300 code points before wrapping. In a synthetic error made of `Error: `, 70 repetitions of `word ` and a trailing `ENDPROBE`, the marker survived in a generated request state. The builder’s preview string exactly matched its formatted state, as the unit test expects. I used an in-memory Node export of `ciSemanticPanel` and checked every scroll offset at 50, 80, 150 and 500 columns, 24 rows. The marker was absent from the rendered lines at all four widths. With 20 repetitions it appeared at all four widths. Scrolling cannot reveal text removed before wrapping. The confirmation path passes the stored request to the session, which copies the state into a batch. I sent nothing to the service and did not verify the remote payload. `docs/user-manual.md:1258`, `index.mjs:324-337`, `index.mjs:17419-17424`, `index.mjs:19403-19405`, `index.mjs:19460-19463`, `index.mjs:19495-19506`, `index.mjs:19567-19579`, `index.mjs:19593-19596`, `index.mjs:19863-19866`, `index.mjs:20282-20306`, `test/ci-observations.test.mjs:72-76`.

## Work outside the four row feeds

The table describes code paths. R4 and R5 above are separate failure reproductions. Metadata, logs, status and interpretation have separate limits. Passing a row-refresh test says little about these paths.

| Operation | Local work, external dependency and failure behavior |
| --- | --- |
| Navigation, Help, widths, Focus | Selecting and scrolling existing rows, reading Help and editing widths work locally. Scrolling near the end can request more rows. `/` ranks already loaded Issues and PRs without asking for more. Its result can be incomplete when a source is absent or stale. `index.mjs:19333-19352`, `index.mjs:19374-19379`, `index.mjs:20425-20434`, `index.mjs:20936`, `index.mjs:20953-20980`, `test/pty/focus.test.mjs:84-121`. |
| Attention | Requires standalone mode and a verified human. Up to 300 candidates, 25 details per explicit batch. A full pass across 300 distinct candidates has 12 batches with a declared budget of two GraphQL units each. This excludes viewer verification and source refresh. `m` asks for more. `r` can refresh the source lists in sequence. Unchecked or expired items remain unknown. A failed operation can keep earlier same-scope details within their five-minute life. `index.mjs:3047`, `index.mjs:19628-19651`, `index.mjs:19685-19694`, `index.mjs:19717-19730`, `index.mjs:23102-23184`, `test/pty/attention.test.mjs:47-61`. |
| Actions setup | `s` checks the first 100 workflows. A successful answer can be reused for five minutes in its access partition. A failed check can delay another attempt by at least 30 seconds. `g` hands the page to the browser. The setup check is standalone only. `index.mjs:1873-1913`, `index.mjs:20993-21009`, `index.mjs:22159-22167`, `index.mjs:23240-23307`. |
| CI details and logs | `d` checks the selected run, then reads one page of at most 100 jobs with up to 100 steps per job. Metadata has a 45 s deadline and 2 MiB limit. `l` reads a failed or timed-out job log with a 20 s deadline and 1 MiB limit. When a proxy applies to the API or storage host, the native path refuses the download and offers the browser, even if ordinary `gh` reads work. Waiting for closure and accounting can extend elapsed time past the abort deadline. The log fetch can follow the API handoff with one storage GET without the GitHub credential. A retry can clear the metadata or log first. A charge with unconfirmed closure can hold further work. A late closure can permit an explicit retry. The connected view offers the link instead. `index.mjs:1940-1943`, `index.mjs:1951`, `index.mjs:1995-2018`, `index.mjs:2026-2037`, `index.mjs:2107-2118`, `index.mjs:2149-2159`, `index.mjs:2219-2287`, `index.mjs:22159-22167`, `index.mjs:23219-23237`, `test/ci-details.test.mjs:103`, `test/pty/ci-details.test.mjs:39`. |
| Optional Jev interpretation | `J` requires permission. Focus can consider up to 60 uncached rows per action. The default cap is 100 dispatched calls per session. `x` revokes consent for that scope. One operation at a time, 4 s timeout, no automatic SDK retries, in-memory cache limited to 10 minutes, 128 items and 2 MiB. The result is checked against the current context. Failure leaves local evidence available and can need explicit retry. R5 limits what the user can check before sending. `index.mjs:19791-19807`, `index.mjs:19823-19947`, `index.mjs:20203-20210`, `index.mjs:20292-20312`, `index.mjs:20431-20434`, `test/jev.test.mjs:85-97`, `docs/user-manual.md:1226-1228`, `index.mjs:21232-21238`. |
| Events and GitHub Status | The event log is local and capped at 500. On github.com a separate status monitor normally starts per pane. It uses an ETag, a 10 s timeout and 256 KiB limit. Normal checks are 10 minutes apart. Failure records unavailability and backs off to 15 minutes. A new network problem, opening Events or pressing `r` in Events can prompt a check with a 60 s minimum gap. Ten independently running monitors can make ten requests per interval even when Actions has one producer. The custom timing runs disabled this traffic. `index.mjs:17688`, `index.mjs:18002-18034`, `index.mjs:18091-18136`, `index.mjs:18184-18236`, `index.mjs:20007-20040`. |
| Help, diagnostics output and shutdown | `--help` and `--version` exit before UI imports. The ordinary dashboard requires a terminal on stdout. `--verbose` logs invocation timings and needs redirected stderr in interactive mode. Signal handling unmounts the UI, restores the screen and cancels live work. A repository creation child gets a signal and up to one second before forced exit. `index.mjs:685-709`, `index.mjs:13033-13088`, `index.mjs:24233-24241`, `index.mjs:24458-24485`. |
| Doctor and repository creation | Ordinary diagnosis reads local state. `--probe` can check 11 endpoints (eight REST including six Security and three GraphQL), with up to four workers plus separate identity and quota work. Holds can skip probes. With no remote, the creation action leaves the dashboard and hands the terminal to interactive `gh repo create`. There is no dashboard queue to replay it after an outage. I did not create a repository. `index.mjs:12125-12137`, `index.mjs:2954-3005`, `index.mjs:7625-7633`, `index.mjs:12293-12355`, `index.mjs:21267-21270`, `index.mjs:24360-24411`, `test/doctor.test.mjs:186`. |

**Rendering control.** The ordinary table selects a viewport. Attention can build and wrap all lines before taking a slice. For 25, 100 and 300 unknown candidates at 80 × 24 with 14 lines of capacity, the function built 80, 305 and 905 lines. Median times were 0.056, 0.182 and 0.534 ms. The corresponding 95th percentiles were 0.117, 0.188 and 0.708 ms. The 9.5× ratio across input sizes represents under half a millisecond of median difference. This measured the standalone panel function with no interpretation results, 15 warm-ups and 101 calls per size. It excludes Ink reconciliation, terminal output, Unicode variation and slow SSH display. `index.mjs:19755-19788`, `index.mjs:20218`, `index.mjs:20560`, `index.mjs:21182-21190`, `index.mjs:23886`, `index.mjs:24128`.

## Collectors, remote readers and event delivery

### C1. One shared result can still cause many file reads

Each subscribed item has its own check. The timer takes the smaller of the remaining delay and that subscriber's floor. A check can revalidate access and load the current snapshot before the delivery key suppresses a duplicate. This differs from the engine's periodic generation inspection, which can avoid reading a known payload. `index.mjs:10985-10992`, `index.mjs:11008-11038`, `index.mjs:11153-11158`, `index.mjs:16289-16329`, `index.mjs:16377-16386`, `index.mjs:15450-15482`, `index.mjs:15760-15779`, `test/acquisition.test.mjs:199-245`.

I used the production collector and real temporary files with an injected provider, repository identity, 50 synthetic Issues and controlled timers. One generation was due at 30 s. Each active subscriber had a 5 s floor. I counted successful synchronous reads of acquisition metadata and snapshots while advancing through seconds 5, 10, 15, 20 and 25. I waited for each poll to settle. The comparable existing test exercises the same sharing mechanism. `test/review-1031-collector.test.mjs:463-530`.

| Subscribers for one query | New generations / deliveries before due | Metadata / snapshot reads | Bytes returned to JS | Median time to settle each tick |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 0 / 0 | 5 / 5 | 40,520 | 1.20 ms |
| 10 | 0 / 0 | 50 / 50 | 563,600 | 5.34 ms |

At second 30 both groups produced one new generation and delivered it to every subscriber. Counts for that tick were 3 / 2 reads with one subscriber and 12 / 11 with ten. Before the deadline the **10× read count** translated into **4.45×** median tick time in this small sample. The metadata grew with membership. The counters include OS-cached reads and say nothing about physical disk transfers. Provider revalidation, membership changes and demand still matter even when the generation stays the same.

### C2. Connection and restart are separate events

A connected dashboard subscribes to all four feeds even under `--background off`. Demand controls polling. A welcome alone does not mark the pane ready. A valid snapshot does. The client tracks source age separately from receipt time. A closed socket loses readiness. Local reconnect waits one second. SSH uses 1, 2, 4, 8, 16 and then 30 seconds plus up to 20% jitter capped at 1 s. The client resubscribes and can flush a pending in-memory refresh. It does not silently switch to a local GitHub credential. Only the SSH branch here checkpoints remote snapshots into the display cache. `index.mjs:8154`, `index.mjs:8194-8199`, `index.mjs:11494-11531`, `index.mjs:11548-11580`, `index.mjs:11621-11636`, `index.mjs:11684-11705`, `index.mjs:22142-22156`, `index.mjs:22174-22180`, `index.mjs:22209-22252`, `test/pty/collector.test.mjs:73-128`.

**Local outage trace.** I started a private socket collector with one allowed repository and a fixture provider. A connected pane received the allowed Actions row in 5.135 s. I counted no client `gh` calls and four server API calls by the observation. No display-cache file existed. After I stopped the collector, `j` still selected the old row. After I closed and restarted the client with the server down, it showed Disconnected and no rows in two seconds. A running collector can supply a stored snapshot when a client reconnects. `index.mjs:11189-11196`, `index.mjs:22142-22156`, `test/pty/status.test.mjs:335-343`.

**Demand uncertainty.** A list can reduce its local page target after 60 s idle. The local reset does not directly inform the server. The connected refresh handler updates the transmitted demand. Reconnect uses the client's last subscription demand. A received snapshot can put its page count back into local state. I did not establish how long a connected producer keeps the higher page count after someone stops scrolling. This limits any estimate for long-lived mixed readers. `index.mjs:83`, `index.mjs:11548-11557`, `index.mjs:11655-11666`, `index.mjs:20953-20980`, `index.mjs:22136-22141`, `index.mjs:22245-22252`.

### C3. Event delivery and token renewal

- Webhook messages invalidate data. A signed delivery does not supply the tab's authoritative rows. The listener accepts after queue admission. It can return 503 for capacity. The queue retains up to 10,000 delivery IDs with a 24 h lifetime, up to 512 invalidations and a 2 MiB file limit. Overlapping changes can merge. Failed processing can be deferred. For covered quiet queries after two unchanged checks, reconciliation is at least 300 s or the configured floor if higher. Running Actions do not get that extension. A missing event can therefore leave a quiet dashboard behind for minutes, longer under a hold. `index.mjs:8142-8153`, `index.mjs:9294-9328`, `index.mjs:9355-9378`, `index.mjs:9560-9596`, `index.mjs:9640-9645`, `index.mjs:10793-10801`.
- GitHub App renewal starts within five minutes of expiry. A shared record tracks a mint in progress and caps attempts at five per hour. Some failures can reuse a still-valid credential. A 401 can invalidate it and leave an App authentication hold. The collector can wake again before it has permission to mint. `index.mjs:8381-8385`, `index.mjs:8697`, `index.mjs:8762-8778`, `index.mjs:8865-8870`, `index.mjs:8940`, `index.mjs:11119-11152`.

### C4. A rejected repository looks like a dead collector

With the same server listening I first requested a repository outside its allowlist, pressed `r` and opened Events. The pane said “Collector connection unavailable” and asked for the connection to be restored. It showed no rejection reason. The server sends `target-not-allowed`, and a later refresh can elicit `unknown-subscription`. The decoder dispatches to an optional error callback that this UI subscription omits. Simply reconnecting to the same unchanged target cannot grant access. The allowed target succeeded against that same process. `index.mjs:10343-10349`, `index.mjs:10372-10380`, `index.mjs:11605-11611`, `index.mjs:22209-22240`.

## External evidence and where it applies

I opened the following primary sources on 26 December 2026. GitHub’s living documentation showed no fixed publication date for these pages. These are service rules and guidance. They do not measure performance on this machine.

- GitHub’s [REST guidance](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api) favors webhooks, conditional requests and serial request starts. A properly authorized 304 can avoid primary-limit cost. The program sends validators, enforces cooldowns and also permits overlap. Three concurrent permits and 250 ms spacing cannot prove immunity to secondary limits. I found no explicit handling of `X-Poll-Interval` in the application and did not verify whether any queried endpoint supplied it. `index.mjs:1047-1068`, `index.mjs:3695-3697`, `index.mjs:4443-4479`, `index.mjs:4520-4573`.
- GitHub [GraphQL limits](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api) and [pagination](https://docs.github.com/en/graphql/guides/using-pagination-in-the-graphql-api) distinguish query cost from response status and require the previous cursor for the next page. HTTP 200 alone cannot prove complete results. The list walk checks errors and accounts for page observations. The simulated one-unit list checks do not establish live server costs for every repository. `index.mjs:2649-2723`, `index.mjs:2821-2928`, `scripts/measure-efficiency.mjs:2018-2021`.
- GitHub’s [webhook guidance](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks) sets a ten-second response window and describes reuse of the delivery ID on redelivery. GitHub’s [guide to failed deliveries](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries) states that failed deliveries do not automatically replay. The queue can retry a received invalidation. An event that never reached that queue depends on another delivery or an independent read. `index.mjs:9294-9328`, `index.mjs:9355-9378`, `index.mjs:9584-9587`.
- The [Node 22 file system reference](https://nodejs.org/docs/latest-v22.x/api/fs.html) (v22.24.0 at retrieval) explains how synchronous file operations block the event loop. This supports the interpretation of the save and lock tests. Only the measured local timings apply here. `index.mjs:14112-14131`, `index.mjs:14722-14756`.

## Verification and handoff

**Scope and identity.** Juan requested a local research audit of performance, storage and outage behavior, with an adversarial review before delivery. The research checkout is `/Users/juan/code/gh-glance`. The base and tested runtime are the commit at the top. The report is the only project change. `index.mjs` matched tag `v0.23.0` and had SHA-256 `546fc01fe5c0d493d872eb6ba01986ba096a8feef7006eeb70651a81a418fe29`. The installed v0.23.0 executable differed at the interpreter line. I checked the installed and checkout versions and help. The optional overlay `.rpi/project/rpi-research.md` was absent when opened directly. No project override applied.

**Environment.** macOS arm64, Node 24.24.0, npm 11.21.3, GitHub CLI 2.108.0, Ink 8.0.0, React 19.3.1 and SDK 0.7.0. The CLI declares Node 22 or later and documents GitHub CLI 2.20 or later. I also ran a fixture startup through the first row and normal exit on Node 22.12.0, the oldest local Node. I did not run Node 22.0, GitHub CLI 2.20, Linux or an Enterprise server. `package.json:52-59`, `README.md:16`, `index.mjs:8097-8120`.

**Local checks on the same runtime source, executed sequentially**

| Check | Result and coverage |
| --- | --- |
| `npm run lint` and `node --check index.mjs` | Both passed. |
| `npm test` | 1,207 passed, zero failed or skipped. Includes a 72-hour simulated clock with 1, 6 and 10 panes, at least 10,000 admissions and 1,000 interruptions. The oracle verifies accounting, resets and delayed completions. `test/sustained-recovery.test.mjs:6-35`. |
| `npm run test:efficiency` | 19 passed, zero failed or skipped. Includes the controlled repetition and mixed-demand checks. `test/efficiency.test.mjs:120-148`, `test/efficiency.test.mjs:243-304`. |
| Selected tests from `test/pty` | 23 passed, zero failed or skipped, one file at a time. Startup, cache, shared acquisition, onboarding, recovery, adaptive and conditional polling, local collector, CI details, Attention, identity switch and throttle. The full PTY suite was not run. `test/pty/shared-acquisition.test.mjs:67`, `test/pty/throttle.test.mjs:221-243`, `test/pty/adaptive-polling.test.mjs:319`. |
| Exported `runEfficiencyMeasurement` and `runListKeysMeasurement` | All seven hour scenarios ran and K1 through K10 passed. My combined check exited 1 because the historical startup comparison correctly rejected Node 24.24.0. I then ran `test/fixtures/capture-request-baseline.mjs` with Node 24.19.0 and compared the capture with `compareStartupSlice` and `efficiencyReleaseGate`. The isolated comparison passed (P3). The sustained hour and eight-second startup remain incomparable. `scripts/measure-efficiency.mjs:1469-1486`, `scripts/measure-efficiency.mjs:1532-1540`, `scripts/measure-efficiency.mjs:1553-1565`, `scripts/measure-efficiency.mjs:2029-2041`. |

**Custom probes.** Unless stated otherwise, I put `test/pty/fixtures` first on PATH in private temporary homes, used `node index.mjs --repo acme/widget`, 110 × 24 PTYs, Unicode, no color, animation or GitHub Status traffic. Stateful timing runs used 10,000 core and GraphQL units each, initially unused, with a reset ten minutes out. I measured arrival of distinctive output bytes. I discarded a pilot that expected a whole title when Ink emitted only a changed suffix and a multi-pane pilot with stalled output readers. P2 and P4 use corrected observations. These samples include machine load and fixture process cost. They estimate neither population percentiles nor actual GitHub latency. Distinct repositories, changing subscriptions, credentials and retained state are independent dimensions. The measurements do not supply a universal pane count.

**Evidence ownership.** The persistence investigator inspected file writers, readers, compatibility and lock recovery. The feature investigator traced optional operations, admission and failure handling. Each had one read-only slot, the relevant source, tests and documentation, no file ownership, service allocation or provider calls, and stopped at a cited findings and gaps handoff. Both returned. I verified the reported paths against source and ran the probes above. The local Graphify lookup supplied leads only. External observations have their own section.

**Adversarial review and final findings.** After the first complete draft, a third investigator had one read-only slot, the report and repository, a four-minute budget and no test runs, file changes or external calls. The assignment ended with cited attempts to disprove the claims. I verified the objections and made these decisions.

- I kept the P1 timing result and rejected a general speedup claim. For P3 I withdrew the simulated concurrency proof. The paired counts remain valid within the clock model. The real worker and PTY checks establish different facts.
- I qualified the hidden-list age rule with the deferred case, distinguished Security task concurrency from actual starts, and separated abort signals from complete settlement. I expanded the S2 caller list. The probe reproduced the malformed lock only on the cache.
- I repeated R2 through the normal child process path. The failed-attempt status changed while the next allowed time did not. R3 survived the manual retry and restart counterchecks. R4, R5 and C4 remain reproduced under the stated conditions. C2's connected page duration remains unresolved. The reviewer found no contrary recovery for R3 or contrary rendering for R5.
- The largest waits in the refresh probes were for admission and the simulated source response. The high ratios in S1 and C1 apply to small local operations. The relevant controls account for shared quota, separate access scopes, distinguish partial results and reject late work against a changed identity. No experiment here establishes a comparable gain with those guarantees held constant.

**Resources and limits.** The fixture PTYs, test sockets, local collector and temporary state belonged to these probes. The dedicated `--serve` process used a private `gh-glance/collector-v1.sock` and the single target `github.com/acme/widget`. It exited with status 0. The temporary homes and probe directories were removed. One pilot left an empty identity registry after teardown. I verified the isolated directory and absence of consumers before removing it. No task service or recovery data was retained. No user stack was stopped. Tests used local fixture providers. There was no live repository mutation, remote SSH session, App installation, real webhook delivery, live model submission or browser destination check. I did not simulate packet loss, a real DNS resolver, slow network filesystems, full disks, power loss or a background service's inherited environment. The data cannot establish field frequency, a live service guarantee or a safe speedup from bypassing coordination.

**Research boundary.** This report records observations and counterexamples. This work changed only the report. It did not select a future design, accept defects, deploy or publish anything. Further assessment or implementation requires a separate decision.
