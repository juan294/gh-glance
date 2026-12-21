# gh-glance v0.23.0

gh-glance now draws the terminal with Ink 8, the current major version of its renderer. The screen looks the same. Mouse column resizing and the refresh when the terminal regains focus work as before. When a line changes, gh-glance now sends the terminal only the text from the first changed column to the end of the line.

This release also fixes a false coordination error. With several panes open, a pane that waited for the shared registry lock while another pane recorded quota use could show "Coordination state unavailable; evidence preserved". `gh-glance --doctor` could report the same state as corrupt during such a write.

## Upgrade

Coming from 0.22.0 or 0.22.1, there is nothing to migrate. The shared quota ledger format, options and polling intervals are unchanged, and you can go back to 0.22.1 at any time. The dependency ranges change: `ink` is now `^8.0.0` and `react` is `^19.3.1`. npm installs them with gh-glance.

Coming from 0.21.0 or older, stop all running panes, upgrade, then restart them together. [Version 0.22.0](https://github.com/juan294/gh-glance/releases/tag/v0.22.0) moved the shared quota ledger to protocol 9, and older versions refuse that ledger. Node.js 22 or newer is required.

## Known limitations

- **Invisible format characters in titles (S4).** Ink 8 does not send a standalone invisible format character to the terminal, for example a left-to-right or right-to-left mark (U+200E, U+200F). No column moves. A title that mixes left-to-right and right-to-left text and needs such a mark can display in a different order on a terminal that reorders bidirectional text. Letters, emoji sequences and combining marks are unchanged. gh-glance cannot restore the marks without a patched Ink. Accepted as a known S4 limitation on 21 December 2026.
- The S4 limitations accepted for 0.22.0 still apply. They are listed in the [v0.22.0 release notes](https://github.com/juan294/gh-glance/blob/v0.22.0/docs/release/notes-v0.22.0.md#known-limitations).
