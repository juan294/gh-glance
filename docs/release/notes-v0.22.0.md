# gh-glance v0.22.0

All four data tabs now refresh by default. You can stay on Actions while Issues and Pull requests track changes in the background. Use `--background on-demand` to keep the previous behavior.

**Upgrade all panes together.** Stop your running panes, upgrade gh-glance, then restart them. The first new pane migrates the shared quota ledger to protocol 9 once older leases expire. Older versions refuse the migrated ledger. Node.js 22 or newer is required. The dependency versions are unchanged.

Standalone panes using the same GitHub access share one change check across up to 32 repositories every 30 seconds when quota permits. At the default refresh setting, budget up to 120 one-point change checks per hour, plus four row fetches per quiet hidden list or up to 30 per continuously changing hidden list. Hidden Actions and Security tabs make more conditional REST requests.

When you scroll past 50 Issues or Pull requests, an interrupted automatic refresh keeps the last complete rows, their timestamp and your place in the list. A newly opened pane can reuse a fresh list when the shared snapshot covers the pages it needs.

## Known limitations

The following 37 findings were accepted at S4 for this release.

| Findings | Limitation and reason for acceptance |
| --- | --- |
| P12-01, P12-02, P12-03, P34-06 | Clock rollback can suppress change checks until the stored time passes. Quiet lists still refresh periodically. A lock conflict, quota hold or access change can lose a check result or delay the next attempt. |
| P34-02, P34-03, P34-05 | Diagnostics can describe an absent change record as unreadable. At 96 subscriptions, Attention can omit the reason a hidden refresh was refused. Selecting the tab requests it directly. The refresh option description omits the 15-minute quiet-list rule. |
| P12-04 | The compatibility check proves the old reader preserves a newer ledger using a relabeled fixture. It does not exercise every field a current writer can produce. |
| TP-01, TP-03 through TP-10, TU-01 through TU-11 | Coverage has gaps in timing, focus, key expiry, diagnostic wording, fixture selection, size limits and simulated spending. The local terminal and efficiency suites passed. |
| RV-05 | At a 300-second refresh floor, rows reached 75 minutes old after one failed hidden fetch. Selecting the tab or requesting a manual refresh bypasses that hold. At the default floor the hold is 120 seconds. |
| RV-06, RV-08, RW-04 | Controlled runs exercised the pane retry and pagination paths. Some changes to those paths can still escape the committed tests. |
| RV-07 | A manual multi-page request can wait up to 90 seconds per later page under contention. Other panes sharing the request can also wait. |
| RW-01, RW-02 | An incomplete walk keeps older rows without an immediate notice. In collector mode, source review found that a manual refresh can finish with the previous rows. Their observation time is preserved. |
| RW-03 | A controlled six-pane lock collision recovered in validation. The cause of an earlier 131-second gap between change checks remains unknown. |
| RW-05 | A held snapshot can trigger another opening fetch. A pane that subscribed while hidden can follow the existing deadline after selection. Some timing and hold branches lack direct assertions. |
