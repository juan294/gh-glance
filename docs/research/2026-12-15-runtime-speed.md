# Why a gh-glance refresh can take 91 ms or 1,084 ms

Where could the reported 10× runtime difference come from?

**The standalone dashboard can wait a second after a request is eligible.** I saw a 12× difference between consecutive manual refreshes in the same v0.22.0 process. A separate gain comes from loading hidden tabs in advance. Neither result establishes a tenfold improvement in startup, sustained throughput or overall runtime. The original observation came without a benchmark, so its exact cause is unknown.

## Two consecutive refreshes

I changed a fixture issue before each press of `r` and timed the new title arriving at the terminal. I opened Issues eight seconds after launch and pressed the key 1.8 seconds after each previous row appeared. These are all three presses in one Node 22.22.2 process with timing probes and no added response delay.

| Press | Time to next scheduled wake | Reservation start after eligibility | Key to new row |
| --- | ---: | ---: | ---: |
| 1 | 10 ms | 15 ms | 90.5 ms |
| 2 | 1,276 ms | 1,006 ms | 1,084.1 ms |
| 3 | 294 ms | 298 ms | 382.5 ms |

All three reservations were ready. The dashboard asked for a one-second retry each time. On presses 1 and 3 an existing timer woke it sooner. The first two presses differed by 994 ms overall and 991 ms in the wait to start. Each made one Issues page request. A separate uninstrumented run on Node 22.12.0 took 1,086, 387 and 1,092 ms. Both runs used the oldest supported Node major (`package.json:52-54`).

## Where the extra second comes from

The quota governor assigns each request an earliest permitted start time. The dashboard checks this time against a clock reading it took before asking the governor.

1. Pressing `r` or switching tabs reaches `requestTab` (`index.mjs:21162-21175`, `index.mjs:23622-23624`, `index.mjs:23203-23231`). It records the current time before checking the shared budget, updating subscriptions and acquiring the right to fetch (`index.mjs:22776-22823`).
2. The governor registers the request under a lock. It reads the clock again after taking the lock. The earliest start, `notBefore`, is the latest of that new time, the pane's assigned start slot and the next free slot for the resource (`index.mjs:22877-22887`, `index.mjs:6782-6815`, `index.mjs:6120-6128`, `index.mjs:4814-4819`, `index.mjs:3581-3589`).
3. The dashboard compares the returned deadline against the **earlier** time. If the clock advanced even one millisecond, an immediately available reservation can look like a future one. The dashboard queues the request. The timer checks the wall clock again and moves a deadline that has already arrived to one second from now (`index.mjs:22932-22945`, `index.mjs:22404-22410`). A pre-existing earlier wake can shorten this delay (`index.mjs:16868-16881`).
4. The next data wake resumes pending requests. It also compares against the time at the beginning of that wake. An existing reservation whose deadline has passed can now start (`index.mjs:23323-23327`, `index.mjs:23264-23289`). Only then does the app check the receipt and begin the transport path (`index.mjs:22266-22315`).

### Which waits have a purpose

A genuinely future slot reflects the lease phase or other requests sharing the same budget. The app also limits retries when work stays overdue (`index.mjs:16765-16777`, `test/governor.test.mjs:1042-1074`). The separate start check still enforces the deadline, lease, observer health, budget epoch, blocks and reserve. The transport checks identity, budget and ownership again before dispatch (`index.mjs:6887-6949`, `index.mjs:823-855`). If the start is refused, pending work can retry, or a terminal failure cancels it. The status bar distinguishes a pause, stale data and a failed refresh (`index.mjs:22946-22964`, `index.mjs:23290-23309`, `index.mjs:18830-18844`).

The collector uses a different path. Its `admitGovernorOperation` reads the clock after registration and compares against that time. The existing clock regression test calls that helper directly (`index.mjs:10668-10683`, `index.mjs:16981-16999`, `test/governor.test.mjs:635-657`). It does not exercise the standalone comparison.

The November startup work addressed when the first request enters the scheduler (`index.mjs:16851-16861`, `index.mjs:22394-22402`). The recorded early one-pane trial already showed the remaining gap. The earliest permitted start was 592 ms after launch and the Actions request started at 1,645 ms. For a future slot the corresponding times were 2,878 and 2,939 ms (`docs/plans/2026-11-21-runtime-performance-notes.md:152-161`). These are historical medians.

## How much this delay costs

On Node 24.24.0 I opened Issues eight seconds after launch. I then changed the issue and pressed `r` 1.8 seconds after each previous row appeared. Each series had six presses in one pane, so the results are correlated. Every press caused one new Issues page read and showed the expected changed title.

