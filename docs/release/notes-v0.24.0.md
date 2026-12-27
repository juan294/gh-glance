# gh-glance v0.24.0

gh-glance now tells you when a newer version is published. Once a day, one pane asks npm for the latest version, and all panes on the computer share the answer. The footer shows `U Update available` beside the version you run. Press `U` to compare the versions, open the release notes and copy the upgrade command for your installation. gh-glance never runs that command.

A pane that you just started, and where you have not pressed a key, can open the Updates panel by itself, at most once a day.

## A new daily request

The check is on by default. It reads `https://registry.npmjs.org/gh-glance/latest` and uses no GitHub quota. The request contains no account, repository, token or gh-glance version. It runs only in an interactive terminal on macOS or Linux with a `github.com` target.

| Setting | Effect |
| --- | --- |
| `GH_GLANCE_UPDATES=prompt` | Daily check, footer notice and the panel that can open by itself (default) |
| `GH_GLANCE_UPDATES=notify` | Daily check and footer notice |
| `GH_GLANCE_UPDATES=manual` | A check only when you press `U` |
| `GH_GLANCE_UPDATES=off` | No check and no notice |

If you turned off or redirected the GitHub status check with `GH_GLANCE_GITHUB_STATUS`, the default is `manual`. The [user manual](https://github.com/juan294/gh-glance/blob/v0.24.0/docs/user-manual.md#checking-for-updates) has the details.

## Recovery

- A first login that GitHub's rate limits paused continues when you press `r` on a data tab after the wait. Before, the pane stayed paused, also after a restart.
- A failed login check is no longer shown as a missing login. The pane tries again by itself, and Events shows the earliest retry.
- A collector that refuses a repository is no longer shown as a lost connection.
- The consent preview for the optional Jev interpretation of a CI log shows the complete request on narrow terminals.
- gh-glance stays open when the browser cannot start from the CI details view.
- A damaged lock file can no longer freeze gh-glance during a save.
- If a collector cannot read a saved snapshot, it releases its claim and tries again. It continues when the file is readable.

## Pasted text

On a terminal with bracketed paste, text pasted into Actions, Issues, Pull requests or Security no longer acts as keys. Before, a pasted `q` closed the dashboard.

The [changelog](https://github.com/juan294/gh-glance/blob/v0.24.0/CHANGELOG.md) lists all changes.

## Upgrade

Coming from 0.22.0 or newer, there is nothing to migrate. The shared quota ledger, the saved rows and the runtime dependencies are unchanged, and you can go back to 0.23.0 at any time. An older version ignores the new `updates` folder.

Coming from 0.21.0 or older, stop all running panes, upgrade, then restart them together. [Version 0.22.0](https://github.com/juan294/gh-glance/releases/tag/v0.22.0) moved the shared quota ledger to protocol 9, and older versions refuse that ledger. Node.js 22 or newer is required.

## Known limitations

Accepted at S4 (minor) on 27 December 2026.

| ID | Limitation and reason for acceptance |
| --- | --- |
| U1 | If a terminal sends the first byte of a paste more than 20 ms before the rest, gh-glance reads it as `Esc`. On a data tab this closes gh-glance, and the shell can receive the rest of the paste. The byte is the same as the key. Before 0.24.0, every paste into a data tab was read as keys. |
| U2 | A paste that never ends blocks all keys, including `Ctrl+C`. Only a terminal that breaks the paste protocol can cause this. |
| U3 | With the optional `GH_GLANCE_UPDATE_MOUSE=1`, text selection needs the bypass modifier of the terminal while the notice or the panel is visible, and the wheel does not move the list. Selection was not tested in a real terminal application. |
| U4 | If the first update check of a day fails, or its pane closes during the check, automatic checks wait until the next day. `U` still works. |
| U5 | The protection against a held key covers only a first repeat within one second and later repeats within 250 ms. |
| C1 | A collector does not read an unchanged snapshot again. Damage to a file that it has already read can stay unnoticed until the next real read or `gh-glance --doctor`. A damaged file is not replaced automatically. |

The S4 limitations accepted for [0.22.0](https://github.com/juan294/gh-glance/blob/v0.22.0/docs/release/notes-v0.22.0.md#known-limitations) and [0.23.0](https://github.com/juan294/gh-glance/blob/v0.23.0/docs/release/notes-v0.23.0.md#known-limitations) still apply.
