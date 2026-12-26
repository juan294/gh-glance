# Phase 1. Keep CI review complete and recover from a failed open

[Plan and shared checks](../2026-12-26-runtime-and-outage-recovery.md) · R5 and R4 · First increment. No dependency on scheduling, persistence or collectors.

**Outcome.** The reviewer can reach the last character of the sanitized state before sending. If the browser does not open, the pane stays on the selected job and another Enter can work.

**Owned changes.** One local implementer owns `index.mjs:20781-20811`, `index.mjs:21764-21784`, `index.mjs:22490-22517`, the CI unit and PTY cases at `test/ci-observations.test.mjs:72-76`, `test/pty/ci-observations.test.mjs:10-55` and `test/pty/ci-details.test.mjs:13-44`. Reuse the two opener fixtures (`test/pty/fixtures/open:8-11`, `test/pty/fixtures/xdg-open:8-11`). Maintain the user instructions at `docs/user-manual.md:1297-1301` and `docs/user-manual.md:1319-1323` accurate. No new runtime module or transport.

## R5. Display exactly what was approved

The [reproduction](../../research/2026-12-26-runtime-and-outage-audit.md#r5-the-ci-consent-preview-can-omit-text-present-in-the-request) uses `"Error: " + "word ".repeat(70) + "ENDPROBE"`. The final marker survives preparation and is absent on every page. The 300-code-point limit on general fields is smaller than a permitted 512-byte span. Word wrapping also drops spaces (`index.mjs:313-338`, `index.mjs:17539-17581`, `index.mjs:20655-20679`). Chunking through the Help wrapper alone still changes whitespace.

Use the current manifest as the only source of preview and request state. Keep cleaning, secret checks, limits, digest, access and job fences (`index.mjs:20631-20636`, `index.mjs:20696-20722`, `index.mjs:20757-20765`, `index.mjs:21497-21522`). Add a small width splitter confined to the prepared JSON in the consent body. Use the existing cell-width calculation. Never pass raw log text to this splitter. Keep normal sanitization for the header, explanatory text, results, log view, Help and updates.

```text
@ review(manifest, currentView, cols, rows, offset, key) -> page or one request
pre: use the projected current job, run, attempt, excerpt and access
do:
  1. If stale, retire the review and refuse to send.
  2. Split each original JSON line into cell-bounded fragments. Keep spaces, escapes and combining marks. Keep original line boundaries distinct from display breaks.
  3. Reserve the real header, controls and page counter. Use this same layout for paint, paging, resize and the Enter check.
  4. If a body row or a complete glyph cannot fit, show a resize hint. Keep cancel available. Consume Enter without sending or opening a page.
  5. Clamp the offset. Page by the visible capacity. Offer the existing explicit Enter action when the preview fits.
  6. Recheck the binding and submit the stored request once on consent. Never rebuild a request from terminal text.
fail: cancel, revoke, a new range or a changed identity invalidates the old send
```

Check actual Ink output because the last renderer truncates long rows (`index.mjs:25460-25464`). Do not require scrolling as proof of consent. Keep the existing Enter precedence for a range, consent and browser launch.

## R4. Contain a rejected opener

The [failure](../../research/2026-12-26-runtime-and-outage-audit.md#r4-a-failed-browser-launch-has-two-outcomes) reaches a direct unhandled promise at `index.mjs:22514-22517`. Use the existing keyed open registry, abort signal and validated URL path (`index.mjs:8036-8083`, `index.mjs:22245-22281`). Retain job, run and selected-row fallback in that order. Keep setup, standard rows and Attention behavior separate (`index.mjs:22486`).

```text
@ openEvidence(view, selection) -> pending, opened or local notice
do:
  1. Capture the current view lifetime, access, run, attempt and job. Resolve the same target as today.
  2. Start one guarded open per target. Ignore a duplicate while pending. A missing page gets local guidance.
  3. Catch the rejection on this request. Ignore cancellation and completions for an abandoned view.
  4. For a current failure show “Could not open GitHub. Enter retries.” Keep the evidence, quota notice and scroll position.
  5. Let the registry release the key on settlement. A new Enter retries only the open. Clear the open notice on success or selection change.
fail: no raw error, URL, log, command or stack in the notice. Never fetch the log again to retry an open.
```

Make the notice visible on both the plain evidence surface (`index.mjs:2290-2311`) and a scrolled semantic result. Keep the closure deadline and resolved hold visible. Reuse existing shutdown cancellation (`index.mjs:22384`, `index.mjs:22450`). Check the connected selected-row fallback without requiring a standalone identity.

## Automated acceptance

Run each command separately, then the shared phase checks.

```sh
node --test test/ci-observations.test.mjs
node --test --test-concurrency=1 test/pty/ci-observations.test.mjs test/pty/ci-details.test.mjs
```

- **Exactness.** From independently specified expected state, compare every reconstructed logical JSON line with `JSON.stringify(expectedState, null, 2)` and compare the fixture's received state. Test 20 and 70 repeats, a legal 512-byte span, repeated spaces, long words, quotes, backslashes, wide and combining characters. Include forbidden controls and a suspected secret. No secret send. Prove a one-character deletion fails the comparison.
- **Screen.** At 50, 80, 150 and 500 columns with 24 rows, page from first to last and back. Check distinctive markers in decoded frames and no clipped glyphs. Resize through an unusable pane and recover. Zero calls before consent, after cancel or revoke, or after a stale job change. One call on valid confirmation. Use the existing local Jev fixture. Keep update focus and its own Enter path intact (`test/pty/updates.test.mjs:230-240`, `test/pty/updates.test.mjs:335-361`).
- **Browser.** With the failure file set, select the failed run with `j j d`, wait for `2/2 jobs loaded` and press Enter. Require a live process, visible recovery, unchanged job, no new GitHub request and no raw failure. Remove the fixture failure and retry successfully, then quit normally. Also exercise delayed rejection after leaving, rapid repeat, missing target and a successful ordinary open. Count opener invocations, not just keypresses.

**Stop** when the PTYs and unit checks prove both corrections and the shared checks pass. Record the evidence and obtain phase acceptance. No live submission or browser destination test.
