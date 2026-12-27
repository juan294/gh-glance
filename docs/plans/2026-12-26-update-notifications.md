# Update notifications for gh-glance

**Approved, 26 December 2026.** A user who starts gh-glance with a newer version available can read the release notes, copy the right command, defer the reminder until tomorrow or skip that release. A user who has started working keeps control of the keyboard. The notice stays available after dismissal.

[Research and terminal evidence](../research/2026-12-26-lazygit-update-notifications.md) · [Phase 1](2026-12-26-update-notifications-phases/phase-1.md) · [Phase 2](2026-12-26-update-notifications-phases/phase-2.md) · [Phase 3](2026-12-26-update-notifications-phases/phase-3.md)

## What the user sees

The following example uses a synthetic newer release. The number in the footer is the **running** version. The panel names both versions.

```text
· Watching               Refresh: r Quit: q Help: ?  U Update available v0.23.0

╭─Update available──────────────────────────────────────────╮
│ gh-glance v0.24.0 is available. You have v0.23.0.         │
│ L Release notes                                           │
│                                                           │
│ You installed gh-glance with Homebrew.                    │
│   brew upgrade gh-glance                                  │
│ Homebrew may take time to catch up with npm.              │
│ Restart your panes after upgrading.                       │
│                                                           │
│ > Copy command                                            │
│   Remind me tomorrow                                      │
│   Skip this version                                       │
╰────────────────────────────────────────────────────1 of 3─╯
```

This is sample copy. The real panel uses the dashboard frame. The notice is green, the version dim, and the selected action highlighted with a text marker. The link style appears only where clicking works. Every action works from the keyboard with color off. At 24 columns the short notice `U new` fits beside the status and essential keys. The panel pages its content so a command or warning is never lost.

**Owner decisions, 26 December.** Show the menu once if the user has not started typing. Otherwise show only the footer. Share the reminder across panes. Keep ordinary text selection by default and offer opt-in clicks. These decisions govern the plan. The exact timing, keys, settings and provider rules below are proposed implementation choices.

## Delivery order

**Status, 26 December 2026.** All three phases are implemented. The owner asked for all phases without a stop between them. Evidence and deviations are in the [implementation notes](2026-12-26-update-notifications-notes.md).

| Phase | Visible result and trade-off | Acceptance boundary |
| --- | --- | --- |
| [1. Check on request](2026-12-26-update-notifications-phases/phase-1.md) | `U` checks the published package. Read the notes or copy a verified command. No automatic check or persistence yet. | A real pane completes, fails and recovers without changing the active row, running an upgrade or touching the native clipboard during tests. |
| [2. Notify across panes](2026-12-26-update-notifications-phases/phase-2.md) | One daily lookup, an adaptive notice and one guarded startup reminder with defer and skip. A failed automatic attempt costs that day's slot. An explicit retry is available. | A cold burst shares one request and at most one automatic menu per local day across versions and repositories in a configuration root. A delayed result cannot take a key. Narrow panes and restarts preserve the agreed behavior. |
| [3. Click on request](2026-12-26-update-notifications-phases/phase-3.md) | Opt-in clicks open the notice, notes and menu choices. Terminal mouse capture affects selection across the pane while active. | Default selection and width drags retain their existing contract. Opt-in targets require a current rendered hit and balanced terminal modes. |

These increments share `index.mjs`, input, rendering and tests. Execute them sequentially in isolated local worktrees or temporary branches, with one integration owner. No phase is batch-eligible. Each phase ends after verification, local integration on `develop` and a stop for acceptance. The next phase needs authorization.

## Decisions shared by all phases

