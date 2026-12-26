# Contributing to gh-glance

Thanks for your interest in contributing! Whether it's a bug fix, a new tab, or better
documentation, contributions are welcome.

## Ways to Contribute

- Report bugs or suggest features via [GitHub Issues](https://github.com/juan294/gh-glance/issues)
- Fix bugs or implement features via pull requests
- Improve documentation

### Contributions We'd Love

- More tabs (e.g. discussions, releases)
- Configurable column visibility / ordering
- A config file for defaults such as refresh interval, tab order, or repository
  targets (see [#35](https://github.com/juan294/gh-glance/issues/35))

## Prerequisites

- Node.js `>=22` (Ink requires it; Node 20 is end-of-life)
- The [`gh` CLI](https://cli.github.com/) `>=2.20`, authenticated (`gh auth login`)
- A terminal font with [Nerd Font](https://www.nerdfonts.com/) glyphs, to see
  the row icons correctly (see the README for Unicode and ASCII fallbacks)

## Local Development

```bash
git clone https://github.com/juan294/gh-glance.git
cd gh-glance
npm install
node index.mjs   # run it from inside any locally cloned GitHub repo
```

There's no build step -- it's plain ESM JavaScript, run directly by Node.

### Tests

```bash
npm test          # node:test; every unit file, excludes E2E-* cases owned by test:efficiency
npm run test:fast       # npm test minus the 72-hour oracle and package install
npm run test:recovery   # the 72-hour sustained recovery oracle only
npm run test:package    # pack (or GH_GLANCE_PACKAGE_TARBALL) and exercise the install
npm run lint      # eslint over index.mjs, eslint.config.js, scripts/ and test/
node --check index.mjs
npm run test:pty  # end-to-end, drives the real binary under a pty (slower)
npm run test:pty:smoke  # startup, navigation, quit, cached age and recovery only
npm run test:efficiency  # deterministic simulated-hour acceptance
npm run measure:efficiency  # JSON and Markdown efficiency evidence
npm run test:coverage:runtime  # informational PTY child-process function coverage
```

The selections behind `test:fast`, `test:recovery`, `test:package` and
`test:pty:smoke` are named file lists in `scripts/test-select.mjs`, which prints
each selection's files, command, result and duration and exits non-zero if any
named selection failed. Every test file must belong to a selection: a new
`test/*.test.mjs` file joins `fast` automatically, and the selector's own tests
fail if a file is left unowned. `npm test` stays the complete unit contract.
`node scripts/package-check.mjs --tarball <file>` checks an already packed
tarball's exact five files and its installed executable without repacking.

When a terminal capture's test fails, its redacted terminal bytes, parsed
frames, fixture `gh` calls and timing are kept under
`GH_GLANCE_TEST_EVIDENCE_DIR` (default `$TMPDIR/gh-glance-test-evidence/run-<pid>`); the
failing test's output names the path. Passing captures leave nothing behind.

Tests live in `test/` and use Node's built-in runner, so they add no build step
and no test-framework dependency. `index.mjs` guards its entry point behind a
main-module check, which is what makes it importable from a test without
launching the dashboard -- please keep that guard intact. That source import is
an internal test seam only: the installed package sets `exports: {}`, so package
and deep imports must stay blocked and the `gh-glance` executable remains the
only public surface.

### The pty harness

`npm run test:pty` runs `test/pty/`. It launches the real `index.mjs` inside a
pseudo-terminal with a fixture `gh` on `PATH`, then asserts over the captured
bytes. It covers what unit tests structurally cannot: rendered frame geometry,
terminal state on exit, keyboard handlers, direct SGR mouse input, and state
shared across real process restarts. Its capture parser replays the alternate
screen into a bounded terminal grid, so it can detect a transient duplicate
status line even when a later repaint is clean. It found the scrollback bug
fixed in `0.3.0`.

A wait or an assertion on text displayed in a dashboard frame reads the replayed screen (`waitForScreen`, `everShown` or `finalFrame` in `test/pty/capture.mjs`), not the captured bytes. Ink 8 writes a changed line from its first changed column, so the bytes may never hold the displayed text whole. Linear screen-reader output is written whole and can be taller than the pane, so its tests read the bytes.

It is a separate script from `npm test` on purpose. The unit run is fast; the
pty run is slow and timing-sensitive. CI routes them by the change
(`scripts/release-candidate.mjs` `planCi`): `develop` pushes (unless the release
PR is open, whose run already covers the same head) and ordinary PRs run the
fast unit selection and the terminal smoke. Sutura repair proposals and
authenticated exact same-repository repair merges select full native
verification; ordinary owner pushes retain the quick path. A `develop` -> `main`
release PR whose change can affect coordination or terminal behavior runs the
full PTY suite once, plus the recovery and efficiency selections. The required
`PTY` context reports whichever terminal work the run selected. The full suite
was advisory until 2026-08-04 and was promoted after 38 consecutive runs
without a failure. If it flakes, find the
cause: repair a proven fixture assumption (readiness, deadline, cleanup or
platform behavior) or fix the product. Keep every meaningful assertion -- never
delete or weaken one to get a pass -- and do not add blind retries.

Validate with fixtures by default; the
[release playbook](docs/release/release-playbook.md#outcomes-are-separate) sets
when a live check is justified and its limits.

`npm run test:coverage:runtime` repeats the PTY suite under V8 coverage and
summarizes observed `index.mjs` functions. It is an informational scheduled or
manual signal, not a threshold or release gate. The coverage workflow runs on a
schedule or by hand, never on push, and no release waits for it. It measures each
`PTY_SHARDS` entry in its own job and merges the results only when all are present.

`npm run test:efficiency` advances an injected clock through the versioned
60-minute workload while exercising the production acquisition and governor
machinery. It checks duplicate and distinct repository topologies, the 3+4
collector-client split, conditional responses, external spend, reset, secondary
hold, producer loss, and account switching. Keep the independent oracle in
charge of server truth; do not copy production cost or reserve rules into the
fixture merely to make its assertions agree. The ordinary unit and coverage
commands skip `E2E-*` cases so this dedicated command remains their authoritative
gate rather than running the sustained workload implicitly a second time.

`npm run measure:efficiency` emits the same candidate's JSON and Markdown
evidence. A baseline comparison is valid only when workload, machine, platform,
and runtime match. Record unmeasurable or incompatible values explicitly instead
of converting them to a percentage. Deterministic accelerated-time assertions
do not replace the real process, file-lock, IPC, fake-SSH, and canonical PTY
checks. Run Node 22 and 24 smoke and package tests locally, and verify both the
macOS and Linux Unix-socket paths before calling a candidate fully validated.

One default keeps it worth having: **assert structure, not incidental dashboard
copy.** Line counts, widths, escape-sequence balance and ordering, and exit codes
survive a wording change. The narrow exception is a semantic data-flow test
whose subject is the fixture value itself. The restart-cache test, for example,
asserts one stable title both positively for the same target and negatively for
a different target; without that pair it would not prove persistence or
isolation. Do not use that exception for ordinary rendering or copy tests.

Captures never contact npm: `test/pty/run.sh` sets `GH_GLANCE_UPDATES=off` for every launch. A test of the Updates panel loads `test/pty/fixtures/update-io.mjs`, which replaces `fetch` with a stub that refuses unknown addresses, replaces the browser and clipboard helpers, and only then turns the check on. Do not add an endpoint, path or installation override to `index.mjs` for a test.

Each capture gets an isolated temporary config root by default. A test that
must cross a process boundary can pass one caller-owned `configHome` to several
captures. Create it with `mkdtempSync`, keep the exact returned path, and remove
only that path after every capture has finished.

Governor changes need both concurrency layers. `test/governor.test.mjs` launches
12 real worker processes against one private state file and covers atomic
grants, probe ownership, scope isolation, lock recovery, and process loss.
`test/pty/governor.test.mjs` and `test/pty/throttle.test.mjs` launch real
dashboard panes against the lock-safe shared fixture to prove startup, manual,
exhaustion, resource isolation, reset, external spend, and crash behavior. The
fixture keeps its own state and lock independent from the production governor,
so it cannot hide a lost update in the mechanism it is validating. PTY files
run serially; their individual cases still create the required concurrent
panes.

Acquisition diagnostics are measured, not projected. Tests that change a
fetcher must reconcile HTTP attempts, REST 200/304 outcomes, actual core and
GraphQL units, outstanding estimates, observer calls, cache hits, joined
followers, failed outcomes, and measured follower queue time against an
explicit oracle. A cache reader is not a joined follower, and retained cache
records do not count as active queries. Failed or malformed data must leave the
last-good snapshot untouched and retain any cost that lacks proof. Keep `lastSuccessAt`,
`lastChangedAt`, `nextDueAt`, and the current hold independent. Plain
`--doctor` must stay local-only; live endpoint checks belong behind the explicit
`--doctor --probe` admission path.

Direct SGR mouse tests must enter width mode before sending reports, or set
`GH_GLANCE_UPDATE_MOUSE=1` and wait for a visible update target. Then send
each logical report through the foreground pty as its own timed write, plus one
intentionally split report that exercises the pending token boundary. Assert
that reporting is disabled before width mode, balanced while it is active, and
disabled before the alternate screen exits. Take the coordinates of an update
click from the text on the replayed screen, not from the program's geometry. When a path intentionally writes on
the primary buffer -- a crash diagnostic or an interactive child handoff --
that transcript is not dashboard frame geometry; assert its after-restore tail
separately. For an interactive child, synchronize input with an explicit
fixture-ready marker instead of guessing when the child owns the terminal.

Collector changes must keep `test/collector-protocol.test.mjs` independent from
the socket lifecycle tests in `test/collector.test.mjs`. Protocol tests cover
exact message schemas, byte limits, chunk order/digest, epoch/generation fences,
and slow-client queue bounds. Lifecycle tests cover private ownership, stale
recovery, allowlisted subscriptions, canonical provider fencing, and shared
acquisition with standalone processes. `test/pty/collector.test.mjs` must prove
headless serve/bridge behavior and a real local dashboard, including an empty
client-side `gh` call log. `test/package-boundary.test.mjs` keeps the installed
package to one executable and an exact documentation allowlist while checking
the standalone, collector, bridge, local-client, and SSH-facing CLI contracts
remain present.
SSH transport changes also run `test/ssh-transport.test.mjs` and
`test/pty/remote-collector.test.mjs`. Their executable fake `ssh` validates the
fixed argument vector and launches the real stdio bridge against private local
IPC; the tests require no SSH server, network, key, or real GitHub account.

GitHub App provider changes must run `test/app-auth.test.mjs`. Keep its fixtures
offline: generate RSA keys in the test process and inject the token transport.
The APP scenarios must cover JWT claims, exact host/path and requested scope,
single-flight renewal using returned expiry, persisted retry limits, scrubbed
child environments, stable installation quota identity, access-generation
fences, stale-row/no-fallback behavior, independent Security permissions, and
the installation-specific 200/304 core observer. Never add a live App,
installation, private key, token, or network dependency to the suite.

Two things to know before editing it:

- `script(1)` is mutually incompatible between macOS (BSD) and Linux (GNU) --
  different argument order, different command form, and GNU needs `-e` to
  propagate the exit code. `test/pty/run.sh` implements both; a change to one
  branch needs checking against the other, and CI only exercises the GNU one.
- The fixture `gh` will drift from the real CLI over time. That is expected: it
  pins the contract the app depends on, not the CLI's behaviour.

Worth knowing about the app's shape before changing it:

- `OPERATION_COSTS` is the one quota-cost authority. Every `runGh()` operation
  must have an exact REST/GraphQL vector there, and every non-free data call must
  obtain and revalidate a governor grant before its subprocess starts. A new
  call path is incomplete until both statements are true. ADR 0003 names one
  bounded control-plane exception: the single shared core observer may make one
  initial `GET /user` request before an authoritative core sample exists. Its
  registry vector is still `{core:1, graphql:0}` because its first 200 can cost
  one unit. It records that counter immediately and persists the validator so
  later observations can return a free 304.
- GraphQL data uses explicit bounded `gh api graphql` envelopes, and one claimed
  observer establishes spendable capacity from `rateLimit` counter evidence.
  The free `gh api rate_limit` endpoint is diagnostic only and must never admit
  work or refund a reservation. Missing or stale authoritative evidence remains
  fail-closed. ADR 0003 records the authority boundary.
- Budget control, data work, and lease heartbeats use independent one-shot
  schedulers. A slow request must not suppress a probe or lease renewal, and a
  control wake must not create an unconditional data poll.
- Governor storage is fail-closed. A busy, corrupt, stale, or unwritable lock or
  state file denies the call; never recover by using a process-local request
  interval. Started, interrupted, and uncertain reservations remain charged
  until completion evidence and a later clean probe account for them.
- Loading and animated Checking state begin only after admission. A pending or
  scheduled request is Watching; an unsafe request is Paused. Neither starts a
  quota-consuming `gh` call before admission.
- The polling effect's empty dependency array is deliberate. Every value it
  needs is read through a ref precisely so the interval is created once; adding
  dependencies would rebuild it on every tab keypress and every resize and
  cancel in-flight requests.
- `commit()` skips both the parse and the state update when the raw payload is
  unchanged, and returns the same state object, so an idle repo stops redrawing
  entirely. Anything that returns a fresh object per tick undoes that.
- Only a successfully parsed, non-blind observation can replace live or cached
  last-known-good rows. A blind Security result updates its notes and `?` marker
  without clearing known alerts or advancing freshness. It also invalidates the
  raw comparison so an identical healthy response commits after recovery.
- Persistence is account-scoped and multi-process. Keep the bounded advisory
  lock, per-tab/per-column three-way merge, and post-save adoption of the merged
  snapshot together; removing any one can let simultaneous panes overwrite
  unrelated state on a later save.
- Ordinary display metadata from `gh` goes through `safe()` before storage or
  rendering. Multiline CI logs use their separate bounded capture and line
  cleaning/excerpt policy, stay in session memory and never enter shared
  snapshots or dashboard caches. See `SECURITY.md`.

## Branching Model

`develop` is the default branch and where all work lands. `main` tracks
released state, and only ever moves via a `develop` -> `main` pull request.

```bash
git checkout develop
git pull origin develop
git checkout -b feat/your-feature
```

Open your pull request against `develop`, never against `main`.

Publishing a `main` commit to npm is automatic: publishing a GitHub release
triggers `.github/workflows/release.yml`, which proves the tag is the release
pull request's merge commit, finds the candidate tarball that pull request's CI
tested, and publishes those exact bytes -- it never rebuilds or repacks.
Nothing is ever published from a maintainer's machine, because
`npm pack` reads the working tree rather than the tag and would happily ship
uncommitted edits.

The workflow authenticates with OIDC trusted publishing and holds no
credentials. Do not add an `NPM_TOKEN` secret to this repository -- npm is
withdrawing token-based publishing (Jan 2027), and the trust relationship
already covers it. The relationship is registered against the repository, the
workflow *filename*, and the `npm` environment, so renaming
`.github/workflows/release.yml` or that environment breaks publishing until
`npm trust github gh-glance` is re-run.

`develop` permits direct maintainer pushes. Minimal protection blocks force
pushes and deletion, including for admins; it does not require a PR or check
gate for ordinary owner work. The
PR-per-change requirement was removed on 2026-08-04 as pure overhead on a solo
project. CI still runs on `develop`, but it now reports *after* a push rather
than gating it, which makes a green local run the only thing standing between a
bad commit and a red default branch -- so run lint and the tests before you
commit, not after.

None of that applies to an outside contribution. You cannot push to this
repository, so fork it and open a pull request against `develop` as described
above; the same checks run on your PR and are worth waiting for.

`main` is still protected and still rejects direct pushes, because it is what
drives npm publishing.

## Commit Format

Use lowercase [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add a releases tab
fix: handle repos with no workflow runs
docs: clarify the Nerd Font fallback
chore: bump dependencies
refactor: extract the row-height calculation
```

## Code Style

- No TypeScript, no build tooling, no bundler -- this project intentionally
  stays a single small script. If a change needs a build step, that's a sign
  to open an issue and discuss the tradeoff first.
- Keep the npm package CLI-only. Do not expose the internal named test seams
  through `exports`; use direct source imports from this repository in tests.
- Run `npm run lint` and `npm test` before submitting a PR.
- The sample output block in `docs/user-manual.md` is generated from the real candidate
  under the deterministic PTY fixture. If you change a column, a limit, or the
  status bar, regenerate it rather than editing it by hand -- it drifted out of
  date once already. Run
  `node test/pty/readme-sample.mjs`; it executes the current `index.mjs` under a
  76x14 PTY with deterministic fixture data and prints the exact replayed frame
  to paste as one unchanged block.
- Keep every call to `gh` going through the single `runGh()` seam, which uses
  `execFile` with an argument array -- never build a shell string from
  repository data. The four data-fetching functions (`fetchActions`,
  `fetchIssues`, `fetchPRs`, `fetchSecurity`) compose argv vectors and hand them
  to it; a second path to the subprocess is what this rule exists to prevent.
  See `SECURITY.md` for why it matters.

## Submitting a Pull Request

1. Fork the repo and create a branch off `develop`
2. Make your change, keeping it scoped to one concern
3. Run `npm run lint`, `npm test` and `node --check index.mjs`
4. Open a PR against `develop` describing what changed and why
5. Make sure CI is green before requesting review

## Code of Conduct

This project follows the [Contributor Covenant Code of
Conduct](CODE_OF_CONDUCT.md). By participating, you are expected to uphold
this code.

## PTY suite timing

A PTY case that depends on a particular background mode sets `--background` explicitly in its `args`.

`npm run test:pty` runs one file at a time with a **per-file** timeout of
fifteen minutes (`--test-timeout=900000`). That ceiling is not arbitrary padding: `test/pty/status.test.mjs`
takes around four minutes on a developer laptop, and a two-core CI runner is
appreciably slower. It was 240s and CI began failing on that file alone --
`testTimeoutFailure`, with every assertion in it passing -- because shared
identity coordination added two subprocess round-trips to the startup of every
capture, and that file drives roughly sixteen of them.

Two consequences worth knowing before adding PTY coverage:

- Startup cost is paid per capture, so a change to the startup path multiplies
  across the suite. Measure a file's wall time (`/usr/bin/time -p node --test
  --test-concurrency=1 test/pty/<file>.test.mjs`) after touching it.
- A file approaching the ceiling should be split rather than have the ceiling
  raised again. Files are serialized, so splitting costs no wall time and
  halves the blast radius of one slow case.
- CI runs the suite as four jobs, one for each `PTY_SHARDS` entry in
  `scripts/test-select.mjs`, each on its own runner. A new file runs in
  `pty:rest`. Each of the three jobs outside the governor has a 40-minute limit.
  When one approaches it, move files between the shard lists.

## Security

If you discover a security vulnerability, please follow the [Security
Policy](SECURITY.md) instead of opening a public issue.

Focus fixtures live in `test/fixtures/jev/focus.json`. Keep related source groups in a single frozen development or held-out partition. `node scripts/measure-focus.mjs` reports the local ranking baseline with corpus identity and matching/no-match denominators. `node scripts/measure-feature-interaction.mjs [baseline-index.mjs]` uses offline real-terminal fixtures to measure paired first paint and keypress-to-paint; the optional baseline must have its package and dependencies resolvable. These commands make no model requests. Model benefit and process-tree CPU/RSS remain unmeasured until their corresponding evaluations run.

Jev runtime policy stays in `index.mjs`. The exact `@typesafe-ai/sdk` 0.7.0 dependency is loaded only after an explicit permitted action; model, origin, logging, retry and compression settings are fixed in code. Unit tests inject external fetch/clock/SDK loading while exercising real policy. `test/pty/fixtures/jev-fetch.mjs` is a test-only Node preload for the fixed endpoint; it is never a production endpoint setting. `node --test test/jev.test.mjs test/jev-child-env.test.mjs` exercises bounds, privacy, cancellation and recovery offline, and `test/pty/jev-focus.test.mjs` drives the real UI. Every product child launch strips `TYPESAFE_API_KEY` immutably, including copied/injected environments.

The normalized LRU has 128 entries, 2 MiB and ten-minute limits. Active-view coverage is separate from that cache, so more than 128 loaded candidates can be inspected through explicit continuation actions. Source snapshots, collectors and persisted caches never receive semantic results. Live evaluation requires separate authorization, a reviewed exact payload manifest and explicit call/byte/dollar ceilings. Offline passing tests do not qualify provider behavior or held-out semantic accuracy.

`node scripts/measure-jev-interaction.mjs` measures 100 real terminal navigation paints while an offline TypeSafe fetch fixture is pending. Each explicit action retains the four-second deadline; the script reports exact source/fixture hashes, fake request count and keypress-to-paint p95. It sends no live requests. Active coverage is separately limited to 150 Focus answers (600 for attention), 2 MiB and ten minutes; exceeding a manifest bound is unavailable/input-too-large rather than silently dropping candidates.

The selected CI evidence tests remain offline. Run focused policy coverage, then the applicable full gates:

```sh
node --test test/ci-details.test.mjs test/ci-owner-death.test.mjs \
  test/governor-v8.test.mjs test/ci-request-oracle.test.mjs
```
`node scripts/check-governor-compatibility.mjs` imports two historical readers from local Git objects. Commit `0319c9c58d211867ec35776357259b02b235909f` covers protocol 7. Release `v0.21.0` at `cf9a388c085a39a5063420ac47802652d30d8b74` covers protocol 8. Each runs with its original source and package manifest, installed dependencies, and an isolated child environment. The check verifies that an older reader refuses the newer ledger and preserves its bytes.

Run `node scripts/qualify-ci-log-transport.mjs` on both supported Node majors.
It uses two local HTTPS origins, a synthetic test CA/key in
`test/fixtures/ci-tls/`, fake credentials and a narrow external-request seam.
Production has no endpoint override or TLS bypass. It checks redirect topology,
credential isolation, shared byte/deadline bounds, cancellation, actual socket
closure and safe errors. These are local transport qualifications, not live
GitHub/provider proof. Preserve their source hashes and runtime identities.

CI observation policy is tested by `node --test test/ci-observations.test.mjs test/ci-evaluation.test.mjs`; `test/pty/ci-observations.test.mjs` drives the real standalone UI and SDK with fake external transport. The tests cover exact previews, secret blocks and clean-range recovery, independent Noul/Choice gating, synchronous identity/expiry projection, cancellation and ordinary source refresh. The local TLS fixture accepts test-only log text so those UI paths exercise the real native adapter. Production has no such option.

`node scripts/evaluate-jev.mjs --feature ci` runs offline against the frozen synthetic rubric. Replay metrics retain category TP/FP/FN/abstention counts, supporting-span accuracy, insufficient-evidence assertions and identity errors. Preparing a manifest remains offline. Live evaluation still requires separate authorization and exact reviewed payload/call/byte/dollar budgets; neither a passing fixture nor corpus labels establish live model accuracy. Run the normal complete lint/syntax/unit/PTY phase gates and repeat transport qualification when its fixture or adapter inputs change.

Personal attention policy lives in `index.mjs`; `node --test test/attention.test.mjs`
checks the static 25-alias query, strict independent request parser, tri-state
relations, identity/expiry guards, normalized retention, actual GraphQL settlement
and paired metadata batches. `test/pty/attention.test.mjs` drives the real UI and
SDK with synthetic external GitHub/TypeSafe responses. Fixture counters distinguish
source pages, explicit attention details and Jev calls. Keep capture artifacts in
a new phase-specific directory so earlier terminal evidence remains intact.
Changes to these acquisition paths require the sequential efficiency and full
PTY gates in addition to lint, syntax and unit tests.

`node scripts/evaluate-jev.mjs --feature attention` reports the frozen metadata
rubric offline. Replay reports each badge's TP/FP/FN/abstention counts and ambiguous
assertions. Real policy and PTY tests independently verify exact queue
membership and order invariants. A prepared manifest is
not a live evaluation. Live qualification still requires separately authorized
reviewed payloads and call/byte/dollar budgets. Attention permits 300 metadata
rows/600 answers in active coverage, with at most 60 rows per explicit action;
byte packing preserves each row's two independent questions.
