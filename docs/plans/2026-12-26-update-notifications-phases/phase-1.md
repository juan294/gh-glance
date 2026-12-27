# Phase 1. Check for an update on request

**Implemented, 26 December 2026.** Evidence, review findings and deviations: [implementation notes](../2026-12-26-update-notifications-notes.md).

[Master plan](../2026-12-26-update-notifications.md) · First increment. Start from the approved planning tip. Apply the master decisions, recovery table and verification gates. There is no scheduled check, shared update state, automatic notice or reminder in this phase.

**Outcome.** From an ordinary tab, `U` opens a keyboard panel, shows the running and published versions, and lets the user open release notes or copy a command. An unsupported installation gets instructions. No change to ordinary footer layout.

**Owned files.** Edit `index.mjs`, `test/pty/run.sh`, `docs/user-manual.md`, `README.md`, `SECURITY.md`, `CONTRIBUTING.md` and `CHANGELOG.md`. Add `test/updates.test.mjs`, `test/pty/updates.test.mjs` and `test/pty/fixtures/update-io.mjs`. Keep the executable self-contained. No production endpoint, path or fake-install override for tests.

## Start with the visible failure

Load the four-row Actions fixture, select a row, press uppercase `U` and hold the registry response. Assert that the **first** panel says `Checking for updates`, the selected row's URL has not opened and exactly one request targets the fixed npm URL. Release a synthetic `0.24.0` response for `0.23.0`. Expect the two version numbers and the correct action for that installation. This fails today because the keyboard table and dispatch contain no Updates action (`index.mjs:12791-12809`, `index.mjs:21045-21290`). Pair with plain Enter opening the original row once and with lowercase `u` still inspecting unknown relationships (`index.mjs:21180-21181`).

First force `GH_GLANCE_UPDATES=off` in the common test shell environment for ordinary and signalled launches, including direct callers. Only the dedicated test preload may re-enable checks inside an isolated child. It must install a deny-by-default fetch stub **before** enabling the setting, accept only the fixed npm URL and expected request shape, and record counts, timing and unexpected calls. Never forward a request. Stub the clipboard and browser child boundaries, preserve the real `gh` fixture, and use synthetic credentials only. Exercise a disabled run with the recorder installed. For the genuine default test in phase 2, also stub the exact GitHub status summary URL (`index.mjs:18002`) before unsetting both settings. Count the two destinations separately. The harness otherwise sets `GH_GLANCE_GITHUB_STATUS=off`, which selects implicit manual mode (`test/pty/capture.mjs:549-551`). A preload crash fails the test. Do not rely on CI detection since the harness unsets it (`test/pty/run.sh:110-114`, `test/pty/run.sh:136-149`).

## Lookup and actions

```text
@ openUpdates(origin, activeView, environment) -> panel
ctx: running version from the adjacent package, monotonic clock, fixed fetch and process boundaries
do:
  1. Require ordinary navigation and the single U binding. Never split a text chunk into shortcuts. Set panel ownership synchronously. Until the first panel paint, consume further action keys without applying them to either view. Preserve the tab and cursor.
  2. Check eligibility and local version before any update-specific file or network effect. Explain a refusal in the panel. Compute installation evidence locally.
  3. Reuse an active lookup. Otherwise show a known current result immediately when opening a notice. A new request requires at least 60 seconds since this pane last started one. Phase 2 shares the gap for prompt and notify only.
  4. Set a new request identity and show Checking for updates. GET https://registry.npmjs.org/gh-glance/latest with Accept application/json, credentials omit, redirect error, no referrer and a five-second total deadline. Pass no repo, current version, host, user, token or npm configuration.
  5. Require HTTP 200. Bound declared and streamed bytes at 64 KiB with readBoundedText. Cancel an unread or oversized body. Require one object named gh-glance and validate only its version. Ignore all URLs, descriptions, scripts and commands.
  6. Recheck the request identity, mount and current eligibility before applying anything. Compare the three numbers left to right. Only strictly newer enables upgrade actions.
br: r retries this lookup with the same checks. No request on render, navigation, focus, ordinary r or R.
fail: report a fixed reason, permit retry at the stated time and keep Esc usable. Cancel on dismissal, loss of eligibility, unmount or handoff. Ignore late replies.
```

