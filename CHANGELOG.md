# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.24.0] - 2026-12-27

### Added

- gh-glance tells you when a newer version is published. Once a day, one pane asks npm for the latest version and all panes on the computer share the answer. The footer then shows `U Update available` beside the version you run. A new pane that you have not touched can open the Updates panel by itself, at most once a day. For its first half second, that panel ignores every key except `Esc`, `q` and `Ctrl+C`.
- `U` opens the Updates panel from a data tab. It shows the published version beside the running one and offers the matching upgrade command to copy: Homebrew, a global npm install, or a link to the installation guide when the installer cannot be confirmed. gh-glance never runs the command. `Remind me tomorrow` and `Skip this version` apply to all panes.
- `GH_GLANCE_UPDATES` selects `prompt` (default), `notify` (footer only), `manual` (only when you press `U`) or `off`. The check needs an interactive terminal on macOS or Linux and a `github.com` target, and it uses no GitHub quota. If you turned off or redirected the GitHub status check with `GH_GLANCE_GITHUB_STATUS`, the default is `manual`.
- `GH_GLANCE_UPDATE_MOUSE=1` lets you click the update notice, and the links and choices in the Updates panel. It is off by default, because your terminal then needs its bypass modifier to select text while one of them is visible.

### Changed

- On a terminal with bracketed paste, text pasted into Actions, Issues, Pull requests or Security no longer acts as keys. Before, a pasted `q` there quit the dashboard. The Focus and line-range editors still accept pasted text. Other views, for example help and Events, still read a paste as keys.
- Saving the last-known-good rows takes less time when many repositories are saved. In a local test with 32 repositories, the median save went from 9.5 ms to 5.2 ms. Collector panes no longer read an unchanged snapshot again between two updates.

### Fixed

- A first login that GitHub's rate limits paused can continue. After the wait, press `r` or `R` once on a data tab. Before, the pane stayed paused after that key and after a restart. If the login check fails for another reason, the pane shows `Login check unavailable`, tries again by itself, and Events shows the earliest retry. `GitHub login unavailable` now means that the credential is missing or rejected.
- A collector that refuses a repository is no longer shown as a lost connection. The pane and Events show `Collector does not serve this repository`.
- The consent preview for the optional Jev interpretation of a CI log shows the complete request. Before, a narrow terminal could omit text that would be sent.
- If the browser cannot start from the CI details view, gh-glance stays open and you can try again. Before, it closed.
- A damaged lock file can no longer freeze gh-glance while it saves column widths or rows. A save stops waiting after 250 ms, and a later save tries again.
- gh-glance no longer replaces a saved-rows file that it could not read or that a newer version wrote. A damaged file, or one from version 0.11.2 or older, is still replaced.
- If a collector cannot read a saved snapshot, it releases its claim, keeps the rate-limit hold and tries again. It continues when the file is readable. Before, the claim could stay until the collector stopped.

## [0.23.0] - 2026-12-21

### Changed

- The terminal renderer is now Ink 8. Mouse column resizing and refresh on terminal focus work as before. A changed line is now sent to the terminal from its first changed column, not from its start.
- A standalone invisible format character in a title, for example a left-to-right or right-to-left mark (U+200E, U+200F), is no longer sent to the terminal, because Ink 8 removes it. A title that needs such a mark for its display order can read differently on a terminal that reorders bidirectional text. Letters, emoji sequences and combining marks are unchanged.

### Fixed

- With several panes open, a pane that waited for the shared registry lock while another pane recorded quota use could reject that record as written in the future. It then showed "Coordination state unavailable; evidence preserved". `gh-glance --doctor` could report the same state as corrupt when it read the ledger during such a write. Both now check the record against the time after the lock or the read. A record that is really dated in the future is still rejected.

## [0.22.1] - 2026-12-15

### Fixed

- In standalone mode, a manual refresh or queued check starts as soon as its request slot is due. Before, it could wait about one more second when the slot became due while the pane was preparing the request. Slots that are still in the future, rate-limit holds and polling intervals are unchanged.
- After a rate-limit reset, a background tab no longer sends its request ahead of the selected tab's request that is already due on the same budget. A slot whose request has not started holds that priority for at most five seconds.

## [0.22.0] - 2026-12-11

### Changed

- All four data tabs now refresh by default. Standalone panes sharing the same GitHub access check up to 32 repositories for Issues and Pull request changes every 30 seconds when quota permits. At the default refresh floor, budget up to 120 one-point change checks per hour, plus four row fetches per quiet hidden list or up to 30 per continuously changing hidden list. Hidden Actions and Security now make more conditional REST requests. Use `--background on-demand` to keep the previous behavior. After upgrading, restart every pane together. The new build migrates the shared quota ledger to protocol 9, and older builds refuse that ledger.

### Fixed

- A scrolled Issues or Pull requests list keeps its rows and their observation time when an automatic refresh stops partway through. A newly opened pane can reuse a fresh list that already covers its requested pages.

## [0.21.0] - 2026-11-28

### Added

- In standalone mode, returning to a gh-glance pane now checks the selected
  tab if its data is at least 15 seconds old, when the terminal reports focus
  changes. Cached rows stay on screen while the check runs. The check covers
  that tab only, runs at most once every 15 seconds per tab, and respects
  rate-limit holds and failure backoff. On a quiet Actions tab it is a free
  conditional request. Hidden tabs, Notifications and `--connect` panes are
  not checked. Terminals without focus reporting behave as before; in tmux,
  enable `set -g focus-events on`.

## [0.20.0] - 2026-11-22

### Changed

- A standalone pane that opens with no cached rows for the selected tab now
  starts its first request as soon as its request slot is due. Before, it
  waited for the next scheduled poll wake, so the first fresh row could appear
  about a second later than needed. A pane whose slot is still in the future,
  that opens with cached rows, or whose rate-limit budget is exhausted starts
  as before.
- Starting with a valid `--repo` or `GH_REPO` no longer reads the current
  folder's git remotes or its `gh` default repository. The dashboard also
  loads its interface while its startup checks run, so the first frame appears
  slightly sooner.
- The status animation stops while nothing animated is on screen, such as in
  Help, in Notifications, when the running row is scrolled out of view or when
  the pane is too narrow. It starts again when an animated row or label is
  visible. This stops about five redraws a second in panes where nothing
  moves.
- The Issues and Pull requests tabs ask GitHub for fewer fields, so each
  response is about 10% smaller. While panes for a repository run both this
  version and an older one, the two versions do not share Issues and Pull
  requests results, and each version makes its own requests.
- The display cache file is written without indentation, which makes it about
  39% smaller.

### Fixed

- The collector (`--serve`) now reuses the Actions workflow catalog for 15
  minutes, as the standalone dashboard does. Before, it requested the catalog
  again on every poll while a run had no workflow name.

## [0.19.4] - 2026-11-20

### Fixed

- Scrolling near the end of Issues or Pull requests now loads the next page
  reliably. When the scheduled request slot was a fraction of a millisecond
  away, the request was refused and the list stayed at its first page until you
  scrolled again. Other requests that wait briefly for their slot, such as CI
  job logs, now also wait the remainder instead of being refused.
- A checkout whose remotes name several repositories, such as a fork with an
  `upstream` remote, now uses the default chosen with `gh repo set-default`,
  as `gh` does. Without a default, the dashboard names the repositories and
  asks you to choose. Before, it showed "Repository unresolved" with a
  misleading connection or coordination failure, and it never recovered.
- `gh-glance --doctor` now reports the repository the dashboard uses and lists
  every git remote. Before, it read only `origin`, so it looked healthy while
  the dashboard had no repository.

## [0.19.3] - 2026-11-12

### Fixed

- A single contradictory rate-limit reading no longer pauses all panes until
  the hourly reset. Rejected budget readings now show a failed budget check
  that retries automatically instead of corrupt coordination state.

## [0.19.2] - 2026-11-06

### Changed

- The fifth section is now named `Events` (`5:Events`) at every width that shows
  a name, in the tab bar, its view title and the help text. Narrow panes no longer switch it
  to a different word (`Status`, earlier `Notices`). Full tab names now fit
  in panes 7 columns narrower.
- A wait that ends in under two minutes no longer counts toward the `Events`
  unread badge. The view still lists it. Each wait is measured on its own, so
  repeated short waits do not add up. Problems, causes that need action and
  longer waits count as before.

## [0.19.1] - 2026-11-04

### Changed

- The tab bar shows full section names whenever they fit the pane, instead of
  switching to short names below a fixed 98 columns. With few counts, full
  names now appear from about 85 columns.
- The short name of the Notifications tab is now `Status` (was `Notices`).

## [0.19.0] - 2026-11-02

### Added

- A fifth section, `5:Notifications` (`Notices` on narrow panes), keeps an
  in-memory history of status events for the pane: automatic waits, failed
  refreshes, Security source notes, refreshes and cleared causes, newest
  first. It starts with earlier recovery transitions from the shared journal.
  The tab shows an unread count, red for problems and causes that need action,
  yellow for waits.
- Notifications reports GitHub's platform status from githubstatus.com:
  incidents and outages for API Requests, Actions, Issues, Pull Requests, Git
  Operations and Webhooks. It checks every 10 minutes, on opening the view, on
  `r` in the view and when a tab starts failing, spends no GitHub API quota,
  runs only for `github.com`, and is off with `GH_GLANCE_GITHUB_STATUS=off`.
  An incident posted without a component is a problem only when its name
  names something the dashboard shows; otherwise it is listed as information.

### Changed

- Lines above a table now appear only for causes that need you to act, such
  as `gh-glance --doctor` or `gh auth status`. Waits such as "GitHub budget
  evidence is old", `Waiting to update`, `Checked HH:MM`, `cached` ages and the
  Security "not enabled" notes moved to Notifications, so the table no longer
  moves when they start or end.
- The tab bar fits five sections on one row: full names from about 98
  columns, short names below that, digits with counts on narrow panes, and
  bare digits (keeping the Notifications count) below about 30 columns.

## [0.18.1] - 2026-10-31

### Fixed

