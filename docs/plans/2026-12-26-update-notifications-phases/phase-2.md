# Phase 2. Share a daily check and show the notice

**Implemented, 26 December 2026.** Evidence, review findings and deviations: [implementation notes](../2026-12-26-update-notifications-notes.md).

[Master plan](../2026-12-26-update-notifications.md) · Depends on accepted [phase 1](phase-1.md). Reuse its eligibility, parsing, network boundary, installation evidence, actions and keyboard panel. This phase delivers the complete default experience.

**Owned files.** Edit `index.mjs`, `test/updates.test.mjs`, `test/pty/updates.test.mjs`, `test/pty/fixtures/update-io.mjs`, `test/unit.test.mjs`, `README.md`, `docs/user-manual.md`, `SECURITY.md` and `CHANGELOG.md`. Add `test/fixtures/update-worker.mjs` for independent process contention. No edits to existing stores, collector protocols, data scheduling or package scripts.

## First failing case

Start two eligible, newly configured panes in separate repositories with a shared configuration root, an injected local time and a held response. Neither has received input. Observe requests **at the transport**. Expect exactly one automatic GET. The phase 1 baseline makes zero. Release a newer version while both panes are ready. Expect exactly one automatic menu and the same available release in both panes, visible as a footer after closing. Repeat after typing `j` in both panes. Neither may open a menu. Enter must still open the selected item. With an equal release both panes must retain the original footer. Prove that separate state roots do not suppress each other.

## Shared state

Only `prompt` and `notify` use `updates/state.json` below the same gh-glance directory as `preferences.json`, with a sibling `state.json.lock`. Scope is one OS user's local config root across repositories, accounts, independent CLI versions and connected client panes. It does not coordinate machines. No repo, account, credential, command, application path, URL, response body or per-pane list goes on disk. A fixed-size record avoids growth as demand changes.

| Field in schema 1 | Meaning |
| --- | --- |
| `version` | Integer 1. Reject unknown schema or extra fields. |
| `attempt` | Null or a random UUID, start time in epoch ms and one state from `pending`, `ok`, `failed`. The start reserves the automatic slot. A pending attempt is live only when its age is at least zero and under 10 seconds. |
| `latest` | Null or the last valid numeric release string and check time in epoch ms. Compare with each process's own running version. Never persist an availability boolean. |
| `prompted` | Null or the time in epoch ms of the last automatic menu claim. It covers every release that day. |
| `skippedVersion`, `remindAfter` | Null or a validated exact version and null or a local-midnight epoch ms respectively. Skip is version-specific. Deferral covers every version until tomorrow. |

Time fields are nonnegative safe integers in the JavaScript Date range. Recompute the calendar date and next midnight in local time at every decision. Use calendar arithmetic through DST. Reject future check times for freshness after a clock rollback. Keep same-day attempt and prompt claims even if the wall clock moved back. Ignore a claim dated after the current local day, a future start for cooldown purposes and a deferral beyond the next local midnight. An exact skip survives clock changes. The first corrected claim supersedes a future-day attempt under lock. The daily limits assume a consistent local calendar and an intact record. A valid same-day result remains visible until superseded or the local day ends. Yesterday's result cannot trigger today's menu without a successful new check.

**File boundary.** Use the config resolver (`index.mjs:14090-14103`). Check the gh-glance directory and the update subdirectory before following paths. Create missing private directories with mode `0700`, reject unexpected owners, unsafe permissions and symlinks. Never chmod a foreign directory. Read only private regular files with no-follow, nonblocking opens, descriptor checks and a 4 KiB bound. Preserve malformed and future-schema bytes. Do not interpret an arbitrary read failure as a missing file (`index.mjs:1302-1316`, `index.mjs:8479-8495`, `index.mjs:17573-17590`).

Use `withFileLock` with `waitMs: 0` on the isolated private directory. Validate existing lock and recovery entries as small, owned, private regular files before the helper reads or chmods anything. The helper uses ordinary paths for owner records. Do not claim protection against a malicious same-user process swapping files mid-operation (`index.mjs:5858-5888`, `index.mjs:5954-5979`, `index.mjs:5997-6126`). Re-read under lock for every write and merge only the intended change. No timer, network or child process runs under lock.