The first refresh with no added delay shows the sequence. Times start when `requestTab` reads the clock.

| Elapsed | Event |
| ---: | --- |
| 0 ms | The dashboard starts checking the request. |
| 7 ms | The reservation becomes eligible. |
| 8 ms | The dashboard compares 7 with 0. It requests a wake at 1,008 ms. |
| 1,009 ms | The pending request resumes. |
| 1,012 ms | The governor starts the reservation. |

I replayed the recorded fixture ledgers through the existing `startReservation` at the decision time. **All 12 manual reservations could start at that point.** As controls, two opening Actions requests with future deadlines returned `waiting`. The real pane started them 4 and 3 ms after their deadlines. Replaying with a changed access key returned `stale`. The replay covers the governor. A subsequent transport permit can still delay a request.

| Added response delay | Measured key to new row | Measured timer wait | Estimated time without that wait | Estimated ratio |
| --- | ---: | ---: | ---: | ---: |
| 0 ms | 1,082 ms | 1,001 ms | 90 ms | 12.1× |
| 500 ms | 1,593 ms | 1,001 ms | 596 ms | 2.7× |

These are medians from the traced runs. For each press I subtracted the interval from arming the timer to the start of the wake that actually resumed the request. I then took the median of those differences. The ratio divides the measured median by the estimated median. This assumes all other work and transport availability stay the same. No optimized build was benchmarked.

All 12 requests asked for a one-second wake. Two resumed after 281 and 301 ms because an earlier timer was pending. The other ten resumed after 965 to 1,002 ms. A separate liveness check can also resume pending work (`index.mjs:23511-23536`). The trace did not record that check directly. Repeating the same series without instrumentation gave medians of 728 ms and 1,134 ms for the two response delays. The precise result depends on when the user presses the key.

### Countercheck with the same app

I repeated the experiment with the same code, pressing `r` 4,965 ms after each previous row appeared, close to the ordinary five-second wake. This changes when the request arrives, without changing the app or its clocks. It tests whether a nearby wake shortens the wait. The app replaces its poll deadline on manual refresh but can retain a timer it already armed (`index.mjs:22733-22740`, `index.mjs:16868-16882`).

| Added delay | Manual presses | Median start after eligibility for already due requests | Median key to new row for all presses |
| --- | ---: | ---: | ---: |
| 0 ms | 6 | 17 ms (5 due) | 146 ms |
| 500 ms | 6 | 23 ms (6 due) | 608 ms |

In the earlier series, median start after eligibility was 1,005 ms in each group. The ratios of median key-to-row times were 7.4× and 2.6× respectively. One request had a real 240 ms wait remaining at decision time. Its replay returned `waiting`. The real reservation started 4 ms after its deadline. This comparison includes that request. It demonstrates sensitivity to timer alignment. It cannot establish the gain from a code change.

## Why opening Issues can feel instant

The 0.22.0 release changed the default from `on-demand` to `all` (`v0.21.0:index.mjs:234`, `index.mjs:233-234`, `CHANGELOG.md:10-14`). With Actions selected, the opening schedule assigns Issues, PRs and Security slots at 20, 40 and 60 seconds after polling opens. Each step is four times the five-second refresh setting. These are scheduling targets. Budget and contention can delay them (`index.mjs:77`, `index.mjs:244`, `index.mjs:16505-16523`, `index.mjs:22379-22396`, `index.mjs:16679-16699`). A shared check for list changes is distinct from a request for the rows (`index.mjs:21914-21949`).

A successful fetch puts the rows into tab state (`index.mjs:21719-21729`). Pressing `2` selects Issues and draws the available rows. A separate effect checks the newly selected tab (`index.mjs:21175-21176`, `index.mjs:19949-19955`, `index.mjs:20340`, `index.mjs:24009-24027`, `index.mjs:23622-23624`). A fast switch alone tells us nothing about the time to see a change made on GitHub.

### Measured time in milliseconds

Each value is the median across separate launches. The first frame and first Actions row are timed from launch. The Issues column starts at the keypress. The last column shows when the Issues request reached the fixture relative to the keypress.

| Keypress | Standalone mode | Runs | Frame | Actions row | Issues row | Issues read |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 28 s | 0.21.0 default | 4 | 499 | 2,184 | 1,124 | 1,096 after |
| 28 s | 0.22.0 default | 4 | 577 | 2,408 | 5.5 | 5,894 before |
| 28 s | 0.22.0 on-demand | 4 | 607 | 3,528 | 1,167 | 1,108 after |
| 8 s | 0.21.0 default | 3 | 415 | 3,159 | 590 | 546 after |
| 8 s | 0.22.0 default | 3 | 377 | 2,786 | 1,056 | 1,033 after |