- A collector that serves several repositories through one provider gives each
  target its own immutable request scope, so one repository's rows can no
  longer be fetched or published under another (#163). Security capability
  backoff is now scoped by host and repository, so one repository's disabled
  feature no longer hides another's alerts or resets its backoff ladder (#165).
- A secondary rate limit no longer blocks a resource until the hourly primary
  reset; it stays under the shared transport cooldown (#164). A transport paused
  after repeated throttles now recovers on `r` or after the primary reset, and
  recovery never shortens a server-supplied Retry-After (#164).
- A GraphQL observer claim no longer delays core-only work, and the reverse
  (#169). Governor waits that change nothing no longer rewrite the ledger (#174).
- Collector Issues and PR results compare as unchanged when their rows are the
  same, so quiet queries reach the quiet cadence instead of polling at the
  floor (#166). Adopting a peer's snapshot updates the local unchanged sentinel
  (#167).
- A Security batch that only replayed capability backoff no longer advances the
  success time or completes webhook refresh work (#168).
- A same-epoch collector reconnect shows Connected again without waiting for a
  newer generation (#170), and followers no longer re-send unchanged snapshots
  (#173).
- The Actions clock advances in collector mode, and collector source age counts
  time spent suspended (#171).
- The inferred display cache is keyed by the repository resolved from the
  remote, so a changed remote in the same directory no longer restores another
  repository's rows (#172). Existing directory-only cache entries start cold
  once.

## [0.18.0] - 2026-10-29

### Added

- Local Focus searches loaded Issues and PRs with `/`, topic words and exact
  number, author, branch and updated-date filters, without extra GitHub requests.
  Optional semantic Focus uses `--jev`, `TYPESAFE_API_KEY` and scoped consent;
  `m` evaluates more loaded candidates. Model calls share a session cap and
  four-second action deadline; results stay in memory. Live provider behavior,
  semantic accuracy and developer benefit remain unqualified or unmeasured.
- Standalone `a` shows exact personal review, assignment and authored-PR
  attention among loaded rows, with explicit 25-item detail batches, unknown
  relationship coverage and refresh/retry controls. Optional `J` metadata
  badges preserve deterministic membership/order; `x` revokes permission.

- Actions `d` opens exact run/attempt/job evidence in standalone mode; `l`
  explicitly captures a bounded failed/timed-out job log. Enter opens the exact
  selected job. Coverage and unsupported proxy/storage limitations are visible.
- Optional CI `J` previews sanitized bounded log text before every send, then
  reports six independent observations with existing original-line evidence.
  `e` selects a clean smaller range; `x` revokes permission and clears active
  log/excerpt/results. Exact GitHub facts stay authoritative; live semantic
  qualification and developer benefit remain unmeasured.

### Changed

- Sutura's protected native-proof pilot records exact checkout evidence and
  selects full native verification for repair proposals and authenticated exact
  repair merges. Ordinary development checks and release publication authority
  remain separate.
- Shared quota protocol 8 upgrades the same ledger path with a private exact
  `.pre-v8.backup`. Restart all gh-glance panes with this version; keep the
  shared quota ledger. Never clear, delete or downgrade it for a version
  mismatch. A future protocol requires updating every pane. Preserve a
  conflicting backup under an unused archival filename before retrying;
  recovery help/doctor reports its exact path. An unverified native connection
  keeps its charge until the ledger's computed uncertainty-window recovery.

### Fixed

- Collector readiness now guarantees shutdown handlers are installed, so an
  immediate stop closes the socket and lock cleanly.
- Attention refresh compares live and cached metadata consistently, so an
  unchanged unknown PR review value cannot invalidate its source binding.
  Real metadata changes still retire the prior view and require explicit restart.

## [0.17.1] - 2026-10-26

### Fixed

- A full debt-group journal no longer pins every pane of an account behind
  "Local coordination accounting overflow". Quiescent groups now merge once the
  journal is half full, after any active probe finishes or expires, so the
  journal can free space for retiring a control receipt. Ledgers already wedged
  in this state recover automatically after upgrading.
- Pasted or multi-character input such as `12` is ignored instead of being read
  as a tab number. Single-digit tab keys are unchanged.
- Webhook events now match configured targets whose repository name differs in
  case from the name GitHub sends, including access-removal events that fence
  cached data. Ambiguity across hosts is still rejected.
- A collector view with an old snapshot shows `Stale` or `Cached` with its
  source age. It shows `Disconnected`, still with that age, only when the
  collector connection or its app authorization is lost.

### Changed

- Updated React to 19.3.0 and refreshed existing tooling/action versions.
  Patched the development-only brace-expansion and Zod vulnerabilities.
- README: Homebrew installation (`brew install juan294/tap/gh-glance`) is
  documented, with a note to use one installation method.
- Development CI monitoring uses Sutura v0.4.0.
- A journal that is genuinely full of unsettled requests reports "Local
  coordination journal is full" with an automatic retry instead of the hard
  accounting-overflow notice.
- `gh-glance --doctor` reports debt-journal occupancy as `debt groups`, and
  for a hard coordination failure, including a ledger that is missing or
  unreadable, names the state file and the `repair`: quit every pane, move the
  ledger, its recovery journal and `registry.json` aside, relaunch.

## [0.17.0] - 2026-10-25

### Added

- Contextual, paginated help with the selected GitHub host and repository,
  complete diagnostics and recovery actions, including in narrow terminals.
- Optional Actions setup checks with `s` in standalone mode: one read-only
  request lists up to 100 workflows, reports incomplete coverage and keeps a
  separate result for five minutes. Press `g` to open the repository's Actions
  page, including from collector and SSH views.

### Changed

- Empty tabs explain what was checked, what the result means and what to do
  next. Saved views, waiting, overdue data and failed refreshes retain their
  actual source-check context.
- README: the provenance note now says the published package is the exact
  tarball tested for the release pull request.
- Development CI monitoring uses Sutura v0.3.9 with a repository-scoped App token.

### Fixed

- Preserve actionable login and local-storage remedies in short terminal panes.
- Distinguish partial or disabled Security coverage from an all-clear result,
  and disclose uncertain check times without inventing freshness.
- Keep setup and browser failures separate from workflow-run results, with
  bounded retries, shared rate-limit accounting and account-change fencing.

## [0.16.2] - 2026-10-03

No change to the dashboard itself: `index.mjs` is identical to 0.16.1. This
release changes how gh-glance is tested and published.

### Changed

- The published npm package is now the exact tarball the release pull request
  tested: CI packs it once, the package and terminal smoke checks run those
  bytes, and the release workflow verifies the tested tree, run, archive digest and
  tarball digests before publishing it with lifecycle scripts disabled and
  pinned Node 22.22.2 / npm 11.21.0. A version collision or an unclear
  registry answer stops publication instead of skipping it.
- Release delivery is checked automatically: registry integrity, npm
  provenance bound to this release workflow, tag and merge commit, and a fresh
  install run on Node 22 and 24.
- CI runs the full suites once, on the release pull request; pushes to
  `develop` and `main` run quick checks or a promotion identity check, and
  coverage runs on a schedule instead of on every push.
- README: the live freshness monitor section explains how to observe the
  default on-demand mode (continuously active Actions only).

## [0.16.1] - 2026-10-02

### Fixed

- When external API use pushes every pane's next request slot past the quota
  reset, panes now show "GitHub quota pacing; retry automatically after reset"
  instead of "Local coordination unavailable ... retry when storage works".
  Deferred background refreshes also get their own notice.
- Heavy API use by other tools on the same account no longer starves every
  pane until the quota resets. Pacing now divides by at most 4 times the
  measured external pressure, while the reserve still stops gh-glance before
  the account runs out.
- Uncertain charges left by dead panes are released one quota window after
  their newest charge, instead of reducing every hour's budget until the next
  reboot.

## [0.16.0] - 2026-10-01

### Changed

- Default to `--background on-demand`: automatically update active Actions,
  check secondary tabs when opened or refreshed, and retain cached results with
  visible source age. Keep `all` and `off` for continuous polling.

### Added

- Add a strict 24-hour freshness monitor with a fixed candidate hash, declared
  pane cohort and cadence, source-clock checks, process-liveness checks, and
  independently captured provider-hold evidence. Earlier monitor manifests
  remain available for diagnostics but cannot qualify a run.
- Add a deterministic 72-hour request and governor oracle with repeated quota
  resets, persistent pane cohorts, interrupted requests, and a completion-write
  retry that reconciles charges without repeating HTTP requests.

### Fixed

- Recover automatically from full or aged quota receipt stores and acquisition
  uncertainty while preserving retained charges and cached data.
- Allow up to three admitted HTTP requests per host while retaining FIFO starts,
  shared pacing, quota reserves and provider backoff. Renew queued lease ownership
  within the original request deadline.
- Keep active Actions progressing while a slower secondary response is in flight.
- Read shared acquisition snapshots consistently during concurrent publication.
- Retain requested collector refreshes through connection setup and welcome.
- Advance the displayed cached source age while secondary views are idle,
  without requesting another observation.
- Preserve diagnostic recovery notices until a matching guarded write proves
  recovery, and tolerate event-clock rollback without discarding journal evidence.
- Preserve bounded Core and GraphQL recovery causes across observer handoffs and
  show the next action and truthful cached source age in normal, narrow,
  no-color, and screen-reader output.
- Let plain `--doctor` inspect a unique cached quota scope without GitHub calls
  or state writes. Report bounded receipt/debt and recovery diagnostics while
  withholding credential and quota fingerprints.
- Keep legacy and interrupted request charges until causal observer evidence
  can retire them; the diagnostic journal does not grant or refund quota.

### Migration

- Restart every pane sharing coordination state with the upgraded binary;
  mixed-version coordination is unsupported.
  An older live transport request must drain before registry migration, and older
  writers are fenced afterward. Retained quota charges are preserved.
- Rolling back to v0.15.2 cannot restore operation against the newer ledger.
  Use a compatible repaired version and retain the current accounting state.

## [0.15.2] - 2026-09-24

### Fixed

- Recover aged incomplete acquisition locks through the same fenced owner
  protocol as the quota governor, so one abandoned lock cannot stop every pane.
- Bound live acquisition claims, fence late owners, and resume the current
  generation after owner loss without publishing stale rows or advancing false
  freshness.
- Keep core-backed tabs progressing during a GraphQL observer failure and
  retry held queries and pending intents automatically after recovery.
- Report acquisition metadata and lock health separately in read-only doctor
  output. Keep the visible acquisition cause across unrelated budget updates,
  show source ages beyond 100 hours, and remove duplicate stale wording. Keep
  incomplete Security observations marked Limited while a retry is scheduled.
- Flush Linux PTY captures and run governor tests separately from the other
  terminal tests to address CI timing failures.

### Changed

- Pin the Sutura CI workflow to v0.3.3 and declare its Node runtime.

## [0.15.1] - 2026-09-17

### Fixed

- **A failed write no longer wedges every pane on the machine.** The shared
  coordination lock is created with `open("wx")` and its owner record written
  afterwards. When that write failed -- a full disk is the usual cause -- the
  empty lock file stayed behind with no owner to test, so every pane, on every
  request, reported "Coordinating with your other panes" until the file was
  deleted by hand. A failed release (the rename can fail on a full APFS volume)
  left a complete record naming a live owner that then waited on itself. Lock
  creation now removes exactly what it created on any failure, a release that
  cannot rename falls back to unlinking its own record, an acquirer that meets
  its own record releases it, and an unreadable lock or recovery marker that has
  gone untouched for ten seconds is quarantined through the same double-checked
  protocol dead-owner locks already use -- which also clears the files 0.15.0
  panes have already left behind.
- **`--doctor --probe` names why the governor is unavailable.** The API
  governor line read `unavailable` for a lock nobody released and for a state
  file that failed validation alike, and those are fixed in different places.
  It now reads `unavailable (busy)`, `unavailable (corrupt)`, and so on.

## [0.15.0] - 2026-09-15

### Added

- **Equivalent panes now share one acquisition.** A private, bounded
  authorization-partitioned store elects one producer for each due canonical
  query and lets local followers adopt its validated generation. Conditional
  validators, last-known-good rows, pagination state, source timestamps, and
  capability evidence survive compatible restarts without treating cache reads
  as fresh GitHub observations.
- **An optional foreground collector can serve local or SSH-carried clients.**
  `--serve --config`, `--connect local`, `--collector-stdio`, and `--connect
  ssh:<alias>` reuse the same governor and acquisition engine through bounded
  Unix-socket/newline-JSON transport. Clients choose only allowlisted targets,
  start no local GitHub request, and never fall back to standalone polling after
  disconnect.
- **Collectors can opt in to durable webhook invalidation.** A loopback-only,
  default-off listener verifies the exact raw body with HMAC SHA-256, persists a
  compact bounded delivery queue before acknowledging it, coalesces duplicate
  work, and requests an ordinary governed refresh. Webhook content is never row
  data or freshness evidence, and missed events remain bounded by quiet
  reconciliation polling.
- **Collectors can opt in to GitHub App installation authentication.** A
  validated provider signs short-lived JWTs locally, mints repository- and
  permission-restricted installation tokens through one bounded native HTTPS
  adapter, and supplies the memory-only token only to its governed `gh api`
  children. Installation and human quota identities remain separate; token
  renewal preserves access identity, while repository or permission changes
  advance an authorization fence.
- **Acquisition diagnostics now report measured work and freshness.** Local
  doctor output distinguishes HTTP attempts, REST 200/304, proven and uncertain
  core/GraphQL units, observer calls, cache hits, joined followers, queue wait,
  active subscriptions, source success/change, and semantic holds without
  exposing internal identity or credential material.
- **A deterministic sustained-efficiency gate and measurement report cover the
  complete topology.** The offline workload advances an injected clock through
  one simulated hour across duplicate/distinct panes and a 3+4 client split,
  then reports sharing, reserve, freshness, queue, process, CPU, and RSS
  evidence. Candidate/baseline percentages are emitted only for compatible
  workload, machine, platform, and runtime evidence.

### Changed

- **Remote receipt and conditional reuse no longer invent freshness.** Source
  success and content change remain separate across 304s, process restarts,
  collector epochs, SSH reconnects, clock skew, and retained cache reads. A
  disconnect preserves visible rows with an honest source-age lower bound.
- **The dashboard cache now retains 32 recent authorization-scoped targets, up
  to 60 rows per tab.** Shared-acquisition storage is separately bounded to 32
  MiB, 512 entities, 32 live targets, and 128 subscriptions, with active targets
  pinned ahead of inactive least-recently-used generations.
- **GraphQL capacity is authoritative and operation-specific.** Issues, pull
  requests, pages, and the shared observer use explicit bounded envelopes and
  reconcile their returned costs. The free `rate_limit` endpoint remains
  diagnostic and cannot admit work or refund a reservation.

### Security

- **Collector, SSH, webhook, and App boundaries fail closed.** Socket and state
  ownership are nonce/inode fenced; protocol frames and queues are bounded;
  webhook secrets and App private keys must be private regular files; SSH uses a
  fixed forwarding-disabled argument vector; App children scrub competing token
  variables; stale generations cannot cross provider or authorization changes;
  and a missing optional Security permission is visible rather than rendered as
  a clean result.
- **The installed npm artifact is checked as an exact five-file CLI.** It
  contains only `index.mjs`, `package.json`, `README.md`, `CHANGELOG.md`, and
  `LICENSE`, keeps `exports: {}`, and exercises installed version, help,
  non-TTY, unknown-argument, collector, bridge, and client contracts. Tests,
  fixtures, credentials, keys, webhook secrets, and configuration/state files
  remain outside the tarball.

## [0.14.1] - 2026-09-08

### Fixed

- **A folder with no git remote opens in setup, not in a coordination wait.**
  The onboarding prompt (`No GitHub remote found -- press Enter to create one`)
  was only ever produced from a `gh` error, and with no remote there is no host
  to verify an identity against, so no `gh` command ever ran: the dashboard sat
  on "Can't coordinate API use -- retrying" and "waiting for API budget…" for a
  repository that did not exist. The target is now decided before any
  coordination -- no remote, no `--repo`, no `GH_REPO` means setup -- and
  `--doctor` says so in the same words instead of reporting an unavailable
  identity.
- **An upgrade no longer stalls on a ledger that never recorded a budget for a
  resource it charged.** A 0.12-era file whose panes only ever observed GraphQL
  holds core reservations with no core budget to date them by, so the migration
  reported "older spend cannot be settled or waited out" -- a hold with no
  deadline, on every launch, forever. Each reservation records the epoch it was
  admitted against; that epoch's reset now serves as the deadline, and a window
  that ended weeks ago clears at once.

## [0.14.0] - 2026-09-07

### Added

- **`--background all|off`.** `off` never requests data for a tab you are not
  looking at. Its tab-bar count keeps the last known value and ages visibly, and
  switching to the tab fetches it. `--doctor` reports the setting alongside the
  projected demand it changes.
- **`R` resynchronizes the current tab.** One generation without cached
  validators, and the only key that clears a negative capability backoff -- so
  an endpoint that answered "not enabled" can be re-asked on demand. Still
  subject to the budget and the secondary cooldown.

### Changed

- **The refresh floor is a floor, not a frequency.** A tab whose content is
  unchanged twice in a row slows to 30 seconds (60 for Security), Actions with a
  running or queued job is checked every 5, and an inactive tab is considered
  every `max(12 x floor, 120s)` -- 300s for Security. An error or an unreadable
  payload never counts as an unchanged observation, so a tab that cannot be read
  is never slowed down for looking quiet. The one shared active floor and
  rotating four-floor background slot could not express any of that, and only
  Security ever slowed at all -- after a single unchanged poll, on a rule that
  applied to nothing else.
- **`r` sends cached validators instead of throwing them away.** It remains a
  prioritized refresh that bypasses the scheduled deadline and the tab's failure
  ladder, but an unchanged tab now answers `304` and spends nothing -- the case
  where the key is most likely to be pressed. Dropping validators is `R`. A
  press arriving while automatic work that predates it is running schedules
  exactly one follow-up rather than being lost, and further presses coalesce
  into it.
- **Actions asks for one request, not two.** The runs list carries each run's
  workflow name, so the workflow catalog became a conditional fallback for runs
  that have none, cached for 15 minutes and separately admitted. The request is
  also a stable 60-row variant rather than one derived from the pane's height,
  so two differently sized panes ask the same question and can reuse each
  other's validators. A catalog that cannot be read leaves the run list intact
  with a missing or last-known name rather than blocking CI status.
- **Issues and Pull Requests load one 50-row page and page on demand.** The
  first paint used to walk to 150 rows -- three requests for a pane showing
  about twenty. Scrolling within ten rows of the end acquires exactly one more
  page, capped at 150 rows, and repeated scrolling coalesces into a single
  request. Rows carry truthful `totalCount`/`hasNextPage` markers, duplicates
  across pages are removed, and a page from a traversal whose first page changed
  underneath it is rejected rather than joined onto the new one.
- **`--doctor` reports a projected demand range.** The old line printed one
  fixed figure as "this config spends", which read as a measurement; the cadence
  now depends on what the repository is doing, so the report gives the range and
  labels it a projection. Actual charges remain in the API governor section.

### Fixed

- **A separately admitted request was refused every single time.** Any second
  request inside one tab fetch -- a later list page, the workflow catalog --
  asks a moment after the tab's own grant advanced the shared lane, so the
  governor answered with a slot a fraction of a second away. That answer was
  treated as a refusal, which meant paged lists never paged and workflow names
  never arrived. A named slot within a two-second bound is now waited out and
  revalidated; a longer gap still declines, and a slot the request decides not
  to take is released rather than left reserved against the budget.
- **Scrolling toward the end of a list re-fetched the same page.** The demanded
  page count was computed and stored, then dropped by the Issues and Pull
  requests tab definitions one call short of the fetcher, so a longer list could
  never be paged into at all.
- **A refresh keypress arriving during a fetch was replayed as the stronger
  key.** The queued handoff always resynchronized, so `r` dropped its validators
  whenever it happened to land while an automatic poll was in flight. The queue
  now carries which key was pressed.
- **A pane running an older build no longer makes the shared ledger
  unreadable.** A pending request records exactly what its tab costs, so
  changing that cost made every file written by a still-running older pane read
  as corrupt -- discarding the leases and unsettled spend the restart boundary
  depends on. Such a file is now recognized as older and adapted: its
  differently priced pending requests are dropped, and every lease, budget and
  unsettled charge is kept.

## [0.13.3] - 2026-09-07

### Changed

- **An upgrade hold now says whether it will clear or is stuck.** Two different
  states shared the message `Upgrade waiting for legacy quota reset`: one has a
  deadline and ends by itself, the other holds unsettled spend with no reset
  recorded to wait for and never clears. The second now reads `Upgrade blocked:
  older spend cannot be settled or waited out`, and the troubleshooting table
  gives its recovery -- quit every pane and delete the leftover
  `rate-governor-v1-*.json` files. Sharing one message meant a permanently
  blocked pane looked like a temporary wait.

## [0.13.2] - 2026-09-07

### Fixed

- **"Upgrade waiting for legacy quota reset" could never clear.** A pane holding
  a pre-0.12.0 ledger with unsettled GraphQL charges waited on a deadline that
  did not exist, so the message stayed for as long as that file was present --
  weeks, in one case, long after the quota windows it was waiting for had ended.
  Migrating such a ledger deliberately drops its budgets, because their numbers
  came from `/rate_limit` and were never spendable capacity; the reset times
  recorded alongside them are still facts about when those windows closed, and
  are now read as the deadline they always were. Reading a reset is not the same
  as spending against it. Affected panes clear themselves on the next launch.

## [0.13.1] - 2026-09-07

### Fixed

- **Upgrading from 0.12.0 no longer leaves every pane unable to coordinate.**
  0.13.0 moved the coordination protocol from version 3 to 5 but could migrate
  only version 1, and unlike earlier protocol changes it kept the state file in
  the same place. A pane upgrading therefore read its own file, could neither
  validate nor migrate it, and reported unusable coordination state on every
  launch from then on -- the read happens before any write, so nothing ever
  replaced the file. Versions 2, 3 and 4 now upgrade in place, keeping the
  unsettled charges and observed budgets they hold. A file from a *newer*
  protocol is still refused, which is the recoverable direction: the newer build
  is still there to rewrite it.

- **Diagnostics and manual actions no longer pace as though they spent their
  worst case.** Work is admitted against the most it could cost, and the
  difference is returned once the real cost is known. That return was wired
  into only one of the two settlement paths, so every `--doctor` probe and
  manual operation kept paying for capacity it had not used, delaying later
  requests for no reason.

## [0.13.0] - 2026-09-06

### Changed

- **Upgrading requires restarting older panes, and may wait for a quota reset.**
  The coordination protocol moved from version 3 to 5. A pane still running an
  older build holds a lease this one refuses to coordinate against, so it must
  be closed; if that pane left API charges it never settled, admission waits for
  the affected quota window to reset before spending against a counter it cannot
  account for. Both are conservative on purpose, and both clear on their own.
- **A slow or failed budget observer no longer holds up the other resource.**
  Core and GraphQL are claimed, published and retried independently. What still
  couples them is the shared transport permit and any account-wide hold, which
  are enforced where they belong.

### Added

- **Secondary rate limits back off on a bounded ladder.** A `Retry-After` the
  server supplies is honoured exactly, in seconds or as an HTTP date, and
  concurrent holds merge by maximum so a shorter error cannot shorten a longer
  hold. Without a supplied deadline the client waits 60, 120, 240, 480 then 900
  seconds by consecutive throttle; that cap applies only to the delay gh-glance
  chooses, never to one the server asked for. After five consecutive throttles
  it stops choosing and waits for an explicit refresh.
- **A run of manual refreshes yields a turn to a waiting tab.** Manual work
  still outranks background polling, but after three consecutive grants an
  active tab that has been waiting goes next, so holding `r` can no longer
  starve the rest of the dashboard.

### Fixed

- **A permission error no longer pauses every pane.** A 403 carrying no
  rate-limit headers and no secondary-limit marker is a permission failure, not
  a throttle. It previously held the shared transport, so one repository the
  token could not read stalled every pane using that account.
- **The external-use estimator can come back down.** When other clients were
  busy, gh-glance would raise its estimate of their share and then keep pacing
  against it: each sampling window closed on publication even when the sample
  was too small to reconcile, discarding the local accumulation that would
  eventually have made one. A window now closes only when it actually
  reconciles, and a new quota window starts from no assumed external use rather
  than inheriting the previous window's ratio.
- **A request that cost nothing no longer paces as though it had.** Work is
  paced by the cost it reserves, which is a worst case. A conditional request
  answered `304` spends nothing, and cancelled work spends nothing at all -- the
  unused pacing is now returned instead of leaving the next request waiting out
  a slot nobody used.
- **Older coordination files are readable again.** The version 3 to 4 change
  altered the file's shape, and the legacy reader recognised only the version
  number, so every file an older pane had actually written was rejected as
  corrupt -- exactly the file the restart boundary has to read to see that an
  older pane is still running.

## [0.12.0] - 2026-09-06

### Added

- **Panes sharing a GitHub account now share one API budget.** Quota is keyed by
  the verified principal and access by the effective credential, so two tokens
  for the same account coordinate as one instead of splitting the budget in
  half. A shared transport permit serializes HTTP starts across panes, and the
  bootstrap allowance is persisted before a request starts, so a crash, restart
  or manual refresh cannot replenish it.

### Changed

- **Issues and Pull Requests use explicit, bounded GraphQL documents.**
  `gh issue list` and `gh pr list` silently routed through GraphQL at a price
  nothing in the codebase could name -- the budget was debited from a number
  measured by hand once and written into a constant. Both now use fixed,
  versioned documents with typed variables on stdin, so the query never reaches
  argv and every page declares the cost it is held to.
- **`gh api rate_limit` is no longer a source of spendable GraphQL capacity.**
  A claimed observer that selects only the meter supplies capacity and reports
  what it cost. `/rate_limit` remains a diagnostic, is labelled as one in
  `--doctor`, and is dropped on migration rather than kept as spendable
  evidence.
- **Opening a row spends no API budget.** `gh <kind> view --web` paid a request
  to be told a URL the app already held, and had to refuse the user the page
  when the budget was tight. URLs are admitted -- https only, matching host --
  before reaching the platform opener.

### Fixed

- **Issues and Pull Requests worked only with an explicit `--repo`.** `gh`
  infers the repository from the working directory and GraphQL cannot, so the
  query variables went out half-filled without it.
- **Multi-page repositories leaked a tab reservation on every poll.** Settlement
  summed all page costs even though later pages settle against their own
  reservation, and the resulting over-settlement was rejected as corrupt --
  discarding the budget observations from the only requests carrying real cost
  evidence.
- **The budget observer's own spend was attributed to external consumers**, so
  the governor progressively throttled real work to make room for its own
  probing.
- **A contended registry lock could retract a verified identity**, blanking
  every tab and discarding the ETags that make the next round cheap. Unknown
  and changed are now distinct, and only a proven change discards rows.
- **Bootstrap attempts that never proved a principal were never retired**, so
  the registry filled to its cap behind a captive portal and refused every
  later bootstrap permanently, recoverable only by deleting state by hand.
- **Identity debt transfer wrote the ledger and registry non-atomically**, so a
  crash could orphan a charged receipt or record a debt as transferred to a
  ledger that never received it.
- **A stopped pane held the single machine-wide HTTP permit indefinitely**, as
  it was reclaimed only on owner death.
- **The Open key hint was dead on every tab**, and opening a cache-hydrated row
  did nothing because the cache dropped the row's URL.

## [0.11.2] - 2026-08-31

### Fixed

- **Unchanged Security checks no longer turn a known count red.** A conditional
  alert-source response with no staged ETag write now contributes an empty
  cache update instead of failing with `part.stagedEntities is not iterable`.

## [0.11.1] - 2026-08-31

### Fixed

- **Lagging GitHub rate-limit counters no longer leave REST-backed tabs paused.**
  A same-window observer refresh now keeps the governor fresh while retaining
  the more conservative used and remaining values.
- **Dead request owners no longer delay every shared budget probe.** Their
  uncertain API cost remains reserved, but later probes do not wait 30 seconds
  for requests that can no longer complete.

## [0.11.0] - 2026-08-30

### Fixed

- **Manual refresh now owns exactly one fresh Actions batch.** It replaces the
  due active-poll deadline, queues once when an automatic batch is already in
  flight, and coalesces repeated `r` presses while that forced batch runs. This
  prevents both a lost manual refresh and an immediate duplicate automatic
  request.
- **Reset recovery no longer strands a pane that lost shared probe ownership.**
  When the winning pane publishes between a waiter's bounded inspection and
  its final snapshot, the waiter now adopts that locked, fresh, claim-free
  publication instead of sleeping until the next control interval. A data wake
  that saw the old held epoch can no longer leave its active tab on that stale
  deadline after the new safe epoch is published.

### Changed

- **The shared governor now follows authoritative response counters.** Core
  observations come from conditional endpoint headers and one shared `/user`
  observer. The free `rate_limit` GraphQL counter is now documented as a known
  open-loop input, not as an authority: live GraphQL response headers can move
  while that endpoint remains unchanged.
  Response accounting and reservation settlement now commit atomically, so
  concurrent panes cannot double-charge, move an owner-established epoch, or
  overwrite a newer budget sample.
- **Unchanged Actions and Security checks no longer consume REST quota.** The
  dashboard now revalidates each REST endpoint with its cached ETag, while a
  manual refresh still requests fresh data and new Actions runs still appear.
- **The footer stays calm while checks follow their safe schedule.** Scheduler
  holds now remain Watching, grant and reset details use coarse relative
  minutes, and a wait caused only by other local panes says `sharing N`.
  Detail or stale text stays inside a fixed state region so key hints do not
  move. Staleness also follows each tab's admitted request cadence.
- **GraphQL tolerates one unusable minute sample without a false hold.** Its
  available observation remains probe-owned and fails closed after two missed
  samples, but freshness does not make that counter accurate. The
  response-header-backed core resource keeps its shorter freshness limit.

## [0.10.0] - 2026-08-19

### Fixed

- **Concurrent panes preserve a core hard reserve instead of slowing all the way
  to exhaustion.** Local panes on one GitHub host and account now share atomic
  grants, worst-case reservations, and one budget probe. gh-glance starts no
  core request when its latest fresh, conservatively debited authoritative
  sample cannot pay for it outside the final 20%. GraphQL work is locally paced
  from its declared cost and the available `rate_limit` sample, but that sample
  is not authoritative. Missing, corrupt, locked, or unwritable coordination
  fails closed. REST exhaustion does not stop a GraphQL tab that its current
  probe permits, and manual refresh cannot bypass the hold.

### Changed

- **Startup, reset, polling, and status now reflect the shared safe schedule.**
  Stable pane phases spread startup and post-reset work, active checks precede
  one rotating background check, and the old 60-second pacing ceiling is gone.
  The active footer reports an explicit semantic state. Startup and manual
  Checking animate while admitted; adapted automatic checks and non-working
  states stay static. The next-grant detail names one current grant, not a
  recurring interval.

## [0.9.1] - 2026-08-11

### Fixed

- **Package-boundary verification supports npm 12.** The release test accepts
  both npm 11's array-shaped `npm pack --json` result and npm 12's
  package-name-keyed result, so the existing OIDC publication workflow can
  verify the CLI-only package boundary before publishing.

## [0.9.0] - 2026-08-11

### Added

- **Security keeps a bounded priority view when newest pages fill.** Dependabot
  and code-scanning sources add critical/high lanes only when their newest 100
  open alerts fill the base page, then merge and de-duplicate the result. A `+`
  marker stays explicit when any lane fills; the app never claims an unbounded
  repository is complete.
- **Adaptive polling models both GitHub budgets separately.** Declared REST and
  GraphQL costs, including failed calls, feed the safer interval without
  lowering the configured refresh floor. `--doctor` reports the same model.
  Later validation established that only REST now has an authoritative
  response-counter feedback loop.
- **Terminal state has explicit non-colour and linear-rendering channels.** A
  stable ASCII `x` marks fetch failure, selected rows include `selected` in
  their accessibility label, narrow errors begin with the recovery action, and
  short help always retains Quit, Refresh, and the full-help command.
- **PTY child-process coverage is available as an informational signal.**
  `npm run test:coverage:runtime` summarizes observed `index.mjs` functions on
  scheduled/manual coverage runs without adding a threshold or release gate.

### Changed

- **Dashboard recovery state is account-scoped and safe across panes.** Cache
  version 2 includes `GH_CONFIG_DIR`/`hosts.yml` identity and one-way digests of
  supported token variables, rejects the old unscoped cache, and uses bounded
  locked three-way merges so simultaneous panes preserve unrelated targets,
  tabs, and width choices. Successful quiet polls checkpoint freshness on a
  bounded cadence.
- **Settled automatic polling is visually quiet.** `Fetching` is reserved for
  startup/manual work, unchanged Security observations slow to a 60-second
  cadence, and cache-hydrated tabs clear their initial loading state.
- **Mouse reporting is opt-in through Width mode.** Press `w` before dragging a
  header divider; outside that mode the terminal keeps ordinary mouse behavior.
- **The npm package is explicitly CLI-only.** The executable remains supported,
  while package-root and deep JavaScript imports now fail through `exports: {}`.

### Fixed

- **Manual Security refresh now clears every source backoff after the in-flight
  guard admits the request.** Re-authenticating and pressing `r` cannot leave a
  previously failed source silently asleep.
- **Concurrent persistence no longer loses a later update.** Same-target tabs
  merge independently, and both cache and width writers adopt the merged disk
  snapshot before their next save.
- **Selections stay attached to visible items as lists change.** Insertions
  above a row reconcile the viewport without opening a different item; a missing
  item clears selection instead of selecting a replacement.
- **Quitting aborts in-flight `gh ... view --web` children.** The app no longer
  waits for a stalled browser-open command after terminal teardown begins.
- **Row failures reset only when row content changes.** Unchanged parent renders
  no longer clear an error boundary, while corrected data can recover in place.
- **Status hints now describe only controls that can act.** Empty lists do not
  advertise movement or opening, compact layouts do not advertise width mode,
  and Security does not advertise an unsupported open action.

## [0.8.0] - 2026-08-11

### Added

- **Last-known-good dashboard rows now survive process restarts.** Successfully
  parsed Actions, Issues, Pull Requests, and Security state is stored in a
  private, target-scoped cache. It retains five recent targets and 60 rows per
  tab, ignores corrupt or unwritable state, and never stores credentials.

### Changed

- **Development tooling was refreshed.** The paired CodeQL actions now use
  4.37.6, and the development-only `globals` lock entry is 17.9.0.

### Fixed

- **Status updates no longer accumulate old footer lines during prolonged rate
  limiting.** The dashboard leaves the terminal's physical bottom row as a
  scroll guard while preserving incremental rendering.
- **Restarting during a live rate limit no longer shows an empty dashboard.**
  Cached rows remain visible below the current error with an explicit `stale`
  age, while repository targets remain isolated.
- **Blind Security refreshes preserve known alerts.** A failed observation
  cannot replace last-known-good Security rows with a false empty result, and an
  identical healthy response clears the warning after recovery.

## [0.7.0] - 2026-08-10

### Added

- **Full-table columns can be resized with a mouse or keyboard.** Visible header
  grips support left-button dragging, while `w` opens a keyboard width mode for
  one- and five-cell adjustments and selected-column or active-tab resets.
- **Width choices persist automatically per user and per tab.** Only deviations
  from the built-in defaults are stored, so resetting a column or tab cleanly
  returns it to the source-controlled layout.
- **`gh-glance` now widens its own poll interval when the API budget is
  draining.** The rate limit is per token, not per process, so several panes
  spent one budget while each throttled as though it were alone: seven panes
  exhausted a 5,000/hour REST limit in under half an hour (measured 8,500
  calls/hour). Each pane now reads `gh api rate_limit` once a minute -- a probe
  that does not itself count against the limit -- infers how much of the budget
  is its own by comparing its spend against the token's total, and slows down to
  fit, up to a 60-second ceiling. A single pane is unaffected and stays at 5
  seconds. The status bar shows `throttled 18s` whenever the interval has
  widened, and `r` still refreshes immediately.
- **`GH_GLANCE_REFRESH` sets the poll interval for every pane in a shell.** Same
  2-3600 second range as `--refresh`, which still takes precedence.

### Changed

- **Oversized saved widths fit safely in narrower panes.** They are temporarily
  reduced toward the defaults when the stock full table fits, without changing
  the saved preference; widening the pane restores the preferred widths.
- **Terminal mouse reporting is released on every cleanup path.** Clean quit,
  signals, crashes, and the interactive remote-setup handoff disable button and
  SGR reporting before the primary screen is restored.

### Fixed

- **The cost model understated the Actions tab by half.** `gh run list` issues
  two REST requests, not one -- `GET /actions/runs` and
  `GET /actions/workflows` -- so a pane on Actions costs about 1,620 requests an
  hour rather than the 900 `--doctor` reported, and roughly three panes fill an
  hourly budget rather than five. The figure was wrong in `--doctor`, in the
  README's per-tab table, and in ADR 0001's request count. Measured with
  `GH_DEBUG=api`; the projection and the new throttle now read one shared table.
- **`--doctor` reads the API budget from the right server.** `gh api rate_limit`
  was the one `gh api` call sent without `--hostname`, so with
  `--repo host/owner/name` the reported budget came from github.com while every
  other call went to the tenant. A rate limit is per token *per server*, so the
  two figures belong to unrelated limits.

## [0.6.1] - 2026-08-06

### Security

- **The GraphQL repository-resolution check no longer risks catastrophic
  backtracking.** CodeQL flagged `isUnavailable()`'s `.*`-joined pattern as
  worst-case superlinear over the repository name `gh` echoes back verbatim in
  its error text -- attacker-influenced input reaching a vulnerable regex. It
  is now two fixed-substring checks with the same matching behaviour and no
  backtracking risk.

### Added

- **The status bar shows gh-glance's own version**, right-aligned in the
  lower-right corner the way lazygit's footer does. It is dropped on narrow
  terminals rather than left to compete with the `Quit` hint for space.

## [0.6.0] - 2026-08-06

### Added

- **An interactive missing-remote onboarding prompt.** Starting gh-glance in a
  local repository with no remotes now offers to hand off to the user-confirmed
  interactive `gh repo create` flow, while keeping quit and explicit `--repo`
  paths visible. Declining the prompt makes no repository change.
- **Failure-triggered account and repository context.** After an ambiguous
  repository-access failure, gh-glance performs read-only active-account and
  repository checks through `gh`, and `--doctor` now includes a `Repository
  access` probe.

### Fixed

- **Clean no-login failures now explain the delegated authentication path.**
  Previously these were unclassified raw `gh` errors. They now direct the user
  to login or authorization evidence through their own `gh` configuration and
  remain retryable.
- **Inaccessible repository errors now converge on honest wording.** Actions'
  REST 404 and Issues' GraphQL repository-resolution failure described the same
  inaccessible target through unrelated messages. List tabs now say “not found
  or inaccessible” without claiming whether the target is missing or private.

## [0.5.1] - 2026-08-04

### Changed

- **The blank-icons hint waits for a start that is actually stuck.** It shipped
  in 0.5.0 on the loading line unconditionally, so every start put a line naming
  an environment variable in front of everyone for the second or two the first
  fetch takes -- a dim `loading actions…` reads as "working", the same line with
  a remedy attached reads as a warning about a problem you do not have. It now
  appears only once a first fetch has been running 3s, which is past the slow end
  of what `gh run list` costs on the tab you land on (measured: 1.4-3.0s after
  the first frame, against 0.6-1.1s for the other three tabs). An ordinary start
  never shows it; a pane of blank boxes that is genuinely waiting still explains
  itself.

## [0.5.0] - 2026-08-04

Findings from a cross-functional audit, filtered hard: everything that would
have added a release gate, a branch-protection rule or more test-harness
machinery was rejected outright. What is left is behaviour you can see.

### Added

- **`?` shows the keys without leaving the dashboard.** Paging, `j`/`k`,
  `Shift+Tab` and the cursor timeout existed only in `--help` and the README --
  and because this is a full-screen app, reading `--help` meant quitting it
  first. Any key closes the overlay. `--help`, the overlay and the status-bar
  hints are now generated from one table, so a binding cannot go missing from one
  of them.
- **The panel names the repository** when it was chosen explicitly through
  `--repo` or `GH_REPO` -- `╭─ Actions · acme/widget ─`. With several panes open,
  or after changing directory, nothing on screen said which repository a pane was
  watching. Dropped before the tab name when the pane is too narrow for both.
- **`--doctor` reports API budget**: REST and GraphQL headroom straight from
  GitHub, plus what this configuration will actually spend per hour. The steady
  cost is not small and was invisible -- roughly 2,200 REST requests an hour at
  the default refresh with the Security tab open, about 44% of a personal token's
  allowance, and `--refresh 2` projects past the limit outright. `gh api
  rate_limit` does not itself count against the limit.
- **Native test coverage is measured and reported.** `npm run test:coverage`
  runs the unit suite under Node's built-in coverage, and a nightly workflow
  publishes the figure to the portfolio endpoint. The delivery script fails
  closed on purpose: every input is required and a parse failure is an error
  rather than a reported zero, so a broken producer cannot quietly claim perfect
  coverage. Not wired into branch protection -- it reports, it does not gate.
- **A first-run hint when icons may be blank.** Without a Nerd Font every status
  icon renders as an empty box, which reads as a broken program rather than a
  missing font, and the fix was documented only in places you had to quit to
  read. Shown for the second the first fetch takes, and only when the Nerd glyphs
  are actually in use.

### Fixed

- **The `stale` indicator no longer fires on a repository that is simply quiet.**
  Freshness was recorded only when the payload *changed*, and the whole point of
  the poll loop is that an unchanged payload short-circuits before that write --
  so on any calm repo the timestamp froze and the status bar accrued a growing
  `stale 2h13m` while every poll was succeeding on schedule. It now records the
  last successful *poll*. The warning fired loudest in the one state that was
  completely healthy, which is the fastest way to teach someone to ignore it.
- **A tab whose fetch keeps failing no longer animates forever.** `setData` only
  runs on success, so a tab that never succeeded stayed in its first-load state
  permanently: the spinner ran at full rate for the life of the process while the
  body rendered "loading actions…" directly above the error explaining that it had
  failed. Measured at 7.8% of a core and 9.8 MB/hr of terminal writes,
  indefinitely, triggered by something as ordinary as closing a laptop lid.
  Motion now means "still working"; the error line means "not working".
- **`Enter` is guarded against key repeat.** Holding it down spawned a
  `gh <kind> view --web` per repeat event -- roughly thirty a second -- each
  opening another browser tab. The `r` key beside it had this guard all along.
- **The status bar adapts to narrow panes.** It was the only band that did not:
  the table swaps to a compact header, the tab bar to short labels, the panel
  edges drop their labels, and the status bar just let ink truncate. Because each
  hint truncates individually the loss was silent -- at 45 columns the bar read
  `Move: | Open:  | Refresh |Quit:…`, dropping the arrows, `Refresh`'s key, and
  most of `Quit`, which is the one hint someone stuck in a full-screen app needs.
  It now falls back to `↑↓ Ent r q`, which keeps every key.
- **`--doctor` no longer prints the value of environment variables it was never
  told about.** It discovers every `GH_*`/`GITHUB_*` variable that is set, and
  printed the value of any whose *name* did not end in `_TOKEN`/`_SECRET`/
  `_PASSWORD`/`_KEY` -- so `GH_APP_PEM` (an entire RSA private key) and
  `GITHUB_OAUTH` were reproduced in full, in the one report that says it is safe
  to paste into a bug report. Printing a value is now opt-in and the list is
  curated; anything discovered reports `set` or `not set`.
- **`--doctor --verbose` produces the log it advertises.** argv was applied to
  runtime state in two places and they had drifted, so the doctor path silently
  dropped `--verbose`, `--refresh` and `--tab`. There is one application site now.
- **The 60s cursor clear no longer costs you your place.** Clearing the selection
  left the scroll offset behind, and the next arrow key seeded from the top of the
  list -- so scrolling to row 80 of 150, reading for a minute and pressing down
  put you back at row 1, with no scroll animation to notice. Movement now seeds
  from what is on screen.
- **`safe()` sanitizes non-string input.** It returned early for anything that
  was not a string, skipping both the control-character strip and the length
  clamp -- the guarantee was being provided by GitHub's schema rather than by the
  function that claims to provide it.
- **The `!` "CI is red" marker stays in the tab bar**, where a label anchors it,
  instead of also being interpolated into the frame's bottom edge as `4 of 4!`.
- **A blind Security tab no longer reports a confident zero.** When all three
  alert endpoints fail -- an expired SAML session, a token without
  `security_events`, an org OAuth restriction -- the tab rendered
  `4:Security (0)`, byte-identical to a genuinely clean repository, on the one
  surface where a false all-clear is the worst available answer. It now reads
  `(?)`. A repository that simply has Advanced Security switched off is a
  different thing and stays quiet, because that is an answer rather than an
  absence of one.
- **A failing tab backs off instead of re-spawning `gh` every tick.** The three
  list tabs had no backoff at all, so a wedged tab launched a subprocess every
  five seconds indefinitely -- 720 an hour against a token already refusing --
  and rate limiting was deliberately excluded from the ladder that did exist,
  which had it backwards: GitHub's secondary limiter keys on sustained rate
  against a limited *token*, so hammering can turn a self-clearing limit into a
  longer block that also hits `git push`. Measured: two `gh run list` calls in
  forty seconds where there were eight. The `r` key bypasses and clears the
  backoff, because a refresh that silently declines to refresh would be worse
  than no key at all.
- **Errors on the Actions, Issues and PR tabs say what to do.** They rendered raw
  `gh` stderr while the Security tab one across had been classifying the same
  failures into remedies all along. An expired token now reads "GitHub
  authorization failed -- try `gh auth login` or `gh auth refresh`". Unclassified
  failures still show their real message: inventing a remedy for something
  nobody recognised would be worse than showing what happened.
- **Bidi override characters are stripped from remote text.** `U+202A`-`U+202E`
  and the isolates measure as zero columns, so they cost no width and survived
  truncation -- one `RLO` in an issue title makes the rest of that cell render
  reversed on any terminal with bidi reordering, which is the same "the row does
  not show its data" failure the control-character strip already prevents.
  Deleted rather than replaced with a space, because they measure zero and a
  space would shift every cell to its right. Genuine RTL, `LRM`, emoji, ZWJ
  sequences and CJK are untouched.
- **`REPO_PATTERN` rejects `owner/..`.** It reached the API path, and `gh`
  forwards the dot segment unnormalized, so GitHub resolved it to a different
  endpoint than the one intended. Names that merely contain or start with a dot
  -- `owner/.github` -- are still valid.
- **Backoff deadlines use a monotonic clock.** They measure elapsed time, and a
  laptop resume or an NTP step could hold an alert source in backoff for an hour
  of apparent time that never passed. Staleness deliberately stays on wall-clock
  time, because a sleep gap is exactly what it exists to report.
- **A crash no longer orphans `gh` children.** The handlers exited without
  unmounting, so the cleanup that aborts in-flight subprocesses never ran. Both
  the crash output and the `--verbose` log are now redacted, like `--doctor`
  already was -- all three are artifacts users are told to attach to bug reports,
  and `gh` error messages quote the URL they failed on.

### Changed

- **The spinner runs at 200ms rather than 100ms.** It is the single largest CPU
  term in the app, because every frame makes ink rebuild and diff the whole
  output string: measured 7.8% of a core at 100ms against 3.9% at 200ms, on a
  0.33% idle floor. The motion is load-bearing -- it is the only thing separating
  an executing run from a queued one -- so it is slowed, never stopped.
- **Only an executing Actions row receives the spinner frame.** It went to every
  visible row, so a prop changing several times a second defeated row
  memoisation for all of them: 7,960 row renders over 20 seconds against 238.
- **The panel names the repository** when it was chosen explicitly via `--repo`
  or `GH_REPO` -- `╭─ Actions · acme/widget ─`. With several panes open, or after
  changing directory, nothing on screen said which repository a pane was watching.
  It is dropped before the tab name when the pane is too narrow for both.
- **Column density is decided per tab.** One global breakpoint meant the widest
  tab decided for the narrowest: Pull requests needs 61 columns and Security only
  44, so Security dropped two columns a full 17 columns before it had to. Only
  one tab is on screen at a time, so there is nothing to be inconsistent with.
- **Below 24 columns the pane says "too narrow"** instead of rendering a table
  that cannot fit. Under that width even the compact columns overflow, which
  hard-wraps every row and drives ink into repainting the whole screen each
  frame -- reachable just by dragging a sidebar narrow. Widening recovers
  immediately.
- **The Security tab collapses its not-enabled notes into one line.** Each
  unavailable alert source took a full row above the column header, so any
  repository without Advanced Security permanently spent two rows -- about a
  tenth of a twenty-row pane -- restating a fact that will never change, on the
  tab meant to make real alerts stand out. Failures that are not "not enabled"
  keep their own lines, because those are actionable and transient.
- **Alert ordering is pinned rather than left to each endpoint's default.**
  Severity ranking runs over one page, so the page boundary decides what can be
  ranked at all -- a critical alert sitting past it was never fetched, and the
  pane showed "100+" with a screen of moderates. Newest-first at least makes the
  cut deterministic.
- **`-v` is no longer an alias for `--version`.** This CLI also has `--verbose`,
  so `gh-glance -v 2>log` -- what you type when you want the log -- printed a
  version string and exited 0. The argv surface exists to make typos fail loudly,
  and this was the one flag that failed quietly. `--version` is unaffected.

### Documentation

- **Corrected a claim this project made about itself in 0.4.0 and repeated in the
  0.4.1 release notes.** The status bar's `↑↓` glyphs were described as "a
  deliberate, tested exception" whose double-width rendering "fails loudly" under
  `npm run test:pty`. No such assertion exists or could: each hint truncates
  individually, so the failure mode is silent text loss rather than overflow, and
  at 80 columns the panel border is 79 cells against a 54-cell status bar, so the
  bar never sets the maximum a width check would measure. The glyphs are fine;
  the guarantee was not real, and a comment asserting coverage that does not
  exist is worse than an acknowledged gap.
- The README no longer claims every run state has a distinct glyph under
  `NO_COLOR`. Timed-out, action-required and running share one, as do skipped,
  neutral, stale and queued. The tab bar's `!` marker is what actually answers
  "is CI red" without colour, and it does.
- `eslint.config.js` no longer describes an inline `exhaustive-deps` suppression
  that has never existed; the rule is now an error, which it can be precisely
  because there is nothing to suppress.

## [0.4.1] - 2026-08-04

Two fixes to the interactive surface: a selection marker that outlived its
usefulness, and a key hint that named the wrong keys.

### Fixed

- **The row cursor clears itself after 60s without movement.** Once you pressed
  a movement key the selection marker stayed on screen until you quit, so a pane
  left in the corner of a screen sat there marked at something you had stopped
  caring about an hour ago. Any movement key rearms the timer; expiry clears the
  cursor on every tab, not just the visible one.
- **The `Move` hint in the status bar reads `↑↓` rather than `jk`.** The hints
  are otherwise strictly width-1 ASCII, because East-Asian-Ambiguous glyphs
  measure as two columns in ink's width model and overflowed an 80-column
  terminal once before. The arrow pair is a deliberate exception: the pty suite
  asserts the rendered frame stays inside the terminal width, so a font that
  renders them double-width fails there loudly instead of shifting columns
  silently.

## [0.4.0] - 2026-08-04

Correctness on GitHub Enterprise and Enterprise Managed Users tenants, and a
diagnostic command built to settle what a bug report cannot describe. The two
enterprise entries below are the same failure: the dashboard stating something
confident and wrong, which is precisely what its error classifier exists to
prevent. The rest of the release is a run of layout and interaction fixes.

### Fixed

- **A lapsed enterprise SAML session was reported as "not enabled for this
  repository", and latched for up to an hour.** EMU tenants expire the SAML
  session periodically; while lapsed the API answers 403, which the classifier
  could not tell apart from "this feature is switched off". So the Security tab
  went blank under a false explanation, and the escalating backoff
  (60s -> 300s -> 1800s -> 3600s) kept it that way long after the user had
  re-authorized in the browser. Auth failures -- SAML, SSO, a credential not
  authorized for the org, a missing token scope -- now surface `gh`'s real
  message and take a short fixed 30s retry instead of the escalating ladder, so
  recovery is bounded at about half a minute. A 403 with no auth markers still
  produces the existing note and ladder.
- **On a non-default host the three security-alert endpoints were queried
  against `github.com`.** `gh api` has no `--repo`, so a host-qualified target
  routed the four list-driven tabs to the enterprise host while the alert calls
  went to `github.com`, 404ed, and -- via the defect above -- rendered as "not
  enabled". The Security tab could therefore report that a feature was off for a
  repository whose alerts it had never asked for. The host now travels as
  `--hostname`, and both halves of the dashboard talk to the same server. The
  fixture-log assertions in `test/pty/routing.test.mjs` are the guard against it
  recurring.
- **`Enter` on an Actions row opened the wrong run, or none at all.** Every
  openable row passed its display `number` to `gh <kind> view`, which is right
  for an issue or a pull request and wrong for a workflow run: runs are
  addressed by `databaseId`, a different and global ID space, so a run's number
  is almost never a valid one and the browser got a 404. Runs now open by
  `databaseId`; issues and pull requests are unchanged.
- **The panel's right border could be clipped at the terminal edge.** One
  trailing column is now reserved for it, so the frame closes on terminals that
  treat the final cell as the wrap boundary.
- **The stale indicator reserved its column even when there was nothing to
  say.** An idle dashboard now gives that width back to the table instead of
  holding it empty against a label that only appears after 30 seconds without a
  successful refresh.
- **The spinner jittered against the status icons beside it.** The classic
  "dots" braille set lights only one or two of a cell's eight dot positions per
  frame, and in different corners each frame, so next to the solid circle glyphs
  used for completed runs it visibly wandered rather than holding a centre. The
  replacement lights six or seven dots per frame, reading as a filled blob of
  the same visual weight, and stays width-1.

### Changed

- **The tab bar moved to the top of the pane**, above the table rather than
  below it, with a divider separating the two. Below the table it was being
  missed entirely; the status and key hints stay at the bottom.
- **The rate-limit figures in the README were wrong and are now stated per
  tab.** The documented "roughly 500 requests an hour, about 10% of the limit"
  did not follow from the constants it described. A visible Actions, Issues or
  Pull Requests tab costs about 1,000 an hour (20% of the 5,000/hour
  authenticated limit); the Security tab, being three endpoints rather than one,
  costs about 2,300 (47%). Both figures fall when an endpoint backs off because
  the feature is not enabled, and `--refresh` scales the whole number.

### Added

- **`--repo` accepts `[host/]owner/name`**, the same form `gh --repo` itself
  accepts, so a GitHub Enterprise or EMU data-residency tenant can be watched
  from outside a clone: `gh-glance --repo tenant.ghe.com/acme/widget`. A host
  must contain a dot, which is what keeps `owner/name/extra` a rejected typo
  rather than a silent request to a host named `owner`. The host is validated
  separately from the `owner/name` slug and is never interpolated into a request
  path.
- **`--doctor`**, a reporting command that prints versions, authenticated hosts,
  how the repository target resolved, the relevant environment, and one probe
  per endpoint -- with the exact argv sent and how any error was classified.
  It exits 0 and reports rather than failing when `gh` is missing or the working
  directory is not a repository, and it works through a pipe. Tokens are never
  printed: token-valued variables are reported as present or absent, anything
  token-shaped in captured text is replaced, URL credentials are stripped, and
  no response bodies are included -- so the report is safe to attach to a bug
  report.

## [0.3.1] - 2026-08-04

First release published by CI rather than from a laptop, and the first carrying
an [npm provenance
attestation](https://docs.npmjs.com/generating-provenance-statements) linking
the tarball to the workflow run and commit that built it.

### Fixed

- **The install instructions on the npm page told you to clone the
  repository.** `README.md` ships inside the tarball, and the copy published
  with `0.3.0` still said "Not yet published to npm -- clone + `npm link` is
  the current install path". It was written before there was a package and was
  false the moment one existed. `npm install -g gh-glance` is now the first
  thing the page shows.

### Added

- **Publishing is automatic and credential-free.** Publishing a GitHub release
  builds and publishes from the tagged commit via OIDC trusted publishing.
  There is no `NPM_TOKEN` in the repository and there will not be one: npm
  revoked all classic tokens in December 2025, removed account and package
  management from bypass-2FA granular tokens in August 2026, and removes their
  direct-publish ability in January 2027.
- The release workflow now installs the packed tarball globally and runs the
  binary before publishing, so a dropped `files` entry or a broken bin shebang
  fails the release rather than the next person's install. It also refuses a
  tag that is not reachable from `main` or that does not point at the commit
  being built, and skips a version that is already on the registry rather than
  hard-failing on `E403`.

## [0.3.0] - 2026-08-03

The dashboard stops being read-only: you can now move through the table and open
what you are looking at. The rest of the release is the audit backlog `0.2.0`
deferred — a configuration surface, structural refactors, and the first tests
that drive the real binary under a terminal.

### Added

- **Row selection, scrolling, and opening items in a browser.** `↑`/`↓` or
  `j`/`k` move a cursor, `PgUp`/`PgDn` move a page, and `Enter` opens the
  selected run, issue or pull request. The cursor tracks the item rather than
  the row position, so it stays put as new rows arrive above it rather than
  drifting every few seconds. The marker is a plain `>` sharing the existing
  icon column, so it survives `NO_COLOR` and costs no width.
- **Flags: `--repo`, `--refresh`, `--tab`, `--verbose`.** The tool still takes no
  arguments by default. `--repo owner/name` watches a repository you have not
  cloned, and works from any directory. `--refresh` sets the active-tab interval
  between 2 and 3600 seconds — below two a fetch cannot finish before the next
  tick, so the value would silently stop being real, and it is refused rather
  than accepted. `--tab` picks the starting tab. An unrecognised flag still
  exits 2 rather than being ignored.
- **`--verbose`** writes one line per `gh` invocation to stderr with its duration
  and outcome, for attaching to a bug report. It refuses to start while stderr
  is still a terminal, because the log would otherwise be drawn over the
  dashboard.
- A pty end-to-end harness (`npm run test:pty`). It drives the real binary under
  a pseudo-terminal against a fixture `gh`, and asserts the things unit tests
  structurally cannot reach: that the alternate screen is entered and left
  exactly once, that the cursor is restored, that the final frame is exactly as
  tall as the terminal and never wider, that a narrow pane still draws its
  chrome, that signal exit codes are 143/130/129, and that nothing is left on
  the primary buffer afterwards. It runs in CI as an advisory check.

### Changed

- **Terminal traffic roughly halved.** The renderer now updates only the lines
  that changed instead of rewriting the whole viewport: measured 13,918 bytes
  down to 6,799 on a settled 80x24 pane.
- Rows are memoised and the spinner frame is no longer handed to the three tabs
  that ignore it, so a running workflow animates one glyph instead of
  reconciling every row ten times a second.
- The Actions tab count carries a `!` when the newest run failed, so "is CI red"
  is answerable from any tab rather than only from that one.
- The status bar's key hints are plain ASCII. The arrows, return symbol and
  box-drawing separator it used are East-Asian-Ambiguous, which the renderer
  measures as two columns each — enough to overflow an 80-column terminal once
  selection added a hint.
- The four fetchers are driven by one registry rather than four near-identical
  functions, colours are named rather than repeated as literals, and the
  terminal-size hook is extracted. No behaviour changed.
- Installing from a git URL or a local directory no longer writes git hooks.
- `develop` is now PR-only, admin-enforced, with eight required checks. Its
  previous protection required an approving review that a solo maintainer could
  not give, so every commit had been landing as a direct push and the required
  checks gated nothing.

### Fixed

- **`kill` no longer erases your terminal scrollback.** On `SIGTERM`, `SIGINT`
  and `SIGHUP` the dashboard handed the terminal back to the primary buffer and
  the renderer then repainted onto it — preceded by an erase-scrollback escape,
  so a `kill` threw away the terminal history and left a dead dashboard frame
  behind. Measured at 2,728 bytes on an 80x24 pane. Quitting with `q`, `Esc` or
  `Ctrl+C` was never affected. Found by the new pty harness; present since
  before 0.2.0.

## [0.2.0] - 2026-08-03

First release. `0.1.0` was never published to any registry and was never
tagged, so this is the first version with an artifact behind it.

The bulk of this entry comes from a pre-launch audit that found 118 issues
across architecture, the `gh` data layer, rendering, performance, release
engineering, security, QA and UX. What follows is what changed as a result.

### Security

- **Sanitize untrusted GitHub text at the data boundary.** Every string the tool
  displays — issue and PR titles, run titles, branch names, advisory summaries —
  is chosen by whoever opens the issue or pull request. Ink strips CSI sequences
  but deliberately preserves OSC, SGR and bare C0 control characters, so OSC 8
  hyperlinks (an attacker-chosen clickable URL with no visual tell), carriage
  returns (which overwrite the row above, and could blank a critical alert),
  bells and newlines all reached the terminal. A single multi-line title could
  evict other rows out of the pane entirely. Control characters are now replaced
  at the point the JSON is parsed. Emoji, ZWJ sequences, CJK, combining marks,
  right-to-left text and the tool's own Nerd Font glyphs are unaffected.
- **Remote values can no longer crash the render.** Severity and status strings
  were used directly as object keys, so a code-scanning alert with a severity of
  `constructor` returned a function where a colour was expected and took the
  whole dashboard down — inside the alternate screen, so the stack trace was
  wiped on the way out. Lookups now ignore inherited keys, and each row is
  wrapped in an error boundary.
- Enabled private vulnerability reporting. `SECURITY.md` told reporters to use
  it while it was switched off, so the documented disclosure path accepted
  nothing.

### Fixed

- **A stalled `gh` no longer wedges a tab forever.** Subprocess calls had no
  timeout, and the in-flight guard was only cleared when the promise settled —
  which a hung child never does. That tab then stopped refreshing for the life
  of the process while the spinner kept insisting it was working. All calls now
  carry a timeout, a kill signal, a 16 MiB output buffer and an abort signal.
- **Errors are readable.** The error formatter checked a property Node never
  sets, so every failure rendered as the entire reconstructed command line —
  roughly 150 characters of JSON field names — against a layout that reserved
  one row for it, overflowing the frame and making the screen flash on every
  redraw. It now shows the first line of stderr, and error and note lines are
  pinned to the single row they are budgeted.
- **A parse failure no longer reports "no runs".** The payload cache was written
  before parsing, so a malformed response was cached, its error was cleared on
  the next tick, and the retry was skipped — leaving the tab confidently empty
  forever. The cache is written only after a successful parse.
- **Security failures are no longer misreported as configuration.** Any failure
  on the code-scanning or secret-scanning endpoints — expired token, rate limit,
  network — was reported as "not enabled". Only a genuine 403/404 says that now;
  everything else surfaces as itself, and unavailable sources back off instead
  of being re-asked on every refresh.
- **Counts stopped lying.** Issues, pull requests and alerts are all capped by
  the fetch, but only the Actions tab said so. Every tab now marks a truncated
  count, and a tab whose fetches are failing is marked in the tab bar rather
  than showing a frozen number at full confidence.
- **Rows are sorted by what matters.** Security alerts were ordered by which
  endpoint answered first, which put secret-scanning alerts — always critical —
  last, below the fold. They now sort by severity. Issues and pull requests were
  returned oldest-created-first while the age column showed the update time, so
  the column could not be read and truncation dropped recently-active items;
  both now sort by update time.
- **A crash is visible.** Uncaught errors were drawn into the alternate screen
  and then erased by the exit handler, so the tool vanished with exit code 0.
  Crashes now restore the screen first, print a stack trace, and exit non-zero.
  Interrupts exit 130/143 instead of 0.
- **Narrow panes work.** Below about 61 columns the fixed columns overflowed the
  frame, rows wrapped and the screen repainted in full every frame; in the band
  just above that the frame looked correct while the title column silently
  rendered empty. Narrow panes now drop columns instead, keeping the frame, tab
  bar and status line on screen.
- Missing or malformed timestamps rendered as `NaNd ago`; they now render as a
  dash.
- `GH_FORCE_TTY`, which many people export in their shell profile, made `gh`
  emit coloured JSON that could not be parsed, breaking all four tabs at once.
  The environment passed to `gh` is now neutralized for display variables only.
- A missing `gh` or a directory that is not a repository produced four copies of
  a raw subprocess error inside the alternate screen, which was then erased on
  exit. Both are now caught before the dashboard starts, with an actionable
  message and a non-zero exit.

### Added

- `q` and `Esc` quit; `r` refreshes the current tab immediately.
- `GH_GLANCE_ICONS=unicode` swaps the Nerd Font Octicons for plain ASCII, so the
  tool is usable without a Nerd Font. The previous advice was to edit the source
  — which would not survive an update once installed as a package.
- `GH_GLANCE_NO_ANIMATION=1` freezes the spinner, for a pane that sits in
  peripheral vision for hours.
- A severity column on the Security tab. Severity had been carried by the shield
  icon's colour alone, which made critical and high indistinguishable and
  erased the distinction entirely under `NO_COLOR` or for a colour-blind reader.
- A staleness marker once the visible tab's data is old enough to mislead.
- Screen-reader labels on the status icons, which otherwise announce as nothing.
- A unit test suite on Node's built-in runner — no framework, no build step.
  Before this, no function in the file was executed by any check.
- `release.yml`, which publishes with provenance from a verified tag.

### Changed

- **Node 22 is now the minimum.** Ink and two of its dependencies already
  required it while the package claimed 20.19, so installs on the advertised
  floor emitted engine warnings. Node 20 reached end of life on 2026-04-30.
- Background tabs refresh every 60 seconds rather than every 20. Steady-state
  polling had been consuming 40-50% of an hourly GitHub API rate limit for a
  single pane; the visible tab is unchanged at 5 seconds.
- The spinner animates on first load and while a run is executing, rather than
  on every fetch. The previous behaviour kept a 10 fps redraw loop alive
  permanently, costing roughly 44 MB of terminal writes per idle hour.
- `--version` and `--help` no longer load the rendering stack: 0.27s and 94 MB
  down to 0.04s and 49 MB.
- Secondary text uses the terminal's own dim attribute rather than a fixed
  colour chosen for dark themes, so it is readable on light backgrounds too.
- The age column is labelled `UPDATED`, which is what it has always shown.
- CI runs the test suite, no longer stops the matrix at the first failure,
  asserts exit codes rather than just non-zero, and pins every action to a
  commit SHA.

### Removed

- The `main` field from `package.json`. It advertised the file as importable,
  but importing it took over the terminal or exited the host process.

[Unreleased]: https://github.com/juan294/gh-glance/compare/v0.24.0...HEAD
[0.24.0]: https://github.com/juan294/gh-glance/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/juan294/gh-glance/compare/v0.22.1...v0.23.0
[0.22.1]: https://github.com/juan294/gh-glance/compare/v0.22.0...v0.22.1
[0.22.0]: https://github.com/juan294/gh-glance/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/juan294/gh-glance/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/juan294/gh-glance/compare/v0.19.4...v0.20.0
[0.19.4]: https://github.com/juan294/gh-glance/compare/v0.19.3...v0.19.4
[0.19.3]: https://github.com/juan294/gh-glance/compare/v0.19.2...v0.19.3
[0.19.2]: https://github.com/juan294/gh-glance/compare/v0.19.1...v0.19.2
[0.19.1]: https://github.com/juan294/gh-glance/compare/v0.19.0...v0.19.1
[0.19.0]: https://github.com/juan294/gh-glance/compare/v0.18.1...v0.19.0
[0.18.1]: https://github.com/juan294/gh-glance/compare/v0.18.0...v0.18.1
[0.18.0]: https://github.com/juan294/gh-glance/compare/v0.17.1...v0.18.0
[0.17.1]: https://github.com/juan294/gh-glance/compare/v0.17.0...v0.17.1
[0.17.0]: https://github.com/juan294/gh-glance/compare/v0.16.2...v0.17.0
[0.16.2]: https://github.com/juan294/gh-glance/compare/v0.16.1...v0.16.2
[0.16.1]: https://github.com/juan294/gh-glance/compare/v0.16.0...v0.16.1
[0.16.0]: https://github.com/juan294/gh-glance/compare/v0.15.2...v0.16.0
[0.15.2]: https://github.com/juan294/gh-glance/compare/v0.15.1...v0.15.2
[0.15.1]: https://github.com/juan294/gh-glance/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/juan294/gh-glance/compare/v0.14.1...v0.15.0
[0.14.1]: https://github.com/juan294/gh-glance/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/juan294/gh-glance/compare/v0.13.3...v0.14.0
[0.13.3]: https://github.com/juan294/gh-glance/compare/v0.13.2...v0.13.3
[0.13.2]: https://github.com/juan294/gh-glance/compare/v0.13.1...v0.13.2
[0.13.1]: https://github.com/juan294/gh-glance/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/juan294/gh-glance/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/juan294/gh-glance/compare/v0.11.2...v0.12.0
[0.11.2]: https://github.com/juan294/gh-glance/compare/v0.11.1...v0.11.2
[0.11.1]: https://github.com/juan294/gh-glance/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/juan294/gh-glance/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/juan294/gh-glance/compare/v0.9.1...v0.10.0
[0.9.1]: https://github.com/juan294/gh-glance/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/juan294/gh-glance/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/juan294/gh-glance/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/juan294/gh-glance/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/juan294/gh-glance/releases/tag/v0.6.1
[0.6.0]: https://github.com/juan294/gh-glance/releases/tag/v0.6.0
[0.5.1]: https://github.com/juan294/gh-glance/releases/tag/v0.5.1
[0.5.0]: https://github.com/juan294/gh-glance/releases/tag/v0.5.0
[0.4.1]: https://github.com/juan294/gh-glance/releases/tag/v0.4.1
[0.4.0]: https://github.com/juan294/gh-glance/releases/tag/v0.4.0
[0.3.1]: https://github.com/juan294/gh-glance/releases/tag/v0.3.1
[0.3.0]: https://github.com/juan294/gh-glance/releases/tag/v0.3.0
[0.2.0]: https://github.com/juan294/gh-glance/releases/tag/v0.2.0
