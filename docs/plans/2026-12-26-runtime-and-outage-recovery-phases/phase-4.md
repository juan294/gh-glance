# Phase 4. Release failed claims and reduce repeated collector reads

[Plan and shared checks](../2026-12-26-runtime-and-outage-recovery.md) · C1 · After phase 3 acceptance. Fix the failed read first. Evaluate the optimization against that corrected baseline.

**Outcome.** A failed read of the previous snapshot cannot strand a new producer claim. An ordinary collector check for rows it already delivered can read only coordination metadata. First use and every relevant change still validate the complete payload. There is no new source request, skipped delivery or change to row age.

**Owned changes.** One local implementer owns the collector poll and delivery bookkeeping (`index.mjs:10921-10941`, `index.mjs:10996-11039`), the fresh follower result of the engine (`index.mjs:16397-16459`, `index.mjs:16506-16517`), the existing local delivery records (`index.mjs:15889-15907`, `index.mjs:16123-16137`) and focused tests at `test/review-1031-collector.test.mjs:463-530`, `test/acquisition.test.mjs:199-245` and `test/collector.test.mjs:868-944`. No change to public frames, consumed snapshots, persistence, provider contracts or timers.

## C1a. Release a claim when the previous snapshot cannot be read

**New finding from review.** On `d787155`, create one file-backed Issues subscription with the fixture below. After the five good wakes, save a private copy of the referenced file and either truncate it to `{` or remove it. At second 30 the engine persisted the new claim before reading the old snapshot. The failure returned before the local owner recorded its nonce (`index.mjs:16488-16517`). Both variants reported `disconnected`. After restoring the original bytes, second 31 reported `shared-wait` with only one production and one delivery so far. The unstarted claim survived runtime close (`index.mjs:16556-16577`). A healthy control had two of each and no claim. The claim has a finite deadline (`index.mjs:14904-14915`). This is a preventable wait, with no evidence of a permanent lock.

```text
@ refreshAfterClaim(subscription, ownership) -> existing result or original read failure
do:
  1. Only after a successful new producer transaction, record its local nonce before loading the previous snapshot. No transport has started.
  2. Run the existing payload and replacement checks. Keep valid newer follower replacements and existing success behavior.
  3. On a failed read by this new producer only, cancel its exact nonce and generation through the existing cancellation path. Return the original failed read.
  4. If cleanup cannot commit, retain pending cancellation. Retry through the existing heartbeat or next refresh before creating more work.
fail: no source call, refund, publication, success timestamp, cancellation of another owner or cancellation after start
```

Do not move ordinary payload I/O into the metadata lock. The current cancellation path fences nonce and generation and retains failed cleanup (`index.mjs:16256-16279`, `index.mjs:16376-16382`, `index.mjs:15960-15962`, `index.mjs:16413-16417`). It does not check for a transport start. Keep the new call strictly before `index.mjs:16522-16524`. Preserve later start, cancel, settlement and publication calls in both consumers (`index.mjs:11066-11126`, `index.mjs:23651-23700`). The ordinary standalone caller must still surface the acquisition failure (`index.mjs:24238-24249`). Collector retries stay on their existing schedule (`index.mjs:11024-11025`).

**Proof before C1b.** Run the two damaged cases, intact control and a follower failure against a live owner's claim. After a successful cancellation require no claim on disk, no extra source starts and the original error. Restore valid bytes in the fixture. At second 31 the next poll must publish generation 2 once in this fixture. Check a failed cancellation write followed by heartbeat cleanup, a competing replacement nonce, shutdown, an already started request and a valid newer artifact. Exercise both engine and collector. Keep the existing takeover, busy and delayed-publication controls (`test/acquisition.test.mjs:1411-1419`, `test/acquisition.test.mjs:1714-1726`, `test/acquisition.test.mjs:1850`). Do not delete user files or bypass validation to recover from permanent corruption.

## C1b. Skip payloads only for unchanged followers