At 28 seconds the ratio of the two default medians was 204×. Every new-default run took 5.1 to 6.8 ms. Every old-default run took 1,110 to 1,183 ms. The same-version on-demand control removes the gain. Each of the 12 launches made one Issues page request. Only the new default also made a shared list check in that window. It moved the row request earlier and did additional work.

At eight seconds none of the six launches had a prefetched row. The three older runs varied from 247 to 1,140 ms and the three newer runs from 960 to 1,171 ms. Earlier pending wakes and the variable lease phase make these small samples unsuitable for a regression claim. The first Actions request can have a phase offset of up to five seconds (`index.mjs:3088`, `index.mjs:3363-3376`).

## Background work and limits of the result

A separate v0.22.0 run with `node --cpu-prof` stayed on quiet Actions until second 66. Between seconds 10 and 60, 49.642 of 50.000 sampled seconds were idle (99.28%). Of the remaining 357 ms, 213 ms were inside `withFileLock` and about 35 ms were in React or Ink outside the lock and metadata buckets. The lock total includes reading and changing shared state. It does not measure contention alone (`index.mjs:6025-6053`, `index.mjs:6098-6117`, `index.mjs:15500-15522`). A second spent waiting on a timer can coexist with a mostly idle process.

This is one main-thread profile with animation disabled. It excludes child CPU, terminal painting, network time and the cost of competing panes. Multiple panes can share a query only when their resource, repository, access and query details match (`index.mjs:14935-14959`, `index.mjs:16197-16247`). Each pane runs its own timers (`index.mjs:15749-15760`). Different repositories add demand, and the shared governor can legitimately put starts further into the future. I checked the running processes and shared ledger read-only. The sample included suspended processes as well as active panes. A process count alone overstates current demand. I did not attach probes to those processes, so the frequency of this delay in live use remains unknown.

## How to reproduce the measurements

On 15 December 2026 I used `/Users/juan/code/gh-glance` on `develop` at `f05c9aed7155d72ba682ed0613c2c6f99d68cc42`. The app source matches v0.22.0 (`6ba2bb6882b944c7ec9345f0ffeaeecc0b1bbbd3`). The installed Homebrew entry reported 0.22.0 and differed only in its Node shebang. Unless specified, I launched the checkout with Node 24.24.0 on macOS arm64, Ink 7.1.1 and React 19.3.1. I extracted the v0.21.0 entry and package manifest from `cf9a388c085a39a5063420ac47802652d30d8b74` and used the same installed dependencies. This controls the library versions across runs.

- Use a fresh private directory for each launch. Set `HOME`, `XDG_CONFIG_HOME` and `GH_CONFIG_DIR` to it. Put `test/pty/fixtures` first on `PATH`, leave credentials and CI variables unset, use Unicode icons and disable animation. Use one 120 × 22 pseudo-terminal. The fixture runs a real child process (`test/pty/fixtures/gh:72-73`).
- Use the state and source format in `test/pty/fixtures/hidden-list-panes.mjs:10-29` with only `acme/widget`, one issue, empty PRs and 10,000 remaining units per resource. Set both resets 600 seconds ahead. Launch `node index.mjs --repo acme/widget --tab actions --refresh 5`. For the on-demand control append `--background on-demand`.
- Start a monotonic timer just before spawning Node. Record the first output containing `1:Actions`, then `pin actions`. Send `2` at the chosen elapsed time and measure from the actual key write until the first output containing `SIGTERM erases` (`test/pty/fixtures/actions-runs.json:2`, `test/pty/fixtures/issues.json:4`). Check the fixture's `issues.page` start relative to the keypress. Quit with `q` after 1.1 seconds and check the exit code and alternate-screen restoration. Rotate order between sets. Let the app assign independent lease IDs. The first Actions row includes variable scheduling delay.
- For manual refreshes, change the issue number, title and update time atomically before each `r`. Wait for the new unique title. A redraw of the old row cannot satisfy the measurement. Set `delayByCommand["graphql-data"]` to 0 or 500 ms (`test/pty/fixtures/gh-state.mjs:326-327`, `test/pty/fixtures/gh-state.mjs:349-352`, `test/pty/fixtures/gh-state.mjs:502-526`). The added delay models a slow response. Live GitHub latency was outside this measurement.
- In separate observed runs, a Node module load hook buffered the two timestamps and reservation ID at the comparison, the requested, previous and new wake deadlines, the resume time and the actual start (`index.mjs:22932`, `index.mjs:22409`, `index.mjs:23279`, `index.mjs:6933`). It saved events on exit without changing conditions, clocks or scheduling. For each scheduled decision, replay the synthetic registry and quota bytes from `index.mjs:3861-3863` and `index.mjs:5805-5810` in a fresh directory with `createQuotaScope` at the decision time (`index.mjs:4164-4168`). Call `startReservation` on that copy. Repeat on a separate copy with a different access key. No replay sends a request.

