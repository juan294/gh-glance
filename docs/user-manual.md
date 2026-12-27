# gh-glance user manual

## Terminal preview

```
[1:Actions (4)]   2:Issues    3:Pull requests    4:Security    5:Events
───────────────────────────────────────────────────────────────────────────
╭─ Actions · owner/repo ──────────────────────────────────────────────────╮
│     TITLE                  │WORKFLOW  │BRANCH        │TIME   │UPDATED   │
│ ─────────────────────────────────────────────────────────────────────── │
│ >+  ci: pin actions to com… #443 CI    develop        1m20s   96d ago   │
│  x  fix: restore the prima… #442 Code… develop        1m28s   96d ago   │
│  +  chore: bump dependenci… #441 CI    dependa…int-10 30s     96d ago   │
│  -  docs: update the readme #440 CI    develop        15s     97d ago   │
│                                                                         │
│                                                                         │
╰──────────────────────────────────────────────────────────────── 4 of 4 ─╯
· Watching               Refresh: r Quit: q Help: ? Move: ↑↓ Open: Ent w
```

> Generated from this candidate's real binary under the repository PTY harness
> at 76 columns, using its deterministic fixture data and
> `GH_GLANCE_ICONS=unicode`; the repeatable command is in
> [CONTRIBUTING.md](../CONTRIBUTING.md). With a Nerd Font (the default), row
> icons are Octicon glyphs instead.
>
> The `>` on the first row is the cursor. Four more markers appear when they
> apply: a `+` after a tab's count means the list was truncated by the fetch
> limit, a `!` after the Actions count means the newest run failed — so "is CI
> red" is answerable without switching to that tab — an `x` means the tab's
> latest fetch failed, and a `?` in place of the Security count means its
> endpoints could not be read, which is not the same as there being nothing to
> report. `5:Events` gains an
> unread count such as `(3)` when waits or problems arrive while it is closed;
> see [Events](#events).

<!-- contract:allow-emoji -- the check/cross above stand in for Nerd Font
     Octicons the app actually draws; they are literal examples, not decoration. -->

## Why

GitHub's own web UI already shows all of this. `gh-glance` exists for the
moment you don't want to alt-tab to a browser tab to check whether CI is
still red, whether someone commented on your PR, or whether Dependabot found
something new -- it's meant to sit in a corner of your terminal and just be
current.

## Features

- **Actions** -- recent workflow runs: status, title, workflow, branch,
  elapsed time, age
- **Issues** -- open issues: title, author, first label, age
- **Pull Requests** -- open PRs: title, author, branch, review status
  (approved / changes requested / pending), age
- **[Focus](#focus-loaded-work)** -- `/` searches loaded Issues and PRs locally;
  optional `J` adds semantic matching after explicit consent
- **[Selected CI evidence](#selected-ci-evidence)** -- `d` opens exact run/job
  facts and `l` loads a failed-job log in standalone mode; optional
  [CI observations](#optional-ci-log-observations) cite original log lines
- **[Personal attention](#personal-attention)** -- `a` shows personal review,
  assignment and authored-PR facts in standalone mode; optional metadata badges
  leave the exact queue and order unchanged
- **Security** -- open Dependabot, code-scanning, and secret-scanning alerts,
  sorted with the most severe first and with severity spelled out rather than
  carried by colour alone. Each source starts with its newest 100 open alerts.
  When that page is full, Dependabot and code scanning also fetch bounded
  critical/high priority lanes before merging and de-duplicating the result.
  The `+` marker means at least one bounded lane filled, so the visible priority
  set may still be incomplete. Code and secret scanning require GitHub Advanced
  Security -- see [Limitations](#limitations).
- Tab bar with live counts, pinned to the top of the pane above a divider,
  switchable via `1`-`5`, arrow keys, or `Tab`/`Shift+Tab`
- **[Events](#events)** -- `5` opens the pane's status history:
  automatic waits, failed refreshes, Security source notes, cleared causes and
  GitHub's own platform status. Only causes that need you stay above a table
- Adjustable full-table columns, with visible header grips, a keyboard width
  mode, and preferences kept separately for each tab
- `lazygit`-style panel frame: the tab name sits in the top border, the
  visible-of-total row count in the bottom
- A semantic footer for the active tab: **Watching** is settled or scheduled;
  **Cached** shows a secondary view's source age until its next requested refresh;
  **Checking** means admitted work is live; **Paused** protects a held or
  unavailable budget; **Failed** names a normal fetch error; and **Limited**
  means Security visibility is incomplete. Startup and manual Checking can
  animate. Adapted automatic checks, Watching, Cached, Paused, Failed, and Limited are
  static. A pure shared-lane wait adds `sharing N` without moving the key hints
- Row state icons are real GitHub Octicons (via the Nerd Font glyph set), not emoji
  -- with a plain-ASCII fallback for terminals without one
- Readable without colour: severity has its own column, a failing newest run puts
  a `!` on the Actions tab, and the active tab is bracketed, so `NO_COLOR=1` and
  colour-vision deficiency both stay navigable. Run-state *glyphs* are not all
  distinct -- timed-out, action-required and running share one, as do skipped,
  neutral, stale and queued -- so the tab marker, not the row icon, is what
  answers "is CI red" without colour
- Says when it is stale rather than showing old data silently, and marks a tab
  whose last refresh failed
- Keeps the last successfully parsed rows visible during temporary failures and
  across a restart, scoped to the repository being watched
- Adapts row count to the terminal pane's height live, on resize
- Enters the terminal's alternate screen buffer on launch (like `lazygit`,
  `htop`, `vim`) so the shell prompt that launched it stays out of view, and
  is restored cleanly on exit without old status lines accumulating below the
  frame

## Prerequisites

- [Node.js](https://nodejs.org/) `>=22` (Ink requires it; Node 20 is end-of-life)
- The [`gh` CLI](https://cli.github.com/) `>=2.20`, authenticated for the host
  you intend to watch (`gh auth login`, or `gh auth login --hostname <host>` on
  a GitHub Enterprise or EMU tenant -- see [GitHub Enterprise and
  EMU](#github-enterprise-and-emu))
- A terminal font with [Nerd Font](https://www.nerdfonts.com/) glyphs (for the
  row icons to render correctly -- without one, they'll show as blank
  boxes; see [Icons without a Nerd Font](#icons-without-a-nerd-font))

## Install

With Homebrew on macOS or Linux:

```bash
brew install juan294/tap/gh-glance
```

Future updates use your normal `brew upgrade`. The
[Homebrew tap](https://github.com/juan294/homebrew-tap) follows published npm
releases automatically and supplies its own Node runtime. If moving from npm,
remove existing npm copies first; the tap README includes migration commands.
Restart running dashboard panes after upgrading.

Alternatively, install with npm (Node.js 22 or newer):

```bash
npm install -g gh-glance
```

Use one installation method. NVM keeps global npm packages separate for each
Node installation, so an npm update may not affect a copy launched from another
prefix.

That is the whole install for the default standalone dashboard. `gh-glance`
ships as a single `index.mjs` with no build step, so there is nothing to
compile. The optional collector, SSH, webhook, and GitHub App modes use the
explicit configuration described below.

The installed package is a CLI, not a JavaScript library. The `gh-glance`
executable is supported; package-root and deep imports are intentionally
blocked so an internal test seam cannot become an accidental public API.

Every published version is the exact tarball GitHub Actions packed and tested
for the release pull request, published by GitHub Actions from a tagged commit
on `main`, never from a maintainer's laptop, and carries [npm
provenance](https://docs.npmjs.com/generating-provenance-statements) linking
the tarball back to the workflow run and commit that published it. The
"Provenance" section on the [package
page](https://www.npmjs.com/package/gh-glance) shows the exact source.

### First run

The footer keeps `?` available for contextual help, even in a narrow pane.
Help explains the selected repository and host, the current observation, and
what to do next; its pages keep long targets and recovery details reachable.

The default standalone dashboard uses the credentials and active account
already selected by your local `gh` CLI. It does not persist or display the
token. Check that account before starting the dashboard:

```bash
gh auth status

# Only when no account is active:
gh auth login

gh-glance
```

Cloning over SSH or HTTPS and authenticating `gh` are separate credential
paths, so a successful clone does not prove that the active `gh` account can
access the repository through the API. For a non-default host, authenticate it
explicitly with `gh auth login --hostname <host>`.

If several accounts are authenticated on the same host, inspect and select the
one you intend to use:

```bash
gh auth status
gh auth switch --hostname github.com --user <login>
```

`gh auth switch` is an explicit user command, not a gh-glance action. It changes
the active account globally for that `gh` configuration. If `gh auth switch
--help` is unavailable, update `gh` to use this optional multi-account workflow;
the core gh-glance minimum remains unchanged. To keep simultaneous panes on
different accounts, use separate `GH_CONFIG_DIR` values as described under
[No account pinning](#limitations).

A successful empty result is different from a check that has not succeeded.
Actions says “No workflow runs found” and explains that runs come from workflows
with matching triggers. Issues and Pull requests report open items. Security
reports only the sources it could check and keeps unavailable-source notes visible.
An empty result is not a repository-wide health or security clearance.

On Actions, press `s` for an optional read-only setup check or `g` to open the
selected repository's Actions page. The setup check lists at most 100 workflows
in one request. It reports partial coverage and unfamiliar states explicitly;
zero workflows or an access error does not prove that Actions is disabled.
Setup results have their own check time and do not change the run list or its
freshness. A successful or partial result is reused for five minutes. Failures
keep the prior dated result and require `s` to retry after at least 30 seconds
and any shared API hold. There is no automatic setup retry. Setup checks are
available only in standalone mode; connected collector and SSH views offer `g`
instead. Neither key creates, enables, edits, or dispatches a workflow.

“Checking” and “Waiting to check” mean no successful result is available yet.
A failed load shows the actual recovery action. A failed refresh keeps the prior
result and its original check time. “Needs an update” describes overdue data;
it does not by itself mean a network request failed. Unknown or future source
clocks show “Last-check time unavailable”.

By default, Issues, Pull requests and Security continue to refresh while you work on another tab. Opening a tab shows its latest saved rows. Press `r` to request a fresh check. With `--background on-demand`, opening a secondary tab or pressing `r` requests an observation.

### From a clone

For hacking on it, or to run an unreleased revision:

```bash
git clone https://github.com/juan294/gh-glance.git
cd gh-glance
npm install
npm link   # makes the `gh-glance` command available globally
```

`npm link` is what puts `gh-glance` on your `PATH`; it symlinks the global
bin at your Node version's `bin/` directory through to this checkout:

```
<node>/bin/gh-glance -> <node>/lib/node_modules/gh-glance -> /path/to/your/clone
```

Because the link resolves to the clone rather than to a copy, you can move
or rename the directory and the command keeps working. Two things do break
it, and both are fixed by re-running `npm link` from the clone:

- switching Node versions (nvm/fnm install their own global `bin/`)
- setting up on a fresh machine, or after `npm unlink -g gh-glance`

A linked clone shadows a global install, since both write the same bin name.
Run `npm unlink -g gh-glance` before `npm install -g gh-glance` if you want
to go back to the published version.

### Using it as a workspace pane

`gh-glance` takes no arguments and infers the repo from the working
directory, so it drops straight into a pane definition of whatever
workspace tool you use. With [summon](https://github.com/juan294/summon),
that's a one-line pane in a layout file:

```
pane.enhance=gh-glance
```

Point the pane at the bare command rather than an absolute path to
`index.mjs` -- resolving through `PATH` is what lets the clone move without
every layout needing an edit.

## Usage

Run it from inside any locally cloned GitHub repository:

```bash
gh-glance
```

It infers the repository from the current directory's git remote, the same
way `gh` itself does -- no flags or config needed. When the remotes name more
than one repository (a fork with an `upstream` remote, for example), it uses
the default chosen with `gh repo set-default`; without one, it asks you to
choose instead of guessing.

```bash
gh-glance --help      # usage and keybindings
gh-glance --version   # print the version
```

It's an interactive full-screen dashboard, so it exits with an error if
stdout isn't a terminal rather than streaming redraw frames into a pipe.

### Keybindings

| Key | Action |
|---|---|
| `1` `2` `3` `4` | Jump to Actions / Issues / Pull Requests / Security |
| `5` | Open Events, the pane's status history. `↑` / `↓` and `PgUp` / `PgDn` scroll it, `r` checks GitHub's status page, and `1`-`4` or `Esc` return to a section. |
| `←` / `→` | Previous / next tab (Events is the fifth position) |
| `Tab` / `Shift+Tab` | Next / previous tab |
| `↑` / `↓` or `j` / `k` | Move the cursor between rows |
| `PgUp` / `PgDn` | Move a page at a time |
| `Enter` | Open the selected item, or accept an onboarding prompt |
| `r` | Request a current-tab refresh. It sends the cached validators, so an unchanged tab answers `304` and spends nothing. A safe grant is still required. |
| `R` | Resynchronize the current tab: one generation without validators, and the only key that clears a negative capability backoff. Still subject to the budget and the secondary cooldown. |
| `s` | On Actions, request or reuse a read-only setup check (standalone only) |
| `g` | On Actions, open the selected repository’s Actions page |
| `/` | Search loaded Issues or Pull requests with Focus |
| `d` | On Actions, inspect the selected run and jobs (standalone only) |
| `a` | Open personal attention for a verified human user (standalone only) |
| `J` | In Focus, a loaded CI log or attention, request optional Jev interpretation; requires `--jev`, an API key and scoped consent |
| `m` | In semantic Focus, evaluate more loaded candidates; in attention, request the next GitHub detail batch |
| `l` / `e` | In CI details, load the selected failed/timed-out job log / edit its excerpt range |
| `x` | Revoke the current scope's Jev permission and clear its semantic results; in CI, also clear the active log and excerpt |
| `w` | Adjust table column widths |
| `U` | From an ordinary data tab, read about a newer gh-glance and copy the matching upgrade command. See [Checking for updates](#checking-for-updates). |
| `?` | Open or close contextual help; `n` / `p` moves through its pages |
| `q` / `Esc` / `Ctrl+C` | Quit from ordinary navigation; `Esc` leaves feature views, editors and width mode. While editing a query or range, `q` is text and `Ctrl+C` quits. |

### Checking for updates

Once a day, one pane asks `https://registry.npmjs.org/gh-glance/latest` for the latest published version, and all your panes on this computer share the answer. gh-glance never installs anything. When a newer version is published:

- The footer shows `U Update available` and the version you are **running**. A narrow pane shows `U Update` or `U new`. The notice gives way to the status and to the keys you need.
- A pane that you just started can open the Updates panel by itself. This happens at most once a day for all panes together, only within eight seconds after the start, only when the first list has loaded, and never after you pressed a key. gh-glance spreads the first requests of its panes over up to five seconds, so the panel can take some seconds to appear. For the first half second it ignores every key except `Esc`, `q` and `Ctrl+C`, so a key that you meant for the list does not answer it. If the first list loads later than that, the pane shows only the notice, and the chance stays open for the next pane that you start.

Press `U` on Actions, Issues, Pull requests or Security to open the Updates panel at any time. It shows the published version beside the one you are running. Without a result of today it asks npm first.

If the published version is newer, the panel shows the command for your installation:

- **Homebrew:** `brew upgrade gh-glance`. The tap can take some time to catch up with npm.
- **Global npm install:** `npm update -g gh-glance`. gh-glance recognizes this case from the location of the running files, so npm must still use the prefix that the panel shows.
- **Anything else,** for example a clone, `npm link`, a project dependency, or an environment where `brew` or `npm` belongs to a different installation: the panel offers this manual's [Install](#install) section and no command.

Below the command the panel offers three answers. They apply to all your panes, and the notice in the footer stays in every case.

| Answer | Effect |
|---|---|
| Copy command | Copies the command and reminds you tomorrow |
| Remind me tomorrow | No panel by itself until tomorrow. `Esc` does the same. |
| Skip this version | No panel by itself for this version. A later version starts again. Your last answer counts: if you open the panel with `U` later, `Esc` replaces the skip with a reminder for tomorrow. |

| Key in the panel | Action |
|---|---|
| `Enter` | Run the selected action, for example Copy command |
| `L` | Open the [release notes](https://github.com/juan294/gh-glance/releases) in your browser |
| `I` | Open the installation guide, when no command is offered |
| `r` | Check again, at most once every 60 seconds |
| `PgUp` / `PgDn` | Read the rest of the text in a small pane |
| `↑` / `↓` or `j` / `k` | Choose an action, when there are several |
| `Esc` | Return to the tab as you left it |

With `GH_GLANCE_UPDATE_MOUSE=1` you can also click the notice in the footer, and in the panel the release notes, the installation guide and the visible choices. A click does what the key does. It is off by default, because the terminal reports the mouse to gh-glance while one of these is visible: to select text you then need the terminal's bypass modifier, commonly `Shift`, and the wheel does not move the list. Nothing else becomes clickable, and linear screen-reader output keeps the mouse off.

Copy uses `pbcopy` on macOS, `wl-copy` on Wayland and `xclip` on X11, always on the machine that runs gh-glance. Without one of them, or when you work over SSH, select the command in the panel. After you upgrade, restart your panes and run `gh-glance --version`: a running pane keeps the version it started with.

| Setting | Effect |
|---|---|
| `GH_GLANCE_UPDATES=prompt` | The daily check, the notice and the panel that can open by itself. This is the default. |
| `GH_GLANCE_UPDATES=notify` | The daily check and the notice. The panel opens only with `U` and offers no reminder. |
| `GH_GLANCE_UPDATES=manual` | A check only when you press `U`. The result stays in that pane and nothing is saved. |
| `GH_GLANCE_UPDATES=off` | No check and no notice. `0` or an unknown value does the same. |

If you turned off or redirected the GitHub status check with `GH_GLANCE_GITHUB_STATUS` and did not set `GH_GLANCE_UPDATES`, the default is `manual`.

The check needs an interactive terminal on macOS or Linux and a `github.com` target. It is not made in CI, by `--doctor`, by the collector or by its bridge. It uses no GitHub quota. A daily check that fails is not repeated until the next day, or until you press `r` in the panel. The request sends no account, repository, token, npm setting or gh-glance version. Like the GitHub status check, it uses Node's built-in `fetch`, which does not read `HTTPS_PROXY`.

Panes share the result and your answer in one small file beside the [saved column widths](#saved-column-widths):

```text
$XDG_CONFIG_HOME/gh-glance/updates/state.json              absolute XDG root
~/Library/Application Support/gh-glance/updates/state.json macOS fallback
~/.config/gh-glance/updates/state.json                     Linux fallback
```

It holds version numbers, times and your last answer, and does not grow with panes or repositories. Panes on another computer do not see it. If gh-glance cannot trust or read this file, it leaves the file as it is, stops the automatic check, and says why in the Updates panel. `r` still checks for that pane only. To start again with a damaged file, close your panes, move the file aside and restart.

### Events

Lines above a table appear only when you must act: a local coordination store
that needs `gh-glance --doctor`, a lost GitHub login, an inaccessible
repository, or a repeated request limit that waits for `r`. Everything else
goes to the fifth section, `5:Events`: automatic waits (budget checks,
quota pacing, other panes), failed refreshes with their raw text, Security
sources that are not enabled or not available, refreshes, and the moment each
cause cleared. The table no longer moves when a wait starts or ends.

Events are listed newest first, with the time, a level glyph, the source and
the text; repeats are counted (`x12`), and an open wait shows its next retry.
History is in memory for the pane, starts with the earlier recovery
transitions from the shared journal (dimmed, `Earlier session`), and keeps the
latest 500 events.

The first row of the view is GitHub's own platform status, read from
`https://www.githubstatus.com/api/v2/summary.json` every 10 minutes (15 after
a failure), when you open the view, when you press `r` in it, and when a tab
starts failing (at most once a minute). It is a plain HTTPS request with a
validator, outside `gh` and the API governor, so it spends no GitHub API
quota. Incidents and outages that touch API Requests, Actions, Issues, Pull
Requests, Git Operations or Webhooks are problems: each keeps the badge red
until it resolves. About a third of GitHub's incidents are posted without a
component; those count as problems when the name names something the
dashboard shows (Actions, runners, requests, the API, Git, repositories,
Dependabot, code or secret scanning, or "GitHub services"), and are listed as
information otherwise, so a Copilot or billing incident never turns the badge
red. Incidents tagged only with other products are not listed. The check runs only
when the target host is `github.com` and is off with
`GH_GLANCE_GITHUB_STATUS=off` (see [Configuration](#configuration)). The
request uses Node's built-in `fetch`, which does not read `HTTPS_PROXY`; where
only a proxy reaches the internet the row reads "GitHub status unavailable",
and `GH_GLANCE_GITHUB_STATUS=off` turns it off.

The tab label shows how many waits and problems arrived since you last opened
the view, for example `5:Events (3)`: red when any is a problem or needs
action, yellow when all are waits. A wait that ends in under two minutes stops
counting at that point, although the view still lists it. Each wait is measured
on its own, so repeated short waits do not add up. Routine
refreshes never change the badge, so an idle pane still redraws nothing. The status bar keeps its one-row state
(`Paused`, `Stale`, ...) as before.

### Adjusting column widths

Press `w` to adjust the named fixed-width columns in the visible full table.
The flexible **TITLE** or **SUMMARY** column, status and severity cells, and
compact layouts are not adjustable. Outside width mode, the normal arrow,
`Tab`, `Enter`, and refresh meanings above are unchanged.

| Key | In width mode |
|---|---|
| `Tab` / `Shift+Tab` | Select the next / previous adjustable column |
| `←` / `→` | Resize the selected column by one cell |
| `Shift+←` / `Shift+→` | Resize the selected column by five cells |
| `r` | Reset the selected column to its default |
| `R` | Reset every width on the active tab |
| `Enter` / `Esc` / `w` | Finish and leave width mode |
| `q` / `Ctrl+C` | Quit globally |

While the mode is active, the ordinary status hints are replaced by a bounded
line such as:

```text
Width: BRANCH 14  Tab select  <- -> resize  r reset  Esc done
```

After pressing `w`, you can also left-drag a visible `│` header grip. A grip
works only while width mode owns the input, so a click outside that mode does
not enter it. Releasing the button, including outside the header, ends the
drag. Row clicking, hover behavior, and pointer-shape changes are not supported.

While width mode is active, terminal-native text selection may require your
terminal's mouse-reporting bypass modifier, commonly `Shift`. Outside width
mode, gh-glance leaves mouse reporting disabled, unless you set
`GH_GLANCE_UPDATE_MOUSE=1` and the [update notice](#checking-for-updates), or a
link or choice of its panel, is visible.

The cursor tracks the *item*, not the row position, so it stays on what you
selected as new rows arrive above it. `Enter` works on Actions, Issues and Pull
Requests; the Security tab has no per-alert `gh` command to open. It clears
itself after 60s with no cursor movement, so a pane left idle in the corner of
a screen doesn't sit there marked forever -- and the next arrow key picks up
from what is on screen rather than jumping back to the top of the list.

If the current local repository has no GitHub remote, gh-glance shows a setup
prompt instead of raw `gh` stderr. Press `Enter` to leave the dashboard and run
the interactive `gh repo create` flow, then choose **Push an existing local
repository**. Plain `gh repo create` is intentional: adding `--source` would
switch `gh` into non-interactive mode and require choosing a visibility in
advance. Press `q` or `Esc` to decline. To watch an existing repository without
attaching this folder, restart with `gh-glance --repo owner/name`.

The panel names the selected repository, including targets inferred from Git
remotes: `╭─ Actions · acme/widget ─`. Non-default hosts are included in the
target. Selection does not prove that the active account can access it. When
the pane is too narrow for the target, press `?` to read its complete name and
host, the current check state, source time, recovery action, and key reference.

Help wraps long text and uses `n` / `p` for next / previous page. `?` closes it;
any other ordinary key closes help without performing that key's usual action.
`q`, `Esc`, and `Ctrl+C` still quit. Width mode keeps its own keys: leave it
before opening help.

If `gh-glance` is started without an interactive stdin (for example with stdin
redirected), the key handlers cannot run and the status bar shows only `Quit: ^C`
rather than advertising keys that would do nothing.

## Configuration

`gh-glance` still takes no arguments by default, so it drops straight into a
pane definition. Flags are there when you want them:

| Flag | Effect |
|---|---|
| `-R`, `--repo [host/]owner/name` | Watch a specific repository instead of the current directory's. Works from anywhere -- you do not need a local clone. The optional host targets a GitHub Enterprise or EMU data-residency tenant, e.g. `tenant.ghe.com/acme/widget`. |
| `--refresh <seconds>` | Minimum interval for ordinary timed polls, 2–3600 seconds, default 5. Quiet active tabs slow down after two unchanged checks. A shared change check can refresh the selected Issues or Pull requests tab sooner. The governor may delay a request. |
| `--tab <name>` | Start on `actions`, `issues`, `prs` or `security`. |
| `--background <mode>` | `all` (default) watches the selected tab and the other data tabs. Standalone panes share a change check for Issues and Pull requests. `on-demand` watches active Actions and checks secondary tabs when you open them or press `r`. `off` watches only the selected tab. See [Rate limit](#rate-limit) for focus checks and timing. |
| `--jev` | Enable optional semantic Focus, CI observations and attention badges in an interactive standalone dashboard. Requires `TYPESAFE_API_KEY` and explicit scoped consent; startup and ordinary refresh send no model requests. |
| `--jev-max-requests <n>` | Set the per-process model-call cap, 1-10000 (default 100); requires `--jev`. |
| `--verbose` | Log one line per dashboard `gh` call to stderr, with timing and outcome. Credential lookup and the account-identity proof are deliberately excluded, so that they cannot log anything derived from a token. stderr must be redirected: `gh-glance --verbose 2>gh-glance.log`. |
| `--doctor` | Print a diagnostic report and exit. See [Diagnostics](#diagnostics). |
| `--doctor --probe` | Add bounded, admitted GitHub capability probes to the local diagnostic report. |
| `--serve --config <path>` | Run the optional local collector in the foreground from a private, versioned JSON allowlist. |
| `--connect local` | Subscribe the dashboard to the current OS user's collector. No GitHub request runs in the client process. |
| `--connect ssh:<alias>` | Subscribe through the named SSH config alias. The client starts only the fixed remote collector bridge and never falls back to local GitHub acquisition. |
| `--collector-stdio` | Bridge bounded newline JSON on stdin/stdout to an already running local collector. |

An unrecognised flag exits 2 rather than being ignored, so a typo fails loudly.

### Optional local collector

The collector is opt-in and stays in the foreground. It is supported on macOS
and Linux. Windows continues to support the standalone dashboard, but rejects
collector hosting and bridge modes. The endpoint is always
`collector-v1.sock` inside gh-glance's private config directory; there is no TCP
dashboard/client transport or custom socket flag. The optional loopback webhook
ingress described below is the only HTTP listener.

Create a mode-0600 configuration file:

```json
{
  "version": 1,
  "providers": {
    "personal": { "type": "gh", "host": "github.com" }
  },
  "targets": [
    { "host": "github.com", "repo": "owner/repository", "provider": "personal" }
  ]
}
```

Then run the service and dashboard in separate terminals:

```sh
gh-glance --serve --config ~/.config/gh-glance/collector.json
gh-glance --connect local --repo owner/repository
```

Providers use the server OS user's existing host-specific `gh` login. Clients
select only an allowlisted `(host, repo)` pair and cannot submit credentials,
providers, API paths, queries, commands, or filesystem paths. Renamed aliases
that resolve to one repository cannot cross provider ownership. Disconnecting
keeps last-known-good rows and their source age, then reconnects to a new server
epoch without silently falling back to standalone polling.

#### Optional GitHub App provider

The default `gh` provider above is unchanged. A collector can instead opt in to
one GitHub App installation. gh-glance does not create or register the App,
install it, grant permissions, or generate its private key. Put the existing
PEM key in an absolute, current-user-owned mode-0600 file and name every allowed
repository ID and read permission explicitly:

```json
{
  "version": 1,
  "providers": {
    "automation": {
      "type": "github-app",
      "host": "github.com",
      "clientId": "Iv1.example",
      "installationId": 123456,
      "privateKeyFile": "/absolute/private/path/github-app.pem",
      "repositoryIds": [123456789],
      "permissions": {
        "metadata": "read",
        "actions": "read",
        "issues": "read",
        "pull_requests": "read",
        "vulnerability_alerts": "read",
        "security_events": "read",
        "secret_scanning_alerts": "read"
      }
    }
  },
  "targets": [
    { "host": "github.com", "repo": "owner/repository", "provider": "automation" }
  ]
}
```

`metadata`, `actions`, `issues`, and `pull_requests` are required for the four
collector tabs. The three Security permissions are independent and optional:

| Security surface | Configuration permission |
|---|---|
| Dependabot alerts | `vulnerability_alerts: read` |
| Code scanning alerts | `security_events: read` |
| Secret scanning alerts | `secret_scanning_alerts: read` |

An omitted Security permission produces an explicit unavailable capability for
that source without disabling the other tabs or permitted Security sources.
The collector signs a short-lived JWT locally, requests only the configured
repositories and permissions, and keeps the installation token in memory. Data
still travels through `gh api`; the selected token is supplied only in that
child's environment. Token refresh, failure, or expiry never falls back to the
server user's personal `gh` credential. Configuration changes require a
collector restart. Installation deletion, suspension, and repository removal
webhooks fence old data when webhook ingress is also enabled.

#### Optional webhook invalidation

Webhook ingress is disabled unless the collector configuration contains an
enabled `webhook` object. It listens only on the configured loopback address and
fixed `/webhooks/github` route. Exposing that route requires a user-managed
HTTPS reverse proxy; gh-glance does not create a public listener, register a
GitHub webhook, or manage proxy/TLS infrastructure.

Create a separate mode-0600 secret file with no trailing newline, then add the
exact repositories and resource families covered by the GitHub webhook:

```json
{
  "version": 1,
  "providers": {
    "personal": { "type": "gh", "host": "github.com" }
  },
  "targets": [
    { "host": "github.com", "repo": "owner/repository", "provider": "personal" }
  ],
  "webhook": {
    "enabled": true,
    "address": "127.0.0.1",
    "port": 8787,
    "secretFile": "/absolute/private/path/webhook-secret",
    "targets": [
      {
        "host": "github.com",
        "repo": "owner/repository",
        "provider": "personal",
        "resources": ["actions", "issues", "prs", "security"]
      }
    ]
  }
}
```

Configure GitHub to send JSON payloads and select only the events needed for
the covered resources: `workflow_run`/`workflow_job` for Actions, `issues` and
issue comments for Issues, pull requests/reviews/review comments/review threads
and PR issue comments for PRs, and the supported Dependabot, repository
vulnerability, code-scanning, and secret-scanning alert events for Security.
Installation and repository-access events fence permissions. Event availability
depends on the target GitHub host. The collector verifies the SHA-256 signature
over the exact request bytes before parsing, persists only delivery IDs and
compact invalidations, and returns 202 only after durable acceptance. The
listener buffers at most 25 MiB per request and 50 MiB across concurrent
requests; aggregate pressure returns 503 so GitHub or the proxy can retry. A
local signed-delivery check can use the same payload bytes and secret to POST
`Content-Type: application/json`, `X-GitHub-Event`, `X-GitHub-Delivery`, and
`X-Hub-Signature-256: sha256=<hex digest>` to
`http://127.0.0.1:8787/webhooks/github`.

For example, with the collector running and the paths adjusted locally:

```sh
printf '%s' '{"action":"opened","repository":{"full_name":"owner/repository"},"issue":{"number":1}}' > /tmp/gh-glance-hook.json
signature=$(node --input-type=module - /absolute/private/path/webhook-secret /tmp/gh-glance-hook.json <<'NODE'
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
const [, , secretPath, bodyPath] = process.argv;
process.stdout.write(createHmac("sha256", readFileSync(secretPath)).update(readFileSync(bodyPath)).digest("hex"));
NODE
)
curl -i --data-binary @/tmp/gh-glance-hook.json \
  -H 'Content-Type: application/json' \
  -H 'X-GitHub-Event: issues' \
  -H 'X-GitHub-Delivery: 11111111-1111-4111-8111-111111111111' \
  -H "X-Hub-Signature-256: sha256=$signature" \
  http://127.0.0.1:8787/webhooks/github
```

The expected response is 202. Repeating the same delivery ID is acknowledged
without scheduling duplicate work.

Webhook events only request an ordinary governed GitHub refresh. They never
become rows or freshness evidence, and they do not bypass quota or secondary
cooldowns. After two validated unchanged observations, covered quiet resources
reconcile at least every
`max(--refresh, 300 seconds)`; Actions with running work keep their fast cadence,
and manual refresh remains available. Missing deliveries therefore delay an
update until reconciliation instead of disabling polling.

### Optional SSH collector client

An SSH client connects to a collector already running under your account on a
computer you control. Configure the host, user, port, key, jump host, and host
trust in `~/.ssh/config`; the CLI accepts only a simple alias:

```sh
# On the collector computer
gh-glance --serve --config ~/.config/gh-glance/collector.json

# On a client computer, after normal ssh host-key/key setup
gh-glance --connect ssh:my-collector --repo owner/repository
```

The client runs exactly `ssh -T -o BatchMode=yes -o ClearAllForwardings=yes -o
ForwardAgent=no -- <alias> 'gh-glance --collector-stdio'`. It does not disable host-key checking,
install software or keys, start the collector, create forwarding, or send the
repository through a shell command. `gh-glance` must already be on the remote
login's `PATH`, and the collector must already be running there.

Local `GH_*`, `GITHUB_*`, `GH_CONFIG_DIR`, and `XDG_CONFIG_HOME` values are not
given to the SSH child. Repository rows arrive through the same bounded protocol
as a local client. A disconnect keeps them visible as `Disconnected` and retries
after a bounded 1, 2, 4, 8, 16, then 30-second ladder with jitter. A new server
epoch resubscribes once; old epoch/generation frames cannot overwrite it.

Remote snapshots carry the source observation time and collector wall time.
The client persists the resulting conservative age under a private digest of
the SSH alias plus target. Reconnect, receipt time, a backward local clock, and
a cold offline restart cannot make the same observation look younger. A newer
successful source observation can reset the age. Pressing `Enter` still opens a
validated HTTPS target URL on the client computer and makes no GitHub API call.

`gh-glance --connect ssh:my-collector --repo owner/repository --doctor` is a
local-only report of the selected source and disabled fallback. Live endpoint
probes are intentionally rejected for collector clients.

Environment variables work too, and the flags take precedence:

| Variable | Effect |
|---|---|
| `TYPESAFE_API_KEY` | TypeSafe credential used only with `--jev` and explicit scoped consent. Removed from child-process environments; never saved in dashboard or collector state. |
| `GH_REPO=[host/]owner/name` | Watch a specific repository instead of the current directory's. A qualified value supplies the host; an unqualified value means `github.com`. An explicit `--repo` wins. |
| `GH_HOST=<host>` | When no explicit `--repo` overrides it, send every call and the account governor to a GitHub Enterprise or EMU host instead of `github.com`. |
| `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN` | Used by the default `gh` provider with `gh`'s host-specific precedence. gh-glance never logs or stores the raw values. One-way credential digests keep private rows access-partitioned; credentials GitHub verifies as the same principal share its quota ledger. App-provider children remove these variables before setting their memory-only installation token. |
| `GH_CONFIG_DIR` | Selects `gh`'s account configuration and contributes its normalized identity to the cache and governor namespaces. Separate values can isolate simultaneous panes on different accounts; see [No account pinning](#limitations). |
| `GH_GLANCE_REFRESH=<seconds>` | Sets the minimum interval for ordinary timed polls in every pane in the shell, from 2 to 3600 seconds. `--refresh` takes precedence. See [Rate limit](#rate-limit). |
| `GH_GLANCE_GITHUB_STATUS=off` | Turn off the GitHub platform status check in Events. An `http(s)` URL instead points it at another Statuspage `summary.json` endpoint. Any other value also turns it off and says so in the view. |
| `GH_GLANCE_UPDATES=prompt` / `notify` / `manual` / `off` | How gh-glance looks for a newer version of itself. The default is `prompt`. See [Checking for updates](#checking-for-updates). |
| `GH_GLANCE_UPDATE_MOUSE=1` | Click the update notice, and the links and choices of its panel. Any other value leaves it off. See [Checking for updates](#checking-for-updates). |
| `GH_GLANCE_ICONS=unicode` | Unicode status glyphs and single-cell text substitutes for Nerd Font row icons |
| `GH_GLANCE_ICONS=ascii` | ASCII-only status and row icons |
| `GH_GLANCE_NO_ANIMATION=1` | Stop status and run-state motion. Semantic words such as Watching, Checking, and Paused still report what is happening. |
| `NO_COLOR=1` | Disable colour. Status stays readable: severity has its own column, a failing newest run puts a `!` on the Actions tab, and the active tab is bracketed. Note that run-state glyphs are not all distinct -- see the feature list above |
| `INK_SCREEN_READER=true` | Switch the renderer to a linear, unthrottled mode. Automated PTY coverage checks that status and selection labels reach this Ink path, but it has not been validated with real assistive technology — treat it as automated rendering coverage, not claimed screen-reader support. |

### Saved column widths

Width choices are saved automatically, globally for the current user and
separately for each tab. They are not repository-specific. Only deviations from
the built-in defaults are stored: `r` removes the selected column's deviation,
and `R` removes every deviation for the active tab.

The versioned preference file is resolved in this order:

```text
$XDG_CONFIG_HOME/gh-glance/preferences.json              absolute XDG root
~/Library/Application Support/gh-glance/preferences.json macOS fallback
~/.config/gh-glance/preferences.json                     Linux fallback
```

`XDG_CONFIG_HOME` is used only when it is a non-empty absolute path. An unknown
file version or a corrupt, malformed, or unreadable document falls back to the
built-in defaults rather than preventing the dashboard from starting. Within an
otherwise valid document, unknown or invalid entries are ignored individually
while valid deviations still load. If a write fails, resizing still works for
the live session and width mode reports `Widths not saved`; a later successful
write clears the warning. The UI owns this file, so direct editing is not the
primary configuration workflow.

### Last-known-good dashboard cache

Successfully parsed dashboard rows are also saved automatically, in
`dashboard-cache.json` beside `preferences.json`:

```text
$XDG_CONFIG_HOME/gh-glance/dashboard-cache.json
~/Library/Application Support/gh-glance/dashboard-cache.json
~/.config/gh-glance/dashboard-cache.json
```

The cache is scoped to the repository, host, provider, and effective access
partition. In inferred standalone mode, the host, the current working directory
and the repository resolved offline from its git remote form the identity, so
rows from one checkout, remote or credential context cannot appear in another.
A directory whose remote now names a different repository starts cold.
Human-provider access includes one-way digests of the selected credential and
its authorization generation; App-provider access also binds the configured
repository and permission restrictions. Raw credentials are never stored. It
retains at most 32 recent targets and 60 rows per tab; a shortened cached tab
keeps its `+` marker rather than presenting the saved count as exact.

Only successfully parsed, non-blind observations replace saved rows. A failed
request can add a live error or `?` marker, but it cannot turn known Security
alerts or other last-known-good rows into an empty result. Missing, corrupt,
unknown-version, or unwritable cache state is ignored rather than blocking the
dashboard. The next save replaces a damaged file or one in an older format,
and keeps the rows that the pane had already saved. It leaves a file that could not be read, or that a newer gh-glance wrote, as it is.
On POSIX systems, gh-glance restricts its config directory to `0700`
and the cache file to `0600`. The file contains repository data, including
titles, authors, branches, and Security findings, but never GitHub credentials.
Both persistence files use a bounded advisory lock before atomic replacement.
The cache merges independent targets and tabs, while preferences merge columns,
so simultaneous panes do not overwrite one another's unrelated state. It is
recovery state owned by the UI, not a configuration interface.

### Private API governor state

API admission uses a separate directory beside the cache:

```text
$XDG_CONFIG_HOME/gh-glance/coordination-v2/
~/Library/Application Support/gh-glance/coordination-v2/
~/.config/gh-glance/coordination-v2/
```

It holds `registry.json`, which maps credentials to verified accounts, and one
`quota-<hash>.json` ledger per account. The ledger hash binds the effective
GitHub host to the *verified principal* -- the account kind and numeric ID that
GitHub itself confirmed -- rather than to whichever local `gh` configuration
happened to select it, so two tokens for the same account coordinate as one
instead of splitting the budget in half.

A ledger records only the protocol needed to coordinate panes: REST and GraphQL
budget observations and epochs, leases, intents, reservations, fair-lane
cursors, probe ownership and outcomes, and temporary rate-limit blocks. It
stores no token, raw host, login, repository, working directory, title, author,
branch, alert, or other dashboard row.

`registry.json` is the one exception, and it is deliberate: to know that two
credentials are the same account it stores that account's numeric ID and its
sanitized login, alongside private digests of the credentials themselves. No
token is ever written, to it or anywhere else. Ephemeral lock records contain
only a PID and random nonce.

Panes from an older release coordinate through the previous
`rate-governor-v1-<scope hash>.json` files, which this version cannot join.
It preserves them as evidence, refuses to activate while any of their leases is
still live, and waits out any unsettled charge they left behind. Closing the
older panes is what completes the upgrade -- gh-glance will not close them for
you, and deleting the files instead discards quota that is still owed.

This state has a stricter role than `dashboard-cache.json`. A missing cache can
be ignored because it only supplies last-good rows. Missing governor state can
be initialized under its private lock, but corrupt, stale, locked, or unwritable
coordination fails closed: quota-consuming calls wait or pause instead of
falling back to independent polling. On POSIX systems the directory is `0700`,
and governor, temporary, lock, recovery, and quarantine files are `0600`.

## GitHub Enterprise and EMU

**The common case needs no configuration.** Authenticate once --
`gh auth login --hostname <your-host>` -- then run `gh-glance` inside a clone of
a work repository. The repository and its host are both resolved from the git
remote, the same way `gh` does it.

**There are two EMU forms.** Standard Enterprise Managed Users lives on
`github.com`; EMU with data residency lives on `<slug>.ghe.com`. `gh auth
status` tells you which you have, and only the second needs a host mentioned
anywhere.

**To watch a repository you have not cloned**, on a non-default host:

```bash
gh-glance --repo tenant.ghe.com/acme/widget
```

The `[host/]owner/name` form is the same one `gh --repo` accepts. The host must
contain a dot, so `owner/name/extra` is still rejected as the typo it is rather
than read as a request to a host named `owner`.

**Every call and its governor use one effective host.** Resolution is explicit
and fail-closed: an explicit `--repo host/owner/name` uses that host, while an
explicit unqualified `--repo owner/name` means `github.com` even when `GH_HOST`
or `GH_REPO` is also set. Without `--repo`, `GH_HOST` is next, followed by a
qualified or unqualified `GH_REPO`, then one unambiguous host found across all
local remotes. An invalid present `GH_HOST`, or ambiguous remotes with no
explicit choice, cannot silently fall through to another server.

The resolved host routes list commands, alert endpoints, the free rate-limit
probe, and the shared account governor together. This corrects `gh api`'s native
behavior for host-qualified `GH_REPO`: gh-glance adds the required `--hostname`
itself. A running pane also rechecks the active account namespace and moves to a
fresh closed scope after `gh auth switch`, before it can receive another grant.

**SAML sessions expire.** When an enterprise session lapses, the endpoints
answer 403 and the tab shows the real `gh` message. Re-authorize in the browser
(or run `gh auth refresh`) and the dashboard recovers within about 30 seconds.
It will not claim a feature is "not enabled" because of a lapse.

### Diagnostics

```bash
gh-glance --doctor > report.txt
```

By default, doctor reads only local evidence. It reports the executable and
configuration context, repository target, and shared-acquisition metrics and
freshness without making a GitHub API request or resolving a credential. The
acquisition section keeps the last successful observation, last payload change,
next due time, current hold, active query/subscriber count, request outcomes,
known charges, conservative outstanding charges, cache hits, joined followers,
measured queue time, observer calls, and producer epoch separate. A joined
follower is counted only when it waits on an existing producer generation; a
cached subscription is a cache hit, not a coalesced request. Active queries are
queries with a live subscriber. Retained queries remain listed as `cache-only`
without inflating that count. Holds distinguish observer failure, primary and
secondary limits, disconnected acquisition, shared producer waits, and local
coordination. Doctor checks acquisition metadata, referenced snapshot artifacts,
and the lock path separately. A readable metadata file does not make an aged
orphan lock or invalid snapshot healthy; plain doctor never repairs either.
When one cached identity names the selected host, plain doctor also reads its
quota ledger without changing it or contacting GitHub. It reports receipt and
debt totals, debt-group occupancy (`debt groups`), observer age, the current
recovery cause, and an actual retry time when one is known. If several cached
identities match, it says the scope is unavailable instead of choosing an
account. For a corrupt or unreadable quota
file, it names the coordination directory and a `quota-[redacted].json` file
pattern with the cause. For a hard coordination failure it also prints a
`repair` line with the manual steps. The private quota fingerprint stays out of
reports.

Use `gh-glance --doctor --probe` when live capability evidence is needed. Probe
mode uses an ephemeral governor lease and admits every quota-consuming endpoint
at its exact declared cost. It includes the repository and bounded dashboard
probes, including Security priority lanes, with the exact argv, outcome, and
classification (`unavailable`, `rate-limited`, `auth-problem` or `other`). A
probe whose safe slot is later, whose resource is held, or whose budget is
unavailable is reported as `SKIPPED`; diagnostics do not bypass the reserve.
The `API governor` section then reports its measured health and resource state.
Neither mode prints scope hashes, account identity keys, quota fingerprints,
lock owners, reservation IDs, response bodies, or credentials. The redacted
state-file location above is shown only when local recovery needs it.

The `Repository access` probe shows whether the target resolves for the active
`gh` credentials. A failed GitHub resolution response cannot distinguish a
nonexistent, renamed, or stale target from a private repository hidden from
that identity.

Add `--verbose` to probe mode to get a log of every `gh` call it makes alongside
the report. Plain doctor has no GitHub API calls to log.

It exits 0 and prints a report even when `gh` is missing or you are outside a
git repository -- those are conditions worth reporting rather than failing on --
and it works through a pipe, unlike the dashboard itself.

**Values are printed only for variables on a short curated list** -- the ones
that are the thing being diagnosed, like `GH_HOST`, `GH_REPO` and `NO_COLOR`.
Everything else it finds, including any `GH_*`/`GITHUB_*` variable it was never
told about, is reported as `set` or `not set` and never by value. On top of
that: anything token-shaped anywhere in the captured text is replaced, proxy and
remote URL credentials are stripped to scheme and host, and no API response
bodies are included, only their sizes. The report is safe to attach to a bug
report, and the same redaction covers the `--verbose` log and the message
printed if `gh-glance` crashes.

## Rate limit

The default interval for ordinary timed polls is five seconds. Before fetching tab data, a pane needs a grant from the governor shared by local panes on the same host and account. By default, the dashboard watches all four data tabs. With `--background on-demand`, only active Actions polls continuously. Other tabs show the last known rows and source age until you open the tab or press `r`. A fresh shared snapshot can satisfy that request. With `--background off`, only the selected tab polls continuously.

### Shared change check for Issues and Pull requests

Standalone panes using the same GitHub access share one small GraphQL request for up to 32 repositories. A pane without a repository stays on its setup screen and sends no change check. At the normal 30-second interval, the panes make up to 120 shared requests per hour. GitHub charged one GraphQL point per request in measurements. A change to a list causes one pane to fetch its rows. The other panes on that repository use the result. Panes watching the same quiet hidden list share one full check every 15 minutes when the governor permits it. If the change check fails, panes return to timed refresh when the last good result is more than 150 seconds old. When the governor defers a check to protect quota, panes keep using the last good result until checks resume. Doctor shows when a repository is using timed refresh. Use `--background on-demand` or `--background off` to turn off the shared check. Connected panes use their collector’s timed refresh.

In standalone mode, when the terminal reports focus, returning to the pane
checks the selected tab if its data is at least 15 seconds old. Cached rows
stay on screen while that check runs. It is a check of that tab only, at most
once every 15 seconds, and the governor still decides when it runs. On a quiet
Actions tab it is a conditional request that costs nothing. Hidden tabs and Notifications are not checked, and `--connect` panes do
not use it. Terminals without focus reporting behave as before. In tmux, add
`set -g focus-events on` to your configuration to forward focus changes.

The following cadence table applies to automatically polled tabs:

| State | Earliest normal check |
|---|---|
| New subscription, or active data that just changed | Immediately once, then the floor |
| Actions with a running or queued run | `max(floor, 5s)` |
| Active Actions, Issues or Pull Requests unchanged twice | `max(floor, 30s)` |
| Active Security unchanged twice | `max(floor, 60s)` |
| Hidden Issues or Pull requests, standalone default | A change can bring the check forward to `max(12 x floor, 120s)` after the last fetch. A failed change-driven fetch observes the same minimum before retry. A quiet list is due for a full check 15 minutes after the last successful fetch across panes with the same access. |
| Inactive Actions, or inactive Issues and Pull requests on timed refresh | `max(12 x floor, 120s)` |
| Inactive Security | `max(12 x floor, 300s)` |
| `--background off`, any inactive tab | Never |

Two unchanged observations are required, not one, and an error or an unreadable
payload never counts as one: a tab that cannot be read is not a quiet tab. One
inactive tab is considered per wake, in rotation, so three of them falling due
together do not start together.

The resources are independent. Actions and Security use REST `core`; Issues
and Pull Requests use explicit GraphQL documents. The governor's declared costs
are conservative admission bounds. They are not presented as fixed hourly
charges because pagination, conditional REST 304 responses, quiet cadence,
workflow-name fallback, capability backoff, and shared followers all change
the actual result.

Plain `--doctor` reports reconciled local acquisition totals: HTTP attempts,
failed outcomes, REST 200/304 outcomes, proven actual core and GraphQL units,
conservative outstanding units, and measured follower queue delay. Probe mode
adds live governor evidence. These measured
figures stay separate from the policy-derived `projected demand` range.

Security can require the most REST work: each source starts with one newest
page, and full pages can activate bounded critical/high lanes for Dependabot
and code scanning. Actions normally requests its runs endpoint and admits a
separate conditional workflow-catalog request only when displayed runs lack a
known workflow name. Enterprise ceilings can differ from GitHub.com's.

For each resource, gh-glance calculates 20% of the reported limit for other work:

```text
reserve = ceil(limit * 0.2)
spendable = max(0, remaining - reserve - charged reservations)
```

That is 1,000 calls for a normal 5,000-call resource. Before any quota-consuming
`gh` process starts, its declared worst-case REST/GraphQL cost must fit inside
the latest fresh local observation without entering the calculated reserve. A
grant is charged immediately, then reconciled only when completion evidence
proves a lower cost.
Started, interrupted, or process-lost work stays conservative until a later
clean probe can account for it. Missing, stale, corrupt, locked, or unwritable
coordination denies the call instead of returning to five-second polling.

Core observations come from real response headers, so the core reserve has a
closed feedback loop. GraphQL uses explicit bounded queries whose envelopes
report actual cost and counter evidence. One shared, separately accounted
GraphQL observer establishes spendable capacity; the free `rate_limit` endpoint
is diagnostic only and can never authorize or refund work. Missing or stale
authoritative evidence fails closed rather than falling back to an inferred
counter.

One pane owns the free `rate_limit` probe for a control window and publishes it
for the others. Manual and diagnostic work is considered before tab-switch,
active, and background work; equal-priority panes rotate fairly. Both refresh
keys coalesce repeated presses -- a press during work that predates it schedules
exactly one follow-up -- and give immediate Watching or Paused feedback. Only
`R` clears validators and an endpoint backoff, and only after admission. Neither
can bypass a held budget or force a request into the reserve.

The shared lane uses spendable capacity, time to reset, outstanding
reservations, and observed external spend. Startup and each new reset epoch add
a stable per-pane phase, so panes do not resume as a herd. There is no
60-second maximum: if the next safe slot is farther away, the pane waits that
long. `next 2m` is the coarse time until one current grant, not a promise of a
recurring polling interval. When another live local pane alone owns the lane
ahead of this pane, the detail says `sharing N` instead. The detail is capped
at `99m+`.

When a refresh fails, the last successful rows stay visible instead of
disappearing. If gh-glance is restarted while GitHub is still rate-limiting, it
loads the saved rows for that same target immediately. Their age remains
explicit through the `stale` label, and the footer still reports the current
hold; cached data never turns a failure into a false success. A rate limit
retries automatically, so it does not take rows from the table: a sustained
hold is listed in [Events](#events) with its cause (Core,
GraphQL, or the tab that hit it) and next automatic retry, and the badge turns
yellow. Only a hold that needs you, such as a repeated limit that waits for
`r`, stays above the table with its action and the age of the last complete
source observation. A successful budget check, cache load, or heartbeat cannot
make old rows fresh. A validated unchanged `304` response does count as a new
source observation. A Security check answered only from capability backoff
sends no request and does not count. Unknown older spend remains charged until
owner/child quiescence and a later matching observer establish safe retirement.
A verified new system boot can establish that boundary for otherwise
unidentifiable older children; the app does not assume a restart or reset alone
refunded the charge.

The enforceable boundary is admission from fresh, conservatively debited
evidence. Another program can spend after the probe, and standalone panes in a
different local account scope cannot share the same coordination file. Optional
SSH clients can instead share the collector machine's one acquisition and quota
scope while making zero client-side GitHub requests. GitHub does not offer an
atomic global quota reservation. The account-wide counter still lets gh-glance
measure external use and reduce future capacity, but the hard reserve is not a
claim that unrelated consumers can never cross it.

`GH_GLANCE_REFRESH=30` sets a wider floor for every pane in a shell; `--refresh`
still wins per pane. A single pane on a healthy budget normally stays at its
floor and shows Watching between checks.

### Efficiency verification

The repository includes an offline sustained-workload gate for the coordination
contracts described above:

```sh
npm run test:efficiency
npm run measure:efficiency
```

The deterministic test advances an injected clock through one simulated hour
while using the production acquisition and governor machinery. It covers one,
two, seven, and ten panes, duplicate and distinct repositories, and a 3+4 remote
client split, with running and quiet CI, conditional responses, external spend,
primary reset, secondary hold, producer loss, and an account switch. The fake
SSH route invokes the real bridge and collector; no real GitHub account, App,
webhook, or second computer is used.

The measurement command reports operation-level HTTP outcomes, proven and
uncertain quota, observer work, coalescing, queue delay, source-to-display
percentiles, subprocesses, wall time, CPU, and RSS. A percentage is shown only
when the candidate and baseline used a compatible workload, machine, platform,
and runtime. Missing or incompatible baseline values stay labelled as such;
fixture performance is not presented as live GitHub performance.

### Live freshness monitor

The repository includes a read-only monitor for a declared set of live panes.
For a qualifying run, create a schema 2 manifest independently of the
acquisition store before sampling. Fix `candidateHash` to the SHA-256 of the
exact executable, `requestedDurationMs` to the full observation window, and
`sampleIntervalMs` to `5000`. Each expected pane needs its ID, live PID,
repository, repository ID, tab, host, access-key fingerprint, start time in
Unix milliseconds, and declared `cadenceMs`. The monitor checks the live PID
and subscription against that fixed identity on every sample. It derives the
source deadline from the declared cadence, not from the app's `nextDueAt`.

Use the panes' private config root and a new report path:

```sh
node scripts/freshness-monitor.mjs --manifest "$GH_GLANCE_QUALIFICATION_MANIFEST" \
  --store "$XDG_CONFIG_HOME/gh-glance/coordination-v2/acquisition.json" \
  --quota "$GH_GLANCE_MONITORED_QUOTA" \
  --candidate "$(command -v gh-glance)" --report freshness.jsonl \
  --interval-ms 5000 --duration-ms 86400000
```

Set `GH_GLANCE_MONITORED_QUOTA` to the quota file selected by the cached
registry entry matching every declared host and access-key fingerprint; the
monitor rejects an unrelated or ambiguous scope. Resolve the installed
executable with `command -v gh-glance` only after confirming it is the exact
candidate under observation. The JSONL records requested and actual
elapsed time, sample gaps, source clocks, maximum eligible gaps, overdue time,
observer/debt counts, and separate wall, external-outage, and eligible windows.
Its `windowClass` is derived from requested duration: `short` below 30
minutes, `initial` from 30 minutes to under 24 hours, and `full` from 24 hours.
A successful short or initial report does not complete 24-hour acceptance;
that requires a separate full window and its declared live transitions.
Missing or expired subscriptions, a disappeared PID, corrupt stores, an early
SIGINT, or a sample gap over 15 seconds makes the report nonqualifying. A sleep
gap requires a new uninterrupted window. A schema 1 manifest supports a
diagnostic `--once` read only; it cannot qualify a run.

The default watches all four data tabs. Give each monitored subscription a cadence that matches its tab and mode. With `--background on-demand`, monitor active Actions continuously and check the other tabs with one-shot assertions when opened or refreshed. The bounded release canary observes one already running Actions pane for up to five minutes, with at most 20 extra admissions per resource above the quota floor. The offline `planCanary` function in `scripts/release-policy.mjs` produces its schema 2 manifest and stop rule. A full monitored window requires 24 hours.

Provider-limit exclusions require `--external-evidence` pointing to an
append-only JSON trace with `schema: 1` and an `events` array. Each `raw-http`
event records the independently captured issue and finish timestamps, host,
access-key fingerprint, Core or GraphQL resource, and raw HTTP status line and
bounded headers. The monitor derives the interval from a matching 429 or
rate-exhausted 403 response with `Retry-After`. It reloads the trace on every
sample and rejects changed past records or future responses. App hold labels
and synthetic request-oracle records grant no exclusion. Local coordination
holds fail qualification even when brief. Keep this trace and the manifest private. The
monitor makes no GitHub request or coordination write.

## Limitations

- **Security tab**: code scanning and secret scanning alerts require [GitHub
  Advanced Security](https://docs.github.com/en/code-security/getting-started/github-security-features).
  On repos/plans without it, `gh-glance` doesn't crash or spam errors -- it
  lists each disabled source, such as `Code scanning: not enabled (needs GitHub
  Advanced Security)`, in [Events](#events) instead of above the
  table (when no alerts are shown, the Security panel collapses them into one
  line such as `Code scanning, Secret scanning: not enabled here`), and still
  displays whatever it *can* get (Dependabot alerts work independently of
  GHAS). If your repo has GHAS enabled, those alerts just
  show up automatically -- no configuration needed.

  If the alert endpoints cannot be read at all -- an expired SAML session, a
  token without `security_events`, an org OAuth restriction -- the tab count
  shows `?` rather than a number. A blind Security tab and a clean one are not
  the same thing, and reporting `0` for both would be the worst available
  answer on that particular surface.
- Scrolling moves through what was fetched, not through everything on GitHub.
  Issues and Pull Requests fetch 150, so there is real range there. Actions
  deliberately fetches about a screenful -- its cost is linear in the number of
  runs requested -- so scrolling that tab has little to move through. The count
  in the bottom edge always says how much you are seeing out of how much was
  fetched.
- **Minimum width and compact layout.** Compact descriptors remain fixed and
  non-adjustable. With the built-in full widths, Security fits down to 44
  columns, Issues to 50, Actions to 56, and Pull Requests to 61. A narrower
  preference can lower the active tab's full-layout floor. An oversized
  preference is fitted temporarily toward the defaults as the pane narrows, so
  it never forces compact while the stock full table still fits. The saved width
  itself is not changed, and widening restores it. When no eligible full layout
  fits, the active tab uses its fixed compact layout. Below 24 columns the pane
  says `too narrow` and keeps the frame, tab bar and quit hint. The status bar
  has its own breakpoint and drops to bare keys (`↑↓ Ent r q`) rather than
  truncating.
- **Mouse reporting lifecycle.** Interactive sessions enable terminal mouse
  reporting only after `w` enters width mode, or with `GH_GLANCE_UPDATE_MOUSE=1`
  while the update notice or a link or choice of its panel is visible. They
  disable it when neither is the case and when the app exits. See [Adjusting column widths](#adjusting-column-widths) for
  text-selection behavior while it is active.
- Issues and pull requests are fetched 50 at a time, up to 150 rows. Scrolling
  within ten rows of what is loaded acquires the next page; a tab nobody scrolls
  never asks for one. Each Security source has a newest-100 lane; full
  Dependabot and code-scanning pages activate bounded priority lanes. A count is
  shown as `n+` when any lane fills, so the number is never presented as exact
  when it is not.
- Actions asks for the newest 60 runs, whatever the pane's height. Each run
  carries its own workflow name; when a run has none, the workflow catalog is
  fetched once and reused for 15 minutes, and a catalog that cannot be read
  leaves the run's other columns intact.
- The Actions **TIME** column measures from the run's start to its last update.
  `gh` exposes no completion timestamp, so a workflow that was re-run later
  reports the span up to the re-run rather than its original duration.
- macOS/Linux terminals with ANSI + alternate-screen-buffer support. Not
  tested on Windows -- `npm` will not stop you installing it there, but the
  alternate-screen handling is unverified.
- **No account pinning.** `gh`'s active account is global, so with two accounts
  authenticated on the same host `gh-glance` follows whichever one `gh auth
  switch` last selected -- it has no way to pin a pane to one of them. If you
  need two panes on two accounts at once, give each its own `GH_CONFIG_DIR`.

### Icons without a Nerd Font

The row icons are Octicon glyphs from the [Nerd
Fonts](https://www.nerdfonts.com/) private-use-area range. If your terminal
font isn't a Nerd Font they render as blank boxes -- which would leave row state
carried by the colour of a blank box, and by nothing at all under `NO_COLOR`.

Set `GH_GLANCE_ICONS=unicode` for Unicode status glyphs and single-cell text
substitutes for the Nerd Font row icons:

```bash
GH_GLANCE_ICONS=unicode gh-glance
```

The row substitutes are deliberately single-cell ASCII rather than symbols like
`✓` and `✗`, because those are East-Asian-Ambiguous width and render two cells
wide in some terminals. Use `GH_GLANCE_ICONS=ascii` when the status glyphs must
also stay within plain ASCII:

```bash
GH_GLANCE_ICONS=ascii gh-glance
```

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `the gh CLI is not installed` | Install it from [cli.github.com](https://cli.github.com), then `gh auth login`. |
| `not inside a git repository` | Run it from a cloned GitHub repository, or set `GH_REPO=owner/name`. |
| `No GitHub remote found` | Press `Enter` to start `gh repo create`, then choose **Push an existing local repository**. Or press `q` and run `gh-glance --repo owner/name` to watch an existing repository without attaching this folder. |
| `Remotes name several GitHub repositories` | The folder's git remotes name different repositories and no default is set. Run `gh repo set-default` to choose one, then restart; or run `gh-glance --repo owner/name`. `gh-glance --doctor` lists every remote and the repository it selects. |
| `GitHub login or authorization required` | Run `gh auth status`. With no account, run `gh auth login`; with an expired authorization, run `gh auth refresh`; then press `R`, which also clears the endpoint backoff the failures accrued. |
| `Repository not found or inaccessible to the active gh account` | The active identity cannot resolve the target. Check `gh auth status`, `git remote -v` or the explicit `--repo`, and use `gh auth switch` only if the wrong account is active. |
| `GraphQL: Could not resolve to a Repository...` in older gh-glance versions | The response has the same ambiguity: a missing or renamed target, or a private repository not visible to the active account. Run `gh-glance --doctor --probe`. |
| Actions says `not available for this repository` while Repository access is `ok` | The repository resolved, but that endpoint is unavailable; inspect the corresponding `--doctor --probe` block. |
| Row icons are blank boxes | Your terminal font is not a Nerd Font. Use `GH_GLANCE_ICONS=unicode`. |
| Events lists a Security "not enabled" note | Code scanning and secret scanning need GitHub Advanced Security. Dependabot alerts work independently. The note appears only when the feature genuinely is unavailable: auth, SSO and network failures show the real error instead. |
| `none of the git remotes ... point to a known GitHub host` | `gh` is not authenticated for that host. Run `gh auth login --hostname <host>`. |
| Security tab empty on an enterprise host in an older gh-glance version | Older versions could route alert endpoints separately. Current gh-glance routes every API call and the governor to one effective host; use `--repo host/owner/name`, `GH_HOST`, or a qualified `GH_REPO`, then confirm the resolved host with `--doctor`. |
| Tabs start failing after working for a while | The enterprise SAML session lapsed. Re-authorize in the browser; the dashboard recovers within about 30 seconds. Run `gh-glance --doctor --probe` to confirm. |
| A tab's count is red | That tab's last fetch failed. The error is listed in Events (`5`); when it needs you (login, repository or endpoint access), it also stays above that tab's table, translated into what to do about it where `gh-glance` recognises the failure. |
| Security tab shows `?` instead of a number | The alert endpoints could not be read at all -- an expired SAML session, a token without `security_events`, or an org OAuth restriction. `?` means "unknown", not "zero"; run `gh-glance --doctor --probe` to see which probe failed and how it was classified. |
| `Watching` with `next 2m` | The active tab has a shared budget probe or safe grant scheduled. The interval names this grant only; it is not a recurring polling interval. Pressing `r` raises safe priority but cannot bypass the lane or reserve. |
| `Shared` | This pane is using a generation acquired for matching local subscribers. This is coalescing, not quota scarcity. |
| `Paused` with a reset time | The active tab's REST or GraphQL resource is at its reserve, exhausted, or under a shared rate-limit block. Wait for the stated reset/probe. Other tabs can continue when they use the healthy resource. |
| `Paused` without a reset time | Budget or coordinator evidence is unknown, corrupt, locked, or unwritable. No data call is started. Run `gh-glance --doctor`; also check the config directory permissions and whether another live process owns its private lock. |
| `--doctor` reports an acquisition lock as `orphaned` | A dead owner or an aged incomplete lock record was found. A running pane retries recovery through the private lock protocol; plain doctor only inspects it. If the state does not change, inspect the reported lock age and the config directory permissions. |
| `--doctor` reports an acquisition lock as `busy` | A live or unconfirmed owner, or a recent incomplete lock record, is present. Keep the other pane running and check again after the reported age advances; plain doctor does not steal a lock. |
| Rows stay old while the footer shows a coordination reason | The rows remain last-known-good data. The reason persists until a valid shared snapshot or completed cleanup clears that acquisition failure; a healthy rate-budget probe alone does not prove that acquisition succeeded. The footer shows the source age and Events (`5`) gives the longer reason. |
| A failing tab seems to have stopped retrying | Recognized endpoint failures back off rather than re-spawning `gh` at the floor. Press `r` to request a higher-priority retry, or `R` to also clear the endpoint backoff; either way the retry waits for a safe grant, so the tab remains Watching or Paused. |
| `unknown argument: -v` | `-v` used to mean `--version` and no longer does, because this CLI also has `--verbose`. Use `--version` or `--verbose` explicitly. |
| Cached rows plus `Paused`, `Stale`, or `Disconnected` | The rows are last-known-good data while the live source is blocked, overdue, or unavailable. A cache read never advances source success. The footer never calls stale or disconnected rows `Watching`. |
| Repeated GitHub rate-limit messages | A classified rate-limit response is published as one shared resource block. Local panes make no data retry before that block's probe/reset deadline. Use `--doctor --probe` to inspect the live resource and reset; repeated manual refresh cannot override it. |
| It exits immediately when piped | Intentional. It is a full-screen dashboard, not a reporting command. |
| `Restart required: close older gh-glance panes` | A pane from an older release still holds a live lease in the previous coordination format, which this version cannot join. Quit those panes; this one resumes on its own. Nothing is killed for you, and no state needs deleting. |
| `Upgrade waiting for legacy quota reset` | The older panes are gone, but left spend that cannot be proven settled. It waits for the affected rate-limit window to reset rather than assume the quota is free. This one has a deadline and clears itself. |
| `Upgrade blocked: older spend cannot be settled or waited out` | Older spend has no reliable reset or child evidence. Verify old children ended and use `gh-glance --doctor` to inspect reserved units. An unidentifiable old child may require a verified system restart before a later observer can retire its charge. Keep the quota files as accounting evidence. |
| `Coordination state unavailable; evidence preserved` | Coordination state could not be read and was deliberately not overwritten, so nothing is lost. Run `gh-glance --doctor` and check the config directory's permissions. |
| `Local coordination journal is full` | Every slot for unsettled or recently settled requests is in use. The app retries by itself, and older requests settle after about an hour. Nothing needs repair. `gh-glance --doctor` shows the occupancy as `debt groups`. |
| `Local coordination` corruption, overflow, full storage, or unsafe permissions | Run `gh-glance --doctor`; its read-only report gives the exact cause and redacted local file location when known. For a hard failure it also prints a `repair` line: quit every pane, move the state file, its `.recovery.json` and `registry.json` aside, then relaunch. Otherwise repair storage or permissions and let the app retry. Preserve corrupt and overflow evidence for diagnosis. |
| `Saving request result` or `Recovering interrupted request` | The original request may have consumed quota. The app keeps its charge, retries settlement without repeating HTTP, and waits for safe observer evidence before retiring uncertain debt. |
| `GitHub request limit` | Wait for the time shown. After repeated limits, press `r` or `R` once on a data tab to resume. An early press keeps GitHub's deadline. A pane with a verified account can also resume at a known primary reset. A paused first login needs the key even after restart. In Events, `r` checks platform status only. |
| `Collector does not serve this repository` | Choose an allowed repository or check the selected collector's configuration. Reconnect after the configuration changes. Refresh cannot add a repository to the collector. |
| `Collector connection unavailable` or `GitHub App authorization unavailable` | Restore the selected collector connection or App authorization. The mode does not switch to independent requests. Cached rows remain labeled with their source age. |
| `Shared HTTP request or cooldown in progress` | Panes share up to three admitted requests per host, FIFO starts with at least 250 ms spacing, and one cooldown. The pool is full, a queued request is ahead, or a server-sent `Retry-After` is still running. Normal pacing, not an error. |
| `Login check unavailable` | The check could not confirm your login. The pane tries again automatically when the shared limits permit. Events shows the earliest retry. Restoring connectivity cannot shorten that wait. |
| `GitHub login unavailable` | Check `gh auth status` for the selected host. Restore the missing or rejected credential. The pane checks again when eligible. |
| It stopped updating and you cannot tell why | Run `gh-glance --verbose 2>gh-glance.log`, reproduce, then read the log: one line per dashboard `gh` call with its duration and outcome. Credential lookup and the identity proof are excluded by design. It is redacted the same way `--doctor` is, so it is safe to attach to a bug report. `--doctor --verbose` logs the probes too. |
| `--verbose` refuses to start | stderr is still your terminal, where the log would draw over the dashboard. Redirect it to a file. |

## Contributing

See [CONTRIBUTING.md](../CONTRIBUTING.md).

## Security

See [SECURITY.md](../SECURITY.md).

## License

[MIT](../LICENSE)

## Focus loaded work

On Issues or Pull requests, press `/`, type a query, and press Enter. Focus searches loaded titles, available labels and PR branches locally. Exact filters are `#123`, `author:alice`, `branch:fix/session` (case sensitive), and `updated:>=2026-10-01`. Filters and topic words are combined. Prefixes and a single edit in words of five or more characters can match; no additional GitHub request is made. Counts and source age describe only loaded metadata. Press `/` to edit, Escape to cancel an edit or return to the ordinary list, and Enter on a selected result to open GitHub. While editing, `q` is text; Ctrl-C quits.

For optional semantic Focus, set `TYPESAFE_API_KEY` in your shell and start `gh-glance --jev` in an interactive standalone terminal. A key alone enables nothing. Press `J` on submitted Focus results, review the exact repository/access scope and metadata disclosure, then Enter to send or Escape to cancel. TypeSafe receives the topic, titles, available labels and PR branches; separate repository/account identity, author, body and URL fields are omitted. Query and metadata text remain literal supplied text. Public metadata also needs permission. `x` revokes that scope's permission, cancels work and clears its results. Permission and normalized results remain in memory for this session only.

Semantic Focus uses pinned `jev-1.14.0`, a four-second action deadline and at most 60 uncached eligible rows per explicit action. Exact filters still run locally, and all filter-eligible rows can be considered, including synonyms absent from local results. `m` evaluates the next loaded candidates. Coverage distinguishes matches, uncertain answers and unevaluated rows; all remain inspectable and Escape returns to the ordinary list. Filter-only queries send nothing. No automatic model requests or retries occur on startup, typing, polling or refresh. The session defaults to 100 dispatched calls; `--jev-max-requests 1..10000` changes that per-process cap. Errors, cooldowns and exhaustion retain local Focus and show the next explicit action. No account retention guarantee is implied. The live provider contract and semantic accuracy are not yet qualified.

## Selected CI evidence

On Actions, select a run and press `d` to inspect its exact run ID, attempt,
head SHA, jobs and step facts. Failed and timed-out jobs appear first. Up/Down
selects a job; `l` explicitly captures a selected failed/timed-out job's plaintext
log, and Enter opens
that exact job on GitHub. Escape returns to ordinary Actions. This view is
standalone only; connected collectors offer the selected run's browser link.
Nothing is acquired for this feature during ordinary polling or idle time.

The view loads one page of at most 100 jobs and 100 steps per job, and displays
loaded/total coverage. Metadata has a 2 MiB aggregate bound and 45-second total
deadline. A selected log has a 1 MiB cumulative bound and 20-second total
deadline: one admitted GitHub API GET and at most one credential-free HTTPS
storage GET, with no automatic retries or pagination. Actions read permission
is required. Unsupported proxies or storage redirects offer Open GitHub.
Step metadata does not imply a step-to-log-line association. Log text stays in
session memory and never enters dashboard/collector caches.

This version upgrades the shared quota ledger from protocol 8 to 9 at its existing path. Restart all gh-glance panes with this version and keep the ledger. Live leases from the previous version delay the upgrade until they close or expire. Before its first write, the upgrade saves an exact private copy of the protocol 8 ledger as `.pre-v9.backup`. If that backup conflicts, doctor shows its path. Move the conflicting backup to an unused archival filename before retrying. Storage failures suspend new requests. If a pane reports a future protocol, update and restart every pane. Never clear, delete, downgrade or replace the ledger to resolve a version mismatch.

An unverified native connection closure retains its quota charge and displays
the computed uncertainty-window deadline. Restarting a pane does not refund that
charge. The ledger's existing verified closure/boot/window recovery rules apply;
Open GitHub remains available while waiting.

## Optional CI log observations

With `--jev` and `TYPESAFE_API_KEY`, press `J` after explicitly loading a selected failed/timed-out job log. Every send opens a TypeSafe preview of the exact sanitized state, even when this session already has permission or the answer is cached. PgUp/PgDn reviews the complete preview; Enter sends and Escape cancels without sending. Separate repository/account/run identity fields and step names stay local. Log text can still contain private or identifying content; redaction does not guarantee that it is secret-free.

Known credentials, authorization/cookie headers, private-key blocks and signed links are redacted locally and block cloud submission for the selected range. Press `e`, type an existing `start-end` line range, one line number, or `all`, and Enter to apply it. A clean smaller range can reach a new preview. While editing, `q` is text and Ctrl-C quits. Excerpts retain original line numbers, contain at most 40 spans/8 KiB, and disclose omitted or truncated lines. Source log capture and GitHub facts remain independent of inference.

The six independent observations are assertion mismatch, dependency-download failure, explicit permission denial, reported execution timeout, explicit memory exhaustion, and concrete static-check diagnostics. A positive observation must point to an existing span in this exact run/attempt/SHA/job/excerpt. These are reported log observations rather than proven root causes or generated fixes. “No listed observation found” applies only to this excerpt; uncertain or missing evidence does not mean healthy CI. GitHub's conclusion is always retained. Results are invalidated by source, account, job, log or range changes and expire after ten minutes.

`x` revokes this scope's Jev permission, cancels work and clears the active log/excerpt/results; press `l` to load a log again. Requests use the shared four-second deadline, call cap and bounded memory-only cache. Typing, refreshing, polling and opening a view never send model requests. Errors retain local evidence and show an explicit review/retry or smaller-range action. The live Jev contract, semantic accuracy and developer benefit remain unverified or unmeasured.

## Personal attention

Press `a` in standalone mode to inspect direct review requests, assignments and
viewer-authored PRs among the currently loaded Issues and PRs. The account must
be a verified human GitHub user. Cached identities without a human proof offer
`r` to verify `/user` explicitly; connected views and GitHub App installations
explain how to use standalone user authentication.

Opening requests at most 25 details. `m` explicitly requests the next 25, up to
300 frozen candidates; it never drains the list automatically. `r` refreshes the
first source page for Issues and PRs, rebuilds the manifest, and requests one
batch. Empty/unloaded lists require that explicit action. Source coverage/age
and each detail batch's age remain separate. Details expire after five minutes;
changed source metadata or account scope requires an explicit refresh/restart.
Errors retain prior same-scope facts as partial/as-of and show retry controls.

The fixed order is direct personal review requests, assigned Issues, changes
requested on your non-draft PRs, assigned PRs, then other authored PRs under
Following. Draft badges and all exact reasons remain visible. Within a tier,
items use their update time, oldest first; this is not request age or an overdue
claim. `u` inspects unknown/unqueried relationships. Truncated nested lists cannot
prove absence; team review requests do not establish personal membership.
PgUp/PgDn scroll disclosures, arrows select, Enter opens the original Issue/PR
URL, and Escape returns to ordinary navigation.

With `--jev`, `J` optionally annotates current unchanged attention metadata with
“Reports regression” and “Describes user impact.” Review the TypeSafe destination,
exact repository/access scope and title/label/branch disclosure, then Enter Send
or Escape Cancel. Badges cannot change queue membership, reasons, tier, order or
navigation. Each explicit `J` covers at most 60 eligible rows, using at most 15
rows per HTTP request and complete badge pairs packed within 24 KiB. Repeated
`J` advances remaining rows; `m` remains GitHub detail pagination. `x` revokes
permission and clears badges while retaining exact facts. The shared deadline,
call cap, cooldown and memory limits apply. The live provider contract, badge
accuracy and developer benefit remain unverified or unmeasured.
