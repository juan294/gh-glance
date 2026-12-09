import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  GOVERNOR_PHASE_WINDOW_MS,
  loadAcquisitionStore,
  resourceDecision,
  resourceReserve,
  tabRequestCost,
} from "../../index.mjs";
import { captureAsync } from "./capture.mjs";
import { seedKnownHeldIdentity } from "./fixtures/known-identity.mjs";

const STATE_HELPER = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "gh-state.mjs");
// What one Actions fetch reserves, read from the same table the governor paces
// against. It was written here as a literal 2, and re-pricing the tab silently
// doubled every expected lane gap in this file.
const ACTIONS_CORE_COST = tabRequestCost("actions").core;

function fixture(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-shared-pty-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const now = Date.now();
  const statePath = join(root, "fixture.json");
  const state = {
    createdAt: now,
    core: { limit: 5000, used: 0, remaining: 5000, resetMs: now + 3_600_000 },
    graphql: { limit: 5000, used: 0, remaining: 5000, resetMs: now + 3_600_000 },
    events: [],
    ...overrides,
  };
  if (state.core.remaining === 0) seedKnownHeldIdentity(root, state, now);
  writeFileSync(statePath, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  return {
    root,
    statePath,
    read: () => JSON.parse(readFileSync(statePath, "utf8")),
    readGovernor: () => {
      const directory = join(root, "gh-glance", "coordination-v2");
      const name = readdirSync(directory).find((entry) => /^quota-[a-f0-9]{64}\.json$/.test(entry));
      return JSON.parse(readFileSync(join(directory, name), "utf8"));
    },
    readAcquisition: () => loadAcquisitionStore(
      join(root, "gh-glance", "coordination-v2", "acquisition.json"),
    ).value,
  };
}

const starts = (state, command) => state.events.filter(
  (event) => event.type === "start" && event.argv[0] === command,
);
const graphqlStarts = (state, operation) => state.events.filter(
  (event) => event.type === "start" && event.graphqlOperation === operation,
);
const dataStarts = (state) => state.events.filter((event) =>
  event.type === "start" && (
    ["run", "issue", "pr"].includes(event.argv[0]) ||
    (event.graphqlOperation
      // The claimed observer is control-plane work, not data. It shares its
      // command line with every page, so only the parsed operation separates them.
      ? event.graphqlOperation !== "graphql.observer"
      : event.argv[0] === "api" && event.argv[1] !== "rate_limit" && !event.argv.includes("user"))
  ),
);
const actionsRuns = (state) => dataStarts(state)
  .filter((event) => event.argv.some((argument) => argument.includes("/actions/runs?")));
const actionsCalls = (state) => dataStarts(state)
  .filter((event) => event.argv.some((argument) => argument.includes("/actions/")));

function capturePanes(count, box, panePrefix, options = {}) {
  return Promise.all(Array.from({ length: count }, (_, index) => captureAsync({
    cols: 70,
    rows: 20,
    ...options,
    configHome: box.root,
    env: {
      ...options.env,
      GH_GLANCE_FIXTURE_STATE: box.statePath,
      GH_GLANCE_FIXTURE_PANE: `${panePrefix}-${index}`,
    },
  })));
}

async function observeUntil(read, predicate, deadlineAt) {
  let value = null;
  while (Date.now() < deadlineAt) {
    try {
      value = read();
      if (predicate(value)) return { matched: true, value };
    } catch {
      // The governor directory and atomic fixture state can be between writes.
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  return { matched: false, value };
}

function readFixtureLockArtifacts(root) {
  const artifacts = {};
  for (const name of readdirSync(root)) {
    if (!name.startsWith("fixture.json.lock")) continue;
    try {
      artifacts[name] = readFileSync(join(root, name), "utf8");
    } catch {
      artifacts[name] = "(disappeared during inspection)";
    }
  }
  return artifacts;
}

test("the shared fixture recovers a dead private lock without using governor state", (t) => {
  const box = fixture(t);
  const lockPath = `${box.statePath}.lock`;
  writeFileSync(lockPath, `${JSON.stringify({ pid: 99_999_999, nonce: "dead-owner" })}\n`, {
    mode: 0o600,
  });
  execFileSync(process.execPath, [STATE_HELPER, "--version"], {
    env: { GH_GLANCE_FIXTURE_STATE: box.statePath },
  });
  assert.equal(starts(box.read(), "--version").length, 1);
  assert.equal(existsSync(lockPath), false);
  assert.equal(statSync(box.statePath).mode & 0o777, 0o600);
});

test("the shared fixture recovers an exact dead recovery marker", (t) => {
  const box = fixture(t);
  const recoveryPath = `${box.statePath}.lock.recovery-dead-recovery`;
  writeFileSync(recoveryPath, `${JSON.stringify({
    pid: 99_999_999,
    nonce: "dead-recovery",
  })}\n`, { mode: 0o600 });
  execFileSync(process.execPath, [STATE_HELPER, "--version"], {
    env: { GH_GLANCE_FIXTURE_STATE: box.statePath },
  });
  assert.equal(starts(box.read(), "--version").length, 1);
  assert.equal(existsSync(recoveryPath), false);
});

test("manual refresh bursts create one unchanged held-sample probe demand", async (t) => {
  const setupAt = Date.now();
  const box = fixture(t, {
    core: { limit: 5000, used: 5000, remaining: 0, resetMs: Date.now() + 3_600_000 },
  });
  const startupReadyPath = join(box.root, "manual-startup-ready");
  const secondBurstReadyPath = join(box.root, "manual-second-burst-ready");
  const resultPromise = captureAsync({
    args: "--background all",
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 45,
    stdin:
      "i=0; while [ ! -f \"$GH_GLANCE_STARTUP_READY\" ] && [ \"$i\" -lt 300 ]; do " +
      "sleep .1; i=$((i + 1)); done; printf r; sleep .2; printf r; sleep .2; printf r; " +
      "i=0; while [ ! -f \"$GH_GLANCE_SECOND_BURST_READY\" ] && [ \"$i\" -lt 300 ]; do " +
      "sleep .1; i=$((i + 1)); done; printf r; sleep .2; printf r; sleep .2; printf r; " +
      "sleep 1; printf q",
    configHome: box.root,
    env: {
      GH_GLANCE_FIXTURE_STATE: box.statePath,
      GH_GLANCE_FIXTURE_PANE: "held",
      GH_GLANCE_STARTUP_READY: startupReadyPath,
      GH_GLANCE_SECOND_BURST_READY: secondBurstReadyPath,
    },
  });
  const startupPublication = await observeUntil(
    box.readGovernor,
    (governor) => governor?.budgets?.core?.remaining === 0 &&
      governor.budgets.core.observedAt >= setupAt &&
      governor.budgets.graphql?.observedAt >= setupAt,
    setupAt + 20_000,
  );
  const startupObservedAt = startupPublication.matched
    ? startupPublication.value.budgets.graphql.observedAt
    : setupAt;
  writeFileSync(startupReadyPath, "ready\n", { mode: 0o600 });
  const manualPublication = await observeUntil(
    box.readGovernor,
    (governor) => governor?.budgets?.core?.remaining === 0 &&
      governor.budgets.graphql.observedAt > startupObservedAt,
    Date.now() + 35_000,
  );
  writeFileSync(secondBurstReadyPath, "ready\n", { mode: 0o600 });
  const result = await resultPromise;
  const state = box.read();
  const rate = starts(state, "api").filter((event) => event.graphqlOperation === "graphql.observer");
  assert.equal(startupPublication.matched, true, "startup held publication was not observed");
  assert.equal(manualPublication.matched, true, "manual GraphQL publication was not observed");
  // Six manual refreshes, one probe. The contract is that a burst does not
  // multiply probe demand; what changed is that it no longer needs a second
  // probe at all. `/rate_limit` was free, so re-probing it on demand cost
  // nothing; the claimed observer costs a point, and a data response header
  // refines the same epoch for free -- so the burst is satisfied without
  // spending again. One probe is the stronger result, not a weaker one.
  assert.equal(rate.length, 1, `expected one startup probe, got ${rate.length}`);
  // The hold under test is on core. Issues and PRs are GraphQL and are
  // *supposed* to keep progressing through it -- the sibling test above requires
  // exactly that -- so the thing that must be zero is core-spending work, not
  // all work.
  assert.equal(
    dataStarts(state).filter((event) => event.cost.core > 0).length,
    0,
    "manual refresh crossed the core hold",
  );
  assert.equal(result.exitCode, 0);
});

test("a held core resource leaves both GraphQL tabs usable", async (t) => {
  const box = fixture(t, {
    core: { limit: 5000, used: 5000, remaining: 0, resetMs: Date.now() + 3_600_000 },
  });
  await Promise.all(["issues", "prs"].map((tab) => captureAsync({
    cols: 80,
    rows: 24,
    settle: 10,
    args: `--tab ${tab}`,
    configHome: box.root,
    env: { GH_GLANCE_FIXTURE_STATE: box.statePath, GH_GLANCE_FIXTURE_PANE: tab },
  })));
  const state = box.read();
  assert.equal(actionsCalls(state).length, 0);
  // Semantic, not argv-shaped: both tabs are `api -i graphql` now, so only the
  // parsed operation distinguishes them -- and distinguishes either from the
  // control observer, which would otherwise make this assertion pass on a tab
  // that never actually fetched.
  assert.ok(graphqlStarts(state, "issues.page").length >= 1, "Issues did not progress");
  assert.ok(graphqlStarts(state, "pulls.page").length >= 1, "pull requests did not progress");
});

test("a real reset gets one fresh probe then one shared active acquisition", async (t) => {
  const box = fixture(t, {
    anchorAtFirstProbe: true,
    createdAt: null,
    // Leave enough bootstrap time for all three real panes to register before
    // the reset. A loaded aggregate runner can otherwise begin the epoch with
    // only two live contenders, so the test observes startup timing instead of
    // reset pacing.
    core: { limit: 5000, used: 5000, remaining: 0, resetMs: 0, resetOffsetMs: 30_000 },
    resetSequence: [{
      offsetMs: 30_500,
      core: { used: 0, remaining: 5000, resetOffsetMs: 3_630_500 },
    }],
  });
  const readyPath = join(box.root, "reset-ready");
  const captures = capturePanes(3, box, "reset", {
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 90,
    args: "--repo acme/widget --refresh 40",
    stdin:
      "i=0; while [ ! -f \"$GH_GLANCE_FIXTURE_READY\" ] && [ \"$i\" -lt 1200 ]; do " +
      "sleep .1; i=$((i + 1)); done; " +
      "i=0; while ! grep -q 'ci: pin actions' \"$GH_GLANCE_CAPTURE_OUT\" 2>/dev/null " +
      "&& [ \"$i\" -lt 100 ]; do sleep .1; i=$((i + 1)); done; printf q",
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_READY: readyPath,
    },
  });
  // The reset publication is core's own observation -- it is what reopens the
  // core lane. Independent claims land it *before* the GraphQL observer that
  // the same reset makes due, so keying the publication off that observer's
  // timestamp would require it to follow a probe it now precedes.
  const publication = await observeUntil(
    box.readGovernor,
    (governor) => governor?.budgets?.core?.used === 0,
    Date.now() + 45_000,
  );
  // A core reset opens a new shared accounting epoch, so the GraphQL counter is
  // due with it even though nothing about GraphQL changed.
  const resetProbe = publication.matched
    ? await observeUntil(
      box.read,
      (state) => starts(state, "api").filter((event) => event.graphqlOperation === "graphql.observer").length >= 2,
      Date.now() + 15_000,
    )
    : null;
  const publishedCore = publication?.matched ? publication.value.budgets.core : null;
  const resetDecision = publishedCore && resourceDecision({
    budget: publishedCore,
    resource: "core",
    nowMs: publishedCore.observedAt,
    cost: 2,
    chargedCost: 0,
  });
  const laneInterval = resetDecision?.mode === "open"
    ? ACTIONS_CORE_COST / resetDecision.callsPerMs
    : null;
  const progressDeadline = Number.isFinite(laneInterval)
    ? publishedCore.observedAt + GOVERNOR_PHASE_WINDOW_MS + laneInterval + 40_000
    : Date.now();
  const progress = Number.isFinite(laneInterval)
    ? await observeUntil(
      () => ({ state: box.read(), acquisition: box.readAcquisition() }),
      ({ state, acquisition }) => actionsRuns(state).length >= 1 &&
        dataStarts(state).length >= ACTIONS_CORE_COST && state.dataActive === 0 &&
        Object.values(acquisition.queries).some((record) => record.snapshot?.rows?.length > 0),
      progressDeadline,
    )
    : null;
  const preReleaseGovernor = progress?.matched ? box.readGovernor() : null;
  // The slots the reopened lane granted, which is what phasing is asserted on.
  // Cost alone no longer names them: one Actions fetch and one control-plane
  // call both reserve a single core unit, so the filter also drops anything the
  // lane placed before this reset's publication -- a leftover from the old
  // epoch, and the observer whose own publication reopened the lane.
  const plannedReservations = Object.values(preReleaseGovernor?.reservations ?? {})
    .filter((reservation) => reservation.costs.core === ACTIONS_CORE_COST &&
      reservation.costs.graphql === 0 &&
      reservation.notBefore >= publishedCore.observedAt)
    .sort((left, right) => left.notBefore - right.notBefore);
  writeFileSync(readyPath, "ready\n", { mode: 0o600 });
  const results = await captures;

  const state = box.read();
  const probes = starts(state, "api").filter((event) => event.graphqlOperation === "graphql.observer");
  const runs = actionsRuns(state).sort((left, right) => left.at - right.at);
  const schedulingTolerance = laneInterval * 0.15;
  t.diagnostic(`reset publication ${publishedCore?.observedAt}; ` +
    `slots ${plannedReservations.map(({ notBefore }) => notBefore).join(",")}; ` +
    `starts ${runs.map(({ at }) => at).join(",")}; horizon ${progressDeadline}; ` +
    `lane ${laneInterval}`);
  const coreStartsBeforeActive = dataStarts(state)
    .filter((event) => event.cost.core > 0 && event.at <= runs[0]?.at);
  assert.ok(publication?.matched, "the reset budget publication was not observed");
  assert.ok(resetProbe?.matched, "the core reset did not make the GraphQL observer due");
  assert.equal(resetDecision?.mode, "open", "reset publication did not reopen the core lane");
  assert.equal(progress?.matched, true, `the shared acquisition missed the reset horizon ${progressDeadline}`);
  assert.ok(probes.length >= 2, `expected reset probe, got ${probes.length}`);
  assert.equal(runs.length, 1, `expected one shared active request, got ${runs.length}`);
  // A background tab can become due after the active Actions fetch during a
  // loaded run. The reset must give the first data slot to the active tab; it
  // does not prevent later, independently due background work.
  assert.deepEqual(coreStartsBeforeActive.map((event) => event.sequence),
    [runs[0].sequence],
    `core background work preceded the active reset fetch: ${JSON.stringify(coreStartsBeforeActive)}`);
  for (const result of results) {
    assert.match(result.raw, /ci: pin actions/,
      "a reset follower never rendered the shared Actions rows");
  }
  assert.ok(publishedCore.observedAt <= runs[0].at, "data raced the reset publication");
  assert.equal(state.maxDataConcurrency, 1, "governed Actions batches overlapped");
  assert.equal(plannedReservations.length, 1, "the shared reset reservation was not retained before teardown");
  assert.equal(plannedReservations[0].status, "completed", "the shared reset request settled more than once");
  assert.ok(runs[0].at >= plannedReservations[0].notBefore - schedulingTolerance,
    `reset request started before its due slot: ${JSON.stringify({
      run: runs[0],
      reservation: plannedReservations[0],
    })}`);
});

test("twelve panes share probe and acquisition ownership within the policy horizon", async (t) => {
  const box = fixture(t, { delayMs: 40 });
  const readyPath = join(box.root, "healthy-ready");
  const setup = box.read();
  const decision = resourceDecision({
    budget: {
      ...setup.core,
      observedAt: setup.createdAt,
      blockUntil: null,
      blockReason: null,
      laneNextAt: setup.createdAt,
      roundRobinCursor: null,
      lastExternalFactor: 1,
      epoch: `${setup.core.limit}:${setup.core.resetMs}`,
    },
    resource: "core",
    nowMs: setup.createdAt,
    cost: ACTIONS_CORE_COST,
    chargedCost: 0,
  });
  const laneInterval = ACTIONS_CORE_COST / decision.callsPerMs;
  const captures = capturePanes(12, box, "pane", {
    signal: "none",
    settle: 35,
    args: "--refresh 300",
    stdin:
      "i=0; while [ ! -f \"$GH_GLANCE_FIXTURE_READY\" ] && [ \"$i\" -lt 500 ]; do " +
      "sleep .1; i=$((i + 1)); done; " +
      "i=0; while ! grep -q 'ci: pin actions' \"$GH_GLANCE_CAPTURE_OUT\" 2>/dev/null " +
      "&& [ \"$i\" -lt 100 ]; do sleep .1; i=$((i + 1)); done; printf q",
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_READY: readyPath,
    },
  });

  const publicationResult = await observeUntil(
    box.readGovernor,
    (governor) => Number.isFinite(governor?.budgets?.core?.observedAt),
    Date.now() + 20_000,
  );
  const publication = publicationResult.matched ? publicationResult.value : null;
  const registered = publication
    ? await observeUntil(
      box.readGovernor,
      (governor) => Object.keys(governor?.leases ?? {}).length >= 2,
      Date.now() + 10_000,
    )
    : null;
  const registeredGovernor = registered?.matched ? registered.value : null;
  const registeredAts = Object.values(registeredGovernor?.leases ?? {})
    .map((lease) => lease.phaseSeed.registeredAt)
    .sort((left, right) => left - right);
  const publicationAt = publication?.budgets?.core?.observedAt;
  const phaseAnchor = Math.max(publicationAt ?? Date.now(), registeredAts[1] ?? 0);
  const processStartMarginMs = 3_000;
  const progressHorizonAt = phaseAnchor + GOVERNOR_PHASE_WINDOW_MS + laneInterval +
    processStartMarginMs;
  const progress = publication && registeredGovernor
    ? await observeUntil(
      () => ({ state: box.read(), acquisition: box.readAcquisition() }),
      ({ state, acquisition }) => actionsRuns(state).length >= 1 &&
        Object.values(acquisition.queries).some((record) =>
          record.query.resource === "actions" && record.snapshot?.rows?.length > 0),
      progressHorizonAt,
    )
    : null;
  const preReleaseState = box.read();
  const fixtureLockArtifacts = readFixtureLockArtifacts(box.root);
  writeFileSync(readyPath, "ready\n", { mode: 0o600 });
  const results = await captures;

  const state = box.read();
  const governor = box.readGovernor();
  const probes = starts(state, "api").filter((event) => event.graphqlOperation === "graphql.observer");
  const runs = actionsRuns(state).sort((left, right) => left.at - right.at);
  t.diagnostic(JSON.stringify({
    publicationAt,
    progressHorizonAt,
    laneInterval,
    progressObserved: Boolean(progress?.matched && actionsRuns(progress.value.state).length >= 1),
    preReleaseActive: preReleaseState.active,
    preReleaseEvents: preReleaseState.events,
    fixtureLockArtifacts,
    probes: probes.map(({ at, pane }) => ({ at, pane })),
    runs: runs.map(({ at, pane }) => ({ at, pane })),
    maxDataConcurrency: state.maxDataConcurrency,
    leases: Object.fromEntries(Object.entries(governor.leases).map(([id, lease]) => [id, {
      registeredAt: lease.phaseSeed.registeredAt,
      activeTab: lease.activeTab,
    }])),
    intents: governor.intents,
    reservations: Object.fromEntries(Object.entries(governor.reservations).map(([id, item]) => [
      id,
      { leaseId: item.leaseId, status: item.status, notBefore: item.notBefore },
    ])),
  }));
  assert.ok(publication, "the shared budget publication was not observed");
  assert.ok(registeredAts.length >= 2, "fewer than two live leases registered after publication");
  assert.ok(probes.length >= 1 && probes.length <= 2, `shared probes: ${probes.length}`);
  assert.equal(runs.length, 1, `duplicate panes started ${runs.length} Actions acquisitions`);
  for (const result of results) {
    assert.match(result.raw, /ci: pin actions/,
      "a pane did not render the shared Actions generation");
  }
  const acquisition = box.readAcquisition();
  const actionsQueries = Object.values(acquisition.queries)
    .filter((record) => record.query.resource === "actions");
  assert.equal(actionsQueries.length, 1, "duplicate panes retained multiple Actions queries");
  assert.equal(actionsQueries[0].generation, 1, "the shared startup produced more than one generation");
  const completedActions = Object.values(governor.reservations).filter((reservation) =>
    reservation.costs.core === ACTIONS_CORE_COST && reservation.costs.graphql === 0 &&
    reservation.status === "completed");
  assert.equal(completedActions.length, 1, "the shared Actions generation did not settle exactly once");
  assert.equal(state.maxDataConcurrency, 1,
    `governed Actions batches overlapped: ${state.maxDataConcurrency}`);
});

test("twelve held panes share one block probe instead of retrying per pane", async (t) => {
  const setupAt = Date.now();
  const box = fixture(t, {
    core: { limit: 5000, used: 5000, remaining: 0, resetMs: Date.now() + 3_600_000 },
  });
  const readyPath = join(box.root, "held-ready");
  const captures = capturePanes(12, box, "held-pane", {
    args: "--background on-demand",
    signal: "none",
    settle: 35,
    stdin:
      "i=0; while [ ! -f \"$GH_GLANCE_FIXTURE_READY\" ] && [ \"$i\" -lt 350 ]; do " +
      "sleep .1; i=$((i + 1)); done; printf q",
    env: { GH_GLANCE_FIXTURE_READY: readyPath },
  });
  const publicationResult = await observeUntil(
    box.readGovernor,
    (governor) => governor?.budgets?.core?.remaining === 0 &&
      Number.isFinite(governor.budgets.core.observedAt),
    setupAt + 20_000,
  );
  const publicationAt = publicationResult.matched
    ? publicationResult.value.budgets.core.observedAt
    : setupAt + 20_000;
  const releaseAt = Math.min(
    publicationAt + GOVERNOR_PHASE_WINDOW_MS + 3_000,
    setupAt + 30_000,
  );
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, releaseAt - Date.now())));
  writeFileSync(readyPath, "ready\n", { mode: 0o600 });
  await captures;
  const state = box.read();
  const governor = box.readGovernor();
  const probes = starts(state, "api").filter((event) => event.graphqlOperation === "graphql.observer");
  assert.equal(publicationResult.matched, true, "the shared held publication missed its readiness bound");
  assert.ok(probes.length >= 1 && probes.length <= 2, `shared held probes: ${probes.length}`);
  assert.equal(dataStarts(state).length, 0);
  assert.equal(governor.budgets.core.remaining, 0, "the published core lane was not held");
});