Accept only complete ASCII decimal `major.minor.patch` strings with three nonnegative safe integers, no leading zero except `0`, at most 50 bytes, and exact end of input. The manifest and npm use bare versions. Add `v` for display only. Reject suffixes, whitespace, terminal controls and unsafe numbers. Test `0.9.9 < 0.10.0`, major and patch transitions, equal, ahead, trailing newline, a prerelease and missing metadata. Do not use the release driver's private comparison or load scripts outside the package (`scripts/release-candidate.mjs:359-388`, `test/package-boundary.test.mjs:49-77`).

| Proof in precedence order | Menu when newer |
| --- | --- |
| The module realpath ends in `/Cellar/gh-glance/<keg>/libexec/lib/node_modules/gh-glance/index.mjs`. The keg is the running version with an optional numeric Homebrew revision. The first executable `brew` on PATH belongs to that installation. | Show Homebrew, `brew upgrade gh-glance` and the possible tap delay. Match path components, including on Linux. |
| A Unix installation matches `<prefix>/lib/node_modules/gh-glance/index.mjs`, the active `<prefix>/bin/gh-glance` resolves to that file and the active npm and Node executables use that prefix. No conflicting explicit prefix or manager evidence. | Label this a likely global npm install. Show `npm update -g gh-glance` and explain that npm must target this prefix. Never invoke npm to detect the provider. |
| A source checkout, linked package, project dependency, missing paths, mismatched versions or prefixes, or ambiguous manager | State that the installer could not be confirmed. Give `I Installation guide` in place of Copy. Do not guess or run a command. |