1. **One published package.** Read [npm's latest package document](https://registry.npmjs.org/gh-glance/latest). The [registry contract](https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md#getpackageversion) accepts `latest`. The [npm 11 tag rules](https://docs.npmjs.com/cli/v11/commands/npm-dist-tag/#purpose) do not guarantee a stable version, so validate the result. A credential-free GET on 26 December returned 3,305 bytes, `name=gh-glance` and `version=0.23.0`. Both supported managers distribute that tarball. A GitHub release can precede npm, and an npm listing can precede a working download or Homebrew formula. Say that a version is published. Never promise that a command will succeed now (`docs/research/2026-12-26-lazygit-update-notifications.md:104-122`). No GitHub REST, GraphQL, `gh` or second registry query for this feature.
2. **Where it runs.** Only a mounted, raw interactive dashboard on macOS or Linux with a resolved repository, effective host exactly `github.com` and no setup problem can check. This includes a local or SSH collector **client** checking its local CLI. The collector, remote host and bridge do nothing. Use the existing host precedence, including explicit `--repo`. No update I/O on import, help, version, doctor with or without probes, rejected commands, preflight failure, redirected output, non-raw input, CI, missing or ambiguous target, Enterprise or unknown host. Do not copy the status monitor's permissive null-host rule (`index.mjs:1537-1563`, `index.mjs:1631-1639`, `index.mjs:1662-1683`, `index.mjs:18015-18035`, `index.mjs:23662-23675`).
3. **Policy.** `GH_GLANCE_UPDATES` accepts `prompt`, `notify`, `manual` or `off`, trimmed and case-insensitive. `prompt` gives automatic checks and a guarded menu. `notify` shares the check and shows only a footer until the user presses `U`. It never writes a reminder choice. `manual` keeps explicitly requested results in this pane with no update file access or automatic wake. From phase 2 a newer result in this mode shows the footer for this session. `off`, `0` or an invalid value disables checks, stored notices and update file access. Unset or blank defaults to `prompt`. If the user already disabled or redirected GitHub status with a nonblank `GH_GLANCE_GITHUB_STATUS` and has not explicitly chosen an update policy, default to `manual` to avoid surprise public traffic. An explicit update policy never overrides a hard exclusion in decision 2. A nonempty `CI` or `CONTINUOUS_INTEGRATION` counts as CI. `--background` continues to govern data tabs only. Phase 1 treats the enabled policies as manual until phase 2 lands.
4. **Control and focus.** Uppercase `U` in ordinary dashboard navigation opens Updates. Lowercase `u` retains its Personal attention meaning. Never bind a bare key inside an editor, consent, feature, Events, help, width or setup view. Show a notice only where that shortcut can act. Keep the existing status, five positions, Events count, quota messages, data refresh, selection expiry and startup handoff independent. Do not mark Events read or create a release event. No action runs an update, installs a helper, writes release metadata into a shell or posts anything.
5. **A narrow change.** Keep the one-file executable, dependencies, five shipped files, install paths and CLI flags intact. No daemon, update service, updater framework, migration of preferences, change to quota accounting, release workflow, CI routing or new publication step. The first likely extension is another package manager. Its evidence and fixed command belong in the installation decision in phase 1, with a matching path fixture. A checkout that merely contains `node_modules` is the counterexample to guessing npm from a substring. A separate small state file is necessary because simultaneous processes cannot share a memory flag and the width serializer drops unrelated fields (`index.mjs:14264-14269`). No new general storage abstraction.

## Consumer sweep

I ran these searches from the repository root at `226485c` after querying the local graph. Repeat them before each phase and account for any new reader. References below point to the baseline. Names in the phase specifications describe planned code.

```sh
rg -n --no-heading -g '!*.json' 'statusBarLayout|\bStatusBar\b|\bactiveKeyHints\b|KEY_TABLE|KEY_HINTS|keyTableLines|helpLines|shouldEnableMouseReporting|observeTerminalReports|scanTerminalReports|parseSgrMouse|captureEnvironment|run\.sh|GH_GLANCE_CAPTURE_ENTRY|withFileLock\(|readBoundedText|openBrowserUrl|openRequests\.|widthPreferencesPath\(' index.mjs test scripts
rg -n --no-heading -g '!*.json' '\b(capture|captureAsync|lazyCapture)\(|GH_GLANCE_GITHUB_STATUS|\b(openBrowserUrl|createTerminalLifecycle|contextHelpPages|extractTerminalReports|readTerminalReports|observeTerminalReports|useInput|usePaste|useStdin|useApp|useBoxMetrics|useFocus|widthPreferencesPath|listKeysPath|writeAcquisitionArtifact|readPrivateFile)\b|\b(PTY|TEST_FILES|PTY_FILES|PTY_SMOKE|SMOKE_SUITES)\b' index.mjs test scripts
rg -n --no-heading -g '!*.json' 'capture\.mjs|run\.sh|GH_GLANCE_CAPTURE_ENTRY|createTerminalReportScanner|contextHelpPages\(|\bmeasureElement\(|usePaste\(|\b(KEY_TABLE|helpLines|KEY_HINTS)\b' test scripts index.mjs
```

| Contract | Writers, readers and checks |
| --- | --- |
| Entry, version, help and settings, phase 1 | The adjacent manifest supplies the running value. Leave imports, early exits, diagnostic version and presence-only environment reporting intact (`index.mjs:61-75`, `index.mjs:11764-11774`, `index.mjs:11799-11805`, `index.mjs:12425`, `index.mjs:12785`, `index.mjs:13022-13124`, `index.mjs:24317-24347`). `KEY_TABLE` feeds the CLI, short help, ordinary, setup and Events help. Scope the text to ordinary data tabs. The feature-specific list keeps its local bindings (`index.mjs:12791-12851`, `index.mjs:12943-12975`, `index.mjs:17476-17528`, `index.mjs:19380-19387`, `index.mjs:20623-20645`). Retain `test/unit.test.mjs:3780-3804`, `test/runtime-remediation.test.mjs:418-464`, `test/actions-setup.test.mjs:19`, `test/context-help.test.mjs:33-106` and `test/repository-target.test.mjs:125-127`. |
| Menu, phase 1 | `App` owns the update view, active tab, selection, layout and key dispatch. Gate **all** competing body paths, headers, counts and hints. Keep per-tab navigation geometry, expiry, polling, error and selection reconciliation live (`index.mjs:19952-19969`, `index.mjs:20585-20604`, `index.mjs:20967-20981`, `index.mjs:21045-21290`, `index.mjs:23876-23933`, `index.mjs:23962-23976`, `index.mjs:24032-24182`). Test editor text, consent, page keys, setup and Events return paths using `test/pty/focus.test.mjs:143-171`, `test/pty/attention.test.mjs:40-45`, `test/pty/context-help.test.mjs:61-85`, `test/pty/notifications.test.mjs:126-155` and `test/pty/keys.test.mjs:128-142`. |
| Fetch, actions and lifetime, phase 1 | Add an independent update request. Reuse bounded reading and the fixed-argv launcher without changing the existing status fetch, row validation, Actions opener, child credential filter or poll abort slot (`index.mjs:54-57`, `index.mjs:696-709`, `index.mjs:7998-8082`, `index.mjs:18037-18055`, `index.mjs:18091-18107`, `index.mjs:20991-21025`). Cover duplicate actions, cancellation, failure, unmount and signal paths. Existing checks include `test/actions-setup.test.mjs:72-74`, `test/github-status.test.mjs:317-350` and `test/pty/fixtures/jev-child-guard.mjs:10-20`. |
| Offline fixtures, phase 1 | Set the default for **both** launches in the common shell harness (`test/pty/run.sh:110-114`, `test/pty/run.sh:136-149`). This covers the direct child in `test/pty/capture.test.mjs:157-183` and every synchronous and asynchronous capture via `test/pty/capture.mjs:535-558`, `test/pty/capture.mjs:613-625`, `test/pty/capture.mjs:650-663`. Keep capture callers unchanged, including hidden-list panes, baseline collection, README samples, installed CLI overrides, startup and timing wrappers (`test/pty/fixtures/hidden-list-panes.mjs:33`, `test/fixtures/capture-request-baseline.mjs:92`, `test/pty/readme-sample.mjs:16`, `test/pty/governor.test.mjs:337`, `test/pty/standalone-refresh-timing.test.mjs:151`, `scripts/measure-feature-interaction.mjs:34-36`, `scripts/measure-jev-interaction.mjs:43-44`, `scripts/release-candidate.mjs:600`). Jev's preload forwards other URLs, so it cannot isolate updates (`test/pty/fixtures/jev-fetch.mjs:3-5`). |
| Shared records, phase 2 | Only the `prompt` and `notify` checkers write an attempt or publish a result. Only `prompt` can claim a menu or save a reminder response. Followers, timer wakes, menu opening and action validation read it. Keep the existing path resolver, width writer, quota and acquisition locks, dashboard cache, recovery journal and status monitor independent (`index.mjs:14090-14103`, `index.mjs:14264-14318`, `index.mjs:14436-14438`, `index.mjs:6147`, `index.mjs:15591-15598`, `index.mjs:17573-17590`, `index.mjs:20019-20035`). No other consumer reads update records. |
| Startup readiness, phase 2 | Observe standalone producers, acquisition subscriptions and followers, and local and SSH client callbacks. Exclude warm cache, setup, status and identity transitions from proof of readiness. Phase 2 maps all paths and their tests under [One guarded menu](2026-12-26-update-notifications-phases/phase-2.md#one-guarded-menu). |
| Footer, phase 2 | `App` passes availability to `StatusBar` and then `statusBarLayout`. Keep `activeKeyHints` and `KEY_HINTS` unchanged for other modes. Suppress the old version only when a notice replaces it (`index.mjs:18778-18813`, `index.mjs:18973-19049`, `index.mjs:19176-19253`, `index.mjs:24159-24182`). Preserve the direct layouts in `test/unit.test.mjs:1712-1868`, `test/context-help.test.mjs:69-77` and the real frame checks in `test/pty/status.test.mjs:91-125`. |
| Input, phases 1–3 | Phase 1 handles bracketed paste and menu input. Phase 2 observes early activity. Phase 3 routes opt-in clicks. The single stream tap, scanner, emitter, parser, width path, focus handler and lifecycle are the complete route (`index.mjs:13315-13399`, `index.mjs:13544-13546`, `index.mjs:20706-20751`, `index.mjs:20854-20913`, `index.mjs:21028-21060`, `index.mjs:24195-24276`, `index.mjs:24425-24433`). Preserve the exports and tests at `index.mjs:24960-24987`, `test/unit.test.mjs:2006-2123`, `test/runtime-remediation.test.mjs:460-464`, `test/pty/mouse.test.mjs:84-118` and `test/pty/terminal-focus.test.mjs:93-144`. |
| Packaging, tests and docs, all phases | Add focused unit and terminal files under the existing globs. Discovery includes them in the fast or full suites and the new terminal file in `pty:rest`. Smoke is a named subset. No runner or routing change (`package.json:6-30`, `scripts/test-select.mjs:45-77`, `scripts/test-select.mjs:84-132`). Preserve installed entry, help, symlinks, exports and package allowlist (`scripts/package-check.mjs:196-219`, `test/package-boundary.test.mjs:49-77`). Document only delivered behavior under `CHANGELOG.md:8`, in the manual, and in the security and contributor notes where the contract changes. |

## Stuck states and recovery

Exercise each failure and the stated way out. Background failures never replace a row, mark a tab failed, change Events, charge the governor or print a diagnostic over Ink. The user can always quit.

| State | Visible outcome and exit |
| --- | --- |
| Disabled policy, unsupported host or target | No check or footer. In ordinary navigation `U` explains the specific reason, for example `Updates off. Set GH_GLANCE_UPDATES=manual and restart.` or `Updates require a github.com target.` Fix the setting or open an eligible target. Setup keeps its existing remedy and keys. |
| Invalid running version, equal or newer installed | Show `Cannot compare this build` with Release notes, or `Up to date` with both values. No suggested downgrade. A later successful result or a new process recomputes the comparison. |
| Slow, offline, timeout, non-200, redirect, bad name, invalid version, oversized body | Show `Update check unavailable` in the requested panel with `r Retry` and the next allowed time if needed. No raw response or error. Keep a valid same-day result with its check time, identify a failed refresh, and suppress new automatic prompts from that failure. A successful retry replaces it. |
| Busy claim, crash or suspended pane | A follower re-reads locally. The panel reports `Checking in another pane` and then the result or the retry time. An expired claim cannot publish. An explicit retry from a shared mode is allowed after the shared minimum gap. A new day permits a new automatic attempt. |
| Missing, locked, unwritable, unsafe, corrupt or newer local state | Missing permits initialization. A transient lock gets bounded retries. Preserve every incompatible or unreadable file. Suppress automatic work without a committed claim. `U` gives the reason and a session-only check where safe. For damaged state show the resolved, sanitized path and `Close panes and move the update file aside, then restart.` For permissions or unsafe paths give `Use a private writable config directory and restart.` Never advise deleting the quota ledger. |
| Response cannot be saved or menu became stale | `Reminder not saved. Retry or Esc to close.` Never acknowledge a failed save. A failed save for Copy also offers `Copy only`, which copies without saving. If the stored release changed, refresh the panel and require a new choice. Closing aborts panel work. Quitting or losing eligibility also aborts background work. No late completion reopens a view. |
| Browser or clipboard unavailable, refused or timed out | Keep the exact static URL or full command visible and pageable. Offer retry and manual copy. Report success only after the external helper accepts the request. Unrecognized installations get the installation guide, never a guessed command. |
| Pane shrinks or click loses its target | Clamp page and selection. Below the supported panel size show a resize hint with Esc and quit still active. Widening restores access. Cancel stale hits. `U` and menu keys work without mouse support. |

## Verification for every phase

Start each change with its failing example and a preservation assertion. Use Node's runner. Exercise the real decision, state file and terminal. Substitute only external I/O, clock, credentials and helper processes. In a disposable copy demonstrate that one plausible wrong edit breaks each critical invariant. Keep its failure, undo only that edit, rerun and record the recovery. Review independently, repair, simplify and verify on the integrated inputs. Record failures even if later runs pass.

**Automated.** Run each phase's focused commands, then run the following sequentially with failure aggregation. All commands must pass. The efficiency command covers acquisition and scheduling regression. Only the dedicated update tests count npm traffic. The terminal suite owns actual frame and lifecycle evidence (`CONTRIBUTING.md:75-86`, `CONTRIBUTING.md:114-126`).

```sh
npm run lint
node --check index.mjs
npm test
npm run test:efficiency
npm run test:pty
```

Run focused update unit and terminal cases on the oldest supported Node major (22) and the project runtime (24). Include the packed, installed executable, both supported platform command maps and the real CLI entry through a symlink. In the new PTY suite, use the matching supplied tarball or pack this checkout, verify its bytes, install in a temporary prefix and set `GH_GLANCE_CAPTURE_ENTRY` to its bin symlink for the recorded offline check. Follow `test/package-boundary.test.mjs:47-76` and `test/pty/run.sh:83-89`. Remove the owned prefix on every exit. The ordinary package test can resolve npm dependencies. Only the update and status requests must use offline fixtures in this exercise. Verify installed `--help`, `--version`, inert imports and package contents. Do not equate simulated platforms with native checks. Use replayed frames for waits and assertions, raw bytes for control sequences and linear screen-reader output. Confirm no overflow or content below the guard row, one status line and a clean primary screen except intentional diagnostics or handoff. Keep tests sequential even when an individual case launches concurrent panes.

**Performance.** Before phase 1 preserve the unmodified `226485c` entry with its original manifest and matching dependencies in a local baseline checkout. From each candidate run `node scripts/measure-feature-interaction.mjs "$BASELINE/index.mjs"` with `BASELINE` set to that verified absolute directory. Use the same host, Node, package inputs, fixture, 80×24 geometry, five alternating pairs and 100 input paints. Preserve the existing median first-frame allowance of `baseline × 1.05 + 20 ms` and report p95 input-to-paint in ms (`scripts/measure-feature-interaction.mjs:14-49`). Compare against the paired run, never a historic time. The ordinary harness has updates disabled. Separately in phase 1, prove the first frame precedes any request. Press `U`, hold the response and verify the loading view and immediate Esc. From phase 2, hold the automatic request through a real navigation paint after the first frame and verify the row moves before success. Prove zero new GitHub API calls, no accumulating timers/listeners and a bounded record as pane and repository counts change. Do not infer memory savings from the timing harness.

**Manual.** No manual operation blocks automated acceptance. Native clipboard retrieval, actual text selection with the user's terminal modifier and perceived contrast need desktop or visual checks. Use an isolated, consenting desktop for those checks if requested. Record untested combinations. Never upgrade or change the user's clipboard as part of the automated gate.

## Handoff and review

- **Authority and base.** Planning only in `/Users/juan/code/gh-glance` on `develop` at `226485c098117019c65636a0f2938e5147e355ee`. Remote `develop` was `c6352f98b725562510e8cbd9dfc602c791f8f466`. The difference was the research document. Both have the same executable. The optional `.rpi/project/rpi-plan.md` was absent. No overlay or override applied.
- **Planning evidence.** The checkout and installed Homebrew CLI reported 0.23.0. On macOS arm64 with Node 24.24.0, lint, syntax and all 1,207 baseline tests passed sequentially. The same-code timing check used SHA-256 `546fc01fe5c0d493d872eb6ba01986ba096a8feef7006eeb70651a81a418fe29` on both sides. Median first frames were 188 and 170 ms. Input p95 was 38.33 ms. This checks the instrument and illustrates noise. It measures no update feature or process-tree memory. External references were checked on 26 December 2026.
- **Independent checks.** Two local read-only assignments had one slot and five minutes each, with no writes, tests, network or services beyond local graph queries. One mapped input and layout, the other mapped sharing and fixture isolation. Both returned source and test references. I verified the startup race, bracketed paste path, separate release claim and direct shell harness caller against source. No test service remains allocated.
- **Implementation record.** For each authorized phase record branch and worktree, base and integrated tip, owner, tests and runtime, contrary evidence, review findings and dispositions, cleanup, deviations and residual limits here or in the phase file. Verify the base again on resume. This is a local plan. No working branch publication, remote action, release, migration or install is authorized.

### Plan review

A third read-only reviewer had one slot for six minutes to check the four drafts against the owner decisions, baseline source, research and acceptance criteria. The reviewer returned nine findings and supporting references, then rechecked all nine fixes in a second pass of up to three minutes. Both passes excluded edits, tests, network and task services. All nine findings are resolved in the plan. Feature behavior remains to be tested during implementation.

| ID | Resolution and required evidence |
| --- | --- |
| R1 | Phase 3 tests Copy in `notify` and all three choices in `prompt`. |
| R2 | Phase 2 owns its exclusive temporary file. Collision and replacement tests must preserve unrelated bytes. |
| R3 | Phase 3 rejects mixed input before dispatching clicks. Prove quit with `q`. Check byte preservation separately when Esc can merge with a report. |
| R4 | Phase 2 separates session-only checks and restricts reminder writes to `prompt`. Track file access as well as saved bytes. |
| R5 | Phase 2 caps the automatic menu at one per root and local day across versions. Repeat with a rollback. |
| R6 | Phase 2 maps every readiness source. Exercise an unchanged snapshot after a warm start on both client routes. |
| R7 | Phase 1 uses a one-cell marker on narrow screens. Phase 3 checks the actual hit bounds. |
| R8 | Phase 1 isolates both endpoints. Phase 2 exercises the real unset default separately from the harness defaults. |
| R9 | Phase 1 restricts both child environments. Check that fake secrets and preloads are absent. |

**Next gate.** Approve the proposed scope and defaults before authorizing phase 1. No unresolved design question blocks review.