test("twelve panes preserve one runtime rate-limit block across the minute", async (t) => {
  const setupAt = Date.now();
  const readyPath = join(tmpdir(), `gh-glance-block-ready-${process.pid}-${setupAt}`);
  t.after(() => rmSync(readyPath, { force: true }));
  const coreLimit = 5000;
  // Twelve Actions requests demand all but one of these, so the fixture
  // exercises capacity while keeping the initial lane wider than process-start
  // jitter. Derived, because it was 26 when one Actions fetch cost two calls.
  const spendableCalls = 12 * ACTIONS_CORE_COST + 1;
  const coreRemaining = resourceReserve(coreLimit) + spendableCalls;
  const resetMs = setupAt + 120_000;
  const setupDecision = resourceDecision({
    budget: {
      limit: coreLimit,
      remaining: coreRemaining,
      used: coreLimit - coreRemaining,
      resetMs,
      observedAt: setupAt,
      blockUntil: null,
      blockReason: null,
      laneNextAt: setupAt,
      roundRobinCursor: null,
      lastExternalFactor: 1,
      epoch: `${coreLimit}:${resetMs}`,
    },
    resource: "core",
    nowMs: setupAt,
    cost: 2,
    chargedCost: 0,
  });
  assert.equal(coreRemaining - resourceReserve(coreLimit), spendableCalls);
  assert.equal(setupDecision.mode, "open");
  assert.ok(ACTIONS_CORE_COST / setupDecision.callsPerMs >= 9_000, "setup core lane is too narrow");
  const box = fixture(t, {
    core: {
      limit: coreLimit,
      used: coreLimit - coreRemaining,
      remaining: coreRemaining,
      resetMs,
    },
    delayMs: 40,
    failure: {
      selector: "actions",
      remaining: 1,
      message: "HTTP 403: API rate limit exceeded",
    },
  });
  const captures = capturePanes(12, box, "blocked-minute", {
    signal: "none",
    settle: 150,
    stdin:
      "i=0; while [ ! -f \"$GH_GLANCE_FIXTURE_READY\" ] && [ \"$i\" -lt 1600 ]; do " +
      "sleep .1; i=$((i + 1)); done; printf q",
    env: { GH_GLANCE_FIXTURE_READY: readyPath },
  });
  const startupOuterDeadline = setupAt + 40_000;
  const publicationResult = await observeUntil(
    box.readGovernor,
    (governor) => Number.isFinite(governor?.budgets?.core?.observedAt),
    startupOuterDeadline,
  );
  const publicationGovernor = publicationResult.matched ? publicationResult.value : null;
  const publicationAt = publicationGovernor?.budgets?.core?.observedAt;
  const registeredResult = publicationGovernor
    ? await observeUntil(
      box.readGovernor,
      (governor) => Object.values(governor?.reservations ?? {}).some((reservation) =>
        reservation?.costs?.core > 0 &&
        Number.isFinite(governor?.leases?.[reservation.leaseId]?.phaseSeed?.registeredAt)),
      startupOuterDeadline,
    )
    : null;
  const registeredGovernor = registeredResult?.matched ? registeredResult.value : null;
  const relevantReservation = Object.values(registeredGovernor?.reservations ?? {})
    .filter((reservation) => reservation?.costs?.core > 0)
    .sort((left, right) => left.notBefore - right.notBefore)[0];
  const registeredAt = registeredGovernor?.leases?.[relevantReservation?.leaseId]
    ?.phaseSeed?.registeredAt;
  const firstDecision = publicationGovernor && resourceDecision({
    budget: publicationGovernor.budgets.core,
    resource: "core",
    nowMs: publicationAt,
    cost: relevantReservation?.costs?.core ?? 2,
    chargedCost: 0,
  });
  const firstLaneInterval = firstDecision?.mode === "open"
    ? (relevantReservation?.costs?.core ?? ACTIONS_CORE_COST) / firstDecision.callsPerMs
    : null;
  const processStartMarginMs = 3_000;
  const firstStartHorizon = Number.isFinite(publicationAt) && Number.isFinite(registeredAt) &&
    Number.isFinite(firstLaneInterval)
    ? Math.max(publicationAt, registeredAt) + GOVERNOR_PHASE_WINDOW_MS + firstLaneInterval +
      processStartMarginMs
    : startupOuterDeadline;
  const blockResult = await observeUntil(
    box.readGovernor,
    (governor) => governor?.budgets?.core?.blockReason === "rate-limit" &&
      Number.isFinite(governor?.observers?.graphql?.nextAt),
    Math.min(firstStartHorizon, startupOuterDeadline),
  );
  const blockedGovernor = blockResult.matched ? blockResult.value : null;
  const blockObservedAt = blockResult.matched ? Date.now() : null;
  const initialProbeNextAt = blockedGovernor?.observers?.graphql?.nextAt;
  const boundedDeadline = Math.min(
    Number.isFinite(initialProbeNextAt) ? initialProbeNextAt + 45_000 : setupAt + 50_000,
    setupAt + 125_000,
  );
  const secondProbe = blockedGovernor
    ? await observeUntil(
      box.read,
      (state) => starts(state, "api").filter((event) => event.graphqlOperation === "graphql.observer").length >= 2,
      boundedDeadline,
    )
    : null;
  try {
    writeFileSync(readyPath, "ready\n", { mode: 0o600 });
    await captures;
  } finally {
    rmSync(readyPath, { force: true });
  }
  const state = box.read();
  const probes = starts(state, "api").filter((event) => event.graphqlOperation === "graphql.observer");
  const coreData = dataStarts(state).filter((event) => event.cost.core > 0);
  const failureEnd = state.events.find((event) => event.type === "end" && event.failed === true);
  const governor = box.readGovernor();
  t.diagnostic(`core starts ${coreData.length}; probes ${probes.length}; ` +
    `publication ${publicationAt}; registered ${registeredAt}; ` +
    `first horizon ${firstStartHorizon}; first lane ${firstLaneInterval}; ` +
    `failure end ${failureEnd?.at}; block observed ${blockObservedAt}; ` +
    `next probe ${initialProbeNextAt}; deadline ${boundedDeadline}; ` +
    `block ${governor.budgets.core.blockReason}`);
  assert.ok(publicationResult.matched, "the startup core publication was not observed");
  assert.ok(registeredResult?.matched, "no core reservation registered with a live lease");
  assert.equal(firstDecision?.mode, "open", "the published core lane was not spendable");
  assert.ok(Number.isFinite(firstLaneInterval), "the first core lane interval was unavailable");
  assert.equal(state.failure.remaining, 0, "the rate-limit response was not injected");
  assert.ok(coreData.length >= 1 && coreData.length <= 2,
    `unbounded initial core starts: ${JSON.stringify(coreData)}`);
  assert.ok(failureEnd, "the injected rate-limit failure never completed");
  assert.ok(Number.isFinite(blockObservedAt), "the shared rate-limit block was never observed");
  assert.ok(Number.isFinite(initialProbeNextAt), "the startup probe did not publish its next wake");
  assert.equal(secondProbe?.matched, true, `the shared minute probe missed ${boundedDeadline}`);
  assert.ok(failureEnd.at <= blockObservedAt, "the block preceded the injected failure completion");
  assert.ok(coreData.every((event) => event.at < blockObservedAt),
    `core data started after the shared block was classified: ${JSON.stringify(coreData)}`);
  assert.equal(governor.budgets.core.blockReason, "rate-limit");
  assert.ok(governor.budgets.core.blockUntil > Date.now(), "minute probe cleared the live block");
  assert.equal(probes.length, 2, `expected startup and minute probes, got ${probes.length}; ` +
    JSON.stringify({
      createdAt: state.createdAt,
      probeTimes: probes.map(({ at }) => at),
      observers: governor.observers,
      core: governor.budgets.core,
    }));
  assert.ok(probes[1].at - probes[0].at >= 59_500,
    `shared probe retried before one minute: ${JSON.stringify(probes)}`);
});
