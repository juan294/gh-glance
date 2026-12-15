# gh-glance v0.22.1

Pressing `r` now shows new rows sooner. In standalone mode, a refresh whose request slot is already due starts right away. Before, it could wait about one more second.

In a local benchmark against a simulated GitHub, the median time from pressing `r` to seeing the changed Issues row fell from 725 ms to 64 ms with no added response delay, and from 1,569 ms to 570 ms with a 500 ms response delay. These figures do not measure live GitHub, startup or tab switching. Your result depends on GitHub's response time and on whether the refresh hit the extra wait.

After a rate-limit reset, the selected tab's due request now goes ahead of background tabs that use the same budget.

## Upgrade

Coming from 0.22.0, there is nothing to migrate. The shared quota ledger format, options, polling intervals and dependency ranges are unchanged, and you can go back to 0.22.0 at any time.

Coming from 0.21.0 or older, stop all running panes, upgrade, then restart them together. [Version 0.22.0](https://github.com/juan294/gh-glance/releases/tag/v0.22.0) moved the shared quota ledger to protocol 9, and older versions refuse that ledger. Node.js 22 or newer is required.

## Known limitations

The S4 limitations accepted for 0.22.0 still apply. They are listed in the [v0.22.0 release notes](https://github.com/juan294/gh-glance/blob/v0.22.0/docs/release/notes-v0.22.0.md#known-limitations).