[The collector measurement](../../research/2026-12-26-runtime-and-outage-audit.md#c1-one-shared-result-can-still-cause-many-file-reads) counted 50 payload reads for ten subscriptions across five pre-deadline wakes. Existing delivery guards run after the engine reads the file. The architecture already distinguishes inspecting generation metadata from adopting rows (`docs/decisions/0004-quota-and-acquisition-identities.md:180-195`). Apply that distinction only to an explicit collector request for an already delivered generation.

Keep each provider check, subscription transaction, demand update and claim independent. Skip the payload only inside the existing fresh branch. Prefer an optional delivered-generation input and a small explicit unchanged result with `nextDueAt`. Do not retain row copies, group subscribers, cache completed promises, compare modification times or schedule another wake. A single shared pending read would depend on coincident timers and providers, and a shared transaction would lose subscriber-specific decisions.

```text
@ poll(item, manual, force) -> next wake, full existing result or hold
do:
  1. Capture the subscription and binding. Perform provider refresh. Retire changed access or provider generation before inspecting rows.
  2. Offer the last delivered generation only for an ordinary enabled one-page timer poll on the same live subscription and binding. Require the existing delivery key to match.
  3. Exclude initialization, resume, demand transitions, queued or explicit refresh, promotion, outstanding invalidation, pending cleanup and access changes.
  4. Run normal refresh under the existing transaction. Reap, validate the nonce and current query, evaluate demand, requested generation, opening expiry, claim, hold, coverage and freshness as today.
  5. Only for a fresh unchanged follower with no outstanding work and matching engine and collector generation, query, success time and next due time, return unchanged with the existing deadline. Require a valid descriptor and an unchanged binding. When uncertain take the normal path.
  6. Recheck the live binding after the await. On unchanged, schedule by the same deadline and demand floor. Return without delivery, age update, confirmation, waiter settlement or removal of any failure.
  7. Otherwise follow today's full read, validation, publish, delivery, hold or retry path. Preserve the earlier wake for any newly queued work.
fail: failed metadata or provider checks retain their current recovery behavior. Do not synthesize an empty result or start a separate fetch.
```

The timing-only result must not masquerade as a snapshot. Restrict it to this collector call site. Default `refresh`, explicit `inspect(id)`, the injected storage contract, standalone fetches, producer, cancellation, settlement and multi-page paths keep their shapes (`index.mjs:15853-15878`, `index.mjs:15910-15930`, `index.mjs:16408-16417`, `index.mjs:16445-16454`, `index.mjs:16488-16524`, `index.mjs:24238`). Keep the engine and application delivery guards (`index.mjs:15889-15907`, `index.mjs:10926-10954`). The existing delivery key contains subscription, binding revision and generation, without the query key (`index.mjs:10921-10935`). Keep the original query key beside the engine's delivered generation at validated delivery, local publication and subscription resume (`index.mjs:15889-15907`, `index.mjs:16123-16137`). Never rewrite that evidence in a remap (`index.mjs:15885-15887`). On mismatch or missing evidence take the full path. Explicitly exclude `record.claim` and holds before returning unchanged. The normal fresh return precedes the claim branch (`index.mjs:16444-16461`).

**Cost of the choice.** Damage to an already consumed file with unchanged metadata may first be discovered on the next real payload read or by doctor. A metadata check makes no health or freshness assertion. Validate references and deadlines (`index.mjs:15416-15427`, `index.mjs:15436-15453`). All payload uses retain length, digest, semantic and replacement checks (`index.mjs:15591-15624`). Keep doctor independent (`docs/decisions/0004-quota-and-acquisition-identities.md:240-249`). A wrong, missing or replaced file at the next read must not create a delivery or leave a new unowned claim. If this protection fails, keep C1a and omit the shortcut.

## Automated acceptance

Run each command separately, then the shared checks.

```sh
node --test test/review-1031-collector.test.mjs test/collector.test.mjs test/acquisition.test.mjs
node --test test/doctor.test.mjs test/webhooks.test.mjs test/app-auth.test.mjs test/ssh-transport.test.mjs
node --test --test-concurrency=1 test/pty/collector.test.mjs test/pty/shared-acquisition.test.mjs
```

**Start with real file counts.** Extend the existing timer fixture (`test/review-1031-collector.test.mjs:463-530`). Use a private file-backed engine, count actual metadata and artifact reads and bytes at the filesystem boundary, restore interception after each case (`test/list-keys.test.mjs:162-168`). Keep an independent expected generation sequence and source counter. Include a counted provider refresh. Wait for every poll to settle before clearing counters. Test both aligned wakes and staggered completion. Measure first delivery separately.

| Workload, one runtime, one query, 50 Issues, 5-second floor, next due at 30 seconds | Required behavior |
| --- | --- |
| 1 then 10 active one-page readers | One initial production per fresh fixture. Each subscriber receives generation 1 once. A late subscriber must read and validate it. |
| At 5, 10, 15, 20 and 25 seconds | 5 and 50 metadata transactions respectively, with 5 and 50 provider checks when supplied. Zero source starts or added deliveries. In the clean ten-reader case all 50 polls qualify, so require zero payload reads versus 50. Require zero versus 5 for one reader. Count exclusions and their reads separately in mixed cases. Never divide by zero to claim a speedup. Check each timer and last success. |
| Deadline at 30 seconds | One additional source production and exactly one generation 2 delivery per current reader. Same first due time, content, accounting and next deadline. No repeat delivery on the following wake. Compare the cost of the full 30-second cycle separately. |
| Change subscribers and input | Grow, close and reopen subscriptions. Mix inactive, active and promoted readers, distinct repositories and credentials, a second runtime and simultaneous publication. Assert independent requests for distinct eligible queries, one producer per shared query and no cross-access rows. |

- Trace queued force during provider resolution, promotion, disabled demand, explicit refresh, page growth and webhook invalidations through the normal branch (`index.mjs:10957-10992`, `index.mjs:11163-11198`, `index.mjs:11225-11257`, `index.mjs:11311-11337`). Check acknowledgement of prior generation on reconnect, provider rejection and App rotation (`test/collector.test.mjs:1102-1238`, `test/pty/collector.test.mjs:132-209`).
- Exercise replacement during read, changed query with the same numerical generation, expired and live claims, and corruption before first use and after delivery. Verify doctor, explicit read and due refresh all observe the appropriate failure. Restore valid evidence and require the next eligible delivery. Check aliases, publish and fan-out (`index.mjs:16161-16198`, `index.mjs:16219-16251`, `test/acquisition.test.mjs:514-573`, `test/acquisition.test.mjs:2267-2365`, `test/doctor.test.mjs:460-513`).
- Use the simulation for source counts (`scripts/measure-efficiency.mjs:376-396`, `scripts/measure-efficiency.mjs:744-773`). The 12-worker barrier proves election and shared rows only (`test/pty/shared-acquisition.test.mjs:67-88`). Use decoded frames from an actual local collector PTY (`test/pty/collector.test.mjs:132-169`) for row latency. Record actual subscribers, identical source counts, first fresh row under the same seed and quota slot, and bytes read. Include the staggered case and a full-cycle time comparison. The simulated source-call count cannot prove a disk saving.

**Decision.** For C1b use five alternating matched pairs with the same-tree noise control from phase 3. Measure summed poll wall time from dispatch to settlement over all six timer rounds including the due production, excluding artificial clock advances and startup. Require at least a 90% drop in pre-deadline payload reads for ten stable readers, a lower median full-cycle time for ten readers beyond the measured same-tree difference and no increase beyond that noise for one reader. Use the absolute difference between the two same-tree medians as the noise estimate for each workload. Keep the zero-read assertion for every eligible poll. Include all slow samples.

**Stop** after C1a passes, C1b has a documented keep or omit decision and all shared checks pass on the retained tree. If the baseline no longer reproduces, the result depends on simultaneous timers, any required delivery or deadline changes, or the implementation needs a second coordination layer, drop only C1b and retain the evidence. Report saved reads separately from latency. No end-to-end 10× claim.