Use a writer confined to this record. The existing acquisition writer can unlink a path after a failed exclusive create (`index.mjs:15521-15538`). Open a random UUID temporary sibling with `wx` and `0600`. Record ownership only after successful creation and descriptor inspection. Write and close, then check the temporary inode again before renaming over `state.json`. On failure close the descriptor and unlink only a matching, owned temporary inode. Leave any colliding or replaced path intact. Keep the existing acquisition writer unchanged.

## Ordered behavior

```text
@ check(reason, now, currentPane) -> result, follower or refusal
ctx: one mounted updater per pane, one private record per config root
do:
  1. Recheck policy and target after the first frame. Off or ineligible returns with no update I/O. Manual uses only the phase 1 explicit path and its per-pane cooldown. Neither mode enters the shared steps.
  2. For prompt and notify read the record. U opens a same-day result immediately. With no valid result U may request a check. Only r inside Updates refreshes a current result.
  3. Under lock read again. An unexpired pending attempt makes this pane a follower. An automatic check is due only if neither attempt nor success belongs to today. All attempts have a 60-second shared minimum gap including across midnight.
  4. If due, commit a pending UUID and start time. Preserve latest and all reminder fields. Release the lock. Only the successful writer may start the phase 1 GET.
  5. On completion reacquire and re-read. Require the same pending UUID, an unexpired claim and a live, eligible owner. On success record the completion time and release even if equal or older and mark ok. On failure mark failed without replacing latest. Preserve concurrent responses. Ignore a superseded completion.
  6. Recompute visible availability locally. In prompt and notify, even on a failed lookup or a storage fault, schedule one unref'ed wake at the earlier of the next local midnight or one hour. Recheck on wake after sleep. At a midnight minimum-gap conflict, wake when the gap ends.
br: a follower reads locally at 250 ms, 1, 5 and 10 seconds from the attempt start. Skip elapsed intervals and stop when the writer finishes. No duplicate GET. An expired or crashed writer consumes the day's automatic slot. An explicit r can retry after the gap.
br: retry a busy lock outside the critical section after 25, 100 and 250 ms. Revalidate each time. Retry publication with the original result, never another GET. After exhaustion re-read locally as a follower or report busy with a retry time in Updates. Do not start a competing unsaved GET on contention.
fail: unsafe, incompatible or unwritable state -> no automatic check or prompt. U explains the cause and offers r for a session-only check. Enforce the phase 1 cooldown. Never replace the shared record with an unsaved result.
fx: cancel timers, I/O and stale callbacks on teardown or loss of eligibility. Focus, changing tabs and ordinary refresh never spend an update request.
```

In shared modes, read again on menu entry and before applying an action on a shared result. If storage recovers, use the persisted record on the next explicit open or scheduled read. Require a new selection if the displayed target changes. Keep unsaved and manual results in this process only. Neither can cause a prompt. Other open panes learn about a new result on their follower read, next wake or explicit request. Already-open menus never silently change the target of an Enter press. Esc aborts a panel-owned lookup. Joining a background request from the panel leaves its lifetime unchanged. An interrupted or unsaved publication leaves the committed attempt in force. Do not replace the data poll controller or reuse the status monitor's clock (`index.mjs:696-709`, `index.mjs:18143-18163`, `index.mjs:20019-20035`).

### One guarded menu

```text
@ maybeRemind(startup, release, state) -> menu or footer only
pre: prompt mode, version newer than this process, current-day result and last attempt ok
do:
  1. Start a single window at first dashboard commit. Expire it after 8 seconds of monotonic time (owner decision after the merge, 26 December 2026; first planned as 3 seconds). Track observed activity from the first input read, even before the first React effect.
  2. Retire permanently on any typed key, paste, reported button or scroll, focus loss, user navigation, handoff, setup, active fault or competing panel. A focus-in report alone is not typing. Do not reset on tab change, remount of a child, midnight, retry or wake.
  3. Wait inside that window for resolved bootstrap, a usable ordinary tab with a confirmed response (an empty result counts), valid dimensions and no setup, pending consent, active error, disconnected state, pause or recovery. A cache alone is insufficient. Check raw fault state before notice debounce.
  4. Under the update lock recheck readiness, time, activity, latest, attempt status, skip, deferral and today's claim. If any condition fails, do not claim. Otherwise save the current time in prompted for the whole day. Release the lock.
  5. Recheck the latest input generation and committed view before transferring key ownership. If either changed, abandon the prompt. Never redispatch an already received key. Otherwise open once and show how to set GH_GLANCE_UPDATES=notify.
fail: no claim, crash after claim, late result or activity -> footer only. Never reclaim a consumed prompt that day, even for a different version. No menu on the hourly path.
```

