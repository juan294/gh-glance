# Phase 2. Make waits, pauses and collector refusals recoverable

[Plan and shared checks](../2026-12-26-runtime-and-outage-recovery.md) · R2, R3 and C4 · Start after phase 1 acceptance. Finish the standalone pair before changing the connected view.

**Outcome.** An unavailable login check shows when it can retry. A first login paused by repeated throttling has a working retry after restart. A rejected collector repository gives the correct remedy. All three are visible on the affected tab and in Events.

**Owned changes.** One local implementer owns the cited identity, controller, presentation and collector bindings in `index.mjs`, focused tests below and troubleshooting at `docs/user-manual.md:1267-1269`. Keep the existing transport, file versions, CLI, external frames and scheduled wake loop.

## R2 and R3. One calculation for eligibility and one explicit action

[The two cold cases](../../research/2026-12-26-runtime-and-outage-audit.md#r2-restoration-of-connectivity-can-precede-permission-to-try-again-by-minutes) exercise different rules. Three exceptional starts can exhaust the rolling credential allowance. A fifth throttled response can also pause the host. A cold coordinator has no verified `current()`, so the existing key handler cannot find a host to resume (`index.mjs:4669-4672`). The timeout, empty stdout and failed CLI paths lose some diagnostics (`index.mjs:4271-4286`). Do not tell a user their token is invalid on this evidence.

```text
@ bootstrapResult(attempt, response, registry, currentBinding, now) -> proof, retryAt or paused
do:
  1. Retain the existing locked settlement, accounting and current-binding checks. Apply Retry-After, secondary limits and any primary reset evidence first.
  2. On proof failure compute the earliest eligible time using the same inputs as the next claim. Take the maximum of host cooldown, start spacing, attempt deadlines and rolling credential/resource and host limits.
  3. Report a newly paused host immediately. Otherwise distinguish an unavailable proof with a wait from local credential failure, explicit denial and a preflight that made no attempt.
  4. While the same binding waits, keep the last proven reason and update the deadline. An explicit denial keeps login guidance across the next generic backoff. On a pause show both the hold, if future, and the explicit action even after the time passes.
  5. On success or binding retirement remove only the matching cold notices across tabs. Keep independent observation, source, storage and accounting failures.
fail: if settlement cannot persist, keep the existing completion retry and coordination remedy. Never presume success.
```

Extract the current deadline expression at `index.mjs:4065-4073` for claim and settlement (`index.mjs:4057-4082`, `index.mjs:4136-4155`). Apply to paused results too. Keep attempts, permits and reset grace intact. Retain `allowBootstrap: false`, proof validation, the budget observer's different use of `identity-backoff` and the existing verified reset path (`index.mjs:4260-4267`, `index.mjs:4287-4298`, `index.mjs:4324-4333`, `index.mjs:4677-4682`).

```text
@ manualRetry(key, coordinator, tab) -> resumed, pending, no change or storage error
pre: ordinary standalone data tab and accepted r or R request
do:
  1. With verified identity use the existing path. Only an explicit cold retry may ask the coordinator for its current paused bootstrap binding.
  2. Use the already resolved normalized host and credential revision from that failed check. Check again under the identity registry lock before mutation.
  3. If closed, stale, changed, not paused, no longer cold or missing a binding, leave state alone and let normal control refresh re-evaluate it.
  4. Clear only the selected host's pause and escalation ladder once. Preserve cooldown, attempt history, permits, waits, budgets, reservations and debt.
  5. Immediately retire the local paused result exposed by inspect() before manual fetch reads it. Expose a remaining timed hold or a pending check. Use the ordinary manual and control paths. Before eligibility show the remaining wait. At eligibility exactly one pane can claim the next proof. Adopt a valid proof before data admission.
fail: on a lock or write failure show the coordination remedy and allow another press. A failed proof follows normal backoff.
```

Keep binding checks inside the coordinator (`index.mjs:4199-4207`, `index.mjs:4222-4228`, `index.mjs:4241-4249`, `index.mjs:4270`). Use a narrow manual opt-in at `index.mjs:22574-22578` to the existing locked reset (`index.mjs:4656-4672`). No implicit default host, extra timer, unrestricted host argument from the UI or direct `/user` call. Collector refresh, CI evidence, automatic reset, Events and the update menu cannot take this new branch (`index.mjs:11256`, `index.mjs:22312-22327`, `index.mjs:22387`, `index.mjs:22408-22430`, `index.mjs:22523`).

### Follow the result to the user

- Propagate `retryAt` at initial bootstrap, manual request and control wake (`index.mjs:24968-24981`, `index.mjs:24200-24203`, `index.mjs:24854-24896`, `index.mjs:22796-22812`). Reuse the current control cadence (`index.mjs:17061-17068`). Avoid extra requests while a hold is live.
- At the cold failure boundary distinguish a login check wait from a general observer wait. Use a single local recovery reason for the former with existing summary, short text, action and deadline fields (`index.mjs:17258-17269`, `index.mjs:17304`, `index.mjs:17322-17327`, `index.mjs:17345-17368`). Keep generic preflight startup separate from a real fault in the update menu. Do not write unverified identity or a new journal format.
- At `index.mjs:21683-21688` and `index.mjs:21788-21803` suppress the generic disconnected explanation only when the current binding has a more specific cause. An unconfirmed login must not generate a second, conflicting action in Events. Keep cold wait and refusal text visible in the empty panel (`index.mjs:17524-17534`). With rows visible, automatic waits stay in Events. Only actionable failures take table space (`index.mjs:18072-18085`, `index.mjs:21808-21820`).
- Cover per-resource deduplication, pause state, sticky prior failures and clearance (`index.mjs:22673-22718`, `index.mjs:22750-22777`, `index.mjs:23953-23999`). Check the full and narrow notices, status, Events severity, live deadline, debounce and resolution (`index.mjs:17431-17470`, `index.mjs:17795-17807`, `index.mjs:17953-18043`, `index.mjs:21658-21663`, `index.mjs:21788-21803`, `index.mjs:21827-21840`). Say “Login check unavailable” with earliest retry time, or “Paused. Press r on a data tab.” Events refresh checks status only. Keep explicit login guidance for a missing credential or definitive auth failure.

## C4. Preserve a specific refusal

[The refusal case](../../research/2026-12-26-runtime-and-outage-audit.md#c4-a-rejected-repository-looks-like-a-dead-collector) already has an error frame. The server has no subscription handle after denial, so a later refresh can return `unknown-subscription` (`index.mjs:10343-10381`). The client already checks the frame and forwards errors. The UI omits the handler (`index.mjs:11606-11611`, `index.mjs:11642-11650`, `index.mjs:23511-23544`).

```text
@ collectorNotice(subscription, currentConnection, event) -> tab decision and Events cause
do:
  1. Accept only the current subscription through the existing epoch and generation checks.
  2. Map target-not-allowed to fixed local copy. State that the collector does not serve this repository and to choose an allowed repository or check its configuration.
  3. Keep this cause through refresh, a secondary unknown-subscription and readiness of another tab. Never print arbitrary frame text.
  4. Clear the refusal on a valid matching snapshot or teardown of that connection. A lost connection shows the normal outage. A new refusal must come from the new connection.
  5. Confirm data only on an accepted snapshot. Keep App authentication, SSH diagnostics, source age and other holds distinct.
```

Handle a socket lost **before** its first snapshot. Today `onReady(false)` requires prior readiness (`index.mjs:11512-11535`, `index.mjs:11623-11637`). Use an optional local teardown callback for the current transport only. Ignore retired sockets. Keep an individual refusal scoped to its tab, including in Events. Only a transport-wide outage belongs to all tabs. Do not change the meaning of readiness. Feed the specific reason through the display decision, readiness rebuild, disconnected notice and Events mapping (`index.mjs:11685-11719`, `index.mjs:23485-23544`, `index.mjs:21662-21663`, `index.mjs:21788-21803`, `index.mjs:17996-17999`). Keep the connected Actions setup hint from replacing this specific remedy with generic connection advice (`index.mjs:21733-21747`). Include an explicit short remedy at widths below 60 columns, where the normal fallback would say to retry automatically (`index.mjs:17443-17465`). No polling workaround or local fallback.

Use `identity-check-wait` for this transient automatic wait and `target-not-allowed` for the collector action. Add both to the fixed recovery copy and severity lists (`index.mjs:17286-17327`, `index.mjs:17792-17813`). Extend the exhaustive test (`test/notifications.test.mjs:21-41`) from 22 actions and 34 waits to 23 actions and 35 waits. Verify the exact added codes and classifications. Keep both local to the unverified or connected presentation. If the affected tab is not selected, Events must still retain the cause for that tab until it resolves. No new entries in an unrelated quota journal.

## Automated acceptance

Run each command separately, then the shared phase checks.

```sh
node --test test/identity.test.mjs test/review-1031-throttle.test.mjs test/notifications-view.test.mjs test/notifications.test.mjs test/doctor.test.mjs
node --test test/collector-protocol.test.mjs test/ssh-transport.test.mjs
node --test --test-concurrency=1 test/pty/onboarding.test.mjs test/pty/notifications.test.mjs test/pty/identity-switch.test.mjs test/pty/collector.test.mjs test/pty/updates.test.mjs
```

| First failing case | Independent result and paired control |
| --- | --- |
| Empty `gh` output and thrown proof error (`test/identity.test.mjs:161-179`, `test/identity.test.mjs:234-258`) | Inspect the first returned failure before the next control wake. Empty CLI output records `finished` and a thrown request records `uncertain`. Both count. At offsets 0, 60 and 180 seconds expect earliest retries at 60, 180 and 900 (`index.mjs:3727-3729`, `index.mjs:4140-4152`). Link back at 181. At 181, 300 and 899 still exactly three attempts, at 900 one successful proof. Test the host cap with other credentials, explicit denial, malformed proof, reset grace and the no-bootstrap preflight (`test/identity.test.mjs:493-512`). No raw errors. |
| Five synthetic 429s at offsets 0, 960, 1920, 2880 and 3840 seconds with a 60-second hold (`docs/research/2026-12-26-runtime-and-outage-audit.md:179-224`) | Verify pause on the fifth response. Separately test an early press, a press at 4800 and a fresh coordinator at 8400. After a successful early press `inspect()` must no longer report paused, even before the next wake. No automatic escape from pause or dispatch before all limits permit. Two simultaneous panes can resume once and share exactly one sixth successful proof. Count a normal row after that proof. Without a press remain paused. Verify stale credentials, changed host, non-GitHub.com host, failed lock, unrelated host, verified pause and reset behavior (`test/review-1031-throttle.test.mjs:174-238`, `test/review-1031-throttle.test.mjs:284-365`). |
| Actual keys, narrow and wide (`test/notifications-view.test.mjs:128-147`, `test/pty/notifications.test.mjs:157`, `test/pty/onboarding.test.mjs:182-192`) | Use seeded private state for real key tests. Check automatic vs manual text, deadline, Events history, cross-tab recovery and no stale banner after success. Active keys work while waiting. Cached matching rows keep age and selection, changed credentials show none (`test/pty/identity-switch.test.mjs:131-175`). Preserve observer diagnostics (`test/doctor.test.mjs:999-1015`) and update focus (`test/pty/updates.test.mjs:440`, `test/pty/updates.test.mjs:811`). |
| Same running collector, rejected `acme/other` and allowed `acme/widget` (`test/collector-protocol.test.mjs:307-333`, `test/pty/collector.test.mjs:73-132`) | Check initial denial, `r`, Events, late frames and mixed ready tabs. Disconnect before any snapshot, reconnect to a corrected allowlist, require one current snapshot and resolved cause. Cover same-epoch replay, new epoch, real missing server, App hold and SSH. Local GitHub calls in the client stay at zero. |

### Slow links and lost responses

Use the project's delayed and failed CLI fixtures (`test/pty/fixtures/gh-state.mjs:350`, `test/pty/fixtures/gh:152-175`). Replay the audit's Actions case at 0, 500 and 1,500 ms of added delay, with the same nine distinct changed rows per setting. Record key-to-changed-row time, actual permit and start, failures and calls separately. During a response that outlasts the child timeout, open and close Help before the child finishes. Verify the next eligible scheduled check actually recovers without a key. Never count the saved row as the recovered response (`docs/research/2026-12-26-runtime-and-outage-audit.md:80-93`, `docs/research/2026-12-26-runtime-and-outage-audit.md:173`).

In the existing cache and recovery fixtures, exercise Actions, Issues, Pull requests and Security with a known result, an unavailable source and a later changed result. Check retained row identity and age, known-empty vs never loaded, and partial alert coverage. Verify movement, local filtering where supported, Events and quit remain usable. Reopen with another credential and reject a late reply from the old one. Keep hidden refresh and on-demand behavior separate (`test/pty/cache.test.mjs:130-174`, `test/pty/hidden-lists-recovery.test.mjs:15-43`, `test/pty/hidden-lists-recovery.test.mjs:93-104`, `test/pty/focus.test.mjs:84`, `test/pty/attention.test.mjs:57-63`). Only add missing cases. The full PTY gate exercises these files.

**Stop** when the user can see and complete each recovery, protected holds and quotas are unchanged and the shared checks pass. Record the results and obtain acceptance before phase 3.