Use the physical entry location, as in `index.mjs:61-75`. Check the first executable on PATH for each tool without running it. Only the npm test compares the Node candidate with `process.execPath`. Homebrew can select a different Node through its shebang, as it does on the inspected machine. For Homebrew require `<prefix>/bin/brew` at the prefix above `Cellar`, allowing its usual symlink. A missing or mismatched brew in a Homebrew tree goes directly to the unknown case. Never fall through to npm. A checkout behind `npm link` resolves outside the global package tree (`docs/user-manual.md:221-248`). [npm's folder rules](https://docs.npmjs.com/cli/v11/configuring-npm/folders/#executables) support the prefix test. They cannot establish a future shell's npm settings. Tell users to restart running panes and check `gh-glance --version` after upgrading. The running process continues displaying its own version.

```text
@ perform(action, displayedVersion, panelId) -> visible outcome
do:
  1. Require a live panel and an explicit, visible action. Ignore duplicate activation while pending. Recheck the displayed version and manager before Copy. A changed result requires a new choice.
  2. L opens the fixed project releases list. I opens the fixed install guide only in the unknown case. Keep the panel open. No URL from a response or repository row.
  3. Copy sends the exact locally selected command without a newline to the helper's stdin, closes stdin and waits for successful exit. Never execute the command.
  4. On success show Command copied in the panel for 1.5 seconds, then return. Esc can leave immediately. Ignore duplicate actions and cancel the return timer if the panel closes. In phase 2 apply the response rules before invoking the helper.
fail: on spawn error, broken pipe, nonzero exit, timeout or unsupported platform retain the command or URL and offer retry. Dispose of the owned child and suppress stale callbacks.
```

Use [the releases list](https://github.com/juan294/gh-glance/releases) and [the install guide](https://github.com/juan294/gh-glance/blob/main/docs/user-manual.md#install). Use the existing fixed-argument opener with its `run` callback and a panel-owned abort signal. Keep row URL checks and callers unchanged (`index.mjs:7998-8079`). The default wrappers remove only the Jev credential (`index.mjs:54-57`, `index.mjs:19597-19599`). For both browser and clipboard launch with an explicit allowlist for PATH, home, locale and desktop session variables. Exclude credentials, preload options and shell commands. Use the existing `spawn` wrapper, three-second deadline, abort signal and ignored child output. Use [pbcopy](https://manp.gs/mac/1/pbcopy) on macOS, [wl-copy](https://github.com/bugaevc/wl-clipboard/blob/master/data/wl-clipboard.1) with Wayland, or [xclip](https://github.com/astrand/xclip/blob/master/xclip.1) with `-selection clipboard` on X11. Linux helpers can serve the clipboard in the background. Await the direct child and never wait for an inherited output pipe to close. Without a display or helper, keep the manual fallback. No OSC 52 writes.

## Panel contract

- Add exact uppercase `U` to `KEY_TABLE` with the scope “ordinary data tabs” and to the end of `HELP_PRIORITY` (`index.mjs:12791-12851`). Keep a single update view beside existing overlays. Editors own text, including `q`. Genuine global quit and Ctrl+C still exit. While the panel owns input, Esc returns, `L` opens notes, `I` opens the guide when offered, `r` retries, Up/Down or `k`/`j` choose, Enter invokes only the selected enabled action and PgUp/PgDn scroll details. Consume everything else. Neither a repeated key nor a late callback can spill into the underlying tab. Loading, error and current-version states have no hidden default action.
- Replace the body, edges, counts and footer hints as a unit. Retain the tab strip and semantic status. Set the top label to Updates and hide the table header and its drag handles (`index.mjs:23931-23933`, `index.mjs:23962-23976`). Reuse the surrounding frame and wrapping conventions (`index.mjs:17476-17528`, `index.mjs:20682-20694`, `index.mjs:24054-24182`). On a 24×10 pane reserve 19×4 body cells independently of table headers. Page details above a pinned selected action with its position on the lower edge. At 19 cells omit the gap after the cursor so `>Remind me tomorrow` fits exactly. Keep paging and escape hints reachable. Wrap long tokens losslessly. Preserve full copy bytes. At larger sizes show all choices together when they fit. On resize recompute pages and hit areas, retaining the chosen action by identity. Never restore an expired or removed row.
- Use Ink’s `usePaste` while an ordinary tab or Updates can receive `U` or panel input. Do not turn pasted `U`, Enter, `L`, Esc or controls into actions. Keep Focus and range editor text validation and limits. Preserve ordinary shortcuts and terminal handoff. Ink 8 otherwise forwards an entire paste to ordinary input (`node_modules/ink/build/components/App.js:194-227`, `node_modules/ink/build/hooks/use-paste.js:29-59`). Also exclude bracketed paste from the raw mouse and focus scanner in this phase. Track split delimiters independently of the 20 ms report join limit without buffering the body. Return the original input to Ink. A bare, unfenced single character is indistinguishable from typing.
- Publish the key, check destination, disabled cases, installation limits and clipboard behavior in user help and docs. Keep `--version` output exact. Use `CHANGELOG.md:8` for the new entry and preserve published sections.

## Automated acceptance and stop

Run `node --test test/updates.test.mjs`, then `node --test --test-concurrency=1 test/pty/updates.test.mjs` and the [master gates](../2026-12-26-update-notifications.md#verification-for-every-phase). Check these before proceeding.

- Run on Node 22 and 24 at 24×10, 45×14 and 80×24. Cover realpath fixtures for both managers, a Homebrew path containing `node_modules` while the shell uses NVM, an npm prefix mismatch, a source link and unknown paths. Run the package entry through a temporary prefix. Validate exact command bytes, fixed links, missing or conflicting brew, helper errors and retry, warning text, Ctrl+C, Esc, selection changes and cleanup. Assert synthetic tokens and `NODE_OPTIONS` reach neither helper. Read every page of the narrow panel. Include ASCII, Unicode, `NO_COLOR` and linear output.
- Hold the response, press `U` and `r` repeatedly, resize, close and deliver the late result. Expect one lookup, no late UI effect, no child or timer leak and normal row activation after return. Exercise each applicable error in the master recovery table, a good result after the gap and a 64 KiB + 1 streamed response. Test that a single text chunk containing `U` and Enter invokes neither a row nor a menu choice (`node_modules/ink/build/input-parser.js:111-115`). Test split paste delimiters, pasted mouse and focus reports, real editor paste, and balanced mode 2004 on exit and handoff. Test a malicious URL field without opening it.
- Run a recording preload against import, early exits, rejected arguments, missing CLI, doctor, bridge, server, redirected and noninteractive paths **without** a blanket off switch. Check zero update I/O. Confirm normal and connected dashboard target eligibility separately. Compare the normal screen with updates off and the original source. Prove a wrong provider branch or missing menu input guard fails its assertion.

**Stop** when the user can check and act on demand, the checks pass and the handoff is recorded. No automatic public request yet.