Use a post-mount readiness signal for the active tab and current target, independent of whether the rows changed. Re-evaluate the startup guard when either the release or readiness arrives. Do not trigger an extra refresh.

| Source | When the tab qualifies |
| --- | --- |
| Standalone producer | Accept a successful publication, including empty rows and validated unchanged responses, after settlement (`index.mjs:21795-21837`). |
| Shared acquisition | Check the current subscription and a fresh accepted snapshot. Cover the subscription callback, initial snapshot and follower adoption. A waiting or stale fallback alone cannot qualify (`index.mjs:22075-22122`, `index.mjs:22279-22285`, `index.mjs:22955-22964`). |
| Local or SSH client | Require both ready and a valid `onSnapshot` for the active tab on this connection, with no hold. An initial connection can wait. A disconnect clears readiness and retires this opportunity (`index.mjs:22168-22194`, `index.mjs:22213-22238`). |
| Cache or identity change | Cached rows and `lastOkRef` can predate mount. Never accept them alone. Clear readiness on target or access invalidation (`index.mjs:20406-20416`, `index.mjs:22611-22627`, `index.mjs:22713-22723`). |

An initially empty error map cannot prove readiness. Bootstrap can discover a missing remote later (`index.mjs:20370-20378`, `index.mjs:20435-20456`, `index.mjs:21483-21499`, `index.mjs:23662-23675`). Check incoming bytes through the current tap without adding a competing stdin reader. Use a session-lifetime flag and the input owner from phase 1. An incomplete or uncertain input may conservatively suppress a prompt. Native selection and scrolling that the terminal never reports are unobservable. Check the deadline again when the menu would open, even if a timer was delayed.

**Response rules.** Only `prompt` mode with a current, newer, shared result and writable state offers reminder choices and enters the response transaction. For known managers the order is Copy command, Remind me tomorrow, Skip this version. For unknown installations keep the guide on `I` and show the two reminder choices. `L` opens notes and changes no preference. An explicit `U` can reopen a skipped release. Do not show the automatic reminder explanation on a manually opened menu. In `notify`, `manual` and unsaved sessions offer just Copy for a recognized installation or `I` for an unknown one, plus notes. Esc closes directly. Copy uses the phase 1 path. Neither action writes reminder fields.

```text
@ respond(action, displayedVersion) -> saved, changed or unsaved
do:
  1. Pin the displayed version and action identity. Recheck the manager for Copy. Re-read under lock. If latest has changed or expired, do not write or run the stale action. Show the changed result and wait for a new choice.
  2. Skip saves that exact version and clears the deferral. Remind, Esc or choosing Copy clears the skip and saves the next local midnight. The last serialized response for that release wins.
  3. Commit before acknowledging. Skip, Remind and Esc close the panel. Neither field removes the footer. For Copy, release the lock before the clipboard call. An attempted copy postpones the reminder even if the helper later fails. Acknowledge the save only once. Esc from confirmation or a clipboard error closes without writing again.
br: Esc from a checking, failed, disabled or current-version panel changes no preference. q and signals exit without a new choice. A prior prompt claim remains consumed.
fail: when saving fails, retain the choice and offer Enter to retry or Esc to close. For Copy also offer Copy only as a separate selection and explain that this leaves the reminder unchanged. Esc from this error closes without writing. Keep clipboard and reminder outcomes separate.
```

### Footer geometry