## Short offline reproduction

Run from the repository root with the dependencies installed. This narrower check starts on Issues and uses the repository's isolated PTY harness (`test/pty/capture.mjs:480-501`, `test/pty/capture.mjs:546-570`). It records the standalone reservation decision and start. It does not time the screen. The hook checks the source locations before it adds observations in memory. I verified it on Node 24.24.0 at the revision above.

The columns are milliseconds relative to the clock reading in `requestTab`, except `lag`, which is the start time minus the deadline. Look for `0 < due <= checked` and a large `lag`. One run produced the following results. Timer alignment will vary.

| Press | due | checked | started | lag |
| --- | ---: | ---: | ---: | ---: |
| 1 | 5 | 6 | 1,012 | 1,007 |
| 2 | 8 | 9 | 1,016 | 1,008 |
| 3 | 7 | 8 | 1,012 | 1,005 |

<details>
<summary>Run the 17-second terminal capture</summary>

```sh
node --input-type=module <<'JS'
import {capture} from './test/pty/capture.mjs'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
const dir = mkdtempSync(tmpdir() + '/glance-timing-')
try {
  const hook = dir + '/observe.mjs'
  writeFileSync(hook, `
    import {registerHooks} from 'node:module'
    import {writeFileSync} from 'node:fs'
    const rows = new Map()
    globalThis.observe = (id, before, due) => {
      rows.set(id, {due, before, checked: Date.now()})
    }
    globalThis.recordStart = (id, at) => {
      if (rows.has(id)) rows.get(id).started = at
    }
    registerHooks({load(url, context, next) {
      const result = next(url, context)
      if (url !== process.env.ENTRY_URL) return result
      const lines = result.source.toString().split('\\n')
      if (!lines[22931]?.includes('decision.notBefore > nowMs') ||
          !lines[6932]?.includes('reservation.status = "started"')) throw Error('Source changed')
      lines[22931] = 'if (manual && decision.status === "scheduled") observe(decision.reservationId, nowMs, decision.notBefore);' + lines[22931]
      lines[6932] = 'recordStart(reservationId, at);' + lines[6932]
      process.on('exit', () => writeFileSync(process.env.TIMINGS, JSON.stringify([...rows.values()])))
      return {...result, source: lines.join('\\n')}
    }})
  `)
  const entry = process.cwd() + '/index.mjs'
  const result = capture({cols: 120, rows: 22, signal: 'none', settle: 25,
    args: '--repo acme/widget --tab issues',
    stdin: 'sleep 8; printf r; sleep 3; printf r; sleep 3; printf r; sleep 3; printf q',
    env: {GH_GLANCE_CAPTURE_ENTRY: entry, ENTRY_URL: pathToFileURL(entry).href,
      TIMINGS: dir + '/times', NODE_OPTIONS: '--import=' + pathToFileURL(hook).href}})
  const rows = JSON.parse(readFileSync(dir + '/times', 'utf8'))
  if (result.exitCode !== 0 || !rows.length || rows.some(r => !r.started)) throw Error('No usable capture')
  console.table(rows.map(r => ({due: r.due-r.before, checked: r.checked-r.before,
    started: r.started-r.before, lag: r.started-r.due})))
} finally {
  rmSync(dir, {recursive: true, force: true})
}
JS
```

</details>

## Handoff

Research only. The local Graphify query located the scheduling and rendering paths. Source reads and local captures supplied the evidence. No project research overlay was present. The tested `index.mjs` SHA-256 was `8b1a94ce060c7f6a5309e203f0fc26a7fc726c8e3820e71ad196a7347148bfd8`. The app and test sources were unchanged. All measured panes exited cleanly and restored the terminal. The fixtures used disposable directories. Seven focused governor checks, `npm run lint`, `node --check index.mjs` and all 1,192 tests in `npm test` passed. No implementation or publication was part of this phase. A measured before-and-after result for a code change remains outside this research.