Preserve the status area, its cause or reset time and the mandatory `r q ?`. Calculate from the live guarded frame width. Reserve one separator plus the most informative complete label that fits. Use `U Update available v0.23.0` when all essential labels also fit. Otherwise choose `U Update available`, `U Update` or `U new` with bare essential keys. Spend the remaining space using the existing label and optional-hint order. Do not change the measured state width to make room. Right-align the result, keep the running version dim and render it only once. If no variant fits, retain the existing status and controls. With no available update the layout is byte-for-byte unchanged. Width mode, special views and a noninteractive bar keep their original meanings.

| Terminal | Independent expected result for the research fixture |
| --- | --- |
| 24×10 | 23 drawable cells. `12 + 5 + 1 + 5` fits `U new` with bare keys. Keep the existing too-narrow table behavior. |
| 45×14 | 44 cells. `25 + 5 + 1 + 8` fits `U Update`. Preserve a Paused reset time. |
| 80×24 | 79 cells. `25 + 26 + 1 + 26` fits the full label before and after row selection. With a 32-cell cause use the shorter notice. |
| 100×24 | The full notice is present with optional hints that fit. Resizing cannot leave stale or duplicate versions. |

Use the same hint list as the live pane. Without an update repeat the measured 76/77 and 86/87 transitions, the 94-column wide-cause calculation and width mode. These numbers belong to the six-character version in the fixture, never hard-code them (`docs/research/2026-12-26-lazygit-update-notifications.md:55-77`).

## Automated acceptance and stop

Run `node --test test/updates.test.mjs`, then `node --test --test-concurrency=1 test/pty/updates.test.mjs` and the [master gates](../2026-12-26-update-notifications.md#verification-for-every-phase). Add the tests at the first affected transition.

- Drive the actual private file with a barrier across 1, 16, 3 and 0 workers in sequence. Vary identical and distinct repos, accounts, running versions and roots. These are samples, not limits. Count one automatic request per due day per root, no more than one automatic prompt per day and root and no per-repository record growth. Verify a winner that exits, a dead lock, occupied lock, abandoned claim, late publisher, atomic-write failure and recovery. No shared lock during HTTP. Include a second process saving Skip during a refresh with `r`. Force a temp name collision and an inode replacement. Both foreign files must survive.
- Inject midnight, 23- and 25-hour days in Europe/Madrid, clock rollback, stale observations, a fresh release after Skip, Copy success and failure, Esc after Skip, concurrent opposite choices, installed version catching up and a newer CLI sharing with an older one. Check the same-day sequence `0.24.0`, `0.24.1`, `0.24.0` across explicit retries, quits and cold starts. Only the first automatic menu can appear. A newer release still changes the footer. Inspect on-disk bytes and independent restarted processes. Confirm future-schema, corrupt, symlink, oversized and unwritable state is preserved. Verify unchanged widths and quota data.
- Seed a skip. Verify that `notify` can publish a check and both Copy and Esc preserve the skip. Verify `manual` and `off` perform zero update file reads or writes and schedule no automatic work. Confirm the same skip after a failed save and an unsaved Copy. Test both settings absent with both offline endpoints, implicit manual when only status is disabled or redirected, and each explicit policy.
- Exercise changed and unchanged producer responses, initial and subsequent acquisition snapshots, stale follower data, access change, and both connected client paths. Start with stale cached rows, mark the connection ready without a snapshot and then deliver the same rows via `onSnapshot`. Only that last event can qualify. Repeat with a hold or disconnect and expect no menu.
- In real terminal captures hold each side of the bootstrap/result race. Type a key before completion, paste a command, change focus, start help, trigger an early ledger hold and delay remote discovery. Verify no stolen key, no hidden action, correct fallback, a successful idle startup and no surprise menu after the deadline or later wake. Exercise all settings, full and narrow views, no color, ASCII, reader output, actual row removal and a resize around every threshold. Disable the pre-fetch claim in a disposable copy and require the request-count test to fail.
- Document time limits, network destination, privacy, the distinction between checks and reminders, the state path and safe recovery. The normal experience still needs no mouse reporting.

**Stop** when the shared daily check, passive notice, startup guard and all three actions pass together on the integrated local candidate.
