import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";
import { agedGovernorV6, agedGovernorResiduals } from "./fixtures/aged-governor-v6.mjs";
import { testDebtGroup } from "./fixtures/debt-group.mjs";

import {
  BUDGET_SNAPSHOT_TTL_MS,
  BUDGET_PROBE_MS,
  BUDGET_RESET_GRACE_MS,
  OPERATION_COSTS,
  GOVERNOR_ACTIVE_PROBE_LEASE_MS,
  GOVERNOR_LEASE_TTL_MS,
  GOVERNOR_LOCK_ORPHAN_MS,
  GOVERNOR_PHASE_WINDOW_MS,
  GOVERNOR_STATE_VERSION,
  RATE_RESOURCES,
  GOVERNOR_MAX_LEASES,
  GOVERNOR_MAX_INTENTS,
  GOVERNOR_MAX_RESERVATIONS,
  GOVERNOR_MAX_DEBT_GROUPS,
  DEBT_JOURNAL_COMPACT_AT,
  UNKNOWN_DEBT_GROUP_ID,
  GOVERNOR_PROBE_DRAIN_MS,
  GOVERNOR_PROBE_LEASE_MS,
  claimProbe,
  cancelIntent,
  completeReservation,
  createGovernorScope,
  createOpenRequestRegistry,
  createSingleFlightWake,
  createRecurringWake,
  createWakeScheduler,
  createInitialPollWake,
  doctorProbePlan,
  emptyGovernorState,
  failProbeClaim,
  governorControlReady,
  governorTabControlReady,
  followerNeedsClaimRecheck,
  governorDataReady,
  governorAvailableForGrant,
  governorResourceDecision,
  governorResourceHeld,
  governorControlRetryAt,
  undispatchedRowRetryAt,
  governorHealth,
  governorWakeTimes,
  governorPhaseOffset,
  governorPath,
  governorScopeHash,
  heartbeatLease,
  inspectAdmittedHttpStart,
  inspectGovernor,
  issueGovernorDispatch,
  maintainControlLease,
  admitGovernorOperation,
  queueTerminalization,
  terminalizationRecoveryCode,
  recoveryCause,
  presentRecovery,
  acknowledgeSealedGeneration,
  openInBrowser,
  operationCost,
  pendingFailureIsTerminal,
  pollSchedule,
  publishProbe,
  hydrateRateLimitBlockPublication,
  mergeRateLimitBlockPublications,
  rateLimitBlockDecision,
  rateLimitBlockProbeRecovered,
  readIntentDecision,
  recordResourceBlock,
  refreshSharedBudget,
  refreshResourceBudget,
  readSharedBudgetSources,
  registerIntent,
  registerLease,
  claimGovernorLock,
  releaseGovernorLock,
  releaseLease,
  renewProbeClaim,
  requestManualProbe,
  retryPollAfterAdmissionFailure,
  retryFailedPollBatch,
  sharedAcquisitionPollDeadline,
  retryRateLimitBlockPublication,
  runtimeIntentGate,
  runAdmittedOperation,
  fetchGraphqlList,
  ghApi,
  parseActionsSetup,
  runGh,
  GOVERNOR_ADMISSION_WAIT_MS,
  resolveFailureContext,
  resolveEffectiveHost,
  startReservation,
  settleReservationWithBudgetObservations,
  tabEpochChanged,
  withGovernorLock,
  writeGovernorState,
  readGovernorState,
  normalizeGovernorState,
  serializeGovernorState,
  IDENTITY_UNCERTAIN_MAX_MS,
} from "../index.mjs";

const execFileAsync = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const WORKER = join(HERE, "fixtures", "governor-worker.mjs");
const NOW = 1_800_000_000_000;

function closedGh(stdout) {
  const child = new EventEmitter();
  child.pid = process.pid;
  const pending = Promise.resolve({ stdout });
  pending.child = child;
  queueMicrotask(() => child.emit("close", 0));
  return pending;
}

function sandbox(t, { host = "github.com", authIdentity = "auth-a", now = NOW } = {}) {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-governor-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let clock = now;
  const scopeResult = createGovernorScope({
    effectiveHost: host,
    authIdentity,
    env: { XDG_CONFIG_HOME: root },
    now: () => clock,
  });
  assert.equal(scopeResult.ok, true);
  return {
    root,
    scope: scopeResult.value,
    now: () => clock,
    setNow: (value) => { clock = value; },
  };
}

function lease(id, now = NOW, overrides = {}) {
  return {
    id,
    expiresAt: now + GOVERNOR_LEASE_TTL_MS,
    floorMs: 5000,
    activeTab: "actions",
    phaseSeed: { seed: id, registeredAt: now },
    demand: { core: 1, graphql: 0 },
    ...overrides,
  };
}

function budgets(now = NOW, { remaining = 5000, resetMs = now + 3_600_000 } = {}) {
  return {
    core: { limit: 5000, remaining, used: 5000 - remaining, resetMs },
    graphql: { limit: 5000, remaining, used: 5000 - remaining, resetMs },
  };
}

// Observers are claimed per resource now, so establishing "the shared budget"
// means establishing each one. The helper keeps that detail out of the tests
// that only care that a budget exists.
function publishInitial(scope, leaseId, now = NOW, values = budgets(now)) {
  let published;
  for (const resource of ["core", "graphql"]) {
    const claim = claimProbe(scope, leaseId, now, resource);
    assert.equal(claim.ok, true, resource);
    assert.equal(claim.value.status, "claimed", resource);
    const result = publishProbe(scope, leaseId, claim.value.nonce, values, now, resource);
    assert.equal(result.ok, true, resource);
    published = result.value;
  }
  return published;
}

function asV1GovernorState(state) {
  const legacy = structuredClone(state);
  legacy.version = 1;
  delete legacy.controlReceipts;
  delete legacy.revision;
  delete legacy.debt;
  delete legacy.debtGroups;
  delete legacy.ownerGenerations;
  delete legacy.importMarkers;
  delete legacy.observers;
  // v1 held one claim for both resources and a separately-shaped outcome. The
  // fixture has to be a genuine v1 document, not the current shape with its
  // version field rewritten, or it exercises nothing the migration does.
  delete legacy.probeClaims;
  // Persisted scheduling fairness arrived in v5 and is absent from a v1
  // document for the same reason the per-resource claims are.
  delete legacy.fairness;
  legacy.probeClaim = null;
  legacy.probeOutcome = { status: "idle", at: 0, nextAt: 0 };
  for (const budget of Object.values(legacy.budgets)) {
    delete budget.source;
    delete budget.factorBaseline;
    delete budget.knownLocalUsed;
  }
  for (const reservation of Object.values(legacy.reservations)) delete reservation.accountedCosts;
  return legacy;
}

function makeProbeDue(scope, leaseId, now) {
  const state = inspectGovernor(scope, now).value;
  const resource = state.budgets.core ?? state.budgets.graphql;
  assert.ok(resource, "a manual probe needs a published budget epoch");
  assert.equal(requestManualProbe(scope, leaseId, resource.epoch, now, now).ok, true);
}

function claimNow(scope, leaseId, now, resource = "core") {
  makeProbeDue(scope, leaseId, now);
  const claim = claimProbe(scope, leaseId, now, resource);
  assert.equal(claim.value.status, "claimed");
  return claim;
}

function intent(id, leaseId, now = NOW, overrides = {}) {
  return {
    id,
    leaseId,
    tab: "actions",
    priority: "active",
    costs: { core: 1, graphql: 0 },
    requestedAt: now,
    expiresAt: now + GOVERNOR_LEASE_TTL_MS,
    ...overrides,
  };
}

function retainedDebtPacing(t, authIdentity) {
  const { scope } = sandbox(t, { authIdentity });
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId, NOW, budgets(NOW, { remaining: 2056 }));
  const initial = inspectGovernor(scope, NOW).value;
  initial.debtGroups[randomUUID()] = testDebtGroup({ units: 1040, at: NOW - 1, quiescent: false });
  initial.debt.core.unresolvedUnits = 1040;
  initial.debt.core.unresolvedCount = 1;
  initial.budgets.core.lastExternalFactor = 177;
  assert.equal(writeGovernorState(scope.path, initial).ok, true);
  return { scope, leaseId };
}

async function worker(command) {
  const { stdout } = await execFileAsync(process.execPath, [WORKER, JSON.stringify(command)], {
    maxBuffer: 4 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim().split("\n").at(-1));
}

function spawnReady(command, t) {
  const child = spawn(process.execPath, [WORKER, JSON.stringify(command)], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
  const ready = new Promise((resolve, reject) => {
    let buffered = "";
    child.stdout.on("data", (chunk) => {
      buffered += chunk;
      const newline = buffered.indexOf("\n");
      if (newline < 0) return;
      const line = buffered.slice(0, newline);
      try { resolve(JSON.parse(line)); } catch (error) { reject(error); }
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (!buffered.includes("\n")) reject(new Error(`worker exited before ready: ${code}`));
    });
  });
  return { child, ready };
}

test("scope paths are stable, isolated, and never contain raw identities", (t) => {
  const { root } = sandbox(t);
  const first = governorScopeHash("github.com", "auth-a");
  assert.equal(first, governorScopeHash("github.com", "auth-a"));
  assert.notEqual(first, governorScopeHash("tenant.ghe.com", "auth-a"));
  assert.notEqual(first, governorScopeHash("github.com", "auth-b"));
  const path = governorPath(first, { env: { XDG_CONFIG_HOME: root } });
  assert.match(path, /rate-governor-v1-[0-9a-f]{64}\.json$/);
  assert.ok(!path.includes("github.com"));
  assert.ok(!path.includes("auth-a"));
  assert.equal(createGovernorScope({ effectiveHost: null, authIdentity: "auth-a" }).reason, "unknown-host");
  assert.equal(resolveEffectiveHost({ remoteUrls: ["git@a.example.com:o/r", "git@b.example.com:o/r"] }), null);
});

test("lease, probe, intent, reservation, completion, and reconciliation form one protocol", (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  assert.equal(registerLease(scope, lease(leaseId)).ok, true);

  const firstClaim = claimProbe(scope, leaseId, NOW, "core");
  assert.equal(firstClaim.value.status, "claimed");
  assert.equal(claimProbe(scope, leaseId, NOW, "core").value.status, "waiting");
  // A core claim leaves GraphQL free to be claimed independently -- that is the
  // whole point of splitting them. Held once, so this is the claim published
  // below rather than a second one that would find the first still live.
  const graphqlClaim = claimProbe(scope, leaseId, NOW, "graphql");
  assert.equal(graphqlClaim.value.status, "claimed");
  assert.equal(publishProbe(scope, leaseId, randomUUID(), budgets(), NOW, "core").reason, "stale");
  assert.equal(publishProbe(scope, leaseId, firstClaim.value.nonce, budgets(), NOW, "core").ok, true);
  // Both resources need a published budget before ordinary work is schedulable.
  assert.equal(publishProbe(scope, leaseId, graphqlClaim.value.nonce, budgets(), NOW, "graphql").ok, true);

  const intentId = randomUUID();
  const registered = registerIntent(scope, intent(intentId, leaseId));
  assert.equal(registered.ok, true);
  assert.equal(registered.value.status, "scheduled");
  const reservationId = registered.value.reservationId;
  assert.deepEqual(registered.value.costs, { core: 1, graphql: 0 });
  assert.equal(readIntentDecision(scope, intentId, NOW).value.reservationId, reservationId);
  assert.equal(startReservation(scope, reservationId, registered.value.notBefore - 1).value.status, "waiting");
  assert.equal(startReservation(scope, reservationId, registered.value.notBefore).value.status, "started");
  const completed = completeReservation(scope, reservationId, {
    outcome: "measured-success",
    actualCost: { core: 1, graphql: 0 },
  }, registered.value.notBefore + 1);
  assert.deepEqual(completed.value.actualCosts, { core: 1, graphql: 0 });

  const reconcileAt = registered.value.notBefore + 2;
  const reconcile = claimNow(scope, leaseId, reconcileAt);
  assert.equal(publishProbe(scope, leaseId, reconcile.value.nonce, budgets(reconcileAt), reconcileAt, "core").ok, true);
  assert.equal(inspectGovernor(scope, reconcileAt).value.reservations[reservationId], undefined);

  const auxiliaryId = randomUUID();
  const auxiliary = registerIntent(scope, intent(auxiliaryId, leaseId, reconcileAt, {
    tab: "failure-context:repository",
    priority: "diagnostic",
    costs: { core: 0, graphql: 1 },
  }));
  assert.equal(auxiliary.value.status, "scheduled");
  assert.equal(registerIntent(scope, intent(randomUUID(), leaseId, reconcileAt, {
    tab: "open:actions",
    costs: { core: 1, graphql: 0 },
  })).reason, "corrupt");
});

test("pending intents coalesce while persisted priorities compete", (t) => {
  const box = sandbox(t, { authIdentity: "coalescing" });
  const backgroundLeaseId = randomUUID();
  const activeLeaseId = randomUUID();
  registerLease(box.scope, lease(backgroundLeaseId));
  registerLease(box.scope, lease(activeLeaseId));
  publishInitial(box.scope, backgroundLeaseId);
  assert.equal(recordResourceBlock(box.scope, "core", NOW + 1, "rate-limit").ok, true);

  const backgroundId = randomUUID();
  const background = registerIntent(box.scope, intent(backgroundId, backgroundLeaseId, NOW, {
    priority: "background",
  }));
  assert.equal(background.value.status, "paused");
  const duplicate = registerIntent(box.scope, intent(randomUUID(), backgroundLeaseId, NOW, {
    priority: "background",
  }));
  assert.deepEqual(duplicate.value, {
    status: "pending",
    intentId: backgroundId,
    coalesced: true,
  });

  const activeId = randomUUID();
  const active = registerIntent(box.scope, intent(activeId, activeLeaseId));
  assert.equal(active.value.status, "paused");
  const pending = inspectGovernor(box.scope, NOW).value.intents;
  assert.equal(Object.keys(pending).length, 2);
  assert.equal(pending[backgroundId].priority, "background");
  assert.equal(pending[activeId].priority, "active");

  box.setNow(NOW + 1);
  const claim = claimNow(box.scope, backgroundLeaseId, NOW + 1);
  assert.equal(publishProbe(box.scope, backgroundLeaseId, claim.value.nonce, budgets(NOW + 1, {
    resetMs: NOW + 3_600_000,
  }), NOW + 1, "core").ok, true);
  const scheduled = inspectGovernor(box.scope, NOW + 1).value.reservations;
  const activeReservation = Object.values(scheduled).find((reservation) => reservation.intentId === activeId);
  const backgroundReservation = Object.values(scheduled).find((reservation) => reservation.intentId === backgroundId);
  assert.ok(Number.isFinite(activeReservation.notBefore));
  assert.equal(backgroundReservation, undefined);
  const waitingBackground = readIntentDecision(box.scope, backgroundId, NOW + 1);
  assert.equal(waitingBackground.value.status, "waiting");
  assert.ok(waitingBackground.value.notBefore > activeReservation.notBefore);
});

function openGovernorLanes(t, owner, ...others) {
  const box = sandbox(t);
  for (const id of [owner, ...others]) assert.equal(registerLease(box.scope, lease(id)).ok, true);
  publishInitial(box.scope, owner);
  box.setNow(NOW + GOVERNOR_PHASE_WINDOW_MS + 1);
  return box;
}

test("a due background tab waits for the earlier lane owner to dispatch", (t) => {
  const owner = randomUUID();
  const follower = randomUUID();
  const box = openGovernorLanes(t, owner, follower);
  const { scope } = box;
  const active = registerIntent(scope, intent(randomUUID(), owner, box.now())).value;
  assert.equal(active.notBefore, box.now());

  // A different pane wakes at the next open slot while Actions still owns the first.
  box.setNow(Math.ceil(inspectGovernor(scope, box.now()).value.budgets.core.laneNextAt));
  const pendingId = randomUUID();
  const security = registerIntent(scope, intent(pendingId, follower, box.now(), {
    tab: "security", priority: "background", costs: operationCost("tab:security"),
  })).value;
  assert.equal(security.status, "waiting", "the active reservation is still scheduled");
  assert.equal(security.reason, "priority");
  assert.ok(security.retryAt > box.now());
  const issues = registerIntent(scope, intent(randomUUID(), follower, box.now(), {
    tab: "issues", priority: "background", costs: operationCost("tab:issues"),
  })).value;
  assert.equal(issues.notBefore, box.now(), "GraphQL has its own lane");
  assert.equal(issues.status, "scheduled");

  const started = startReservation(scope, active.reservationId, box.now()).value;
  assert.equal(started.status, "started");
  const before = readIntentDecision(scope, pendingId, box.now()).value;
  assert.equal(before.status, "waiting", "the started receipt has no dispatch yet");
  assert.equal(issueGovernorDispatch(scope, started.receiptCapability, "tab:actions-runs", box.now()).ok, true);
  const after = readIntentDecision(scope, pendingId, box.now()).value;
  assert.equal(after.status, "scheduled", "no need to wait for the response");
  assert.equal(after.intentId, pendingId);
  assert.equal(after.notBefore, box.now());
});

test("a setup start refused by a probe leaves no slot blocking a background tab", async (t) => {
  const leaseId = randomUUID();
  const box = openGovernorLanes(t, leaseId);
  const { scope } = box;
  const claim = claimNow(scope, leaseId, box.now());
  let calls = 0;
  const setup = await runAdmittedOperation({
    scope, leaseId, operation: "setup:actions-workflows", priority: "manual", now: box.now,
    waitMs: GOVERNOR_ADMISSION_WAIT_MS,
    run: async () => { calls += 1; },
  });
  assert.equal(setup.skipped, true);
  assert.equal(setup.decision.value.reason, "probe");
  assert.equal(calls, 0);

  box.setNow(box.now() + 1_000);
  assert.equal(publishProbe(scope, leaseId, claim.value.nonce, budgets(), box.now(), "core").ok, true);
  const security = registerIntent(scope, intent(randomUUID(), leaseId, box.now(), {
    tab: "security", priority: "background", costs: operationCost("tab:security"),
  })).value;
  assert.equal(security.status, "scheduled", "setup abandoned its slot during the probe");
  assert.equal(startReservation(scope, security.reservationId, box.now()).value.status, "started");
  assert.deepEqual(Object.keys(inspectGovernor(scope, box.now()).value.reservations), [security.reservationId]);
});

test("heartbeats cannot keep an abandoned slot ahead of background work forever", (t) => {
  const leaseId = randomUUID();
  const box = openGovernorLanes(t, leaseId);
  const { scope } = box;
  const lost = registerIntent(scope, intent(randomUUID(), leaseId, box.now())).value;
  const id = randomUUID();
  box.setNow(Math.ceil(inspectGovernor(scope, box.now()).value.budgets.core.laneNextAt));
  const pending = registerIntent(scope, intent(id, leaseId, box.now(), {
    tab: "security", priority: "background", costs: operationCost("tab:security"),
  })).value;
  assert.equal(pending.reason, "priority");

  box.setNow(lost.notBefore + GOVERNOR_PHASE_WINDOW_MS);
  assert.equal(heartbeatLease(scope, leaseId, { core: 1, graphql: 0 }, box.now()).ok, true);
  const resumed = readIntentDecision(scope, id, box.now()).value;
  assert.equal(resumed.status, "scheduled", "the old slot stopped holding priority");
  assert.equal(resumed.notBefore, box.now());
  const state = inspectGovernor(scope, box.now()).value;
  assert.equal(state.reservations[lost.reservationId].status, "scheduled", "the old charge remains");
});

test("only measured success can reduce the worst-case reservation", (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  // Exactly enough headroom for the six-call Security fetch and nothing more,
  // so a retained worst-case charge is what pauses the Actions intent below.
  publishInitial(scope, leaseId, NOW, budgets(NOW, { remaining: 1006 }));
  const intentId = randomUUID();
  const scheduled = registerIntent(scope, intent(intentId, leaseId, NOW, {
    tab: "security",
    costs: { core: 6, graphql: 0 },
  })).value;
  startReservation(scope, scheduled.reservationId, scheduled.notBefore);
  const rejected = completeReservation(scope, scheduled.reservationId, {
    outcome: "rejected",
    actualCost: { core: 0, graphql: 0 },
  }, scheduled.notBefore + 1);
  assert.deepEqual(rejected.value.actualCosts, { core: 6, graphql: 0 });
  assert.equal(registerIntent(scope, intent(randomUUID(), leaseId, scheduled.notBefore + 1)).value.status, "paused");

  const measuredBox = sandbox(t, { authIdentity: "auth-measured" });
  const measuredLeaseId = randomUUID();
  registerLease(measuredBox.scope, lease(measuredLeaseId));
  publishInitial(measuredBox.scope, measuredLeaseId, NOW, budgets(NOW, { remaining: 1006 }));
  const measuredGrant = registerIntent(measuredBox.scope, intent(randomUUID(), measuredLeaseId, NOW, {
    tab: "security",
    costs: { core: 6, graphql: 0 },
  })).value;
  startReservation(measuredBox.scope, measuredGrant.reservationId, measuredGrant.notBefore);
  completeReservation(measuredBox.scope, measuredGrant.reservationId, {
    outcome: "measured-success",
    actualCost: { core: 1, graphql: 0 },
  }, measuredGrant.notBefore + 1);
  assert.equal(registerIntent(measuredBox.scope, intent(randomUUID(), measuredLeaseId, measuredGrant.notBefore + 1)).value.status, "scheduled");
});

test("unused measured cost pulls a waiting active reservation into the freed lane", (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId);

  const securityId = randomUUID();
  const security = registerIntent(scope, intent(securityId, leaseId, NOW, {
    tab: "security", costs: operationCost("tab:security"), priority: "active",
  }));
  assert.equal(security.value.status, "scheduled");
  const securityStart = security.value.notBefore;
  assert.equal(startReservation(scope, security.value.reservationId, securityStart).value.status, "started");

  const actionsId = randomUUID();
  const actions = registerIntent(scope, intent(actionsId, leaseId, securityStart + 1, {
    tab: "actions", costs: operationCost("tab:actions"), priority: "active",
  }));
  assert.equal(actions.value.status, "scheduled");
  const oldDue = actions.value.notBefore;
  assert.ok(oldDue > securityStart + 1_000);

  const settled = completeReservation(scope, security.value.reservationId, {
    outcome: "measured-success", actualCost: { core: 3, graphql: 0 },
  }, securityStart + 100);
  assert.equal(settled.ok, true);
  const revised = readIntentDecision(scope, actionsId, securityStart + 100);
  assert.equal(revised.value.reservationId, actions.value.reservationId);
  assert.ok(revised.value.notBefore < oldDue - 1_000,
    `unused cost did not advance ${oldDue} past ${revised.value.notBefore}`);
  assert.equal(startReservation(scope, actions.value.reservationId,
    revised.value.notBefore).value.status, "started");
});

test("uncertain settlement keeps a later reservation's paced deadline", (t) => {
  const { scope } = sandbox(t, { authIdentity: "uncertain-lane-credit" });
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId);
  const security = registerIntent(scope, intent(randomUUID(), leaseId, NOW, {
    tab: "security", costs: operationCost("tab:security"), priority: "active",
  }));
  const at = security.value.notBefore;
  assert.equal(startReservation(scope, security.value.reservationId, at).value.status, "started");
  const actionsId = randomUUID();
  const actions = registerIntent(scope, intent(actionsId, leaseId, at + 1, {
    tab: "actions", costs: operationCost("tab:actions"), priority: "active",
  }));
  assert.equal(actions.value.status, "scheduled");
  assert.equal(completeReservation(scope, security.value.reservationId,
    { outcome: "abort" }, at + 100).ok, true);
  assert.equal(readIntentDecision(scope, actionsId, at + 100).value.notBefore,
    actions.value.notBefore);
});

test("zero-cost completion returns unused pacing while retaining unresolved debt", (t) => {
  const { scope, leaseId } = retainedDebtPacing(t, "debt-pacing-credit");

  const at = NOW + GOVERNOR_PHASE_WINDOW_MS + 1;
  const grant = registerIntent(scope, intent(randomUUID(), leaseId, at)).value;
  assert.equal(grant.notBefore, at);
  assert.equal(startReservation(scope, grant.reservationId, at).value.status, "started");
  const before = inspectGovernor(scope, at).value;
  assert.ok(before.budgets.core.laneNextAt > at + 60_000,
    "fixture must reserve more than a minute of pacing");
  assert.equal(completeReservation(scope, grant.reservationId, {
    outcome: "measured-success", actualCost: { core: 0, graphql: 0 },
  }, at).ok, true);
  const after = inspectGovernor(scope, at).value;
  assert.deepEqual(after.debt, before.debt, "pacing credit cannot retire debt");
  assert.equal(after.budgets.core.remaining, 2056, "pacing credit cannot invent quota");
  assert.equal(after.budgets.core.lastExternalFactor, 177, "pacing credit cannot weaken external pressure");
  assert.equal(after.budgets.core.laneNextAt, at + 250,
    "a zero-cost observation must return its entire unused slot to the transport floor");
  const next = registerIntent(scope, intent(randomUUID(), leaseId, at)).value;
  assert.equal(next.notBefore, at + 250);
  assert.equal(startReservation(scope, next.reservationId, next.notBefore).value.status, "started");
});

test("cancellation returns debt-adjusted pacing without bypassing the reserve", (t) => {
  const { scope, leaseId } = retainedDebtPacing(t, "debt-pacing-cancel");
  const id = randomUUID();
  const at = NOW + GOVERNOR_PHASE_WINDOW_MS + 1;
  const grant = registerIntent(scope, intent(id, leaseId, at)).value;
  assert.equal(grant.notBefore, at);
  const debt = inspectGovernor(scope, at).value.debt;
  assert.equal(cancelIntent(scope, id, at).ok, true);
  const next = registerIntent(scope, intent(randomUUID(), leaseId, at)).value;
  assert.equal(next.notBefore, at + 250,
    "unissued work must return its entire unused pacing slot");

  const state = inspectGovernor(scope, at).value;
  assert.deepEqual(state.debt, debt);
  state.budgets.core.remaining = 1462;
  state.budgets.core.used = 3538;
  assert.equal(writeGovernorState(scope.path, state).ok, true);
  const start = startReservation(scope, next.reservationId, next.notBefore);
  assert.equal(start.ok, false);
  assert.equal(start.reason, "stale");
});

test("zero-cost pacing credit advances queued panes without dropping debt or their grant", (t) => {
  const { scope, leaseId } = retainedDebtPacing(t, "debt-pacing-queue");
  const otherLeaseId = randomUUID();
  registerLease(scope, lease(otherLeaseId));
  const at = NOW + GOVERNOR_PHASE_WINDOW_MS + 1;
  const first = registerIntent(scope, intent(randomUUID(), leaseId, at)).value;
  assert.equal(startReservation(scope, first.reservationId, at).value.status, "started");
  const nextId = randomUUID();
  const next = registerIntent(scope, intent(nextId, otherLeaseId, at)).value;
  assert.ok(next.notBefore > at + 60_000);
  const debt = inspectGovernor(scope, at).value.debt;
  assert.equal(completeReservation(scope, first.reservationId, {
    outcome: "measured-success", actualCost: { core: 0, graphql: 0 },
  }, at).ok, true);
  const revised = readIntentDecision(scope, nextId, at).value;
  assert.equal(revised.reservationId, next.reservationId);
  assert.equal(revised.notBefore, at + 250,
    "a queued pane must receive the pacing returned by a zero-cost observation");
  assert.equal(startReservation(scope, revised.reservationId, revised.notBefore).value.status, "started");
  assert.equal(completeReservation(scope, revised.reservationId, {
    outcome: "measured-success", actualCost: { core: 0, graphql: 0 },
  }, revised.notBefore).ok, true);
  const state = inspectGovernor(scope, revised.notBefore).value;
  assert.deepEqual(state.debt, debt);
  assert.equal(state.budgets.core.lastExternalFactor, 177);
  // The second grant was priced while the first still reserved one unit.
  // Its later credit is an estimate at the now-larger available capacity.
  assert.ok(state.budgets.core.laneNextAt >= revised.notBefore + 250);
  assert.ok(state.budgets.core.laneNextAt < revised.notBefore + 60_000,
    "settling both zero-cost requests must not retain minutes of unused pacing");
});

test("heartbeats extend leases while release and expiry prune only unstarted work", (t) => {
  const box = sandbox(t);
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  assert.equal(heartbeatLease(box.scope, leaseId, { core: 0, graphql: 2 }, NOW + 20_000).value.expiresAt, NOW + 20_000 + GOVERNOR_LEASE_TTL_MS);
  box.setNow(NOW + 20_000);
  publishInitial(box.scope, leaseId, NOW + 20_000, budgets(NOW + 20_000));
  const pendingId = randomUUID();
  const grant = registerIntent(box.scope, intent(pendingId, leaseId, NOW + 20_000)).value;
  assert.equal(releaseLease(box.scope, leaseId).ok, true);
  assert.equal(inspectGovernor(box.scope, NOW + 20_001).value.reservations[grant.reservationId], undefined);

  const deadId = randomUUID();
  registerLease(box.scope, lease(deadId, NOW + 20_001));
  const deadClaim = claimNow(box.scope, deadId, NOW + 20_001);
  publishProbe(box.scope, deadId, deadClaim.value.nonce, budgets(NOW + 20_001), NOW + 20_001, "core");
  const started = registerIntent(box.scope, intent(randomUUID(), deadId, NOW + 20_001)).value;
  startReservation(box.scope, started.reservationId, started.notBefore);
  box.setNow(NOW + 20_001 + GOVERNOR_LEASE_TTL_MS + 1);
  const state = inspectGovernor(box.scope, box.now()).value;
  assert.equal(state.leases[deadId], undefined);
  assert.equal(state.reservations[started.reservationId].status, "started");
});

test("heartbeat publishes active tab and cancellation stops only unstarted work", (t) => {
  const box = sandbox(t);
  const leaseId = randomUUID();
  assert.equal(registerLease(box.scope, lease(leaseId)).ok, true);
  assert.equal(
    heartbeatLease(box.scope, leaseId, { core: 0, graphql: 2 }, NOW + 1, "issues").value.activeTab,
    "issues",
  );
  assert.equal(inspectGovernor(box.scope, NOW + 1).value.leases[leaseId].activeTab, "issues");

  const pendingId = randomUUID();
  assert.equal(registerIntent(box.scope, intent(pendingId, leaseId, NOW + 1)).value.status, "probe");
  assert.equal(cancelIntent(box.scope, pendingId, NOW + 1).value.status, "cancelled");

  publishInitial(box.scope, leaseId, NOW + 1);
  const scheduledId = randomUUID();
  const scheduled = registerIntent(box.scope, intent(scheduledId, leaseId, NOW + 1)).value;
  assert.equal(scheduled.status, "scheduled");
  assert.equal(cancelIntent(box.scope, scheduledId, NOW + 1).value.status, "cancelled");
  assert.equal(inspectGovernor(box.scope, NOW + 1).value.reservations[scheduled.reservationId], undefined);

  const startedId = randomUUID();
  const next = registerIntent(box.scope, intent(startedId, leaseId, NOW + 1)).value;
  assert.equal(startReservation(box.scope, next.reservationId, next.notBefore).value.status, "started");
  assert.equal(cancelIntent(box.scope, startedId, next.notBefore).reason, "stale");
});

test("manual, diagnostic, tab-switch, active, and background requests share one admission seam", (t) => {
  for (const priority of ["manual", "diagnostic", "tab-switch", "active", "background"]) {
    const box = sandbox(t, { authIdentity: `kind-${priority}` });
    const leaseId = randomUUID();
    registerLease(box.scope, lease(leaseId));
    publishInitial(box.scope, leaseId);
    const operation = priority === "diagnostic" ? "doctor:repository" : "failure-context:repository";
    assert.deepEqual(OPERATION_COSTS[operation], { core: 0, graphql: 1 });
    const result = admitGovernorOperation(box.scope, leaseId, operation, priority, NOW);
    assert.ok(["scheduled", "started"].includes(result.value.status), priority);
  }
});

test("an immediate admitted operation revalidates with the post-registration clock", (t) => {
  const box = sandbox(t, { authIdentity: "fresh-operation-start" });
  const epoch = `5000:${NOW + 3_600_000}`;
  let leaseId = randomUUID();
  while (governorPhaseOffset(leaseId, epoch) !== 0) leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);

  let clock = NOW;
  box.scope.now = () => {
    clock += 1;
    return clock;
  };
  const admitted = admitGovernorOperation(
    box.scope,
    leaseId,
    "tab:actions",
    "manual",
    NOW,
  );
  assert.equal(admitted.ok, true);
  assert.equal(admitted.value.status, "started");
});

test("an unsafe admitted operation performs zero calls and independent wakes remain bounded", async (t) => {
  const now = Date.now();
  const box = sandbox(t, { now, authIdentity: "seam-denial" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, now));
  publishInitial(box.scope, leaseId, now, budgets(now, { remaining: 1000 }));
  let calls = 0;
  const denied = await runAdmittedOperation({
    scope: box.scope,
    leaseId,
    operation: "open:actions",
    run: async () => { calls += 1; },
  });
  assert.equal(denied.skipped, true);
  assert.equal(calls, 0);

  const state = inspectGovernor(box.scope, now).value;
  const wakes = governorWakeTimes(state, now, 5000);
  assert.ok(wakes.controlAt > now);
  assert.ok(wakes.dataAt > now);
});

test("PAGE-01 a scrolled-for page keeps its scheduled slot behind a shared key read", async (t) => {
  const box = sandbox(t);
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId, NOW, budgets(NOW, { remaining: 2000 }));
  box.setNow(NOW + GOVERNOR_PHASE_WINDOW_MS + 1);
  const cursors = [];
  const { signal } = new AbortController();
  const result = await fetchGraphqlList("issues", row => row, {
    signal,
    pages: 2,
    governor: {
      scope: box.scope, leaseId, pagePriority: "manual", now: box.now,
      wait: async (ms, waitSignal) => {
        assert.equal(waitSignal, signal);
        box.setNow(box.now() + Math.ceil(ms));
        return true;
      },
    },
    fetchPage: async (_kind, { after = null, operation }) => {
      cursors.push(after);
      if (after === null) {
        const keys = admitGovernorOperation(box.scope, leaseId, "keys:lists", "background", box.now());
        assert.equal(keys.value.status, "started");
        const slot = inspectGovernor(box.scope, box.now()).value.budgets.graphql.laneNextAt;
        assert.ok(slot - box.now() > GOVERNOR_ADMISSION_WAIT_MS);
      } else {
        await runGh(["api", "synthetic-page"], { operation, execute: () => closedGh("rows") });
      }
      return { ok: true, observedCost: 2, observations: [], data: { repository: { issues: {
        nodes: [{ number: after === null ? 1 : 2 }], totalCount: 2,
        pageInfo: { hasNextPage: after === null, endCursor: after === null ? "next" : null },
      } } } };
    },
  });
  assert.deepEqual(cursors, [null, "next"]);
  assert.deepEqual(result.parse().map(row => row.number), [1, 2]);
});

test("a separately admitted operation waits out a lane gap instead of being refused", async (t) => {
  const now = Date.now();
  const box = sandbox(t, { now, authIdentity: "admission-wait" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, now));
  publishInitial(box.scope, leaseId, now);

  // The shape every second request inside one tab fetch meets: the tab's own
  // grant has just paced the lane, so the next operation is a moment early.
  // Without a wait it is refused, and a feature built on a second admitted
  // request -- a later list page, the workflow catalog -- never runs at all.
  // A pane's first grant carries its stable epoch phase, which is minutes wide
  // by design. Waiting past the ordinary bound here is what puts the lane at a
  // known point; the gap this test is about is the one *after* it.
  const first = await runAdmittedOperation({
    scope: box.scope,
    leaseId,
    operation: "tab:actions-runs",
    waitMs: GOVERNOR_PHASE_WINDOW_MS + 3_600_000,
    now: box.now,
    wait: async (ms) => box.setNow(box.now() + ms + 1),
    run: async () => runGh(["api", "synthetic-runs"], {
      operation: "tab:actions-runs",
      execute: () => closedGh("runs"),
    }),
  });
  assert.equal(first.ok, true, JSON.stringify(first.decision ?? first.error?.message));
  assert.equal(inspectGovernor(box.scope, box.now()).value.reservations[first.reservationId].receipt.dispatches.length, 1);

  let refusedCalls = 0;
  const refused = await runAdmittedOperation({
    scope: box.scope,
    leaseId,
    operation: "catalog:actions-workflows",
    priority: "background",
    now: box.now,
    run: async () => { refusedCalls += 1; },
  });
  assert.equal(refused.skipped, true, "the lane gap was expected to defer this grant");
  assert.equal(refusedCalls, 0);
  // A slot this call declined to take is released rather than left scheduled
  // against the budget.
  assert.equal(
    Object.values(inspectGovernor(box.scope, box.now()).value.reservations)
      .filter((reservation) => reservation.status === "scheduled").length,
    0,
    "a declined grant left its reservation holding budget",
  );

  const waited = [];
  const admitted = await runAdmittedOperation({
    scope: box.scope,
    leaseId,
    operation: "catalog:actions-workflows",
    priority: "background",
    waitMs: GOVERNOR_ADMISSION_WAIT_MS,
    now: box.now,
    // Stands in for the real sleep: move the shared clock forward by exactly
    // the delay the governor named, rather than spending it.
    wait: async (ms) => { waited.push(ms); box.setNow(box.now() + ms); },
    run: async () => "catalog",
  });
  assert.equal(admitted.ok, true, JSON.stringify(admitted.decision ?? admitted.error?.message));
  assert.equal(admitted.value, "catalog");
  assert.ok(waited.every((ms) => ms > 0 && ms <= GOVERNOR_ADMISSION_WAIT_MS), `waited ${waited}`);
});

test("a wait that wakes before the scheduled slot sleeps the remainder instead of being refused", async (t) => {
  const now = Date.now();
  const box = sandbox(t, { now, authIdentity: "admission-early-wake" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, now));
  publishInitial(box.scope, leaseId, now);
  const first = await runAdmittedOperation({
    scope: box.scope,
    leaseId,
    operation: "tab:actions-runs",
    waitMs: GOVERNOR_PHASE_WINDOW_MS + 3_600_000,
    now: box.now,
    wait: async (ms) => box.setNow(box.now() + ms + 1),
    run: async () => "runs",
  });
  assert.equal(first.ok, true, JSON.stringify(first.decision ?? first.error?.message));

  // A paced slot carries a fractional millisecond, and a whole-millisecond
  // timer can end just before it. The first sleep here ends half a
  // millisecond short -- the hosted PAGE-01 failure, where the later page was
  // refused and the walk ended silently.
  const waited = [];
  let calls = 0;
  const admitted = await runAdmittedOperation({
    scope: box.scope,
    leaseId,
    operation: "catalog:actions-workflows",
    priority: "background",
    waitMs: GOVERNOR_ADMISSION_WAIT_MS,
    now: box.now,
    wait: async (ms) => {
      waited.push(ms);
      box.setNow(box.now() + (waited.length === 1 ? ms - 0.5 : ms));
      return true;
    },
    run: async () => { calls += 1; return "catalog"; },
  });
  assert.equal(admitted.ok, true, JSON.stringify(admitted.decision ?? admitted.error?.message));
  assert.equal(calls, 1);
  assert.equal(waited.length, 2, `waited ${waited}`);
  assert.ok(waited[1] > 0 && waited[1] <= 1, `remainder sleep ${waited[1]}`);
});

test("an aborted deferred admission is cancelled before start and cannot run late", async (t) => {
  const now = Date.now();
  const box = sandbox(t, { now, authIdentity: "admission-abort" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, now));
  publishInitial(box.scope, leaseId, now);
  const first = await runAdmittedOperation({
    scope: box.scope,
    leaseId,
    operation: "tab:actions-runs",
    waitMs: GOVERNOR_PHASE_WINDOW_MS + 3_600_000,
    now: box.now,
    wait: async (ms) => box.setNow(box.now() + ms + 1),
    run: async () => "runs",
  });
  assert.equal(first.ok, true);

  const controller = new AbortController();
  let calls = 0;
  const deferred = await runAdmittedOperation({
    scope: box.scope,
    leaseId,
    operation: "catalog:actions-workflows",
    priority: "background",
    waitMs: GOVERNOR_ADMISSION_WAIT_MS,
    signal: controller.signal,
    now: box.now,
    wait: async () => { controller.abort(); return false; },
    run: async () => { calls += 1; },
  });
  assert.equal(deferred.skipped, true);
  assert.equal(calls, 0);
  assert.equal(Object.values(inspectGovernor(box.scope, box.now()).value.reservations)
    .filter((reservation) => reservation.status === "scheduled" || reservation.status === "started").length, 0);
});

test("OBS-01: nested reservation settlement distinguishes proven 304 from unknown failure", async (t) => {
  const execute = async (authIdentity, run) => {
    const now = Date.now();
    const box = sandbox(t, { now, authIdentity });
    const leaseId = randomUUID();
    registerLease(box.scope, lease(leaseId, now));
    publishInitial(box.scope, leaseId, now);
    const result = await runAdmittedOperation({
      scope: box.scope,
      leaseId,
      operation: "catalog:actions-workflows",
      priority: "background",
      waitMs: GOVERNOR_PHASE_WINDOW_MS + 3_600_000,
      now: box.now,
      wait: async (ms) => box.setNow(box.now() + ms + 1),
      run,
    });
    return { box, result };
  };
  const notModified = await execute("nested-304", async () => ({
    status: 304,
    requestMetrics: { httpRequests: 1, rest200: 0, rest304: 1, coreUnits: 0, failedRequests: 0 },
  }));
  assert.equal(notModified.result.ok, true);
  assert.equal(Object.hasOwn(notModified.result, "uncertainReceipts"), false);
  assert.deepEqual(inspectGovernor(notModified.box.scope, notModified.box.now())
    .value.reservations[notModified.result.reservationId].actualCosts, { core: 0, graphql: 0 });

  const unknown = await execute("nested-unknown", async () => {
    throw Object.assign(new Error("socket closed"), {
      httpStarted: true,
      requestMetrics: { httpRequests: 1, failedRequests: 1 },
    });
  });
  assert.equal(unknown.result.ok, false);
  assert.equal(Object.hasOwn(unknown.result, "uncertainReceipts"), false);
  assert.equal(inspectGovernor(unknown.box.scope, unknown.box.now()).value
    .reservations[unknown.result.reservationId].actualCosts.core, 1,
  "the quota ledger retains an unknown nested request's full cost");
});

test("a lane gap past the admission bound is still declined, not waited out", async (t) => {
  const now = Date.now();
  // Barely above the reserve, so one unit of spendable capacity has to last the
  // rest of the window and the lane gap is far longer than the bound.
  const box = sandbox(t, { now, authIdentity: "admission-wait-bound" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, now));
  publishInitial(box.scope, leaseId, now, budgets(now, { remaining: 1001 }));
  // A pane's first grant carries its stable epoch phase, which is minutes wide
  // by design. Waiting past the ordinary bound here is what puts the lane at a
  // known point; the gap this test is about is the one *after* it.
  const first = await runAdmittedOperation({
    scope: box.scope,
    leaseId,
    operation: "tab:actions-runs",
    waitMs: GOVERNOR_PHASE_WINDOW_MS + 3_600_000,
    now: box.now,
    wait: async (ms) => box.setNow(box.now() + ms + 1),
    run: async () => {
      await runGh(["api", "synthetic-runs"], {
        operation: "tab:actions-runs",
        execute: () => closedGh("{}"),
      });
      return { result: "runs", requestMetrics: { coreUnits: 1, graphqlPoints: 0 } };
    },
  });
  assert.equal(first.ok, true, JSON.stringify(first.decision ?? first.error?.message));

  // Waiting is for a slot the governor already named within the bound, never a
  // way to sit on one it placed minutes away.
  const beyond = await runAdmittedOperation({
    scope: box.scope,
    leaseId,
    operation: "catalog:actions-workflows",
    priority: "background",
    waitMs: GOVERNOR_ADMISSION_WAIT_MS,
    now: box.now,
    wait: async (ms) => assert.fail(`a gap past the bound must not be waited out: ${ms}`),
    run: async () => assert.fail("a gap past the bound must not run"),
  });
  assert.equal(beyond.skipped, true);
});

test("a live pane's file stays readable across a change to what a tab costs", (t) => {
  // The regression this guards is the one an intent's exact-cost rule creates:
  // an intent must declare exactly what its tab costs, so a build that re-prices
  // a tab cannot read a still-running older pane's pending intents -- and that
  // pane's file is precisely the one carrying the leases and uncertain debts the
  // restart boundary must see. Refusing it as "corrupt" is the worst outcome
  // available, because it discards evidence rather than adapting to it.
  const box = sandbox(t, { authIdentity: "superseded-tab-costs" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const started = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
  assert.equal(startReservation(box.scope, started.reservationId, started.notBefore).value.status, "started");

  const current = inspectGovernor(box.scope, started.notBefore);
  assert.equal(current.ok, true, JSON.stringify(current));
  const olderPaneFile = structuredClone(current.value);
  olderPaneFile.version = 6;
  delete olderPaneFile.controlReceipts;
  delete olderPaneFile.revision;
  delete olderPaneFile.debt;
  delete olderPaneFile.debtGroups;
  delete olderPaneFile.ownerGenerations;
  delete olderPaneFile.importMarkers;
  for (const reservation of Object.values(olderPaneFile.reservations)) delete reservation.receipt;
  const pendingId = randomUUID();
  olderPaneFile.intents[pendingId] = {
    leaseId,
    tab: "actions",
    priority: "active",
    // What the previous build believed one Actions fetch cost.
    costs: { core: 2, graphql: 0 },
    requestedAt: NOW,
    expiresAt: NOW + GOVERNOR_LEASE_TTL_MS,
  };
  writeFileSync(box.scope.path, `${JSON.stringify(olderPaneFile)}\n`, { mode: 0o600 });

  const read = readGovernorState(box.scope.path, started.notBefore, { persistMigration: false });
  assert.equal(read.ok, true, `an older pane's file read as ${read.reason}`);
  assert.equal(read.migrated, true);
  assert.equal(read.value.version, GOVERNOR_STATE_VERSION);
  // The lease and the started debt survive; only the pending intent is dropped,
  // and dropping it forgives nothing: an intent still in the file has not been
  // granted, so the pane that registered it re-registers at the current price.
  assert.deepEqual(Object.keys(read.value.leases), [leaseId]);
  assert.equal(read.value.reservations[started.reservationId], undefined);
  assert.equal(read.value.debt.core.unresolvedUnits, 1);
  assert.equal(read.value.debt.core.unresolvedCount, 1);
  assert.equal(read.value.intents[pendingId], undefined);

  // An intent whose costs still agree is kept exactly as it was.
  olderPaneFile.intents[pendingId].costs = { core: 1, graphql: 0 };
  writeFileSync(box.scope.path, `${JSON.stringify(olderPaneFile)}\n`, { mode: 0o600 });
  const kept = readGovernorState(box.scope.path, started.notBefore, { persistMigration: false });
  assert.equal(kept.ok, true);
  assert.deepEqual(kept.value.intents[pendingId]?.costs, { core: 1, graphql: 0 });
});

test("failed probes wait for their persisted retry instead of spinning on an old sample", (t) => {
  const box = sandbox(t, { authIdentity: "failed-probe-wake" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, NOW, {
    expiresAt: NOW + BUDGET_PROBE_MS + GOVERNOR_LEASE_TTL_MS,
  }));
  publishInitial(box.scope, leaseId);
  const failedAt = NOW + BUDGET_PROBE_MS + 1;
  box.setNow(failedAt);
  const claim = claimNow(box.scope, leaseId, failedAt);
  assert.equal(failProbeClaim(box.scope, leaseId, claim.value.nonce, failedAt, "core").ok, true);
  const expected = failedAt + BUDGET_PROBE_MS;
  const afterCore = inspectGovernor(box.scope, failedAt).value;
  // The failed claim was core's, so core's retry is what moves. A failure on one
  // resource no longer reschedules the other -- that coupling is exactly what
  // made an unrelated healthy lane wait.
  assert.equal(afterCore.observers.core.nextAt, expected);
  assert.equal(afterCore.observers.graphql.nextAt, NOW + BUDGET_PROBE_MS);
  // GraphQL is due and healthy, so the control wake stays immediate. One failed
  // observer silencing the other's cadence is the bug this half guards.
  assert.equal(governorWakeTimes(afterCore, failedAt, 5000).controlAt, failedAt + 1000);

  const graphql = claimProbe(box.scope, leaseId, failedAt, "graphql");
  assert.equal(graphql.value.status, "claimed");
  assert.equal(failProbeClaim(box.scope, leaseId, graphql.value.nonce, failedAt, "graphql").ok, true);
  const state = inspectGovernor(box.scope, failedAt).value;
  // With no observer left to sample, every caller waits out the persisted retry
  // rather than re-reading the samples both already know are stale.
  const callerWakes = Array.from({ length: 12 }, () =>
    governorWakeTimes(state, failedAt + 10_000, 5000).controlAt);
  assert.deepEqual([...new Set(callerWakes)], [expected]);
  assert.equal(governorWakeTimes(state, failedAt, 5000).controlAt, expected);
});

test("data wakes follow the current lease reservation instead of another pane", () => {
  const state = {
    budgets: {},
    reservations: {
      "reservation:first": {
        leaseId: "lease-a",
        status: "scheduled",
        notBefore: NOW + 100,
      },
      "reservation:second": {
        leaseId: "lease-b",
        status: "scheduled",
        notBefore: NOW + 300,
      },
    },
  };
  assert.equal(governorWakeTimes(state, NOW, 5000).dataAt, NOW + 100);
  assert.equal(governorWakeTimes(state, NOW, 5000, "lease-b").dataAt, NOW + 300);
  assert.equal(governorWakeTimes(state, NOW, 5000, "lease-c").dataAt, Number.POSITIVE_INFINITY);
  state.reservations["reservation:first"].notBefore = NOW - 1;
  assert.equal(governorWakeTimes(state, NOW, 5000, "lease-a").dataAt, NOW + 1000);
});

test("persistently overdue control and reservation slots retry no faster than one second", () => {
  const state = { budgets: { core: { observedAt: NOW - BUDGET_PROBE_MS - 1,
    resetMs: NOW - 1 } }, observers: { core: { outcome: "healthy", nextAt: NOW - 1 } },
  reservations: { stale: { leaseId: "pane", status: "scheduled", notBefore: NOW - 1 } } };
  for (let offset = 0; offset < 5_000; offset += 1000) {
    const wakes = governorWakeTimes(state, NOW + offset, 5000, "pane");
    assert.equal(wakes.controlAt, NOW + offset + 1000);
    assert.equal(wakes.dataAt, NOW + offset + 1000);
  }
});

test("bootstrap readiness requires a successful publication and a safe active resource", (t) => {
  const box = sandbox(t, { authIdentity: "bootstrap-readiness" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const snapshot = inspectGovernor(box.scope, NOW);
  assert.equal(governorDataReady({ ok: true, value: {} }, snapshot, "actions", NOW), true);
  assert.equal(
    governorDataReady({ ok: true, value: { status: "waiting" } }, snapshot, "actions", NOW),
    false,
  );
  assert.equal(
    governorControlReady({ ok: true, value: { status: "waiting" } }, snapshot, NOW),
    true,
  );
  const claimed = structuredClone(snapshot);
  claimed.value.probeClaims.core = { leaseUntil: NOW + 1_000 };
  assert.equal(
    governorControlReady({ ok: true, value: { status: "waiting" } }, claimed, NOW),
    false,
  );
  const failed = structuredClone(snapshot);
  failed.value.observers.graphql = { outcome: "failed", at: NOW, nextAt: NOW + BUDGET_PROBE_MS };
  assert.equal(governorDataReady({ ok: true, value: { status: "published" } }, failed, "actions", NOW), true);
  assert.equal(governorDataReady({ ok: true, value: { status: "published" } }, failed, "security", NOW), true);
  assert.equal(governorDataReady({ ok: true, value: { status: "published" } }, failed, "issues", NOW), false);
  assert.equal(governorDataReady({ ok: true, value: { status: "published" } }, failed, "prs", NOW), false);
  assert.equal(governorTabControlReady(failed, "actions", NOW), true);
  assert.equal(governorTabControlReady(failed, "issues", NOW), false);
  assert.equal(
    governorControlReady({ ok: true, value: { status: "waiting" } }, failed, NOW),
    false,
  );
  assert.equal(governorControlReady({ ok: false, reason: "stale" }, snapshot, NOW), false);
  assert.equal(governorDataReady({ ok: false, reason: "stale" }, snapshot, "actions", NOW), false);
  recordResourceBlock(box.scope, "core", NOW + 30_000, "rate-limit");
  const blocked = inspectGovernor(box.scope, NOW);
  assert.equal(governorDataReady({ ok: true, value: {} }, blocked, "actions", NOW), false);
  assert.equal(governorDataReady({ ok: true, value: {} }, blocked, "issues", NOW), true);
  const coreFailed = structuredClone(snapshot);
  coreFailed.value.observers.core = { outcome: "failed", at: NOW, nextAt: NOW + BUDGET_PROBE_MS };
  assert.equal(governorDataReady({ ok: true, value: {} }, coreFailed, "actions", NOW), false);
  assert.equal(governorDataReady({ ok: true, value: {} }, coreFailed, "issues", NOW), true);
  assert.equal(governorControlRetryAt(NOW, 40_000), NOW + 1000);
  assert.equal(governorControlRetryAt(NOW, 500), NOW + 500);
});

test("readiness, standalone decisions and runtime holds charge durable debt", (t) => {
  const box = sandbox(t, { authIdentity: "debt-readiness" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const snapshot = inspectGovernor(box.scope, NOW);
  assert.equal(snapshot.ok, true);
  assert.equal(governorDataReady({ ok: true, value: { status: "published" } },
    snapshot, "actions", NOW), true);
  const charged = structuredClone(snapshot);
  charged.value.debt.core.unresolvedUnits = 4000;
  charged.value.debt.core.unresolvedCount = 4000;
  assert.equal(governorAvailableForGrant(charged.value, "core", NOW).spendable, 0);
  assert.equal(governorDataReady({ ok: true, value: { status: "published" } },
    charged, "actions", NOW), false);
  assert.equal(governorResourceDecision(charged.value, "core", NOW, 1).reason, "reserve");
  assert.equal(governorResourceHeld(charged.value, "core", NOW), true);
  assert.equal(governorResourceHeld(charged.value, "graphql", NOW), false);
});

test("a new epoch advances only tabs that spend its resource", () => {
  const previous = { core: "core-a", graphql: "graphql-a" };
  assert.equal(tabEpochChanged(previous, { ...previous, core: "core-b" }, "actions"), true);
  assert.equal(tabEpochChanged(previous, { ...previous, core: "core-b" }, "issues"), false);
  assert.equal(tabEpochChanged(previous, { ...previous, graphql: "graphql-b" }, "issues"), true);
  assert.equal(tabEpochChanged(previous, { ...previous, graphql: "graphql-b" }, "actions"), false);
  assert.equal(tabEpochChanged(null, previous, "actions"), false);
});

test("control-only wakes keep a held lease live through the t=120 probe", (t) => {
  const box = sandbox(t, { authIdentity: "held-control-liveness" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  // Core exhausted, GraphQL not: no data work can be admitted, so whatever keeps
  // the lease alive across these probes is the control plane alone.
  const resetMs = NOW + 3_600_000;
  publishInitial(box.scope, leaseId, NOW, {
    core: { limit: 5000, used: 5000, remaining: 0, resetMs },
    graphql: { limit: 5000, used: 0, remaining: 5000, resetMs },
  });

  for (const [minute, at] of [NOW + BUDGET_PROBE_MS, NOW + 2 * BUDGET_PROBE_MS].entries()) {
    box.setNow(at);
    const maintained = maintainControlLease(box.scope, leaseId, 5000, "actions", at);
    assert.equal(maintained.ok, true);
    assert.equal(maintained.value.status, "renewed");
    // Core is exhausted, so its observer is due at its reset, not at the probe
    // cadence -- GraphQL is the one that comes round every minute. The lease has
    // to stay live across that probe either way, which is what this asserts.
    assert.equal(claimProbe(box.scope, leaseId, at, "core").value.status, "waiting");
    const claim = claimProbe(box.scope, leaseId, at, "graphql");
    assert.equal(claim.ok, true);
    assert.equal(claim.value.status, "claimed");
    assert.equal(publishProbe(box.scope, leaseId, claim.value.nonce, {
      graphql: {
        source: "graphql-observer",
        budget: { limit: 5000, used: minute + 1, remaining: 4999 - minute, resetMs },
      },
    }, at, "graphql").ok, true);
    const snapshot = inspectGovernor(box.scope, at).value;
    assert.equal(snapshot.observers.graphql.outcome, "healthy");
    assert.equal(snapshot.leases[leaseId].expiresAt, at + GOVERNOR_LEASE_TTL_MS);
    assert.deepEqual(snapshot.intents, {});
    assert.deepEqual(snapshot.reservations, {});
  }

  const expiredBox = sandbox(t, { authIdentity: "held-control-reregister" });
  const expiredLeaseId = randomUUID();
  registerLease(expiredBox.scope, lease(expiredLeaseId));
  publishInitial(expiredBox.scope, expiredLeaseId, NOW, {
    core: { limit: 5000, used: 5000, remaining: 0, resetMs },
    graphql: { limit: 5000, used: 0, remaining: 5000, resetMs },
  });
  const late = NOW + 2 * BUDGET_PROBE_MS;
  expiredBox.setNow(late);
  const registered = maintainControlLease(expiredBox.scope, expiredLeaseId, 5000, "actions", late);
  assert.equal(registered.ok, true);
  assert.equal(registered.value.status, "registered");
  assert.equal(claimProbe(expiredBox.scope, expiredLeaseId, late, "graphql").value.status, "claimed");
});

test("abort and signal outcomes retain each operation's worst-case reservation", async (t) => {
  for (const [name, error] of [
    ["abort", Object.assign(new Error("aborted"), { name: "AbortError" })],
    ["signal", Object.assign(new Error("terminated"), { signal: "SIGTERM" })],
  ]) {
    const at = Date.now();
    const box = sandbox(t, { authIdentity: `worst-case-${name}`, now: at });
    const epoch = `5000:${at + 3_600_000}`;
    let leaseId = randomUUID();
    while (governorPhaseOffset(leaseId, epoch) !== 0) leaseId = randomUUID();
    registerLease(box.scope, lease(leaseId, at));
    publishInitial(box.scope, leaseId, at, budgets(at, { remaining: 1010 }));
    const result = await runAdmittedOperation({
      scope: box.scope,
      leaseId,
      operation: "doctor:security-endpoint",
      now: box.now,
      run: async () => runGh(["api", "synthetic-error"], {
        operation: "doctor:security-endpoint",
        execute: () => Promise.reject(error),
      }),
    });
    assert.equal(result.ok, false);
    const reservation = inspectGovernor(box.scope, Date.now()).value.reservations[result.reservationId];
    assert.equal(reservation.receipt.dispatches.length, 1, result.error?.message);
    assert.equal(reservation.outcome, name);
    assert.deepEqual(reservation.actualCosts, operationCost("doctor:security-endpoint"));
  }
});

test("a hidden row poll retries a busy pre-dispatch lock without waiting for its row interval", async (t) => {
  const box = sandbox(t);
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  let starts = 0;
  let refusal;
  const result = await runAdmittedOperation({
    scope: box.scope, leaseId, operation: "tab:issues", now: box.now,
    waitMs: GOVERNOR_PHASE_WINDOW_MS + 2_000,
    wait: async (ms) => box.setNow(box.now() + ms + 1),
    run: async () => {
      const lock = box.scope.path + ".lock";
      writeFileSync(lock, JSON.stringify({ pid: process.pid, nonce: randomUUID() }), { flag: "wx" });
      try {
        await runGh(["api", "synthetic-row"], {
          operation: "tab:issues", execute: () => { starts++; return Promise.resolve({ stdout: "{}" }); },
        });
      } catch (error) {
        refusal = error;
        throw error;
      } finally {
        rmSync(lock);
      }
    },
  });
  assert.equal(result.ok, false);
  assert.equal(starts, 0);
  assert.equal(refusal.notStarted, true);
  assert.equal(refusal.coordinationReason, "transport-busy");
  const poll = (error, due = NOW + 120_000) => undispatchedRowRetryAt(error, due, NOW, 5000);
  assert.equal(poll(refusal), NOW + 1000);
  assert.equal(poll(refusal, NOW + 500), NOW + 500);
  assert.equal(poll(refusal, Infinity), null);
  assert.equal(poll({ ...refusal, httpStarted: true }), null);
  assert.equal(poll({ ...refusal, requestMetrics: { httpRequests: 1 } }), null);
  for (const reason of ["throttle-paused", "receipt-expired", "blocked", "corrupt", undefined]) {
    assert.equal(poll({ notStarted: true, coordinationReason: reason }), null);
  }
  assert.equal(poll({ coordinationReason: "transport-busy" }), null);
});

test("a stopped real child cannot authorize another dispatch after the absolute receipt deadline", async (t) => {
  const at = Date.now();
  const box = sandbox(t, { authIdentity: "stopped-child-deadline", now: at });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, at));
  publishInitial(box.scope, leaseId, at, budgets(at));
  let child = null;
  let starts = 0;
  const execute = () => {
    starts += 1;
    child = spawn(process.execPath, ["-e", "setTimeout(() => process.stdout.write('{}'), 100)"],
      { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    const pending = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => code === 0 ? resolve({ stdout }) : reject(new Error(`child ${code}`)));
    });
    pending.child = child;
    return pending;
  };
  t.after(() => { if (child?.exitCode === null) process.kill(child.pid, "SIGCONT"); });
  const result = await runAdmittedOperation({
    scope: box.scope, leaseId, operation: "tab:actions-runs",
    now: box.now, waitMs: GOVERNOR_PHASE_WINDOW_MS + 2_000,
    wait: async (ms) => box.setNow(box.now() + ms + 1),
    run: async () => {
      const first = runGh(["api", "synthetic-running-child"], {
        operation: "tab:actions-runs", execute,
      });
      assert.ok(child?.pid > 1);
      process.kill(child.pid, "SIGSTOP");
      const issued = inspectGovernor(box.scope, box.now()).value;
      const pending = Object.values(issued.reservations).find((reservation) =>
        reservation.receipt?.dispatches.some((dispatch) => dispatch.childPid === child.pid));
      assert.equal(pending.receipt.dispatches[0].terminalAt, null);
      box.setNow(box.now() + 200_000);
      await assert.rejects(runGh(["api", "synthetic-second-child"], {
        operation: "tab:actions-runs", execute,
      }), /receipt-(?:expired|allowance)|API receipt paused/);
      assert.equal(starts, 1, "expired capability cannot spawn another child");
      box.setNow(box.now() + 4 * 3_600_000);
      const successorLease = randomUUID();
      registerLease(box.scope, lease(successorLease, box.now()));
      const observer = claimProbe(box.scope, successorLease, box.now(), "core");
      assert.equal(observer.value.status, "claimed");
      assert.equal(publishProbe(box.scope, successorLease, observer.value.nonce,
        budgets(box.now()), box.now(), "core").ok, true);
      await assert.rejects(runGh(["api", "synthetic-after-reset"], {
        operation: "tab:actions-runs", execute,
      }), /API receipt paused/);
      assert.equal(starts, 1, "a new epoch cannot revive the old capability");
      process.kill(child.pid, "SIGCONT");
      await first;
      return { requestMetrics: { coreUnits: 1 } };
    },
  });
  assert.equal(result.ok, false, "late completion is compacted instead of refunded");
  const ledger = inspectGovernor(box.scope, box.now()).value;
  assert.equal(ledger.debt.core.unresolvedUnits + ledger.debt.core.quiescentUnits, 1,
    JSON.stringify({ error: result.error?.message, reservations: ledger.reservations, debt: ledger.debt }));
  assert.equal(starts, 1);
});

test("a proven pre-spawn fault refunds its never-started dispatch, while an opaque fault stays charged", async (t) => {
  for (const [name, proven] of [["proven", true], ["opaque", false]]) {
    const at = Date.now();
    const box = sandbox(t, { authIdentity: `pre-spawn-${name}`, now: at });
    const leaseId = randomUUID();
    registerLease(box.scope, lease(leaseId, at));
    publishInitial(box.scope, leaseId, at);
    let calls = 0;
    const result = await runAdmittedOperation({
      scope: box.scope, leaseId, operation: "tab:actions-runs", now: box.now,
      waitMs: GOVERNOR_PHASE_WINDOW_MS + 2_000,
      wait: async (ms) => box.setNow(box.now() + ms + 1),
      run: () => runGh(["api", "pre-spawn"], { operation: "tab:actions-runs", execute: () => {
        calls += 1;
        const error = new Error("pre-spawn fault");
        if (proven) error.notStarted = true;
        throw error;
      } }),
    });
    assert.equal(result.ok, false);
    assert.equal(calls, 1);
    const reservation = inspectGovernor(box.scope, box.now()).value.reservations[result.reservationId];
    assert.equal(reservation.status, "completed");
    assert.equal(reservation.receipt.dispatches[0].neverStarted, proven);
    assert.equal(reservation.actualCosts.core, proven ? 0 : 1);
  }
});

test("a settled transport promise cannot terminalize before its real child closes", async (t) => {
  const at = Date.now();
  const box = sandbox(t, { authIdentity: "close-proof", now: at });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, at));
  publishInitial(box.scope, leaseId, at);
  let child;
  const result = await runAdmittedOperation({
    scope: box.scope, leaseId, operation: "tab:actions-runs", now: box.now,
    waitMs: GOVERNOR_PHASE_WINDOW_MS + 2_000,
    wait: async (ms) => box.setNow(box.now() + ms + 1),
    run: async () => {
      const pending = runGh(["api", "early-promise"], {
        operation: "tab:actions-runs",
        execute: () => {
          child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 250)"],
            { stdio: "ignore" });
          const immediate = Promise.resolve({ stdout: "{}" });
          immediate.child = child;
          return immediate;
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      const reservation = Object.values(inspectGovernor(box.scope, box.now()).value.reservations)
        .find((item) => item.receipt?.dispatches.some((dispatch) => dispatch.childPid === child.pid));
      assert.equal(reservation.receipt.dispatches[0].terminalAt, null);
      await pending;
      return { requestMetrics: { coreUnits: 1 } };
    },
  });
  assert.equal(result.ok, true);
  assert.ok(child.exitCode !== null);
  assert.ok(inspectGovernor(box.scope, box.now()).value.reservations[result.reservationId]
    .receipt.dispatches[0].terminalAt !== null);
});

test("a child still open past close wait fails transport and retains full quota charge", async (t) => {
  const at = Date.now();
  const box = sandbox(t, { authIdentity: "unclosed-transport", now: at });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, at));
  publishInitial(box.scope, leaseId, at);
  let child;
  t.after(() => { if (child?.exitCode === null) process.kill(child.pid, "SIGCONT"); });
  const result = await runAdmittedOperation({
    scope: box.scope, leaseId, operation: "tab:actions-runs", now: box.now,
    waitMs: GOVERNOR_PHASE_WINDOW_MS + 2_000,
    wait: async (ms) => box.setNow(box.now() + ms + 1),
    run: () => runGh(["api", "premature-success"], {
      operation: "tab:actions-runs", closeWaitMs: 20,
      execute: () => {
        child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 100)"],
          { stdio: "ignore" });
        process.kill(child.pid, "SIGSTOP");
        const premature = Promise.resolve({ stdout: "HTTP/2 200\r\n\r\n{}" });
        premature.child = child;
        return premature;
      },
    }),
  });
  assert.equal(result.ok, false);
  assert.match(result.error.message, /child close unverified/);
  const charged = inspectGovernor(box.scope, box.now()).value.reservations[result.reservationId];
  assert.equal(charged.actualCosts.core, 1);
  assert.equal(charged.receipt.dispatches[0].terminalAt, null);
  process.kill(child.pid, "SIGCONT");
  await new Promise((resolve) => child.once("close", resolve));
  assert.equal(inspectGovernor(box.scope, box.now()).value.reservations[result.reservationId].actualCosts.core, 1);
});

test("a fulfilled transport without a child handle cannot refund its charge", async (t) => {
  const at = Date.now();
  const box = sandbox(t, { authIdentity: "missing-child-close", now: at });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, at));
  publishInitial(box.scope, leaseId, at);
  const result = await runAdmittedOperation({
    scope: box.scope, leaseId, operation: "tab:actions-runs", now: box.now,
    waitMs: GOVERNOR_PHASE_WINDOW_MS + 2_000,
    wait: async (ms) => box.setNow(box.now() + ms + 1),
    run: () => runGh(["api", "missing-child"], {
      operation: "tab:actions-runs", execute: async () => ({ stdout: "{}" }),
    }),
  });
  assert.equal(result.ok, false);
  assert.match(result.error.message, /child close unverified/);
  const reservation = inspectGovernor(box.scope, box.now()).value.reservations[result.reservationId];
  assert.equal(reservation.actualCosts.core, 1);
  assert.equal(reservation.receipt.dispatches[0].terminalAt, null);
});

test("a contended real completion shows the receipt retry action until storage settles", async (t) => {
  const at = Date.now();
  const box = sandbox(t, { authIdentity: "completion-recovery-copy", now: at });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, at));
  publishInitial(box.scope, leaseId, at);
  const scheduled = registerIntent(box.scope, intent(randomUUID(), leaseId, at));
  assert.equal(scheduled.ok, true);
  const admitted = startReservation(box.scope, scheduled.value.reservationId, scheduled.value.notBefore);
  assert.equal(admitted.ok, true);
  assert.equal(admitted.value.status, "started");
  box.setNow(scheduled.value.notBefore);
  const lockPath = `${box.scope.path}.lock`;
  const nonce = randomUUID();
  writeFileSync(lockPath, JSON.stringify({ pid: process.pid, nonce }), { mode: 0o600 });
  const terminal = queueTerminalization(box.scope, admitted.value.receiptCapability,
    { outcome: "measured-success", actualCost: { core: 1, graphql: 0 } }, box.now);
  assert.equal(terminal.status, "retryable");
  const code = terminalizationRecoveryCode(terminal);
  assert.equal(code, "receipt-retry");
  assert.match(presentRecovery(recoveryCause({ reason: code, resource: "core" })).join(" "),
    /Saving request result.*Retry automatically/i);
  assert.equal(releaseGovernorLock(lockPath, nonce), true);
  const deadline = Date.now() + 10_000;
  let settled = false;
  while (Date.now() < deadline) {
    const current = inspectGovernor(box.scope, box.now());
    settled = current.ok && current.value.reservations[admitted.value.reservationId]?.status === "completed";
    if (settled) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(settled, true);
});

test("a completion lock failure retries the original receipt without repeating HTTP", async (t) => {
  const at = Date.now();
  const box = sandbox(t, { authIdentity: "completion-retry", now: at });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, at));
  publishInitial(box.scope, leaseId, at);
  const lockPath = `${box.scope.path}.lock`;
  const nonce = randomUUID();
  let calls = 0;
  const result = await runAdmittedOperation({
    scope: box.scope, leaseId, operation: "tab:actions-runs",
    now: box.now, waitMs: GOVERNOR_PHASE_WINDOW_MS + 2_000,
    wait: async (ms) => box.setNow(box.now() + ms + 1),
    run: async () => {
      await runGh(["api", "synthetic-completion"], {
        operation: "tab:actions-runs",
        execute: () => { calls += 1; return closedGh("{}"); },
      });
      writeFileSync(lockPath, JSON.stringify({ pid: process.pid, nonce }), { mode: 0o600 });
      return { requestMetrics: { coreUnits: 1 } };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(calls, 1);
  const before = JSON.parse(readFileSync(box.scope.path, "utf8"));
  assert.equal(before.reservations[result.reservationId].status, "started");
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  assert.equal(releaseGovernorLock(lockPath, nonce), true);
  const deadline = Date.now() + 15_000;
  let settled = null;
  while (Date.now() < deadline) {
    const current = inspectGovernor(box.scope, box.now());
    if (current.ok && current.value.reservations[result.reservationId]?.status === "completed") {
      settled = current.value.reservations[result.reservationId];
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(settled?.status, "completed", "writable storage must settle within 15 seconds");
  assert.equal(settled.actualCosts.core, 1);
  assert.equal(calls, 1, "storage retry cannot repeat the HTTP request");
});

test("every doctor endpoint reserves its declared exact cost", (t) => {
  for (const [index, [name, , operation]] of doctorProbePlan().entries()) {
    const box = sandbox(t, { authIdentity: `doctor-costs-${index}` });
    const leaseId = randomUUID();
    registerLease(box.scope, lease(leaseId));
    publishInitial(box.scope, leaseId);
    const admitted = admitGovernorOperation(box.scope, leaseId, operation, "diagnostic", NOW);
    assert.ok(["scheduled", "started"].includes(admitted.value.status), name);
    const reservation = inspectGovernor(box.scope, NOW).value.reservations[admitted.value.reservationId];
    assert.deepEqual(reservation.costs, operationCost(operation), name);
  }
});

test("unsafe failure context runs no quota call, and opening a row spends nothing", async (t) => {
  const box = sandbox(t, { authIdentity: "unsafe-auxiliary" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId, NOW, budgets(NOW, { remaining: 1000 }));
  let repoCalls = 0;
  let authCalls = 0;
  const runner = async (args) => {
    if (args[0] === "auth") {
      authCalls += 1;
      return '{"hosts":{}}';
    }
    repoCalls += 1;
    return "{}";
  };
  const governor = { scope: box.scope, leaseId };
  const context = await resolveFailureContext(undefined, governor, { run: runner });
  assert.equal(context.repo.ok, false);
  assert.equal(authCalls, 0);
  assert.equal(repoCalls, 0);

  // A row's page is already named by the row, so opening it makes no request at
  // all -- which is why a paused budget no longer has to refuse it. Previously
  // this spent a GraphQL call through `gh <kind> view --web` to be told a URL
  // the app was holding, and then had to deny the user the page when the budget
  // was tight.
  const registry = createOpenRequestRegistry();
  const launched = [];
  const launcher = async (argv) => { launched.push(argv); };
  const first = registry.start("issues:7", ({ signal }) =>
    openInBrowser("issues", { number: 7, url: "https://github.com/acme/widget/issues/7" }, signal, governor, { run: launcher, host: "github.com" }));
  assert.equal(registry.start("issues:7", async () => {}), null);
  await first;
  assert.equal(repoCalls, 0);
  assert.equal(authCalls, 0);
  assert.equal(launched.length, 1);
  assert.equal(launched[0].at(-1), "https://github.com/acme/widget/issues/7");
  assert.equal(registry.size(), 0);
});

test("the first cold poll opening schedules one ordinary wake at its deadline", (t) => {
  const box = sandbox(t);
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const snapshot = inspectGovernor(box.scope, NOW);
  const opening = { key: "actions", rows: null, currentScope: true,
    refreshed: { ok: true }, snapshot, checkedAt: NOW, pendingBlocks: new Map(), dueAt: NOW + 1 };

  for (const elapsed of [0, 20]) {
    let clock = NOW + elapsed;
    const timers = new Map();
    const scheduler = createWakeScheduler({ now: () => clock,
      set(run, delay) { timers.set(run, delay); return run; },
      clear(run) { timers.delete(run); },
    });
    let wakes = 0;
    const wake = () => { wakes += 1; };
    const open = createInitialPollWake(scheduler);
    // A failed bootstrap inspection never opens polling. The first opening
    // here can equally come from the subsequent healthy control callback.
    assert.equal(open(opening, wake), true);
    scheduler.arm("data", clock + 1000, wake);
    scheduler.arm("control", clock + 1, () => open(opening, wake));
    const [[data, delay], [control]] = timers;
    assert.equal(delay, Math.max(0, 1 - elapsed));
    assert.equal(wakes, 0);
    clock += delay;
    control();
    data();
    assert.equal(wakes, 1);
    assert.equal(open({ ...opening, dueAt: clock }, wake), false);
    assert.equal(scheduler.at("data"), Infinity);
    scheduler.arm("data", clock + 1000, wake);
    assert.equal(scheduler.at("data"), clock + 1000, "ordinary retry keeps its delay");
    scheduler.clearAll();
  }

  const failedGraphql = structuredClone(snapshot);
  failedGraphql.value.observers.graphql.outcome = "failed";
  const pendingCore = new Map([["core", {}]]);
  for (const [overrides, eligible] of [
    [{ rows: [] }, false],
    [{ rows: [{ number: 1 }] }, false],
    [{ currentScope: false }, false],
    [{ refreshed: { ok: false } }, false],
    [{ key: "issues", snapshot: failedGraphql }, false],
    [{ key: "actions", snapshot: failedGraphql }, true],
    [{ key: "actions", pendingBlocks: pendingCore }, false],
    [{ key: "prs", pendingBlocks: pendingCore }, true],
  ]) {
    let callback;
    const scheduler = createWakeScheduler({ now: () => NOW,
      set(run) { callback = run; return run; }, clear() {} });
    const open = createInitialPollWake(scheduler);
    let wakes = 0;
    const wake = () => { wakes += 1; };
    assert.equal(open({ ...opening, ...overrides }, wake), eligible);
    scheduler.clearAll();
    callback?.();
    assert.equal(wakes, 0, "cancelled and superseded timers cannot wake");
    assert.equal(open(opening, wake), false, "a scope reset or later tab cannot reopen the opportunity");
  }
});

test("independent wake schedulers clear every pending callback", () => {
  let now = 100;
  let nextId = 0;
  const pending = new Map();
  const cleared = [];
  const scheduler = createWakeScheduler({
    now: () => now,
    set: (run, delay) => {
      const id = ++nextId;
      pending.set(id, { run, delay });
      return id;
    },
    clear: (id) => { cleared.push(id); pending.delete(id); },
  });
  scheduler.arm("control", 200, () => {});
  scheduler.arm("data", 300, () => {});
  scheduler.arm("heartbeat", 400, () => {});
  assert.deepEqual([...pending.values()].map(({ delay }) => delay), [100, 200, 300]);
  assert.equal(scheduler.size(), 3);
  scheduler.clearAll();
  assert.equal(scheduler.size(), 0);
  assert.deepEqual(cleared, [1, 2, 3]);
  now = 500;
});

test("recurring liveness wake rearms after a rejected callback with a finite floor", async () => {
  let clock = 100;
  let callback;
  const scheduler = createWakeScheduler({
    now: () => clock,
    set: (run, delay) => { callback = { run, delay }; return 1; },
    clear: () => { callback = null; },
  });
  let attempts = 0;
  const wake = createRecurringWake({ scheduler, now: () => clock, intervalMs: 100,
    run: async () => { attempts += 1; if (attempts === 1) throw new Error("temporary"); },
  });
  wake.start();
  assert.equal(callback.delay, 1000);
  clock += 1000;
  await callback.run();
  assert.equal(attempts, 1);
  assert.equal(callback.delay, 1000);
  clock += 1000;
  await callback.run();
  assert.equal(attempts, 2);
  assert.equal(scheduler.at("liveness"), clock + 1000);
  wake.stop();
  assert.equal(scheduler.at("liveness"), Number.POSITIVE_INFINITY);
});

test("heartbeat wake rearms after a synchronous lease failure", async () => {
  let at = 100;
  let callback;
  const scheduler = createWakeScheduler({ now: () => at,
    set: (run, delay) => { callback = { run, delay }; return 1; }, clear: () => {} });
  let attempts = 0;
  const heartbeat = createRecurringWake({ scheduler, now: () => at,
    kind: "heartbeat", intervalMs: 15_000,
    run: () => { if (++attempts === 1) throw new Error("lease busy"); },
  });
  heartbeat.start();
  at += 15_000;
  await callback.run();
  assert.equal(callback.delay, 15_000);
  at += 15_000;
  await callback.run();
  assert.equal(attempts, 2);
  heartbeat.stop();
});

test("overlapping reset data wakes coalesce and retain the later reservation wake", async () => {
  let releaseFirst;
  const firstPending = new Promise((resolve) => { releaseFirst = resolve; });
  let polls = 0;
  let rearms = 0;
  const wake = createSingleFlightWake(async () => {
    polls += 1;
    if (polls === 1) await firstPending;
  }, () => { rearms += 1; });

  const first = wake();
  await Promise.resolve();
  assert.equal(polls, 1);
  assert.equal(await wake(), false, "the reset peer advanced while the first wake was pending");
  assert.equal(polls, 1);
  assert.equal(rearms, 0);

  releaseFirst();
  assert.equal(await first, true);
  assert.equal(polls, 2, "the overlapping wake was lost after its timer entry fired");
  assert.equal(rearms, 1, "the owning wake did not re-arm from persisted state");
  assert.equal(await wake(), true);
  assert.equal(polls, 3);
  assert.equal(rearms, 2);
});

test("transient contention retains a persisted pending reservation for retry", () => {
  for (const reason of ["busy", "corrupt", "unknown-scope"]) {
    assert.equal(pendingFailureIsTerminal(reason), false, reason);
  }
  assert.equal(pendingFailureIsTerminal("stale"), true);
});

test("unsafe bootstrap tab switches update lease demand without registering intents", (t) => {
  const box = sandbox(t, { authIdentity: "bootstrap-tab-switch" });
  const leaseId = randomUUID();
  assert.equal(registerLease(box.scope, lease(leaseId)).ok, true);
  const tabSwitch = runtimeIntentGate(false);
  assert.deepEqual(tabSwitch, { registerIntent: false, requestProbe: false });
  assert.equal(heartbeatLease(
    box.scope,
    leaseId,
    { core: 0, graphql: 2 },
    NOW,
    "issues",
  ).ok, true);
  const manual = runtimeIntentGate(false, { force: true });
  assert.deepEqual(manual, { registerIntent: false, requestProbe: true });
  const state = inspectGovernor(box.scope, NOW).value;
  assert.equal(state.leases[leaseId].activeTab, "issues");
  assert.deepEqual(state.intents, {});
  assert.deepEqual(state.reservations, {});
  assert.equal(runtimeIntentGate(true).registerIntent, true);
});

test("a due poll retries a pre-persistence admission failure without waiting for the floor", (t) => {
  const box = sandbox(t);
  const leaseId = randomUUID();
  assert.equal(registerLease(box.scope, lease(leaseId)).ok, true);
  publishInitial(box.scope, leaseId);

  const floorMs = 40_000;
  const dueAt = {
    actions: NOW,
    issues: NOW + 4 * floorMs,
    prs: NOW + 4 * floorMs,
    security: NOW + 4 * floorMs,
  };
  const first = pollSchedule({ nowMs: NOW, floorMs, activeKey: "actions", dueAt });
  assert.deepEqual(first.due, [{ key: "actions", kind: "active" }]);
  assert.equal(Object.keys(inspectGovernor(box.scope, NOW).value.reservations).length, 0);

  const retryAt = governorControlRetryAt(NOW, floorMs);
  const retry = retryPollAfterAdmissionFailure({
    key: "actions",
    kind: "active",
    retryAt,
    dueAt: first.dueAt,
    backgroundIndex: first.backgroundIndex,
    previousBackgroundIndex: 0,
  });
  assert.equal(retry.dueAt.actions, retryAt);
  assert.ok(retryAt - NOW <= 1_000);

  const second = pollSchedule({
    nowMs: retryAt,
    floorMs,
    activeKey: "actions",
    ...retry,
  });
  assert.deepEqual(second.due, [{ key: "actions", kind: "active" }]);
  const registered = registerIntent(box.scope, intent(randomUUID(), leaseId, retryAt, {
    tab: "actions",
    priority: "active",
    costs: { core: 1, graphql: 0 },
  }));
  assert.equal(registered.ok, true);
  assert.equal(Object.keys(inspectGovernor(box.scope, retryAt).value.reservations).length, 1);

  const duplicate = pollSchedule({
    nowMs: retryAt,
    floorMs,
    activeKey: "actions",
    dueAt: second.dueAt,
    backgroundIndex: second.backgroundIndex,
  });
  assert.deepEqual(duplicate.due, []);
  assert.equal(Object.keys(inspectGovernor(box.scope, retryAt).value.reservations).length, 1);
});

test("rejected work and a wake throw restore exact due polls to a bounded retry", () => {
  const advanced = { actions: NOW + 40_000, issues: NOW + 80_000, prs: NOW + 90_000 };
  const due = [{ key: "actions", kind: "active" }, { key: "issues", kind: "background" }];
  const rejected = retryFailedPollBatch({ due, outcomes: [
    { status: "rejected", reason: new Error("failed inspection") },
    { status: "fulfilled", value: { retry: false } },
  ], dueAt: advanced, backgroundIndex: 1, previousBackgroundIndex: 0, retryAt: NOW + 1000 });
  assert.equal(rejected.dueAt.actions, NOW + 1000);
  assert.equal(rejected.dueAt.issues, advanced.issues);
  const thrown = retryFailedPollBatch({ due, outcomes: null, dueAt: advanced,
    backgroundIndex: 1, previousBackgroundIndex: 0, retryAt: NOW + 1000 });
  assert.equal(thrown.dueAt.actions, NOW + 1000);
  assert.equal(thrown.dueAt.issues, NOW + 1000);
  assert.equal(thrown.dueAt.prs, advanced.prs);
  assert.equal(thrown.backgroundIndex, 0);
});

test("active follower wakes at the shared source deadline despite a later local quiet poll", () => {
  let at = NOW;
  let timer;
  const scheduler = createWakeScheduler({ now: () => at,
    set: (run, delay) => { timer = { run, delay }; return 1; },
    clear: () => { timer = null; },
  });
  const localDueAt = NOW + 30_000;
  const sourceDueAt = NOW + 5_000;
  const dueAt = sharedAcquisitionPollDeadline(localDueAt, sourceDueAt, at, true);
  scheduler.arm("data", dueAt, () => {});
  assert.equal(dueAt, sourceDueAt);
  assert.equal(timer.delay, 5_000);
  assert.equal(sharedAcquisitionPollDeadline(localDueAt, sourceDueAt, at, false), localDueAt);
  at = sourceDueAt + 1;
  assert.equal(sharedAcquisitionPollDeadline(localDueAt, sourceDueAt, at, true), at + 1_000);
  scheduler.clearAll();
});

test("a healthy-resource follower rechecks an uncommitted claim before quiet cadence", () => {
  assert.equal(followerNeedsClaimRecheck("claimed"), true);
  assert.equal(followerNeedsClaimRecheck("owner-dead"), true);
  assert.equal(followerNeedsClaimRecheck("owner-alive"), true);
  assert.equal(followerNeedsClaimRecheck("fresh"), false);
  const floorMs = 5_000;
  const planned = pollSchedule({ nowMs: NOW, floorMs, activeKey: "issues",
    dueAt: { actions: NOW, issues: NOW + floorMs, prs: Infinity, security: Infinity },
    backgroundIndex: 0 });
  assert.deepEqual(planned.due, [{ key: "actions", kind: "background" }]);
  const retry = retryPollAfterAdmissionFailure({ key: "actions", kind: "background",
    retryAt: NOW + 1000, dueAt: planned.dueAt,
    backgroundIndex: planned.backgroundIndex, previousBackgroundIndex: 0 });
  assert.equal(retry.dueAt.actions, NOW + 1000);
  assert.equal(retry.backgroundIndex, 0);
});

test("rate-limit status is shared only after the block is durably published", () => {
  const resetMs = NOW + 60_000;
  assert.deepEqual(rateLimitBlockDecision([{ ok: true }], resetMs), {
    mode: "paused",
    reason: "rate-limit",
    resetMs,
    coordinationError: false,
    failClosed: false,
  });
  for (const [results, rawReason] of [
    [[], "block-unpublished"],
    [[{ ok: false, reason: "busy" }], "busy"],
    [[{ ok: true }, { ok: false }], "block-unpublished"],
  ]) {
    const decision = rateLimitBlockDecision(results, resetMs);
    assert.equal(decision.mode, "paused");
    assert.equal(decision.coordinationError, true);
    assert.equal(decision.failClosed, true);
    assert.equal(decision.reason, rawReason);
    assert.equal("resetMs" in decision, false);
  }
  assert.equal(rateLimitBlockDecision([{ ok: true }], Number.NaN).failClosed, true);
});

test("a busy block publication stays closed, retries, and reopens only after reset probe", () => {
  const resetMs = NOW + 10_000;
  const oldEpoch = `5000:${resetMs}`;
  const newEpoch = `5000:${resetMs + 60_000}`;
  const pending = {
    key: "actions",
    failedAt: NOW,
    reason: "block-unpublished",
    blocks: [{ resource: "core", resetMs, epoch: oldEpoch }],
  };
  let publications = 0;
  const busy = retryRateLimitBlockPublication(pending, NOW, () => {
    publications += 1;
    return { ok: false, reason: "busy" };
  });
  assert.equal(busy.status, "waiting");
  assert.equal(busy.pending.reason, "busy");
  assert.equal(publications, 1);
  let dataCalls = 0;
  if (!busy.pending) dataCalls += 1;
  assert.equal(dataCalls, 0, "data ran while the shared block write was uncertain");

  const published = retryRateLimitBlockPublication(busy.pending, NOW + 500, () => {
    publications += 1;
    return { ok: true };
  });
  assert.equal(published.status, "published");
  assert.equal(published.decision.reason, "rate-limit");
  assert.equal(publications, 2);
  assert.equal(rateLimitBlockProbeRecovered(pending, {
    budgets: { core: { observedAt: NOW + 1, epoch: newEpoch } },
  }, resetMs - 1), false);
  assert.equal(rateLimitBlockProbeRecovered(pending, {
    budgets: { core: { observedAt: resetMs + 1, epoch: oldEpoch } },
  }, resetMs + 1), false);
  assert.equal(rateLimitBlockProbeRecovered(pending, {
    budgets: { core: { observedAt: resetMs + 1, epoch: newEpoch } },
  }, resetMs + 1), true);
  dataCalls += 1;
  assert.equal(dataCalls, 1, "fresh post-reset evidence did not allow later work");
});

test("cross-resource block failures stay independent and unknown evidence must publish", () => {
  let pendingByResource = mergeRateLimitBlockPublications(new Map(), "actions", [{
    resource: "core",
    resetMs: null,
    epoch: null,
  }], NOW);
  pendingByResource = mergeRateLimitBlockPublications(pendingByResource, "issues", [{
    resource: "graphql",
    resetMs: NOW + 20_000,
    epoch: `5000:${NOW + 20_000}`,
  }], NOW + 1);
  assert.equal(pendingByResource.size, 2);
  assert.equal(pendingByResource.get("core").key, "actions");
  assert.equal(pendingByResource.get("graphql").key, "issues");

  const unknown = pendingByResource.get("core");
  const freshBudget = {
    budgets: { core: {
      observedAt: NOW + 100,
      resetMs: NOW + 30_000,
      epoch: `5000:${NOW + 30_000}`,
    } },
  };
  assert.equal(
    rateLimitBlockProbeRecovered(unknown, freshBudget, NOW + 100),
    false,
    "an unknown prior epoch was treated as a proven reset",
  );
  const derived = hydrateRateLimitBlockPublication(unknown, freshBudget);
  assert.deepEqual(derived.blocks, [{
    resource: "core",
    resetMs: NOW + 30_000,
    epoch: `5000:${NOW + 30_000}`,
  }]);
  const busy = retryRateLimitBlockPublication(
    derived,
    NOW + 100,
    () => ({ ok: false, reason: "busy" }),
  );
  assert.equal(busy.status, "waiting");
  const published = retryRateLimitBlockPublication(
    busy.pending,
    NOW + 200,
    () => ({ ok: true }),
  );
  assert.equal(published.status, "published");
  assert.equal(published.decision.reason, "rate-limit");
});

test("a lease migrates into a new auth scope without sharing old state", (t) => {
  const box = sandbox(t, { authIdentity: "cleanup-only" });
  let identity = { effectiveHost: "github.com", authIdentity: "auth-before" };
  const original = createGovernorScope({
    ...identity,
    identityProvider: () => identity,
    env: { XDG_CONFIG_HOME: box.root },
    now: () => NOW,
  }).value;
  const leaseId = randomUUID();
  assert.equal(registerLease(original, lease(leaseId)).ok, true);
  assert.equal(releaseLease(original, leaseId).ok, true);

  identity = { effectiveHost: "github.com", authIdentity: "auth-after" };
  assert.equal(heartbeatLease(original, leaseId, { core: 1, graphql: 0 }, NOW).reason, "stale");
  const migrated = createGovernorScope({
    ...identity,
    identityProvider: () => identity,
    env: { XDG_CONFIG_HOME: box.root },
    now: () => NOW,
  }).value;
  assert.equal(registerLease(migrated, lease(leaseId)).ok, true);
  const oldClosedScope = createGovernorScope({
    effectiveHost: "github.com",
    authIdentity: "auth-before",
    env: { XDG_CONFIG_HOME: box.root },
    now: () => NOW,
  }).value;
  assert.equal(Object.keys(inspectGovernor(oldClosedScope, NOW).value.leases).length, 0);
  assert.deepEqual(Object.keys(inspectGovernor(migrated, NOW).value.leases), [leaseId]);
  assert.notEqual(original.path, migrated.path);
});

test("probe barriers, nonce renewal, and expired claimant takeover are bounded", (t) => {
  const box = sandbox(t);
  const first = randomUUID();
  const second = randomUUID();
  registerLease(box.scope, lease(first));
  registerLease(box.scope, lease(second));
  const claim = claimProbe(box.scope, first, NOW, "core");
  assert.equal(renewProbeClaim(box.scope, first, claim.value.nonce, NOW + 29_999, "core").value.leaseUntil, NOW + 29_999 + GOVERNOR_ACTIVE_PROBE_LEASE_MS);
  assert.equal(claimProbe(box.scope, second, NOW + 60_000, "core").value.status, "waiting");
  const takeoverAt = NOW + GOVERNOR_PROBE_LEASE_MS + 1;
  const takeover = claimProbe(box.scope, second, takeoverAt, "core");
  assert.equal(takeover.value.status, "claimed");
  assert.notEqual(takeover.value.nonce, claim.value.nonce);
});

test("probe cadence is shared while manual demand and reset make it due sooner", (t) => {
  const box = sandbox(t, { authIdentity: "probe-cadence" });
  const leaseIds = [randomUUID(), randomUUID(), randomUUID()];
  for (const leaseId of leaseIds) registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseIds[0]);

  const expectedNextAt = NOW + BUDGET_PROBE_MS;
  for (const leaseId of leaseIds) {
    assert.deepEqual(claimProbe(box.scope, leaseId, NOW + 1, "core").value, {
      status: "waiting",
      nextAt: expectedNextAt,
    });
  }
  makeProbeDue(box.scope, leaseIds[1], NOW + 2);
  const manualWinner = claimProbe(box.scope, leaseIds[1], NOW + 2, "core");
  assert.equal(manualWinner.value.status, "claimed");
  for (const leaseId of [leaseIds[0], leaseIds[2]]) {
    assert.equal(claimProbe(box.scope, leaseId, NOW + 2, "core").value.status, "waiting");
  }

  const resetBox = sandbox(t, { authIdentity: "probe-reset" });
  const resetLeaseId = randomUUID();
  const resetAt = NOW + 10_000;
  registerLease(resetBox.scope, lease(resetLeaseId));
  publishInitial(resetBox.scope, resetLeaseId, NOW, budgets(NOW, { resetMs: resetAt }));
  assert.deepEqual(claimProbe(
    resetBox.scope,
    resetLeaseId,
    resetAt + BUDGET_RESET_GRACE_MS - 1, "core").value, {
    status: "waiting",
    nextAt: resetAt + BUDGET_RESET_GRACE_MS,
  });
  assert.equal(claimProbe(
    resetBox.scope,
    resetLeaseId,
    resetAt + BUDGET_RESET_GRACE_MS, "core").value.status, "claimed");
});

test("a GraphQL-only minute claim does not poll an exhausted core observer", (t) => {
  const box = sandbox(t, { authIdentity: "probe-resource-cadence" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  const resetMs = NOW + 3_600_000;
  publishInitial(box.scope, leaseId, NOW, {
    core: { limit: 5000, used: 5000, remaining: 0, resetMs },
    graphql: { limit: 5000, used: 0, remaining: 5000, resetMs },
  });

  // Core is exhausted and not yet reset, so its observer is not due; GraphQL is.
  // Independent claims are what make that expressible -- one combined claim had
  // to choose, and choosing meant a due GraphQL sample could drag the held core
  // observer along with it.
  assert.equal(claimProbe(box.scope, leaseId, NOW + BUDGET_PROBE_MS, "core").value.status, "waiting");
  const claim = claimProbe(box.scope, leaseId, NOW + BUDGET_PROBE_MS, "graphql");
  assert.equal(claim.value.status, "claimed");
  assert.equal(claim.value.resource, "graphql");
  assert.equal(publishProbe(box.scope, leaseId, claim.value.nonce, {
    graphql: {
      source: "graphql-observer",
      budget: { limit: 5000, used: 0, remaining: 5000, resetMs },
    },
  }, NOW + BUDGET_PROBE_MS, "graphql").ok, true);
  const state = inspectGovernor(box.scope, NOW + BUDGET_PROBE_MS).value;
  assert.equal(state.observers.core.nextAt, resetMs + BUDGET_RESET_GRACE_MS);
  assert.equal(state.observers.graphql.outcome, "healthy");
});

test("the shared probe wrapper publishes once and failed probes pause only background work", async (t) => {
  const { scope } = sandbox(t);
  // This lease has a future core phase when the probe fails at NOW + 1.
  const leaseId = "00000000-0000-4000-8000-000000000001";
  registerLease(scope, lease(leaseId));
  let reads = 0;
  const refreshed = await refreshSharedBudget(scope, leaseId, null, {
    now: () => NOW,
    readBudgets: async () => { reads += 1; return budgets(); },
  });
  assert.equal(refreshed.ok, true);
  // One read per resource: observers are claimed and published independently
  // now, so a shared refresh is two refreshes that do not wait on each other.
  assert.equal(reads, RATE_RESOURCES.length);

  makeProbeDue(scope, leaseId, NOW + 1);
  const failed = await refreshSharedBudget(scope, leaseId, null, {
    now: () => NOW + 1,
    readBudgets: async () => null,
  });
  assert.equal(failed.reason, "stale");
  assert.equal(inspectGovernor(scope, NOW + 1).value.observers.graphql.outcome, "failed");

  const background = registerIntent(scope, intent(randomUUID(), leaseId, NOW + 1, {
    tab: "issues",
    costs: { core: 0, graphql: 2 },
    priority: "background",
  }));
  assert.equal(background.value.status, "paused");
  assert.equal(background.value.reason, "probe-failed");
  const coreBackground = registerIntent(scope, intent(randomUUID(), leaseId, NOW + 1, {
    tab: "security",
    costs: operationCost("tab:security"),
    priority: "background",
  }));
  assert.equal(coreBackground.value.status, "waiting");
  assert.ok(coreBackground.value.notBefore > NOW + 1);
  const active = registerIntent(scope, intent(randomUUID(), leaseId, NOW + 1, {
    tab: "issues",
    costs: { core: 0, graphql: 2 },
  }));
  assert.equal(active.value.status, "scheduled");

  const dueAt = coreBackground.value.notBefore;
  const coreDue = readIntentDecision(scope, coreBackground.value.intentId, dueAt);
  assert.equal(coreDue.value.status, "scheduled");
  assert.equal(coreDue.value.notBefore, dueAt);

  const malformedBox = sandbox(t, { authIdentity: "auth-malformed" });
  const malformedLeaseId = randomUUID();
  registerLease(malformedBox.scope, lease(malformedLeaseId));
  const malformed = await refreshSharedBudget(malformedBox.scope, malformedLeaseId, null, {
    now: () => NOW,
    readBudgets: async () => ({ core: null, graphql: null }),
  });
  assert.equal(malformed.reason, "corrupt");
  const malformedState = inspectGovernor(malformedBox.scope, NOW).value;
  assert.deepEqual(malformedState.probeClaims, { core: null, graphql: null });
  assert.equal(malformedState.observers.graphql.outcome, "failed");

  const routedBox = sandbox(t, { host: "tenant.ghe.com", authIdentity: "host-route" });
  const routedLeaseId = randomUUID();
  registerLease(routedBox.scope, lease(routedLeaseId));
  let routedHost = null;
  assert.equal((await refreshSharedBudget(routedBox.scope, routedLeaseId, null, {
    now: () => NOW,
    readBudgets: async (_signal, host) => { routedHost = host; return budgets(); },
  })).ok, true);
  assert.equal(routedHost, "tenant.ghe.com");

  const inspectionBox = sandbox(t, { authIdentity: "immediate-inspection" });
  const inspectionOwner = randomUUID();
  const inspectionWaiter = randomUUID();
  registerLease(inspectionBox.scope, lease(inspectionOwner));
  registerLease(inspectionBox.scope, lease(inspectionWaiter));
  for (const resource of RATE_RESOURCES) {
    assert.equal(claimProbe(inspectionBox.scope, inspectionOwner, NOW, resource).value.status, "claimed");
  }
  let waits = 0;
  const observedBudgets = Object.fromEntries(RATE_RESOURCES.map((resource) => [resource, {
    observedAt: NOW,
  }]));
  const inspected = await refreshSharedBudget(inspectionBox.scope, inspectionWaiter, null, {
    now: () => NOW,
    wait: async () => { waits += 1; },
    inspect: () => ({
      ok: true,
      value: {
        budgets: observedBudgets,
        observers: Object.fromEntries(RATE_RESOURCES.map((resource) => [resource, { outcome: "healthy" }])),
      },
    }),
  });
  assert.equal(inspected.value.status, "published");
  assert.equal(waits, 0);
});

test("GraphQL provider capability failure leaves an authoritative core tab ready", async (t) => {
  const box = sandbox(t, { authIdentity: "partial-provider-capability" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  const refreshed = await refreshSharedBudget(box.scope, leaseId, null, {
    now: () => NOW,
    readBudgets: async (_signal, _host, options) => {
      if (options.resources[0] === "graphql") {
        const error = new Error("GraphQL unavailable");
        error.providerCapability = "graphql-unavailable";
        throw error;
      }
      return budgets();
    },
  });
  assert.equal(refreshed.reason, "provider-capability");
  const snapshot = inspectGovernor(box.scope, NOW);
  assert.equal(governorTabControlReady(snapshot, "actions", NOW), true);
  assert.equal(governorTabControlReady(snapshot, "security", NOW), true);
  assert.equal(governorTabControlReady(snapshot, "issues", NOW), false);
  assert.equal(governorDataReady({ ok: true, value: { status: "published" } },
    snapshot, "actions", NOW), true);
});

test("a scheduled reservation cannot start while its own observer is failed", (t) => {
  const box = sandbox(t, { authIdentity: "failed-start-observer" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const scheduled = registerIntent(box.scope, intent(randomUUID(), leaseId, NOW, {
    tab: "actions", costs: operationCost("tab:actions"),
  }));
  assert.equal(scheduled.value.status, "scheduled");
  makeProbeDue(box.scope, leaseId, NOW + 1);
  const claim = claimProbe(box.scope, leaseId, NOW + 1, "core");
  assert.equal(claim.value.status, "claimed");
  failProbeClaim(box.scope, leaseId, claim.value.nonce, NOW + 1, "core");
  const started = startReservation(box.scope, scheduled.value.reservationId,
    Math.max(NOW + 1, scheduled.value.notBefore));
  assert.equal(started.value.status, "waiting");
  assert.equal(started.value.reason, "observer");
});

test("slow independent sources hold their own claim and spend one core bootstrap", async (t) => {
  const box = sandbox(t, { authIdentity: "slow-independent-sources" });
  const ownerId = randomUUID();
  const waiterId = randomUUID();
  registerLease(box.scope, lease(ownerId));
  registerLease(box.scope, lease(waiterId));
  let clock = NOW;
  let coreBootstraps = 0;
  let competingClaim = null;
  let competingAt = null;
  const resetMs = NOW + 3_600_000;
  const refreshed = await refreshSharedBudget(box.scope, ownerId, null, {
    now: () => clock,
    wait: async (ms) => { clock += ms; box.setNow(clock); },
    readBudgets: (signal, host, options) => readSharedBudgetSources(signal, host, {
      ...options,
      // The claimed GraphQL observer, not /rate_limit: it returns a settled
      // budget and the point it actually cost, rather than a free-looking
      // counter from a different endpoint.
      readGraphql: async () => {
        clock += 20_000;
        box.setNow(clock);
        return {
          budget: { limit: 5000, used: 1, remaining: 4999, resetMs },
          receivedAt: clock,
          cost: 1,
        };
      },
      readCore: async (_signal, _host, etag) => {
        clock += 20_000;
        box.setNow(clock);
        coreBootstraps += 1;
        competingAt = clock;
        competingClaim = claimProbe(box.scope, waiterId, clock, "core");
        return {
          budget: { limit: 5000, used: 1, remaining: 4999, resetMs },
          etag: etag ?? '"slow-bootstrap-v1"',
          receivedAt: clock,
        };
      },
    }),
  });
  assert.equal(refreshed.ok, true);
  assert.equal(coreBootstraps, 1);
  assert.equal(competingClaim.value.status, "waiting");
  // Measured against the moment it asked. The GraphQL observer runs on its own
  // claim afterwards and moves the clock on, which says nothing about how long
  // the core claimant was told to wait.
  assert.ok(competingClaim.value.leaseUntil > competingAt);
  assert.deepEqual(inspectGovernor(box.scope, clock).value.probeClaims, { core: null, graphql: null });
});

test("a probe owner retries nonce-safe renew, publish, and fail mutations without another API read", async (t) => {
  const publishBox = sandbox(t, { authIdentity: "publish-contention" });
  const publishLeaseId = randomUUID();
  registerLease(publishBox.scope, lease(publishLeaseId));
  let clock = NOW;
  let reads = 0;
  // Each resource owns its claim, so each retries its own mutations under its
  // own nonce. Counting per resource is what shows the retry is nonce-safe
  // rather than one resource's success covering for the other.
  const renewAttempts = Object.fromEntries(RATE_RESOURCES.map((resource) => [resource, 0]));
  const publishAttempts = Object.fromEntries(RATE_RESOURCES.map((resource) => [resource, 0]));
  const contended = Object.fromEntries(RATE_RESOURCES.map((resource) => [resource, 3]));
  const published = await refreshSharedBudget(publishBox.scope, publishLeaseId, null, {
    now: () => clock,
    wait: async (ms) => { clock += ms; publishBox.setNow(clock); },
    readBudgets: async () => { reads += 1; return budgets(clock); },
    renew: (...args) => {
      const resource = args.at(-1);
      renewAttempts[resource] += 1;
      return renewAttempts[resource] < 3 ? { ok: false, reason: "busy" } : renewProbeClaim(...args);
    },
    publish: (...args) => {
      const resource = args.at(-1);
      publishAttempts[resource] += 1;
      return publishAttempts[resource] < 3 ? { ok: false, reason: "busy" } : publishProbe(...args);
    },
  });
  assert.equal(published.ok, true);
  assert.deepEqual(renewAttempts, contended);
  assert.equal(reads, RATE_RESOURCES.length, "lock contention reran the external probe");
  assert.deepEqual(publishAttempts, contended);
  assert.deepEqual(inspectGovernor(publishBox.scope, clock).value.probeClaims, { core: null, graphql: null });

  const failBox = sandbox(t, { authIdentity: "fail-contention" });
  const failLeaseId = randomUUID();
  registerLease(failBox.scope, lease(failLeaseId));
  clock = NOW;
  const failAttempts = Object.fromEntries(RATE_RESOURCES.map((resource) => [resource, 0]));
  const failed = await refreshSharedBudget(failBox.scope, failLeaseId, null, {
    now: () => clock,
    wait: async (ms) => { clock += ms; failBox.setNow(clock); },
    readBudgets: async () => null,
    fail: (...args) => {
      const resource = args.at(-1);
      failAttempts[resource] += 1;
      return failAttempts[resource] < 3 ? { ok: false, reason: "busy" } : failProbeClaim(...args);
    },
  });
  assert.equal(failed.reason, "stale");
  assert.deepEqual(failAttempts, contended);
  const failedState = inspectGovernor(failBox.scope, clock).value;
  assert.deepEqual(failedState.probeClaims, { core: null, graphql: null });
  for (const resource of RATE_RESOURCES) {
    assert.equal(failedState.observers[resource].outcome, "failed");
  }
});

test("governor readers and mutators refresh time after a concurrent locked write", (t) => {
  const box = sandbox(t, { authIdentity: "locked-time" });
  const ownerId = randomUUID();
  const laterId = randomUUID();
  registerLease(box.scope, lease(ownerId));
  const claim = claimProbe(box.scope, ownerId, NOW, "core");
  assert.equal(claim.value.status, "claimed");

  // Model a caller that captured NOW before waiting for the lock. By the time
  // it acquires the lock, another process has persisted a lease at the newer
  // shared clock. Both a read and a mutation must validate against that fresh
  // locked time instead of rejecting the valid lease as future-dated.
  const committedAt = NOW + 25;
  box.setNow(committedAt);
  assert.equal(registerLease(box.scope, lease(laterId, committedAt)).ok, true);

  const inspected = inspectGovernor(box.scope, NOW);
  assert.equal(inspected.ok, true);
  assert.deepEqual(Object.keys(inspected.value.leases).sort(), [laterId, ownerId].sort());
  assert.equal(renewProbeClaim(box.scope, ownerId, claim.value.nonce, NOW, "core").ok, true);
});

test("probe drain and renewal failures release only their own barrier", async (t) => {
  const drainBox = sandbox(t, { authIdentity: "drain-failure" });
  const drainLeaseId = randomUUID();
  registerLease(drainBox.scope, lease(drainLeaseId));
  publishInitial(drainBox.scope, drainLeaseId);
  const grant = registerIntent(drainBox.scope, intent(randomUUID(), drainLeaseId)).value;
  startReservation(drainBox.scope, grant.reservationId, grant.notBefore);
  makeProbeDue(drainBox.scope, drainLeaseId, grant.notBefore + 1);
  const readResources = [];
  const drainFailure = await refreshSharedBudget(drainBox.scope, drainLeaseId, null, {
    now: () => grant.notBefore + 1,
    inspect: () => ({ ok: false, reason: "busy" }),
    readBudgets: async (_signal, _host, options) => { readResources.push(...options.resources); return budgets(); },
  });
  // The started reservation charges core, so core is the observer that drains,
  // and its drain is the one that fails. GraphQL has nothing outstanding and
  // publishes on its own claim -- the released barrier is core's alone, and the
  // failed lane never reached its read.
  assert.equal(drainFailure.ok, true);
  assert.deepEqual(readResources, ["graphql"]);
  const drained = inspectGovernor(drainBox.scope, grant.notBefore + 1).value;
  assert.deepEqual(drained.probeClaims, { core: null, graphql: null });
  assert.equal(drained.observers.core.outcome, "failed");
  assert.equal(drained.observers.graphql.outcome, "healthy");

  const renewalBox = sandbox(t, { authIdentity: "renewal-failure" });
  const renewalLeaseId = randomUUID();
  registerLease(renewalBox.scope, lease(renewalLeaseId));
  const renewalFailure = await refreshSharedBudget(renewalBox.scope, renewalLeaseId, null, {
    now: () => NOW,
    renew: () => ({ ok: false, reason: "stale" }),
  });
  assert.equal(renewalFailure.reason, "stale");
  assert.deepEqual(inspectGovernor(renewalBox.scope, NOW).value.probeClaims, { core: null, graphql: null });

  const successorBox = sandbox(t, { authIdentity: "renewal-successor" });
  const formerOwnerId = randomUUID();
  const successorId = randomUUID();
  registerLease(successorBox.scope, lease(formerOwnerId));
  registerLease(successorBox.scope, lease(successorId));
  let clock = NOW;
  let successorClaim;
  const superseded = await refreshSharedBudget(successorBox.scope, formerOwnerId, null, {
    now: () => clock,
    renew: (...args) => {
      // Core's claim is the one being superseded. GraphQL renews on its own
      // claim afterwards and must not overwrite what the successor took.
      if (args.at(-1) === "core") {
        clock = NOW + GOVERNOR_PROBE_LEASE_MS + 1;
        successorClaim = claimProbe(successorBox.scope, successorId, clock, "core");
      }
      return { ok: false, reason: "stale" };
    },
  });
  assert.equal(superseded.reason, "stale");
  assert.equal(successorClaim.value.status, "claimed");
  assert.equal(inspectGovernor(successorBox.scope, clock).value.probeClaims.core.nonce, successorClaim.value.nonce);
});

test("manual probe demand coalesces until reset changes the epoch", (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  const first = publishInitial(scope, leaseId, NOW, budgets(NOW, { remaining: 1000 }));
  const epoch = first.epochs.core;
  const initial = requestManualProbe(scope, leaseId, epoch, NOW, NOW);
  const repeated = requestManualProbe(scope, leaseId, epoch, NOW, NOW);
  assert.equal(initial.value.status, "pending");
  assert.equal(repeated.value.status, "pending");

  const claim = claimProbe(scope, leaseId, NOW + 1, "core");
  publishProbe(scope, leaseId, claim.value.nonce, budgets(NOW + 1, {
    remaining: 1000,
    resetMs: NOW + 3_600_000,
  }), NOW + 1, "core");
  assert.equal(requestManualProbe(scope, leaseId, epoch, NOW, NOW + 1).value.status, "satisfied");

  const resetAt = NOW + 3_600_000;
  const resetClaim = claimNow(scope, leaseId, NOW + 2);
  publishProbe(scope, leaseId, resetClaim.value.nonce, budgets(NOW + 2, { remaining: 5000, resetMs: resetAt + 3_600_000 }), NOW + 2, "core");
  assert.equal(inspectGovernor(scope, NOW + 2).value.manualProbe, null);
});

test("forced refresh keeps a blocked core observer at reset plus grace", (t) => {
  const box = sandbox(t, { authIdentity: "blocked-forced-refresh" });
  const leaseId = randomUUID();
  const resetMs = NOW + 3_600_000;
  registerLease(box.scope, lease(leaseId));
  const published = publishInitial(box.scope, leaseId, NOW, budgets(NOW, { resetMs }));
  assert.equal(recordResourceBlock(box.scope, "core", resetMs, "rate-limit").ok, true);
  assert.equal(requestManualProbe(
    box.scope,
    leaseId,
    published.epochs.core,
    NOW,
    NOW + 1,
  ).ok, true);
  const state = inspectGovernor(box.scope, NOW + 1).value;
  assert.equal(state.observers.core.nextAt, resetMs + BUDGET_RESET_GRACE_MS);
  // Core is blocked through its reset, so its observer is not claimable early --
  // and GraphQL, which has nothing wrong with it, still is. That separation is
  // what independent claims buy.
  assert.equal(claimProbe(box.scope, leaseId, NOW + 1, "core").value.status, "waiting");
  const earlyClaim = claimProbe(box.scope, leaseId, NOW + 1, "graphql");
  assert.equal(earlyClaim.value.status, "claimed");
  assert.equal(earlyClaim.value.resource, "graphql");
});

test("successful probes preserve live same-epoch blocks and clear proven ones", (t) => {
  const box = sandbox(t, { authIdentity: "block-persistence" });
  const leaseId = randomUUID();
  const resetMs = NOW + 3_600_000;
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId, NOW, budgets(NOW, { resetMs }));

  const blockUntil = NOW + 30_000;
  assert.equal(recordResourceBlock(box.scope, "core", blockUntil, "rate-limit").ok, true);
  const sameEpochClaim = claimNow(box.scope, leaseId, NOW + 1);
  assert.equal(publishProbe(box.scope, leaseId, sameEpochClaim.value.nonce, budgets(NOW + 1, {
    resetMs,
  }), NOW + 1, "core").ok, true);
  let state = inspectGovernor(box.scope, NOW + 1).value;
  assert.equal(state.budgets.core.blockUntil, blockUntil);
  assert.equal(state.budgets.core.blockReason, "rate-limit");
  assert.equal(registerIntent(box.scope, intent(randomUUID(), leaseId, NOW + 1)).value.reason, "rate-limit");

  box.setNow(blockUntil);
  const expiredClaim = claimNow(box.scope, leaseId, blockUntil);
  assert.equal(publishProbe(box.scope, leaseId, expiredClaim.value.nonce, budgets(blockUntil, {
    resetMs,
  }), blockUntil, "core").ok, true);
  state = inspectGovernor(box.scope, blockUntil).value;
  assert.equal(state.budgets.core.blockUntil, null);
  assert.equal(state.budgets.core.blockReason, null);

  const secondBlockUntil = blockUntil + 30_000;
  assert.equal(recordResourceBlock(box.scope, "core", secondBlockUntil, "abuse-limit").ok, true);
  const resetClaim = claimNow(box.scope, leaseId, blockUntil + 1);
  assert.equal(publishProbe(box.scope, leaseId, resetClaim.value.nonce, budgets(blockUntil + 1, {
    resetMs: resetMs + 3_600_000,
  }), blockUntil + 1, "core").ok, true);
  state = inspectGovernor(box.scope, blockUntil + 1).value;
  assert.equal(state.budgets.core.blockUntil, null);
  assert.equal(state.budgets.core.blockReason, null);
});

test("planned-to-start revalidation fails closed after stale budget, block, or scope migration", (t) => {
  const box = sandbox(t);
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const staleGrant = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
  assert.equal(startReservation(box.scope, staleGrant.reservationId, NOW + BUDGET_SNAPSHOT_TTL_MS + 1).reason, "stale");
  assert.equal(inspectGovernor(box.scope, NOW + BUDGET_SNAPSHOT_TTL_MS + 1).value.reservations[staleGrant.reservationId], undefined);

  const freshAt = NOW + BUDGET_SNAPSHOT_TTL_MS + 2;
  box.setNow(freshAt);
  heartbeatLease(box.scope, leaseId, { core: 1, graphql: 0 }, freshAt);
  const claim = claimProbe(box.scope, leaseId, freshAt, "core");
  publishProbe(box.scope, leaseId, claim.value.nonce, budgets(freshAt), freshAt, "core");
  const blockedGrant = registerIntent(box.scope, intent(randomUUID(), leaseId, freshAt)).value;
  recordResourceBlock(box.scope, "core", freshAt + 60_000, "rate-limit");
  assert.equal(startReservation(box.scope, blockedGrant.reservationId, blockedGrant.notBefore).reason, "stale");

  let identity = { effectiveHost: "github.com", authIdentity: "auth-a" };
  const migrated = createGovernorScope({
    ...identity,
    identityProvider: () => identity,
    env: { XDG_CONFIG_HOME: box.root },
    now: () => freshAt,
  }).value;
  identity = { effectiveHost: "github.com", authIdentity: "auth-b" };
  assert.equal(inspectGovernor(migrated, freshAt).reason, "stale");
});

test("a just-created shared-lane grant reports pane count without persisting UI fields", (t) => {
  const box = sandbox(t, { authIdentity: "transient-sharing" });
  const leaseIds = Array.from({ length: 4 }, () => randomUUID());
  for (const leaseId of leaseIds) assert.equal(registerLease(box.scope, lease(leaseId)).ok, true);
  publishInitial(box.scope, leaseIds[0]);

  const first = registerIntent(box.scope, intent(randomUUID(), leaseIds[0], NOW, {
    tab: "security",
    costs: { core: 6, graphql: 0 },
  })).value;
  assert.equal(first.status, "scheduled");
  const second = registerIntent(box.scope, intent(randomUUID(), leaseIds[1])).value;
  assert.equal(second.status, "scheduled");
  assert.equal(second.waitCause, "shared-lane");
  assert.equal(second.sharingCount, 4);
  assert.deepEqual(second.sharingOwnerLeaseIds, [leaseIds[0]]);

  const persisted = inspectGovernor(box.scope, NOW).value.reservations[second.reservationId];
  assert.equal(Object.hasOwn(persisted, "waitCause"), false);
  assert.equal(Object.hasOwn(persisted, "sharingCount"), false);
  assert.equal(Object.hasOwn(persisted, "sharingOwnerLeaseIds"), false);
  const reread = readIntentDecision(box.scope, second.intentId, NOW).value;
  assert.equal(reread.waitCause, undefined, "another process gets a safe false negative");
  const retained = readIntentDecision(box.scope, second.intentId, NOW, second).value;
  assert.equal(retained.waitCause, "shared-lane", "the owning pane retains its local evidence on resume");
  assert.equal(retained.sharingCount, 4);
  assert.deepEqual(retained.sharingOwnerLeaseIds, [leaseIds[0]]);
  const mismatched = readIntentDecision(box.scope, second.intentId, NOW, { ...second, intentId: randomUUID() }).value;
  assert.equal(mismatched.waitCause, undefined, "provenance cannot move to another intent");
  registerLease(box.scope, lease(leaseIds[0], NOW, { expiresAt: NOW + 1 }));
  box.setNow(NOW + 2);
  assert.equal(registerLease(box.scope, lease(randomUUID(), NOW + 2)).ok, true);
  assert.equal(Object.keys(inspectGovernor(box.scope, NOW + 2).value.leases).length, 4,
    "replacement pane keeps the count unchanged so expiry checks the actual owner");
  const expired = readIntentDecision(box.scope, second.intentId, NOW + 2, { ...retained, intentId: second.intentId }).value;
  assert.equal(expired.waitCause, undefined, "an expired lane owner invalidates retained provenance");
  const afterResume = inspectGovernor(box.scope, NOW + 2).value.reservations[second.reservationId];
  assert.equal(Object.hasOwn(afterResume, "waitCause"), false, "resume must not persist UI provenance");
});

test("planned reservations revalidate expiry, epoch, probe barrier, and capacity", (t) => {
  function planned(authIdentity, remaining = 5000) {
    const box = sandbox(t, { authIdentity });
    const leaseId = randomUUID();
    registerLease(box.scope, lease(leaseId));
    publishInitial(box.scope, leaseId, NOW, budgets(NOW, { remaining }));
    const grant = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
    assert.equal(grant.status, "scheduled");
    return { ...box, leaseId, grant };
  }

  const expiring = planned("expiry");
  assert.equal(
    startReservation(expiring.scope, expiring.grant.reservationId, NOW + GOVERNOR_LEASE_TTL_MS).reason,
    "stale",
  );
  assert.equal(
    inspectGovernor(expiring.scope, NOW + GOVERNOR_LEASE_TTL_MS).value.reservations[expiring.grant.reservationId],
    undefined,
  );

  const epoch = planned("epoch");
  const epochClaim = claimNow(epoch.scope, epoch.leaseId, NOW + 1);
  assert.equal(publishProbe(epoch.scope, epoch.leaseId, epochClaim.value.nonce, budgets(NOW + 1, {
    resetMs: NOW + 7_200_000,
  }), NOW + 1, "core").ok, true);
  assert.equal(startReservation(epoch.scope, epoch.grant.reservationId, epoch.grant.notBefore).reason, "stale");

  const barrier = planned("barrier");
  claimNow(barrier.scope, barrier.leaseId, NOW + 1);
  const barred = startReservation(barrier.scope, barrier.grant.reservationId, barrier.grant.notBefore);
  assert.equal(barred.value.status, "waiting");
  assert.equal(barred.value.reason, "probe");
  assert.equal(
    inspectGovernor(barrier.scope, barrier.grant.notBefore).value.reservations[barrier.grant.reservationId].status,
    "scheduled",
  );

  const capacity = planned("capacity");
  const capacityClaim = claimNow(capacity.scope, capacity.leaseId, NOW + 1);
  assert.equal(publishProbe(capacity.scope, capacity.leaseId, capacityClaim.value.nonce, budgets(NOW + 1, {
    remaining: 1001,
  }), NOW + 1, "core").ok, true);
  assert.equal(startReservation(capacity.scope, capacity.grant.reservationId, capacity.grant.notBefore).reason, "stale");
});

test("start re-resolves current scope while the governor lock is held", (t) => {
  const box = sandbox(t);
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const grant = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
  let checks = 0;
  const drifting = createGovernorScope({
    effectiveHost: "github.com",
    authIdentity: "auth-a",
    identityProvider: () => {
      checks += 1;
      return { effectiveHost: "github.com", authIdentity: checks === 1 ? "auth-a" : "auth-b" };
    },
    env: { XDG_CONFIG_HOME: box.root },
    now: () => grant.notBefore,
  }).value;
  assert.equal(startReservation(drifting, grant.reservationId, grant.notBefore).reason, "stale");
  assert.equal(checks, 2, "scope must be checked before and after lock acquisition");
  assert.equal(inspectGovernor(box.scope, grant.notBefore).value.reservations[grant.reservationId].status, "scheduled");
});

test("probe watermark retires only completions whose ordering is certain", (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId);

  const before = registerIntent(scope, intent(randomUUID(), leaseId)).value;
  startReservation(scope, before.reservationId, before.notBefore);
  completeReservation(scope, before.reservationId, { outcome: "measured-success", actualCost: { core: 1, graphql: 0 } }, before.notBefore + 1);
  const claimAt = before.notBefore + 2;
  const claim = claimNow(scope, leaseId, claimAt);

  assert.equal(publishProbe(scope, leaseId, claim.value.nonce, budgets(claimAt), claimAt + 1, "core").ok, true);
  assert.equal(inspectGovernor(scope, claimAt + 1).value.reservations[before.reservationId], undefined);

  const overlap = registerIntent(scope, intent(randomUUID(), leaseId, claimAt + 1)).value;
  startReservation(scope, overlap.reservationId, overlap.notBefore);
  const overlapClaim = claimNow(scope, leaseId, overlap.notBefore + 1);
  completeReservation(scope, overlap.reservationId, { outcome: "timeout", actualCost: { core: 0, graphql: 0 } }, overlap.notBefore + 2);
  publishProbe(scope, leaseId, overlapClaim.value.nonce, budgets(overlap.notBefore + 2), overlap.notBefore + 2, "core");
  assert.equal(inspectGovernor(scope, overlap.notBefore + 2).value.reservations[overlap.reservationId].status, "completed");

  const sameMillisecond = registerIntent(scope, intent(randomUUID(), leaseId, overlap.notBefore + 3)).value;
  startReservation(scope, sameMillisecond.reservationId, sameMillisecond.notBefore);
  const sameClaimAt = sameMillisecond.notBefore + 1;
  const sameClaim = claimNow(scope, leaseId, sameClaimAt);
  completeReservation(scope, sameMillisecond.reservationId, {
    outcome: "measured-success",
    actualCost: { core: 1, graphql: 0 },
  }, sameClaimAt);
  publishProbe(scope, leaseId, sameClaim.value.nonce, budgets(sameClaimAt + 1), sameClaimAt + 1, "core");
  assert.equal(
    inspectGovernor(scope, sameClaimAt + 1).value.reservations[sameMillisecond.reservationId].status,
    "completed",
    "same-millisecond completion order is uncertain and must stay charged",
  );
});

test("a used-counter reset starts a new epoch and carries a straddling request", (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  const resetMs = NOW + 3_600_000;
  const first = publishInitial(scope, leaseId, NOW, budgets(NOW, { remaining: 4900, resetMs }));
  const grant = registerIntent(scope, intent(randomUUID(), leaseId)).value;
  startReservation(scope, grant.reservationId, grant.notBefore);

  const claimAt = grant.notBefore + 1;
  const claim = claimNow(scope, leaseId, claimAt);
  const resetBudgets = {
    core: { limit: 5000, remaining: 4950, used: 50, resetMs: resetMs + 1 },
    graphql: { limit: 5000, remaining: 4950, used: 50, resetMs: resetMs + 1 },
  };
  const published = publishProbe(scope, leaseId, claim.value.nonce, resetBudgets, claimAt, "core");
  assert.notEqual(published.value.epochs.core, first.epochs.core);
  const carried = inspectGovernor(scope, claimAt).value.reservations[grant.reservationId];
  assert.equal(carried.status, "started");
  assert.equal(carried.epochs.core, first.epochs.core);

  const rollbackGrant = registerIntent(scope, intent(randomUUID(), leaseId, claimAt)).value;
  assert.equal(rollbackGrant.status, "scheduled");
  assert.equal(rollbackGrant.epochs.core, published.value.epochs.core);
  assert.equal(startReservation(scope, rollbackGrant.reservationId, rollbackGrant.notBefore).value.status, "started");
});

test("a near-timeout request drain renews one probe claimant without takeover", async (t) => {
  const { scope } = sandbox(t, { authIdentity: "near-timeout" });
  const ownerId = randomUUID();
  const waiterId = randomUUID();
  registerLease(scope, lease(ownerId));
  registerLease(scope, lease(waiterId));
  publishInitial(scope, ownerId);
  const grant = registerIntent(scope, intent(randomUUID(), ownerId)).value;
  assert.equal(startReservation(scope, grant.reservationId, grant.notBefore).value.status, "started");

  let clock = grant.notBefore + 1;
  let waits = 0;
  makeProbeDue(scope, ownerId, clock);
  let probeReads = 0;
  const refreshed = await refreshSharedBudget(scope, ownerId, null, {
    now: () => clock,
    wait: async (ms) => { waits += 1; clock += ms; },
    readBudgets: async (_signal, _host, options) => {
      probeReads += 1;
      // The owner holds the claim for whichever resource is in flight, so a
      // waiter is told to wait rather than taking it over. Checking the
      // resource being read, not core specifically, is what makes this true of
      // each observer rather than of whichever one happens to go second.
      for (const resource of options.resources) {
        const takeover = claimProbe(scope, waiterId, clock, resource);
        assert.equal(takeover.value.status, "waiting", resource);
        assert.ok(takeover.value.leaseUntil > clock, resource);
      }
      return budgets(clock);
    },
  });

  assert.equal(refreshed.ok, true);
  // One read per resource: the observers refresh independently now.
  assert.equal(probeReads, RATE_RESOURCES.length);
  assert.equal(waits, GOVERNOR_PROBE_DRAIN_MS / 100);
  assert.equal(clock, grant.notBefore + 1 + GOVERNOR_PROBE_DRAIN_MS);
  const state = inspectGovernor(scope, clock).value;
  assert.deepEqual(state.probeClaims, { core: null, graphql: null });
  assert.equal(state.reservations[grant.reservationId].status, "started");
});

test("a dead request owner stays charged without delaying later probes", async (t) => {
  const box = sandbox(t, { authIdentity: "dead-request-owner" });
  const deadLeaseId = randomUUID();
  registerLease(box.scope, lease(deadLeaseId));
  const resetMs = NOW + 3_600_000;
  publishInitial(box.scope, deadLeaseId, NOW, budgets(NOW, { resetMs }));
  const grant = registerIntent(box.scope, intent(randomUUID(), deadLeaseId)).value;
  assert.equal(startReservation(box.scope, grant.reservationId, grant.notBefore).value.status, "started");

  let clock = NOW + GOVERNOR_LEASE_TTL_MS + 1;
  box.setNow(clock);
  const ownerId = randomUUID();
  registerLease(box.scope, lease(ownerId, clock));
  makeProbeDue(box.scope, ownerId, clock);
  let waits = 0;
  const refreshed = await refreshSharedBudget(box.scope, ownerId, null, {
    now: () => clock,
    wait: async (ms) => { waits += 1; clock += ms; box.setNow(clock); },
    readBudgets: async () => budgets(clock, { resetMs }),
  });

  assert.equal(refreshed.ok, true);
  assert.equal(waits, 0);
  const state = inspectGovernor(box.scope, clock).value;
  assert.equal(state.leases[deadLeaseId], undefined);
  assert.equal(state.reservations[grant.reservationId].status, "started");
});

test("clean probe samples persist the shared external-spend factor", (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId);
  const security = registerIntent(scope, intent(randomUUID(), leaseId, NOW, {
    tab: "security",
    costs: { core: 6, graphql: 0 },
  })).value;
  startReservation(scope, security.reservationId, security.notBefore);
  completeReservation(scope, security.reservationId, {
    outcome: "measured-success",
    actualCost: { core: 6, graphql: 0 },
  }, security.notBefore + 1);
  const claimAt = security.notBefore + 2;
  const claim = claimNow(scope, leaseId, claimAt);
  const next = budgets(claimAt, { resetMs: NOW + 3_600_000 });
  next.core.used = 12;
  next.core.remaining = 4988;
  publishProbe(scope, leaseId, claim.value.nonce, next, claimAt, "core");
  assert.equal(inspectGovernor(scope, claimAt).value.budgets.core.lastExternalFactor, 2);
});

test("OBS-REGRESS-01: a newer observer restores the earlier core window and grants work", (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  const resetMs = NOW + 33 * 60_000;
  assert.equal(registerLease(scope, lease(leaseId)).ok, true);
  publishInitial(scope, leaseId, NOW, budgets(NOW, { remaining: 4677, resetMs }));

  for (const [at, remaining, reset] of [
    [NOW + 60_000, 5000, NOW + 60_000 + 3_599_000],
    [NOW + 120_000, 4670, resetMs],
  ]) {
    if (at === NOW + 120_000) {
      // A fresh GraphQL publication puts its next check in the future, so
      // only the backwards core window change can pull it forward again.
      const graphqlAt = at - 1000;
      const claim = claimProbe(scope, leaseId, graphqlAt, "graphql");
      assert.equal(claim.value.status, "claimed");
      assert.equal(publishProbe(scope, leaseId, claim.value.nonce,
        budgets(graphqlAt, { remaining: 4670, resetMs }), graphqlAt, "graphql").ok, true);
      assert.ok(inspectGovernor(scope, graphqlAt).value.observers.graphql.nextAt > at);
    }
    assert.equal(heartbeatLease(scope, leaseId, { core: 1, graphql: 0 }, at).ok, true);
    const claim = claimProbe(scope, leaseId, at, "core");
    assert.equal(claim.value.status, "claimed");
    assert.equal(publishProbe(scope, leaseId, claim.value.nonce,
      budgets(at, { remaining, resetMs: reset }), at, "core").ok, true);
  }
  const state = inspectGovernor(scope, NOW + 120_000).value;
  assert.equal(state.budgets.core.resetMs, resetMs);
  assert.equal(state.budgets.core.used, 330);
  assert.equal(state.observers.core.outcome, "healthy");
  assert.ok(state.observers.graphql.nextAt <= NOW + 120_000);
  const graphqlClaim = claimProbe(scope, leaseId, NOW + 120_000, "graphql");
  assert.equal(graphqlClaim.ok, true);
  assert.equal(graphqlClaim.value.status, "claimed");
  const grant = registerIntent(scope, intent(randomUUID(), leaseId, NOW + 121_000), NOW + 121_000);
  assert.equal(grant.ok, true);
  assert.equal(grant.value.status, "scheduled");
});

test("OBS-REGRESS-02: response headers cannot move the core window backwards", (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId);
  const before = inspectGovernor(scope, NOW).value;
  const grant = registerIntent(scope, intent(randomUUID(), leaseId)).value;
  assert.equal(startReservation(scope, grant.reservationId, grant.notBefore).value.status, "started");
  const at = grant.notBefore + 1;
  const settled = settleReservationWithBudgetObservations(scope, leaseId, grant.reservationId, {
    outcome: "measured-success",
    actualCosts: { core: 1, graphql: 0 },
    observations: [{ resource: "core", source: "response-header", receivedAt: at,
      limit: 5000, used: 330, remaining: 4670, resetMs: before.budgets.core.resetMs - 60_000, cost: 1 }],
  }, at);
  assert.equal(settled.ok, true);
  const after = inspectGovernor(scope, at).value;
  assert.equal(after.budgets.core.resetMs, before.budgets.core.resetMs);
  assert.equal(after.epochs.core, before.epochs.core);
});

test("OBS-REGRESS-03: a backwards observer reading must be newer than stored evidence", (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId);
  const before = inspectGovernor(scope, NOW).value.budgets.core;
  const claim = claimNow(scope, leaseId, NOW + 1);
  const result = publishProbe(scope, leaseId, claim.value.nonce, {
    core: { source: "core-observer", receivedAt: before.observedAt,
      budget: { limit: 5000, used: 330, remaining: 4670, resetMs: before.resetMs - 60_000 } },
  }, NOW + 1, "core");
  assert.deepEqual(result, { ok: false, reason: "probe-failed" });
  assert.deepEqual(inspectGovernor(scope, NOW + 1).value.budgets.core, before);
});

test("OBS-REGRESS-04: an invalid observer reading fails the check and schedules retry", async (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  const result = await refreshResourceBudget(scope, leaseId, null, "core", {
    now: () => NOW,
    readBudgets: async () => budgets(NOW, { resetMs: NOW }),
  });
  assert.deepEqual(result, { ok: false, reason: "probe-failed" });
  const state = inspectGovernor(scope, NOW).value;
  assert.equal(state.observers.core.outcome, "failed");
  assert.equal(state.observers.core.nextAt, NOW + 60_000);
  assert.equal(state.probeClaims.core, null);
});

test("OBS-REGRESS-06: a newer GraphQL observer reading may move its window backwards", (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId);
  const before = inspectGovernor(scope, NOW).value.budgets.graphql;
  const at = NOW + 60_000;
  assert.equal(heartbeatLease(scope, leaseId, { core: 1, graphql: 0 }, at).ok, true);
  const claim = claimProbe(scope, leaseId, at, "graphql");
  assert.equal(claim.value.status, "claimed");
  // GitHub can report the same window with a reset one second earlier.
  const published = publishProbe(scope, leaseId, claim.value.nonce,
    budgets(at, { remaining: 4999, resetMs: before.resetMs - 1000 }), at, "graphql");
  assert.equal(published.ok, true);
  const state = inspectGovernor(scope, at).value;
  assert.equal(state.budgets.graphql.resetMs, before.resetMs - 1000);
  assert.equal(state.budgets.graphql.used, 1);
  assert.equal(state.observers.graphql.outcome, "healthy");
});

test("OBS-REGRESS-07: the shared refresh reports a failed check when both readings are rejected", async (t) => {
  const { scope } = sandbox(t);
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  const result = await refreshSharedBudget(scope, leaseId, null, {
    now: () => NOW,
    readBudgets: async () => budgets(NOW, { resetMs: NOW }),
  });
  assert.deepEqual(result, { ok: false, reason: "probe-failed" });
  const state = inspectGovernor(scope, NOW).value;
  assert.equal(state.observers.graphql.outcome, "failed");
  assert.equal(state.observers.core.outcome, "failed");
});

test("rate_limit publication updates GraphQL but never overwrites authoritative core", (t) => {
  const { scope } = sandbox(t, { authIdentity: "source-precedence" });
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId);
  const before = inspectGovernor(scope, NOW).value;
  const claim = claimNow(scope, leaseId, NOW + 1);
  const laterReset = before.budgets.core.resetMs + 1;
  const claimed = inspectGovernor(scope, NOW + 1).value;
  const rejected = publishProbe(scope, leaseId, claim.value.nonce, {
    core: {
      source: "graphql-observer",
      budget: { limit: 5000, used: 0, remaining: 5000, resetMs: laterReset },
    },
  }, NOW + 1, "core");
  assert.equal(rejected.reason, "corrupt");
  let state = inspectGovernor(scope, NOW + 1).value;
  assert.deepEqual(state.observers.core, claimed.observers.core);
  assert.deepEqual(state.budgets.graphql, claimed.budgets.graphql);

  const published = publishProbe(scope, leaseId, claim.value.nonce, {
    core: {
      source: "core-observer",
      budget: {
        limit: 5000,
        used: before.budgets.core.used,
        remaining: before.budgets.core.remaining,
        resetMs: before.budgets.core.resetMs,
      },
    },
  }, NOW + 1, "core");
  assert.equal(published.ok, true);

  // The GraphQL counter moves on its own claim, published by the only source
  // entitled to establish it.
  const graphqlClaim = claimProbe(scope, leaseId, NOW + 1, "graphql");
  assert.equal(graphqlClaim.value.status, "claimed");
  assert.equal(publishProbe(scope, leaseId, graphqlClaim.value.nonce, {
    graphql: {
      source: "graphql-observer",
      budget: { limit: 5000, used: 20, remaining: 4980, resetMs: laterReset },
    },
  }, NOW + 1, "graphql").ok, true);
  state = inspectGovernor(scope, NOW + 1).value;
  assert.equal(state.budgets.core.resetMs, before.budgets.core.resetMs);
  assert.equal(state.budgets.core.source, "core-observer");
  assert.equal(state.observers.core.outcome, "healthy");
  assert.equal(state.observers.core.at, NOW + 1);
  assert.equal(state.budgets.graphql.used, 20);
  assert.equal(state.budgets.graphql.source, "graphql-observer");
});

test("a lagging same-epoch observer refreshes core without increasing capacity", (t) => {
  const { scope } = sandbox(t, { authIdentity: "lagging-core-observer" });
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  const resetMs = NOW + 3_600_000;
  publishInitial(scope, leaseId, NOW, budgets(NOW, { remaining: 4990, resetMs }));

  const observedAt = NOW + BUDGET_SNAPSHOT_TTL_MS + 1;
  const claim = claimProbe(scope, leaseId, observedAt, "core");
  assert.equal(claim.value.status, "claimed");
  const published = publishProbe(scope, leaseId, claim.value.nonce, {
    core: {
      source: "core-observer",
      budget: { limit: 5000, used: 7, remaining: 4993, resetMs },
    },
    graphql: {
      source: "graphql-observer",
      budget: { limit: 5000, used: 0, remaining: 5000, resetMs },
    },
  }, observedAt, "core");

  assert.equal(published.ok, true);
  const result = inspectGovernor(scope, observedAt);
  assert.equal(result.value.budgets.core.used, 10);
  assert.equal(result.value.budgets.core.remaining, 4990);
  assert.equal(result.value.budgets.core.observedAt, observedAt);
  assert.equal(result.value.budgets.core.source, "core-observer");
  assert.equal(governorHealth(result, observedAt).status, "healthy");
  assert.equal(governorHealth({ ok: false, reason: "busy" }).status, "unavailable (busy)");
  assert.equal(governorHealth(undefined).status, "unavailable (unknown)");
});

test("atomic response settlement applies monotonic headers without clearing owner-only state", (t) => {
  const { scope } = sandbox(t, { authIdentity: "atomic-observation" });
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId);
  const initial = inspectGovernor(scope, NOW).value.budgets.core;
  recordResourceBlock(scope, "core", initial.resetMs, "rate-limit");
  requestManualProbe(scope, leaseId, initial.epoch, initial.observedAt, NOW);
  const grant = registerIntent(scope, intent(randomUUID(), leaseId)).value;
  assert.equal(startReservation(scope, grant.reservationId, grant.notBefore).ok, false,
    "a live block must prevent a fresh reservation");

  const openBox = sandbox(t, { authIdentity: "atomic-observation-open" });
  const openLeaseId = randomUUID();
  registerLease(openBox.scope, lease(openLeaseId));
  publishInitial(openBox.scope, openLeaseId);
  const openInitial = inspectGovernor(openBox.scope, NOW).value.budgets.core;
  const openGrant = registerIntent(openBox.scope, intent(randomUUID(), openLeaseId)).value;
  startReservation(openBox.scope, openGrant.reservationId, openGrant.notBefore);
  openBox.setNow(openGrant.notBefore);
  recordResourceBlock(openBox.scope, "core", openInitial.resetMs, "rate-limit");
  requestManualProbe(openBox.scope, openLeaseId, openInitial.epoch, openInitial.observedAt, openGrant.notBefore);
  const settledAt = openGrant.notBefore + 1;
  const settled = settleReservationWithBudgetObservations(
    openBox.scope,
    openLeaseId,
    openGrant.reservationId,
    {
      outcome: "measured-success",
      actualCosts: { core: 1, graphql: 0 },
      observations: [{
        resource: "core",
        limit: 5000,
        used: 1,
        remaining: 4999,
        resetMs: openInitial.resetMs,
        receivedAt: settledAt,
        source: "response-header",
        cost: 1,
      }],
    },
    settledAt,
  );
  assert.equal(settled.ok, true);
  let state = inspectGovernor(openBox.scope, settledAt).value;
  assert.equal(state.budgets.core.used, 1);
  assert.equal(state.budgets.core.source, "response-header");
  assert.equal(state.budgets.core.blockReason, "rate-limit");
  assert.equal(state.manualProbe.satisfiedAt, null);
  assert.deepEqual(state.reservations[openGrant.reservationId].accountedCosts, { core: 1, graphql: 0 });

  const orderBox = sandbox(t, { authIdentity: "atomic-observation-order" });
  const orderLeaseId = randomUUID();
  registerLease(orderBox.scope, lease(orderLeaseId));
  publishInitial(orderBox.scope, orderLeaseId, NOW, budgets(NOW, { remaining: 4999 }));
  const orderInitial = inspectGovernor(orderBox.scope, NOW).value.budgets.core;
  const staleGrant = registerIntent(orderBox.scope, intent(randomUUID(), orderLeaseId)).value;
  startReservation(orderBox.scope, staleGrant.reservationId, staleGrant.notBefore);
  const staleAt = staleGrant.notBefore + 1;
  assert.equal(settleReservationWithBudgetObservations(orderBox.scope, orderLeaseId, staleGrant.reservationId, {
    outcome: "measured-success",
    actualCosts: { core: 1, graphql: 0 },
    observations: [{
      resource: "core", limit: 5000, used: 0, remaining: 5000,
      resetMs: orderInitial.resetMs, receivedAt: staleAt, source: "response-header", cost: 1,
    }],
  }, staleAt).ok, true);
  orderBox.setNow(staleAt);
  state = inspectGovernor(orderBox.scope, staleAt).value;
  assert.equal(state.budgets.core.used, 1, "same-window lower counters are ignored");

  const futureGrant = registerIntent(orderBox.scope, intent(randomUUID(), orderLeaseId, staleAt)).value;
  startReservation(orderBox.scope, futureGrant.reservationId, futureGrant.notBefore);
  orderBox.setNow(futureGrant.notBefore);
  const futureAt = futureGrant.notBefore + 1;
  assert.equal(settleReservationWithBudgetObservations(orderBox.scope, orderLeaseId, futureGrant.reservationId, {
    outcome: "measured-success",
    actualCosts: { core: 1, graphql: 0 },
    observations: [{
      resource: "core", limit: 5000, used: 2, remaining: 4998,
      resetMs: orderInitial.resetMs, receivedAt: futureAt + 1, source: "response-header", cost: 1,
    }],
  }, futureAt).reason, "corrupt");
  assert.equal(inspectGovernor(orderBox.scope, futureAt).value.reservations[futureGrant.reservationId].status, "started");
  assert.equal(settleReservationWithBudgetObservations(
    orderBox.scope,
    randomUUID(),
    futureGrant.reservationId,
    { outcome: "rejected", observations: [] },
    futureAt,
  ).reason, "stale");
  const foreignScope = {
    ...orderBox.scope,
    identityProvider: () => ({ effectiveHost: "github.com", authIdentity: "different-account" }),
  };
  assert.equal(settleReservationWithBudgetObservations(
    foreignScope,
    orderLeaseId,
    futureGrant.reservationId,
    { outcome: "rejected", observations: [] },
    futureAt,
  ).reason, "stale");
});

test("missing and partial response observations partition local cost exactly once", (t) => {
  for (const [suffix, observedCost] of [["missing", 0], ["partial", 1]]) {
    const box = sandbox(t, { authIdentity: `atomic-${suffix}-observation` });
    const leaseId = randomUUID();
    registerLease(box.scope, lease(leaseId));
    publishInitial(box.scope, leaseId);
    const initial = inspectGovernor(box.scope, NOW).value.budgets.core;
    const grant = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
    startReservation(box.scope, grant.reservationId, grant.notBefore);
    box.setNow(grant.notBefore);
    const settledAt = grant.notBefore + 1;
    const observations = observedCost === 0 ? [] : [{
      resource: "core",
      limit: 5000,
      used: observedCost,
      remaining: 5000 - observedCost,
      resetMs: initial.resetMs,
      receivedAt: settledAt,
      source: "response-header",
      cost: observedCost,
    }];
    assert.equal(settleReservationWithBudgetObservations(box.scope, leaseId, grant.reservationId, {
      outcome: "measured-success",
      actualCosts: { core: 1, graphql: 0 },
      observations,
    }, settledAt).ok, true);
    box.setNow(settledAt);
    let state = inspectGovernor(box.scope, settledAt).value;
    const reservation = state.reservations[grant.reservationId];
    assert.equal(reservation.accountedCosts.core, observedCost);
    assert.equal(state.budgets.core.knownLocalUsed, observedCost);
    assert.equal(
      state.budgets.core.knownLocalUsed + reservation.actualCosts.core - reservation.accountedCosts.core,
      1,
      "accepted header cost plus residual reservation cost must equal measured local cost",
    );

    const probeAt = settledAt + 1;
    const claim = claimNow(box.scope, leaseId, probeAt);
    // A claim names one resource now, so the publication carries one budget:
    // the core sample whose reconciliation this test is about.
    assert.equal(claim.value.resource, "core");
    assert.equal(publishProbe(box.scope, leaseId, claim.value.nonce, {
      core: {
        source: "core-observer",
        budget: { limit: 5000, used: 2, remaining: 4998, resetMs: initial.resetMs },
      },
    }, probeAt, "core").ok, true);
    state = inspectGovernor(box.scope, probeAt).value;
    assert.equal(state.budgets.core.lastExternalFactor, 1);
  }
});

test("response settlement ignores a rewound reset and retains its residual charge", (t) => {
  const box = sandbox(t, { authIdentity: "atomic-rewound-reset" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const initial = inspectGovernor(box.scope, NOW).value.budgets.core;
  const grant = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
  startReservation(box.scope, grant.reservationId, grant.notBefore);
  box.setNow(grant.notBefore);
  const settledAt = grant.notBefore + 1;
  assert.equal(settleReservationWithBudgetObservations(box.scope, leaseId, grant.reservationId, {
    outcome: "measured-success",
    actualCosts: { core: 1, graphql: 0 },
    observations: [{
      resource: "core",
      limit: 5000,
      used: 2,
      remaining: 4998,
      resetMs: initial.resetMs - 1_000,
      receivedAt: settledAt,
      source: "response-header",
      cost: 1,
    }],
  }, settledAt).ok, true);
  const state = inspectGovernor(box.scope, settledAt).value;
  assert.equal(state.budgets.core.resetMs, initial.resetMs);
  assert.equal(state.budgets.core.used, initial.used);
  assert.equal(state.budgets.core.knownLocalUsed, 0);
  assert.equal(state.reservations[grant.reservationId].accountedCosts.core, 0);
  assert.equal(state.reservations[grant.reservationId].actualCosts.core, 1);
});

test("response settlement cannot advance the core epoch ahead of the claimed observer", (t) => {
  const box = sandbox(t, { authIdentity: "endpoint-epoch-ownership" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const initial = inspectGovernor(box.scope, NOW).value.budgets.core;
  const grant = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
  startReservation(box.scope, grant.reservationId, grant.notBefore);
  box.setNow(grant.notBefore);
  const settledAt = grant.notBefore + 1;
  recordResourceBlock(box.scope, "core", settledAt + 60_000, "rate-limit");
  requestManualProbe(box.scope, leaseId, initial.epoch, initial.observedAt, grant.notBefore);

  const endpointResetMs = initial.resetMs + 3_600_000;
  assert.equal(settleReservationWithBudgetObservations(box.scope, leaseId, grant.reservationId, {
    outcome: "measured-success",
    actualCosts: { core: 1, graphql: 0 },
    observations: [{
      resource: "core", limit: 5000, used: 1, remaining: 4999,
      resetMs: endpointResetMs, receivedAt: settledAt, source: "response-header", cost: 1,
    }],
  }, settledAt).ok, true);
  let state = inspectGovernor(box.scope, settledAt).value;
  assert.equal(state.budgets.core.epoch, initial.epoch);
  assert.equal(state.budgets.core.resetMs, initial.resetMs);
  assert.equal(state.budgets.core.used, initial.used);
  assert.equal(state.budgets.core.source, "core-observer");
  assert.equal(state.budgets.core.knownLocalUsed, 0);
  assert.equal(state.budgets.core.blockReason, "rate-limit");
  assert.equal(state.manualProbe.satisfiedAt, null);
  assert.equal(state.reservations[grant.reservationId].accountedCosts.core, 0);
  assert.equal(state.reservations[grant.reservationId].actualCosts.core, 1);

  const ownerAt = settledAt + 1;
  box.setNow(ownerAt);
  const claim = claimNow(box.scope, leaseId, ownerAt);
  const ownerResetMs = initial.resetMs + 1_800_000;
  assert.equal(publishProbe(
    box.scope,
    leaseId,
    claim.value.nonce,
    budgets(ownerAt, { remaining: 4999, resetMs: ownerResetMs }),
    ownerAt, "core").ok, true);
  state = inspectGovernor(box.scope, ownerAt).value;
  assert.equal(state.budgets.core.resetMs, ownerResetMs);
  assert.equal(state.budgets.core.source, "core-observer");
  assert.equal(state.budgets.core.blockUntil, null);
  assert.equal(state.manualProbe, null);
});

test("response settlement rejects claimed-source labels", (t) => {
  for (const source of ["core-observer", "graphql-observer"]) {
    const box = sandbox(t, { authIdentity: `settlement-source-${source}` });
    const leaseId = randomUUID();
    registerLease(box.scope, lease(leaseId));
    publishInitial(box.scope, leaseId);
    const initial = inspectGovernor(box.scope, NOW).value.budgets.core;
    const grant = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
    startReservation(box.scope, grant.reservationId, grant.notBefore);
    box.setNow(grant.notBefore);
    const settledAt = grant.notBefore + 1;
    assert.equal(settleReservationWithBudgetObservations(box.scope, leaseId, grant.reservationId, {
      outcome: "measured-success",
      actualCosts: { core: 1, graphql: 0 },
      observations: [{
        resource: "core", limit: 5000, used: 1, remaining: 4999,
        resetMs: initial.resetMs, receivedAt: settledAt, source, cost: 1,
      }],
    }, settledAt).reason, "corrupt");
    assert.equal(
      inspectGovernor(box.scope, settledAt).value.reservations[grant.reservationId].status,
      "started",
    );
  }
});

test("v1 governor state migrates in place without retaining its core probe sample", (t) => {
  const { scope } = sandbox(t, { authIdentity: "v1-migration" });
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId);
  writeGovernorState(scope.path, asV1GovernorState(inspectGovernor(scope, NOW).value));
  const migrated = inspectGovernor(scope, NOW);
  assert.equal(migrated.ok, true);
  assert.equal(migrated.value.version, GOVERNOR_STATE_VERSION);
  assert.equal(migrated.value.budgets.core, undefined);
  assert.equal(migrated.value.epochs.core, null);
  // Dropped for the same reason the core budget is: a /rate_limit number is not
  // spendable capacity, and a rule with an exception for numbers that predate it
  // is not the rule the phase states. The claimed observer re-establishes it.
  assert.equal(migrated.value.budgets.graphql, undefined);
  assert.equal(migrated.value.epochs.graphql, null);
  assert.equal(migrated.value.observers.core.etag, null);
  assert.equal(scope.path, governorPath(scope.hash, { env: { XDG_CONFIG_HOME: dirname(dirname(scope.path)) } }));
  const persisted = JSON.parse(readFileSync(scope.path, "utf8"));
  assert.equal(persisted.version, GOVERNOR_STATE_VERSION);
  assert.equal(persisted.budgets.core, undefined);
  assert.equal(existsSync(`${scope.path}.lock`), false);
  assert.deepEqual(
    readdirSync(dirname(scope.path)).filter((name) => name.includes(".tmp")),
    [],
    "the same-path atomic migration must not leave a temporary artifact",
  );
});

test("a mutating v1 migration persists its v2 result at the same path before unlock", (t) => {
  const box = sandbox(t, { authIdentity: "v1-mutation" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  writeGovernorState(box.scope.path, asV1GovernorState(inspectGovernor(box.scope, NOW).value));

  const at = NOW + 1;
  box.setNow(at);
  const heartbeat = heartbeatLease(box.scope, leaseId, { core: 0, graphql: 2 }, at, "issues");
  assert.equal(heartbeat.ok, true);
  assert.equal(heartbeat.value.activeTab, "issues");
  const persisted = JSON.parse(readFileSync(box.scope.path, "utf8"));
  assert.equal(persisted.version, GOVERNOR_STATE_VERSION);
  assert.equal(persisted.budgets.core, undefined);
  assert.equal(persisted.leases[leaseId].activeTab, "issues");
  assert.equal(
    box.scope.path,
    governorPath(box.scope.hash, { env: { XDG_CONFIG_HOME: dirname(dirname(box.scope.path)) } }),
  );
  assert.equal(existsSync(`${box.scope.path}.lock`), false);
  assert.deepEqual(
    readdirSync(dirname(box.scope.path)).filter((name) => name.includes(".tmp")),
    [],
    "the mutating same-path migration must not leave a temporary artifact",
  );
});

test("schema, bounds, corrupt data, and future timestamps fail closed", (t) => {
  const { scope } = sandbox(t);
  mkdirSync(dirname(scope.path), { recursive: true, mode: 0o700 });
  writeFileSync(scope.path, "{", { mode: 0o600 });
  assert.equal(inspectGovernor(scope, NOW).reason, "corrupt");

  const wrongVersion = emptyGovernorState();
  // A future protocol is distinct from corruption and stays untouched until
  // every pane has a build that understands it.
  wrongVersion.version = GOVERNOR_STATE_VERSION + 1;
  writeGovernorState(scope.path, wrongVersion);
  const wrongVersionBytes = readFileSync(scope.path, "utf8");
  assert.equal(inspectGovernor(scope, NOW).reason, "version-mismatch");
  assert.equal(readFileSync(scope.path, "utf8"), wrongVersionBytes);

  const future = emptyGovernorState();
  future.observers.graphql.nextAt = NOW + 25 * 60 * 60 * 1000;
  writeGovernorState(scope.path, future);
  assert.equal(inspectGovernor(scope, NOW).reason, "corrupt");

  const mismatched = emptyGovernorState();
  const mismatchedLeaseId = randomUUID();
  const mismatchedLease = lease(mismatchedLeaseId);
  delete mismatchedLease.id;
  mismatched.leases[mismatchedLeaseId] = mismatchedLease;
  const intendedIntentId = randomUUID();
  const differentIntentId = randomUUID();
  const mismatchedReservationId = `reservation:${differentIntentId}`;
  mismatched.reservations[mismatchedReservationId] = {
    leaseId: mismatchedLeaseId,
    intentId: intendedIntentId,
    costs: { core: 1, graphql: 0 },
    actualCosts: null,
    accountedCosts: { core: 0, graphql: 0 },
    notBefore: NOW,
    status: "scheduled",
    epochs: { core: null, graphql: null },
    startedAt: null,
    completedAt: null,
    outcome: null,
  };
  writeGovernorState(scope.path, mismatched);
  assert.equal(inspectGovernor(scope, NOW).reason, "corrupt");
  assert.equal(registerIntent(scope, intent(intendedIntentId, mismatchedLeaseId)).reason, "corrupt");
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(scope.path, "utf8")).reservations), [
    mismatchedReservationId,
  ]);

  const oversized = emptyGovernorState();
  for (let index = 0; index < GOVERNOR_MAX_LEASES + 1; index += 1) {
    const id = randomUUID();
    const value = lease(id);
    delete value.id;
    oversized.leases[id] = value;
  }
  writeGovernorState(scope.path, oversized);
  assert.equal(inspectGovernor(scope, NOW).reason, "corrupt");

  const oversizedIntents = emptyGovernorState();
  const leaseId = randomUUID();
  const leaseValue = lease(leaseId);
  delete leaseValue.id;
  oversizedIntents.leases[leaseId] = leaseValue;
  for (let index = 0; index < GOVERNOR_MAX_INTENTS + 1; index += 1) {
    oversizedIntents.intents[randomUUID()] = {
      leaseId,
      tab: "actions",
      priority: "active",
      costs: { core: 1, graphql: 0 },
      requestedAt: NOW,
      expiresAt: NOW + GOVERNOR_LEASE_TTL_MS,
    };
  }
  writeGovernorState(scope.path, oversizedIntents);
  assert.equal(inspectGovernor(scope, NOW).reason, "corrupt");

  const oversizedReservations = emptyGovernorState();
  oversizedReservations.leases[leaseId] = leaseValue;
  for (let index = 0; index < GOVERNOR_MAX_RESERVATIONS + 1; index += 1) {
    const intentId = randomUUID();
    oversizedReservations.reservations[`reservation:${intentId}`] = {
      leaseId,
      intentId,
      costs: { core: 1, graphql: 0 },
      actualCosts: null,
      accountedCosts: { core: 0, graphql: 0 },
      notBefore: NOW,
      status: "started",
      epochs: { core: null, graphql: null },
      startedAt: NOW,
      completedAt: null,
      outcome: null,
    };
  }
  writeGovernorState(scope.path, oversizedReservations);
  assert.equal(inspectGovernor(scope, NOW).reason, "corrupt");
});

test("aged v6 receipt capacity retains exact charge and admits new work", (t) => {
  for (const remaining of [5_000, 4_999]) {
    const { scope } = sandbox(t, { authIdentity: `synthetic-aged-v6-${remaining}` });
    const leaseId = randomUUID();
    registerLease(scope, lease(leaseId));
    publishInitial(scope, leaseId, NOW, budgets(NOW, { remaining }));
    const aged = agedGovernorV6(inspectGovernor(scope, NOW).value, NOW);
    aged.budgets.core.observedAt = NOW - 1000;
    assert.deepEqual(agedGovernorResiduals(aged), { core: 456, graphql: 162 });
    assert.equal(Object.keys(aged.reservations).length, 512);
    assert.equal(writeGovernorState(scope.path, aged).ok, true);

    const id = randomUUID();
    const admitted = registerIntent(scope, intent(id, leaseId));
    assert.equal(admitted.ok, true);
    assert.equal(admitted.value.status, "scheduled", `remaining ${remaining}`);
    const migrated = inspectGovernor(scope, NOW).value;
    assert.equal(migrated.version, GOVERNOR_STATE_VERSION);
    assert.ok(Object.keys(migrated.reservations).length <= GOVERNOR_MAX_RESERVATIONS);
  }
});

test("one thousand persisted compactions retain exact charge within bounded groups and bytes", (t) => {
  const box = sandbox(t, { authIdentity: "thousand-compactions" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const grant = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
  assert.equal(startReservation(box.scope, grant.reservationId, grant.notBefore).value.status, "started");
  box.setNow(grant.notBefore);
  const template = inspectGovernor(box.scope, box.now()).value.reservations[grant.reservationId];
  for (let index = 0; index < 1_000; index += 1) {
    const state = readGovernorState(box.scope.path, box.now(), { persistMigration: false }).value;
    const id = randomUUID();
    const generation = randomUUID();
    const reservation = structuredClone(template);
    reservation.intentId = id;
    reservation.notBefore = box.now() - 200_000;
    reservation.startedAt = box.now() - 200_000;
    reservation.receipt.generation = generation;
    reservation.receipt.ownerNonce = randomUUID();
    reservation.receipt.deadline = box.now() - 1;
    reservation.receipt.dispatches = [{ sequence: 1, operation: "tab:actions-runs",
      costs: { core: 1, graphql: 0 }, issuedAt: box.now() - 200_000,
      terminalAt: null, childPid: null, childBirth: null, neverStarted: false }];
    state.reservations = { [`reservation:${id}`]: reservation };
    state.ownerGenerations[leaseId] = generation;
    assert.equal(writeGovernorState(box.scope.path, state).ok, true);
    assert.equal(registerLease(box.scope, lease(leaseId, box.now()), box.now()).ok, true);
    const persisted = readGovernorState(box.scope.path, box.now());
    assert.equal(persisted.ok, true, `restart read ${index}`);
    assert.equal(persisted.value.debt.core.unresolvedUnits, index + 1);
    assert.ok(Object.keys(persisted.value.debtGroups).length <= 128);
    assert.ok(Object.keys(persisted.value.reservations).length <= GOVERNOR_MAX_RESERVATIONS);
    assert.ok(Buffer.byteLength(readFileSync(box.scope.path)) <= 2 * 1024 * 1024);
  }
});

test("more than 128 sequential lease owners retire generation metadata without losing debt", (t) => {
  const box = sandbox(t, { authIdentity: "owner-generation-churn" });
  const seedLeaseId = randomUUID();
  registerLease(box.scope, lease(seedLeaseId));
  publishInitial(box.scope, seedLeaseId);
  const grant = registerIntent(box.scope, intent(randomUUID(), seedLeaseId)).value;
  assert.equal(startReservation(box.scope, grant.reservationId, grant.notBefore).value.status, "started");
  box.setNow(grant.notBefore);
  const template = inspectGovernor(box.scope, box.now()).value.reservations[grant.reservationId];
  assert.equal(completeReservation(box.scope, grant.reservationId,
    { outcome: "measured-success", actualCost: { core: 0, graphql: 0 } }, box.now()).ok, true);
  for (let index = 0; index < 256; index += 1) {
    box.setNow(NOW + (index + 1) * 200_000);
    const leaseId = randomUUID();
    assert.equal(registerLease(box.scope, lease(leaseId, box.now()), box.now()).ok, true);
    const state = inspectGovernor(box.scope, box.now()).value;
    const id = randomUUID();
    const generation = randomUUID();
    const reservation = structuredClone(template);
    reservation.leaseId = leaseId;
    reservation.intentId = id;
    reservation.startedAt = box.now() - 100;
    reservation.notBefore = reservation.startedAt;
    reservation.receipt.generation = generation;
    reservation.receipt.ownerNonce = generation;
    reservation.receipt.deadline = box.now() - 1;
    reservation.receipt.dispatches = [{ sequence: 1, operation: "tab:actions-runs",
      costs: { core: 1, graphql: 0 }, issuedAt: box.now() - 100,
      terminalAt: null, childPid: null, childBirth: null, neverStarted: false }];
    state.reservations = { [`reservation:${id}`]: reservation };
    state.ownerGenerations[leaseId] = generation;
    assert.equal(writeGovernorState(box.scope.path, state).ok, true);
    assert.equal(registerLease(box.scope, lease(leaseId, box.now()), box.now()).ok, true);
    const persisted = inspectGovernor(box.scope, box.now()).value;
    // Groups older than a window quiesce, but nothing retires them without an
    // observer, so every charge stays accounted as unresolved or quiescent.
    assert.equal(persisted.debt.core.unresolvedUnits + persisted.debt.core.quiescentUnits, index + 1);
    assert.ok(Object.keys(persisted.ownerGenerations).length <= GOVERNOR_MAX_LEASES);
  }
});

test("two receipts in one owner generation compact together and require the sealed nonce", (t) => {
  const box = sandbox(t, { authIdentity: "same-owner-generation" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const grant = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
  const started = startReservation(box.scope, grant.reservationId, grant.notBefore).value;
  assert.equal(started.status, "started");
  box.setNow(grant.notBefore);
  const state = inspectGovernor(box.scope, box.now()).value;
  const first = state.reservations[grant.reservationId];
  const secondId = randomUUID();
  const second = structuredClone(first);
  second.intentId = secondId;
  second.receipt.dispatches = [{ sequence: 1, operation: "tab:actions-runs",
    costs: { core: 1, graphql: 0 }, issuedAt: box.now(),
    terminalAt: box.now(), childPid: null, childBirth: null, neverStarted: false }];
  first.receipt.dispatches = structuredClone(second.receipt.dispatches);
  state.reservations[`reservation:${secondId}`] = second;
  assert.equal(first.receipt.ownerNonce, second.receipt.ownerNonce);
  assert.equal(writeGovernorState(box.scope.path, state).ok, true);

  const expiredAt = first.receipt.deadline + 1;
  box.setNow(expiredAt);
  assert.equal(registerLease(box.scope, lease(leaseId, expiredAt), expiredAt).ok, true);
  const compacted = inspectGovernor(box.scope, expiredAt).value;
  const group = compacted.debtGroups[first.receipt.generation];
  assert.ok(group);
  assert.equal(group.units.core, 2);
  assert.equal(compacted.debt.core.quiescentUnits, 2);
  assert.equal(acknowledgeSealedGeneration(box.scope, started.receiptCapability,
    randomUUID(), expiredAt).reason, "stale");
  assert.equal(inspectGovernor(box.scope, expiredAt).value.debt.core.quiescentUnits, 2);
  assert.equal(acknowledgeSealedGeneration(box.scope, started.receiptCapability,
    group.nonce, expiredAt).value.status, "acknowledged");
  const acknowledged = inspectGovernor(box.scope, expiredAt).value;
  assert.equal(acknowledged.debt.core.unresolvedUnits, 0);
  assert.equal(acknowledged.debt.core.quiescentUnits, 2);
  assert.equal(acknowledgeSealedGeneration(box.scope, started.receiptCapability,
    group.nonce, expiredAt).value.status, "acknowledged");
  const secondGenerationState = inspectGovernor(box.scope, expiredAt).value;
  const nextGeneration = randomUUID();
  const nextId = randomUUID();
  const next = structuredClone(first);
  next.intentId = nextId;
  next.startedAt = expiredAt;
  next.notBefore = expiredAt;
  next.receipt.generation = nextGeneration;
  next.receipt.ownerNonce = nextGeneration;
  next.receipt.deadline = expiredAt;
  next.receipt.dispatches[0].issuedAt = expiredAt;
  next.receipt.dispatches[0].terminalAt = null;
  secondGenerationState.reservations[`reservation:${nextId}`] = next;
  secondGenerationState.ownerGenerations[leaseId] = nextGeneration;
  assert.equal(writeGovernorState(box.scope.path, secondGenerationState).ok, true);
  assert.equal(registerLease(box.scope, lease(leaseId, expiredAt + 1), expiredAt + 1).ok, true);
  const laterDebt = inspectGovernor(box.scope, expiredAt + 1).value;
  assert.equal(laterDebt.debtGroups[nextGeneration].units.core, 1);
  assert.equal(laterDebt.debt.core.unresolvedUnits, 1);
  assert.equal(acknowledgeSealedGeneration(box.scope, started.receiptCapability,
    group.nonce, expiredAt + 1).value.status, "acknowledged");
  assert.equal(inspectGovernor(box.scope, expiredAt + 1).value.debt.core.unresolvedUnits, 1,
    "replaying the old nonce cannot acknowledge a later generation");
});

test("one of two stopped children cannot acknowledge their sealed generation alone", async (t) => {
  const at = Date.now();
  const box = sandbox(t, { authIdentity: "two-stopped-children", now: at });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId, at));
  publishInitial(box.scope, leaseId, at);
  const children = [];
  t.after(() => children.forEach((child) => {
    if (child.exitCode === null) process.kill(child.pid, "SIGCONT");
  }));
  const start = () => {
    let announce;
    const started = new Promise((resolve) => { announce = resolve; });
    const result = runAdmittedOperation({
      scope: box.scope, leaseId, operation: "tab:actions-runs", now: box.now,
      waitMs: GOVERNOR_PHASE_WINDOW_MS + 2_000,
      wait: async (ms) => { box.setNow(box.now() + ms + 1); return true; },
      run: async () => {
        await runGh(["api", "same-generation-child"], {
          operation: "tab:actions-runs", execute: () => {
            const child = spawn(process.execPath,
              ["-e", "setTimeout(() => process.stdout.write('{}'), 100)"],
              { stdio: ["ignore", "pipe", "pipe"] });
            children.push(child);
            let stdout = "";
            child.stdout.on("data", (chunk) => { stdout += chunk; });
            const pending = new Promise((resolve, reject) => {
              child.once("error", reject);
              child.once("close", (code) => code === 0 ? resolve({ stdout }) : reject(new Error(`child ${code}`)));
            });
            pending.child = child;
            process.kill(child.pid, "SIGSTOP");
            announce(child);
            return pending;
          },
        });
        return { requestMetrics: { coreUnits: 1 } };
      },
    });
    return { started, result };
  };
  const first = start();
  const firstChild = await first.started;
  const second = start();
  const secondChild = await second.started;
  const before = inspectGovernor(box.scope, box.now()).value;
  const receipts = Object.values(before.reservations).filter((item) => item.receipt?.dispatches.length);
  assert.equal(receipts.length, 2);
  assert.equal(receipts[0].receipt.generation, receipts[1].receipt.generation);
  box.setNow(Math.max(...receipts.map((item) => item.receipt.deadline)) + 1);
  assert.equal(registerLease(box.scope, lease(leaseId, box.now()), box.now()).ok, true);
  assert.equal(inspectGovernor(box.scope, box.now()).value.debt.core.unresolvedUnits, 2);
  process.kill(firstChild.pid, "SIGCONT");
  await first.result;
  assert.equal(inspectGovernor(box.scope, box.now()).value.debt.core.unresolvedUnits, 2,
    "the second stopped child is still live");
  process.kill(secondChild.pid, "SIGCONT");
  await second.result;
  const after = inspectGovernor(box.scope, box.now()).value;
  assert.equal(after.debt.core.unresolvedUnits, 0);
  assert.equal(after.debt.core.quiescentUnits, 2);
});

test("the 511th and 512th reservations never create a ghost lane grant", (t) => {
  const { scope } = sandbox(t, { authIdentity: "reservation-cap" });
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId);
  const state = inspectGovernor(scope, NOW).value;
  for (let index = 0; index < GOVERNOR_MAX_RESERVATIONS - 1; index += 1) {
    const intentId = randomUUID();
    state.reservations[`reservation:${intentId}`] = {
      leaseId,
      intentId,
      costs: { core: 0, graphql: 0 },
      actualCosts: null,
      accountedCosts: { core: 0, graphql: 0 },
      notBefore: NOW,
      status: "scheduled",
      epochs: { core: null, graphql: null },
      startedAt: null,
      completedAt: null,
      outcome: null,
      receipt: null,
    };
  }
  assert.equal(writeGovernorState(scope.path, state).ok, true);

  const firstIntentId = randomUUID();
  const finalGrant = registerIntent(scope, intent(firstIntentId, leaseId)).value;
  assert.equal(finalGrant.status, "scheduled");
  let capped = inspectGovernor(scope, NOW).value;
  assert.equal(Object.keys(capped.reservations).length, GOVERNOR_MAX_RESERVATIONS);
  const laneAtCap = capped.budgets.core.laneNextAt;
  const cursorAtCap = capped.budgets.core.roundRobinCursor;

  const pendingIntentId = randomUUID();
  const pending = registerIntent(scope, intent(pendingIntentId, leaseId)).value;
  assert.equal(pending.status, "pending");
  capped = inspectGovernor(scope, NOW).value;
  assert.equal(Object.keys(capped.reservations).length, GOVERNOR_MAX_RESERVATIONS);
  assert.equal(capped.intents[pendingIntentId].leaseId, leaseId);
  assert.equal(capped.budgets.core.laneNextAt, laneAtCap);
  assert.equal(capped.budgets.core.roundRobinCursor, cursorAtCap);
});

test("a full ledger of completed records reclaims data slots without losing charge", (t) => {
  const box = sandbox(t, { authIdentity: "completed-slot-reclaim" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const state = inspectGovernor(box.scope, NOW).value;
  for (let index = 0; index < GOVERNOR_MAX_RESERVATIONS; index += 1) {
    const intentId = randomUUID();
    state.reservations[`reservation:${intentId}`] = {
      leaseId, intentId,
      costs: { core: 1, graphql: 0 },
      actualCosts: { core: 1, graphql: 0 },
      accountedCosts: { core: 0, graphql: 0 },
      notBefore: NOW, status: "completed", epochs: { core: state.epochs.core, graphql: null },
      startedAt: NOW, completedAt: NOW, outcome: "measured-success", receipt: null,
    };
  }
  assert.equal(writeGovernorState(box.scope.path, state).ok, true);
  const admitted = registerIntent(box.scope, intent(randomUUID(), leaseId));
  assert.equal(admitted.ok, true);
  assert.equal(admitted.value.status, "scheduled");
  const persisted = inspectGovernor(box.scope, NOW).value;
  assert.equal(persisted.debt.core.unresolvedUnits, 512);
  assert.ok(Object.keys(persisted.reservations).length <= GOVERNOR_MAX_RESERVATIONS);
});

test("observer retires only its claimed quiescent debt and preserves later additions", (t) => {
  const box = sandbox(t, { authIdentity: "causal-debt-observer" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const before = inspectGovernor(box.scope, NOW).value;
  const unresolvedId = randomUUID();
  before.debtGroups[unresolvedId] = testDebtGroup({ at: NOW - 1, quiescent: false });
  before.debt.core.unresolvedUnits = 1;
  before.debt.core.unresolvedCount = 1;
  before.debt.core.revision = 1;
  assert.equal(writeGovernorState(box.scope.path, before).ok, true);

  const firstAt = NOW + 1;
  const firstClaim = claimNow(box.scope, leaseId, firstAt);
  assert.equal(firstClaim.value.status, "claimed");
  assert.equal(publishProbe(box.scope, leaseId, firstClaim.value.nonce,
    { core: { limit: 5000, used: 1, remaining: 4999, resetMs: NOW + 3_600_000 } },
    firstAt + 1, "core").ok, true);
  assert.equal(inspectGovernor(box.scope, firstAt + 1).value.debt.core.unresolvedUnits, 1,
    "fresh observer evidence cannot clear non-quiescent ownership");

  const quiescent = inspectGovernor(box.scope, firstAt + 1).value;
  quiescent.debtGroups[unresolvedId].quiescent = true;
  quiescent.debtGroups[unresolvedId].barrierAt = firstAt + 2;
  quiescent.debt.core.unresolvedUnits = 0;
  quiescent.debt.core.unresolvedCount = 0;
  quiescent.debt.core.quiescentUnits = 1;
  quiescent.debt.core.quiescentCount = 1;
  quiescent.debt.core.revision += 1;
  quiescent.debtGroups[unresolvedId].barrierRevisions.core = quiescent.debt.core.revision;
  assert.equal(writeGovernorState(box.scope.path, quiescent).ok, true);

  const secondAt = firstAt + 3;
  const secondClaim = claimNow(box.scope, leaseId, secondAt);
  assert.equal(secondClaim.value.status, "claimed");
  const during = inspectGovernor(box.scope, secondAt).value;
  const addedId = randomUUID();
  during.debt.core.quiescentUnits += 2;
  during.debt.core.quiescentCount += 1;
  during.debt.core.revision += 1;
  during.debtGroups[addedId] = testDebtGroup({ units: 2, at: secondAt + 1,
    revision: during.debt.core.revision });
  assert.equal(writeGovernorState(box.scope.path, during).ok, true);
  const published = publishProbe(box.scope, leaseId, secondClaim.value.nonce,
    { core: { limit: 5000, used: 2, remaining: 4998, resetMs: NOW + 3_600_000 } },
    secondAt + 2, "core");
  assert.equal(published.ok, true, published.reason);
  const after = inspectGovernor(box.scope, secondAt + 2).value;
  assert.equal(after.debt.core.quiescentUnits, 2,
    "only the old claimed unit is retired; post-claim addition survives");
  assert.equal(after.debtGroups[unresolvedId], undefined);
  assert.equal(after.debtGroups[addedId].units.core, 2);
});

test("a same-millisecond quiescence barrier is excluded from the observer claim", (t) => {
  const box = sandbox(t, { authIdentity: "equal-time-barrier" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const at = NOW + 1;
  const state = inspectGovernor(box.scope, NOW).value;
  const olderId = randomUUID();
  const concurrentId = randomUUID();
  state.debtGroups[olderId] = testDebtGroup({ units: 1, at: NOW, revision: 1 });
  state.debtGroups[concurrentId] = testDebtGroup({ units: 2, at, revision: 2 });
  state.debt.core.quiescentUnits = 3;
  state.debt.core.quiescentCount = 2;
  state.debt.core.revision = 2;
  assert.equal(writeGovernorState(box.scope.path, state).ok, true);
  const claim = claimNow(box.scope, leaseId, at);
  assert.equal(inspectGovernor(box.scope, at).value.probeClaims.core.debtSnapshot.units, 1);
  const published = publishProbe(box.scope, leaseId, claim.value.nonce,
    { core: { limit: 5000, used: 1, remaining: 4999, resetMs: NOW + 3_600_000 } },
    at + 1, "core");
  assert.equal(published.ok, true, published.reason);
  const after = inspectGovernor(box.scope, at + 1).value;
  assert.equal(after.debt.core.quiescentUnits, 2);
  assert.equal(after.debtGroups[olderId], undefined);
  assert.equal(after.debtGroups[concurrentId].units.core, 2);
});

test("unknown legacy debt waits through one boot and retires only after a later-boot observer", (t) => {
  const box = sandbox(t, { authIdentity: "legacy-boot-quiescence" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const legacy = agedGovernorV6(inspectGovernor(box.scope, NOW).value, NOW);
  assert.equal(writeGovernorState(box.scope.path, legacy).ok, true);
  assert.equal(registerLease(box.scope, lease(leaseId), NOW).ok, true);
  const sameBoot = inspectGovernor(box.scope, NOW).value;
  assert.equal(sameBoot.debt.core.unresolvedUnits, 456);
  assert.equal(sameBoot.debt.core.quiescentUnits, 0);
  const group = Object.values(sameBoot.debtGroups)[0];
  assert.ok(group.bootId, "the migration records the current boot identity");

  const rebootFixture = structuredClone(sameBoot);
  rebootFixture.debtGroups[Object.keys(rebootFixture.debtGroups)[0]].bootId = "synthetic-prior-boot";
  assert.equal(writeGovernorState(box.scope.path, rebootFixture).ok, true);
  const quiescedAt = NOW + 1;
  assert.equal(registerLease(box.scope, lease(leaseId, quiescedAt), quiescedAt).ok, true);
  const afterBoot = inspectGovernor(box.scope, quiescedAt).value;
  assert.equal(afterBoot.debt.core.unresolvedUnits, 0);
  assert.equal(afterBoot.debt.core.quiescentUnits, 456,
    "a reboot proves process quiescence but is not quota reconciliation");
  const claimAt = NOW + 2;
  const claim = claimNow(box.scope, leaseId, claimAt);
  assert.equal(inspectGovernor(box.scope, claimAt).value.probeClaims.core.debtSnapshot.units, 456);
  assert.equal(publishProbe(box.scope, leaseId, claim.value.nonce,
    { core: { limit: 5000, used: 1, remaining: 4999, resetMs: NOW + 3_600_000 } },
    claimAt + 1, "core").ok, true);
  const afterObserver = inspectGovernor(box.scope, claimAt + 1).value;
  assert.equal(afterObserver.debt.core.quiescentUnits, 0);
  assert.equal(afterObserver.debt.graphql.quiescentUnits, 162,
    "the core observer cannot retire GraphQL debt");
});

test("unknown same-boot debt older than one quota window quiesces and retires after an observer", (t) => {
  const box = sandbox(t, { authIdentity: "legacy-window-quiescence" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const legacy = agedGovernorV6(inspectGovernor(box.scope, NOW).value, NOW);
  assert.equal(writeGovernorState(box.scope.path, legacy).ok, true);
  assert.equal(registerLease(box.scope, lease(leaseId), NOW).ok, true);
  const sameBoot = inspectGovernor(box.scope, NOW).value;
  const [groupId] = Object.keys(sameBoot.debtGroups);
  assert.equal(sameBoot.debt.core.unresolvedUnits, 456, "a young unknown group stays charged");

  // Every request a sealed group could cover was sent before it was sealed, so
  // once a full window has elapsed GitHub has charged or forgotten all of it.
  const aged = structuredClone(sameBoot);
  aged.debtGroups[groupId].at = NOW - IDENTITY_UNCERTAIN_MAX_MS;
  assert.equal(writeGovernorState(box.scope.path, aged).ok, true);
  assert.equal(registerLease(box.scope, lease(leaseId, NOW + 1), NOW + 1).ok, true);
  const quiesced = inspectGovernor(box.scope, NOW + 1).value;
  assert.equal(quiesced.debtGroups[groupId].bootId, sameBoot.debtGroups[groupId].bootId,
    "the group is still from the current boot");
  assert.equal(quiesced.debt.core.unresolvedUnits, 0);
  assert.equal(quiesced.debt.core.quiescentUnits, 456);

  const claimAt = NOW + 2;
  const claim = claimNow(box.scope, leaseId, claimAt);
  assert.equal(publishProbe(box.scope, leaseId, claim.value.nonce,
    { core: { limit: 5000, used: 1, remaining: 4999, resetMs: NOW + 3_600_000 } },
    claimAt + 1, "core").ok, true);
  assert.equal(inspectGovernor(box.scope, claimAt + 1).value.debt.core.quiescentUnits, 0);
});

test("a late charge restarts its debt group's window so age cannot retire it early", (t) => {
  const box = sandbox(t, { authIdentity: "debt-window-late-charge" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const granted = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
  const startedAt = granted.notBefore;
  assert.equal(startReservation(box.scope, granted.reservationId, startedAt).value.status, "started");
  const state = inspectGovernor(box.scope, startedAt).value;
  const receipt = state.reservations[granted.reservationId].receipt;
  state.debtGroups[receipt.generation] = {
    ...testDebtGroup({ at: startedAt - IDENTITY_UNCERTAIN_MAX_MS + 10_000, quiescent: false }),
    bootId: receipt.bootId,
  };
  state.debt.core.unresolvedUnits = 1;
  state.debt.core.unresolvedCount = 1;
  state.debt.core.revision = 1;
  receipt.deadline = startedAt + 1;
  receipt.dispatches = [{ sequence: 1, operation: "tab:actions-runs",
    costs: { core: 1, graphql: 0 }, issuedAt: startedAt,
    terminalAt: null, childPid: null, childBirth: null, neverStarted: false }];
  assert.equal(writeGovernorState(box.scope.path, state).ok, true);
  const compactAt = startedAt + 1;
  assert.equal(registerLease(box.scope, lease(leaseId, compactAt), compactAt).ok, true);
  assert.equal(inspectGovernor(box.scope, compactAt).value.debtGroups[receipt.generation].units.core, 2);

  const laterAt = startedAt + 20_000;
  assert.equal(registerLease(box.scope, lease(leaseId, laterAt), laterAt).ok, true);
  const later = inspectGovernor(box.scope, laterAt).value;
  assert.equal(later.debt.core.unresolvedUnits, 2,
    "the group was created a window ago, but its newest charge is seconds old");
});

test("an expired prior-boot detailed receipt quiesces during compaction before a later claim", (t) => {
  const box = sandbox(t, { authIdentity: "prior-boot-detailed-receipt" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const granted = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
  const startedAt = granted.notBefore;
  assert.equal(startReservation(box.scope, granted.reservationId, startedAt).value.status, "started");
  const priorBoot = inspectGovernor(box.scope, startedAt).value;
  const receipt = priorBoot.reservations[granted.reservationId].receipt;
  receipt.bootId = "synthetic-prior-boot";
  receipt.deadline = startedAt + 1;
  receipt.dispatches = [{ sequence: 1, operation: "tab:actions-runs",
    costs: { core: 1, graphql: 0 }, issuedAt: startedAt,
    terminalAt: null, childPid: null, childBirth: null, neverStarted: false }];
  assert.equal(writeGovernorState(box.scope.path, priorBoot).ok, true);
  const compactAt = startedAt + 1;
  assert.equal(registerLease(box.scope, lease(leaseId, compactAt), compactAt).ok, true);
  const compacted = inspectGovernor(box.scope, compactAt).value;
  assert.equal(compacted.debt.core.unresolvedUnits, 0);
  assert.equal(compacted.debt.core.quiescentUnits, 1);
  assert.equal(compacted.reservations[granted.reservationId], undefined);
  const claimAt = compactAt + 1;
  const claim = claimNow(box.scope, leaseId, claimAt);
  assert.equal(inspectGovernor(box.scope, claimAt).value.probeClaims.core.debtSnapshot.units, 1);
  assert.equal(publishProbe(box.scope, leaseId, claim.value.nonce,
    { core: { limit: 5000, used: 1, remaining: 4999, resetMs: NOW + 3_600_000 } },
    claimAt + 1, "core").ok, true);
  assert.equal(inspectGovernor(box.scope, claimAt + 1).value.debt.core.quiescentUnits, 0);
});

test("an old-boot overflow group never absorbs a current-boot child charge", (t) => {
  const box = sandbox(t, { authIdentity: "mixed-boot-overflow" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const granted = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
  const startedAt = granted.notBefore;
  assert.equal(startReservation(box.scope, granted.reservationId, startedAt).value.status, "started");
  const state = inspectGovernor(box.scope, startedAt).value;
  const oldId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  state.debtGroups[oldId] = testDebtGroup({ at: startedAt - 1, quiescent: false });
  state.debtGroups[oldId].bootId = "synthetic-prior-boot";
  state.debt.core.unresolvedUnits = 1;
  state.debt.core.unresolvedCount = 1;
  state.debt.core.revision = 1;
  const receipt = state.reservations[granted.reservationId].receipt;
  receipt.deadline = startedAt + 1;
  receipt.dispatches = [{ sequence: 1, operation: "tab:actions-runs",
    costs: { core: 1, graphql: 0 }, issuedAt: startedAt,
    terminalAt: null, childPid: null, childBirth: null, neverStarted: false }];
  assert.equal(writeGovernorState(box.scope.path, state).ok, true);
  const compactAt = startedAt + 1;
  assert.equal(registerLease(box.scope, lease(leaseId, compactAt), compactAt).ok, true);
  const after = inspectGovernor(box.scope, compactAt).value;
  assert.equal(after.debt.core.quiescentUnits, 1);
  assert.equal(after.debt.core.unresolvedUnits, 1);
  assert.equal(after.debtGroups[oldId].units.core, 1);
  assert.equal(Object.values(after.debtGroups).length, 2);
  const claimAt = compactAt + 1;
  const claim = claimNow(box.scope, leaseId, claimAt);
  assert.equal(inspectGovernor(box.scope, claimAt).value.probeClaims.core.debtSnapshot.units, 1);
  assert.equal(publishProbe(box.scope, leaseId, claim.value.nonce,
    { core: { limit: 5000, used: 1, remaining: 4999, resetMs: NOW + 3_600_000 } },
    claimAt + 1, "core").ok, true);
  assert.equal(inspectGovernor(box.scope, claimAt + 1).value.debt.core.unresolvedUnits, 1);
});

test("a full debt journal defers compaction so an old-boot observer can free space", (t) => {
  const box = sandbox(t, { authIdentity: "full-debt-observer" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const granted = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
  const startedAt = granted.notBefore;
  assert.equal(startReservation(box.scope, granted.reservationId, startedAt).value.status, "started");
  const state = inspectGovernor(box.scope, startedAt).value;
  for (let index = 0; index < 127; index += 1) {
    state.debtGroups[randomUUID()] = testDebtGroup({ at: startedAt - 1 });
  }
  const oldId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  state.debtGroups[oldId] = testDebtGroup({ at: startedAt - 1, quiescent: false });
  state.debtGroups[oldId].bootId = "synthetic-prior-boot";
  state.debt.core.quiescentUnits = 127;
  state.debt.core.quiescentCount = 127;
  state.debt.core.unresolvedUnits = 1;
  state.debt.core.unresolvedCount = 1;
  state.debt.core.revision = 1;
  const receipt = state.reservations[granted.reservationId].receipt;
  receipt.deadline = startedAt + 1;
  receipt.dispatches = [{ sequence: 1, operation: "tab:actions-runs",
    costs: { core: 1, graphql: 0 }, issuedAt: startedAt,
    terminalAt: null, childPid: null, childBirth: null, neverStarted: false }];
  assert.equal(writeGovernorState(box.scope.path, state).ok, true);
  const compactAt = startedAt + 1;
  assert.equal(registerLease(box.scope, lease(leaseId, compactAt), compactAt).ok, true);
  const deferred = inspectGovernor(box.scope, compactAt).value;
  assert.ok(deferred.reservations[granted.reservationId], "the current child remains detailed");
  assert.equal(deferred.debt.core.quiescentUnits, 128);
  const claimAt = compactAt + 1;
  const claim = claimNow(box.scope, leaseId, claimAt);
  assert.equal(inspectGovernor(box.scope, claimAt).value.probeClaims.core.debtSnapshot.units, 128);
  assert.equal(publishProbe(box.scope, leaseId, claim.value.nonce,
    { core: { limit: 5000, used: 1, remaining: 4999, resetMs: NOW + 3_600_000 } },
    claimAt + 1, "core").ok, true);
  const released = inspectGovernor(box.scope, claimAt + 1).value;
  // Journal compaction merged the 127 same-boot quiescent groups at compactAt
  // (the prior-boot group keeps its own bucket), so the claim already had a
  // slot to seal the expired child. Its dispatch never reported terminal, so
  // that group stays unresolved; the publication retires the 128 snapshot
  // units and leaves exactly the child's unit behind.
  assert.equal(released.debt.core.quiescentUnits, 0);
  assert.equal(released.debt.core.unresolvedUnits, 1);
  assert.equal(released.reservations[granted.reservationId], undefined,
    "the expired child was sealed once compaction freed a slot");
  assert.equal(Object.keys(released.debtGroups).length, 1);
  assert.equal(registerLease(box.scope, lease(leaseId, claimAt + 2), claimAt + 2).ok, true);
  assert.equal(inspectGovernor(box.scope, claimAt + 2).value.debt.core.unresolvedUnits, 1);
});

test("maximum cardinality ledger fits 2 MiB and oversized writes preserve the canonical file", (t) => {
  const box = sandbox(t, { authIdentity: "ledger-byte-ceiling" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const state = inspectGovernor(box.scope, NOW).value;
  for (let index = 1; index < GOVERNOR_MAX_LEASES; index += 1) {
    const id = randomUUID();
    const value = lease(id);
    delete value.id;
    state.leases[id] = value;
  }
  for (let index = 0; index < GOVERNOR_MAX_INTENTS; index += 1) {
    const id = randomUUID();
    const value = intent(id, leaseId);
    delete value.id;
    state.intents[id] = value;
  }
  for (let index = 0; index < GOVERNOR_MAX_RESERVATIONS; index += 1) {
    const id = randomUUID();
    state.reservations[`reservation:${id}`] = {
      leaseId, intentId: id, costs: { core: 0, graphql: 0 },
      actualCosts: { core: 0, graphql: 0 }, accountedCosts: { core: 0, graphql: 0 },
      notBefore: NOW, status: "completed", epochs: { core: null, graphql: null },
      startedAt: NOW, completedAt: NOW, outcome: "measured-success", receipt: null,
    };
  }
  for (let index = 0; index < 128; index += 1) {
    state.debtGroups[randomUUID()] = testDebtGroup({ at: NOW - 1, quiescent: false });
  }
  state.debt.core.unresolvedUnits = 128;
  state.debt.core.unresolvedCount = 128;
  state.debt.core.revision = 128;
  for (let index = 0; index < 4096; index += 1) state.importMarkers[randomUUID()] = true;
  assert.equal(writeGovernorState(box.scope.path, state).ok, true);
  const before = readFileSync(box.scope.path);
  assert.ok(before.length < 2 * 1024 * 1024, `valid maximum fixture is ${before.length} bytes`);
  assert.equal(inspectGovernor(box.scope, NOW).ok, true);
  const oversized = { ...state, padding: "x".repeat(2 * 1024 * 1024) };
  assert.equal(writeGovernorState(box.scope.path, oversized).reason, "capacity");
  assert.deepEqual(readFileSync(box.scope.path), before);
  writeFileSync(box.scope.path, Buffer.alloc(2 * 1024 * 1024 + 1, "x"));
  assert.equal(inspectGovernor(box.scope, NOW).reason, "capacity");
});

test("unsafe accounting overflow fails before mutating the quota ledger", (t) => {
  const box = sandbox(t, { authIdentity: "accounting-overflow" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const state = inspectGovernor(box.scope, NOW).value;
  state.debtGroups[randomUUID()] = testDebtGroup({
    units: Number.MAX_SAFE_INTEGER, at: NOW - 1, quiescent: false,
  });
  state.debt.core.unresolvedUnits = Number.MAX_SAFE_INTEGER;
  state.debt.core.unresolvedCount = 1;
  state.debt.core.revision = 1;
  const id = randomUUID();
  state.reservations[`reservation:${id}`] = {
    leaseId, intentId: id, costs: { core: 1, graphql: 0 },
    actualCosts: null, accountedCosts: { core: 0, graphql: 0 },
    notBefore: NOW, status: "scheduled", epochs: { core: state.epochs.core, graphql: null },
    startedAt: null, completedAt: null, outcome: null, receipt: null,
  };
  assert.equal(writeGovernorState(box.scope.path, state).ok, true);
  const before = readFileSync(box.scope.path);
  assert.equal(registerLease(box.scope, lease(leaseId), NOW).reason, "accounting-overflow");
  assert.deepEqual(readFileSync(box.scope.path), before);
});

test("atomic storage is private and persisted JSON excludes identity and process data", (t) => {
  const { scope, root } = sandbox(t, { host: "tenant.ghe.com", authIdentity: "secret-login-token" });
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  publishInitial(scope, leaseId);
  const raw = readFileSync(scope.path, "utf8");
  assert.equal(raw.endsWith("\n"), true);
  assert.equal(raw.includes("\n "), false, "governor JSON stays compact inside the lock");
  assert.equal(statSync(scope.path).mode & 0o777, 0o600);
  assert.equal(statSync(dirname(scope.path)).mode & 0o777, 0o700);
  for (const forbidden of ["tenant.ghe.com", "secret-login-token", process.cwd(), String(process.pid), "owner/repo", "title"]) {
    assert.ok(!raw.includes(forbidden), forbidden);
  }
  assert.deepEqual(readdirSync(join(root, "gh-glance")).filter((name) => name.includes(".tmp")), []);
});

test("lock ownership is live-PID conservative and dead owners are quarantined", (t) => {
  const { scope } = sandbox(t);
  mkdirSync(dirname(scope.path), { recursive: true, mode: 0o700 });
  const lockPath = `${scope.path}.lock`;
  const artifactModes = {};
  const observeArtifact = (kind, path) => {
    artifactModes[kind] = statSync(path).mode & 0o777;
  };
  assert.equal(withGovernorLock(scope, () => ({ ok: true, value: "created" }), {
    observeArtifact,
  }).value, "created");
  assert.equal(artifactModes.canonical, 0o600);

  const liveNonce = randomUUID();
  writeFileSync(lockPath, JSON.stringify({ pid: process.pid, nonce: liveNonce }), { mode: 0o600 });
  assert.equal(withGovernorLock(scope, () => ({ ok: true }), { waitMs: 0 }).reason, "busy");
  assert.equal(releaseGovernorLock(lockPath, randomUUID()), false);
  assert.equal(readFileSync(lockPath, "utf8").includes(liveNonce), true);
  assert.equal(releaseGovernorLock(lockPath, liveNonce), true);

  const deadNonce = randomUUID();
  writeFileSync(lockPath, JSON.stringify({ pid: 999_999_999, nonce: deadNonce }), { mode: 0o600 });
  const recovered = withGovernorLock(scope, () => ({ ok: true, value: "recovered" }), {
    waitMs: 0,
    kill: () => { const error = new Error("dead"); error.code = "ESRCH"; throw error; },
    observeArtifact,
  });
  assert.equal(recovered.value, "recovered");
  assert.equal(artifactModes.recovery, 0o600);
  assert.equal(artifactModes.quarantine, 0o600);
  assert.equal(readdirSync(dirname(scope.path)).some((name) => name.includes("quarantine")), false);

  writeFileSync(lockPath, JSON.stringify({ pid: process.pid, nonce: randomUUID() }), { mode: 0o600 });
  const permissionUnknown = withGovernorLock(scope, () => ({ ok: true }), {
    waitMs: 0,
    kill: () => { const error = new Error("unknown"); error.code = "EPERM"; throw error; },
  });
  assert.equal(permissionUnknown.reason, "busy");

  releaseGovernorLock(lockPath, JSON.parse(readFileSync(lockPath, "utf8")).nonce);
  const abandoned = { pid: 999_999_999, nonce: randomUUID() };
  const successor = { pid: process.pid, nonce: randomUUID() };
  writeFileSync(lockPath, JSON.stringify(abandoned), { mode: 0o600 });
  let firstProbe = true;
  const raced = withGovernorLock(scope, () => ({ ok: true }), {
    waitMs: 0,
    kill: () => {
      if (firstProbe) {
        firstProbe = false;
        writeFileSync(lockPath, JSON.stringify(successor));
        const error = new Error("dead");
        error.code = "ESRCH";
        throw error;
      }
      return undefined;
    },
  });
  assert.equal(raced.reason, "busy");
  assert.deepEqual(JSON.parse(readFileSync(lockPath, "utf8")), successor);
});

test("a lock whose owner record fails to land is not left behind", (t) => {
  const { scope } = sandbox(t);
  mkdirSync(dirname(scope.path), { recursive: true, mode: 0o700 });
  const lockPath = `${scope.path}.lock`;
  // open("wx") succeeds and the record write fails: the shape of a full disk,
  // produced here by a record that cannot be serialized. Before the fix the
  // path kept an empty lock file that no PID check could ever reclaim.
  assert.equal(claimGovernorLock(lockPath, { pid: process.pid, nonce: 1n }), "failed");
  assert.equal(existsSync(lockPath), false);
  assert.equal(claimGovernorLock(lockPath, { pid: process.pid, nonce: randomUUID() }), "acquired");
  assert.equal(claimGovernorLock(lockPath, { pid: process.pid, nonce: randomUUID() }), "held");
  assert.equal(releaseGovernorLock(lockPath, JSON.parse(readFileSync(lockPath, "utf8")).nonce), true);
  assert.equal(existsSync(lockPath), false);
});

test("an unreadable lock record is owned while young and reclaimed once orphaned", (t) => {
  const { scope } = sandbox(t);
  mkdirSync(dirname(scope.path), { recursive: true, mode: 0o700 });
  const lockPath = `${scope.path}.lock`;
  const age = (path, ms) => {
    const at = new Date(Date.now() - ms);
    utimesSync(path, at, at);
  };
  for (const record of ["", "{\"pid\":4"]) {
    // Fresh: a creator may still be between open and write. Fail closed.
    writeFileSync(lockPath, record, { mode: 0o600 });
    assert.equal(withGovernorLock(scope, () => ({ ok: true }), { waitMs: 0 }).reason, "busy");
    assert.equal(existsSync(lockPath), true);
    // Past the bound: nobody is coming back for it.
    age(lockPath, GOVERNOR_LOCK_ORPHAN_MS + 1);
    const artifactModes = {};
    const reclaimed = withGovernorLock(scope, () => ({ ok: true, value: "reclaimed" }), {
      waitMs: 0,
      observeArtifact: (kind, path) => { artifactModes[kind] = statSync(path).mode & 0o777; },
    });
    assert.equal(reclaimed.value, "reclaimed");
    assert.equal(artifactModes.recovery, 0o600);
    assert.equal(artifactModes.quarantine, 0o600);
    assert.deepEqual(readdirSync(dirname(scope.path)).filter((name) => name.includes(".lock")), []);
  }

  // A complete record is never an orphan, however old: a live owner may hold
  // its lock for as long as its critical section runs.
  writeFileSync(lockPath, JSON.stringify({ pid: process.pid, nonce: randomUUID() }), { mode: 0o600 });
  age(lockPath, GOVERNOR_LOCK_ORPHAN_MS * 10);
  assert.equal(withGovernorLock(scope, () => ({ ok: true }), { waitMs: 0 }).reason, "busy");
  assert.equal(existsSync(lockPath), true);
  releaseGovernorLock(lockPath, JSON.parse(readFileSync(lockPath, "utf8")).nonce);

  // The same bound applies to a recovery marker whose record never landed.
  const markerPath = `${lockPath}.recovery-${randomUUID()}`;
  writeFileSync(markerPath, "", { mode: 0o600 });
  assert.equal(withGovernorLock(scope, () => ({ ok: true }), { waitMs: 0 }).reason, "busy");
  age(markerPath, GOVERNOR_LOCK_ORPHAN_MS + 1);
  assert.equal(withGovernorLock(scope, () => ({ ok: true, value: "marker reclaimed" }), { waitMs: 0 }).value, "marker reclaimed");
  assert.equal(existsSync(markerPath), false);
});

test("an acquirer that finds its own restored record releases it instead of waiting on itself", (t) => {
  const { scope } = sandbox(t);
  mkdirSync(dirname(scope.path), { recursive: true, mode: 0o700 });
  const lockPath = `${scope.path}.lock`;
  const nonce = randomUUID();
  writeFileSync(lockPath, JSON.stringify({ pid: process.pid, nonce }), { mode: 0o600 });
  assert.equal(withGovernorLock(scope, () => ({ ok: true }), { waitMs: 0 }).reason, "busy");
  assert.equal(withGovernorLock(scope, () => ({ ok: true, value: "own" }), { waitMs: 0, nonce }).value, "own");
  assert.equal(existsSync(lockPath), false);
});

test("concurrent dead-owner recovery preserves successor unlock ownership", async (t) => {
  const box = sandbox(t, { authIdentity: "lock-race" });
  mkdirSync(dirname(box.scope.path), { recursive: true, mode: 0o700 });
  const lockPath = `${box.scope.path}.lock`;
  const abandonedNonce = randomUUID();
  writeFileSync(lockPath, JSON.stringify({ pid: 999_999_999, nonce: abandonedNonce }), { mode: 0o600 });
  const base = {
    root: box.root,
    host: "github.com",
    authIdentity: "lock-race",
    now: NOW,
    operation: "inspectGovernor",
  };
  const recovered = await Promise.all(Array.from({ length: 12 }, () => worker(base)));
  assert.ok(recovered.every((result) => result.ok), JSON.stringify(recovered));
  assert.deepEqual(
    readdirSync(dirname(box.scope.path)).filter((name) => name.includes(".lock")),
    [],
  );

  const staleRecoveryNonce = randomUUID();
  const staleRecoveryPath = `${lockPath}.recovery-${staleRecoveryNonce}`;
  writeFileSync(staleRecoveryPath, JSON.stringify({
    pid: 999_999_999,
    nonce: staleRecoveryNonce,
  }), { mode: 0o600 });
  assert.equal(withGovernorLock(
    box.scope,
    () => ({ ok: true, value: "stale recovery removed" }),
    { waitMs: 100 },
  ).value, "stale recovery removed");
  assert.equal(readdirSync(dirname(box.scope.path)).some(
    (name) => join(dirname(box.scope.path), name) === staleRecoveryPath,
  ), false);

  const successorNonce = randomUUID();
  writeFileSync(lockPath, JSON.stringify({ pid: process.pid, nonce: successorNonce }), { mode: 0o600 });
  assert.equal(releaseGovernorLock(lockPath, abandonedNonce), false);
  assert.equal(JSON.parse(readFileSync(lockPath, "utf8")).nonce, successorNonce);
  assert.equal(releaseGovernorLock(lockPath, successorNonce), true);
});

test("unwritable storage returns a fail-closed result", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-governor-blocked-"));
  t.after(() => {
    try { chmodSync(root, 0o700); } catch { /* cleanup below is exact */ }
    rmSync(root, { recursive: true, force: true });
  });
  const occupied = join(root, "occupied");
  writeFileSync(occupied, "not a directory");
  const scope = createGovernorScope({
    effectiveHost: "github.com",
    authIdentity: "auth-a",
    env: { XDG_CONFIG_HOME: occupied },
    now: () => NOW,
  }).value;
  assert.equal(registerLease(scope, lease(randomUUID())).reason, "unwritable");
});

test("twelve worker settlements preserve counters and account their accepted reservations", async (t) => {
  const box = sandbox(t, { authIdentity: "atomic-settlement-workers" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const grants = [];
  let currentAt = NOW;
  for (let index = 0; index < 12; index += 1) {
    const grant = registerIntent(box.scope, intent(randomUUID(), leaseId, currentAt)).value;
    grants.push(grant);
    assert.equal(startReservation(box.scope, grant.reservationId, grant.notBefore).ok, true);
    currentAt = grant.notBefore;
    box.setNow(currentAt);
  }
  const settlementAt = Math.max(...grants.map((grant) => grant.notBefore)) + 1;
  const resetMs = inspectGovernor(box.scope, settlementAt).value.budgets.core.resetMs;
  const results = await Promise.all(grants.map((grant, index) => worker({
    root: box.root,
    host: "github.com",
    authIdentity: "atomic-settlement-workers",
    now: settlementAt,
    operation: "settleReservationWithBudgetObservations",
    leaseId,
    reservationId: grant.reservationId,
    completion: {
      outcome: "measured-success",
      actualCosts: { core: 1, graphql: 0 },
      observations: [{
        resource: "core",
        limit: 5000,
        used: index + 1,
        remaining: 5000 - (index + 1),
        resetMs,
        receivedAt: settlementAt,
        source: "response-header",
        cost: 1,
      }],
    },
  })));
  assert.ok(results.every((result) => result.ok), JSON.stringify(results));
  const state = inspectGovernor(box.scope, settlementAt).value;
  assert.equal(state.budgets.core.used, 12);
  assert.equal(state.budgets.core.knownLocalUsed, 12);
  assert.equal(Object.values(state.reservations).reduce(
    (total, reservation) => total + reservation.accountedCosts.core,
    0,
  ), 12);
});

test("twelve real workers share one probe, preserve state, pace grants, and isolate scopes", async (t) => {
  const box = sandbox(t);
  const firstResetMs = NOW + 3_600_000;
  const resetAt = firstResetMs + 1;
  const secondResetMs = resetAt + 3_600_000;
  const firstEpoch = `5000:${firstResetMs}`;
  const secondEpoch = `5000:${secondResetMs}`;
  let leaseIds;
  do {
    leaseIds = Array.from({ length: 12 }, () => randomUUID());
  } while (
    leaseIds.slice().sort((left, right) => governorPhaseOffset(left, firstEpoch) - governorPhaseOffset(right, firstEpoch)).join() ===
    leaseIds.slice().sort((left, right) => governorPhaseOffset(left, secondEpoch) - governorPhaseOffset(right, secondEpoch)).join()
  );
  const base = { root: box.root, host: "github.com", authIdentity: "auth-a", now: NOW };
  const registrations = await Promise.all(leaseIds.map((leaseId) => worker({
    ...base,
    operation: "register-claim",
    lease: lease(leaseId),
  })));
  assert.equal(registrations.filter((result) => result.claim?.value?.status === "claimed").length, 1);
  assert.equal(registrations.filter((result) => result.claim?.value?.status === "waiting").length, 11);
  assert.equal(inspectGovernor(box.scope, NOW).value && Object.keys(inspectGovernor(box.scope, NOW).value.leases).length, 12);

  const winnerIndex = registrations.findIndex((result) => result.claim?.value?.status === "claimed");
  const winner = registrations[winnerIndex].claim.value;
  assert.equal(publishProbe(box.scope, leaseIds[winnerIndex], winner.nonce, budgets(), NOW, "core").ok, true);

  const intentIds = leaseIds.map(() => randomUUID());
  const scheduled = await Promise.all(leaseIds.map((leaseId, index) => worker({
    ...base,
    operation: "register-intent",
    lease: lease(leaseId),
    intent: intent(intentIds[index], leaseId),
  })));
  assert.ok(
    scheduled.every((result) => result.intent?.ok && result.intent.value.status === "scheduled"),
    JSON.stringify(scheduled),
  );
  const state = inspectGovernor(box.scope, NOW).value;
  assert.equal(Object.keys(state.reservations).length, 12);
  assert.equal(new Set(Object.keys(state.reservations)).size, 12);
  assert.ok(Object.values(state.reservations).reduce((sum, reservation) => sum + reservation.costs.core, 0) <= 4000);
  const slots = Object.values(state.reservations).map((reservation) => reservation.notBefore);
  assert.equal(new Set(slots).size, 12, "the shared lane must stagger equal-priority workers");
  assert.ok(leaseIds.includes(state.budgets.core.roundRobinCursor));

  for (let round = 1; round <= 2; round += 1) {
    const roundAt = NOW + round * 2 - 1;
    const releaseAt = roundAt + 1;
    box.setNow(roundAt);
    assert.equal(recordResourceBlock(box.scope, "core", releaseAt, "rate-limit").ok, true);
    const queued = await Promise.all(leaseIds.map((leaseId) => worker({
      ...base,
      now: roundAt,
      operation: "registerIntent",
      payload: intent(randomUUID(), leaseId, roundAt),
    })));
    assert.ok(queued.every((result) => result.value?.status === "paused"), JSON.stringify(queued));
    const roundClaim = claimNow(box.scope, leaseIds[0], releaseAt);
    assert.equal(publishProbe(box.scope, leaseIds[0], roundClaim.value.nonce, budgets(roundAt, {
      resetMs: firstResetMs,
    }), releaseAt, "core").ok, true);
  }

  const progressedAt = NOW + 4;
  const progressed = inspectGovernor(box.scope, progressedAt).value;
  assert.equal(Object.keys(progressed.reservations).length, 36);
  const perLease = Object.values(progressed.reservations).reduce((counts, reservation) => {
    counts[reservation.leaseId] = (counts[reservation.leaseId] ?? 0) + 1;
    return counts;
  }, {});
  assert.ok(leaseIds.every((leaseId) => perLease[leaseId] === 3), JSON.stringify(perLease));
  assert.ok(Object.values(progressed.reservations).reduce(
    (sum, reservation) => sum + reservation.costs.core,
    0,
  ) <= 4000);

  const otherHost = createGovernorScope({
    effectiveHost: "tenant.ghe.com",
    authIdentity: "auth-a",
    env: { XDG_CONFIG_HOME: box.root },
    now: () => NOW,
  }).value;
  assert.equal(Object.keys(inspectGovernor(otherHost, NOW).value.leases).length, 0);
  const otherAuth = await worker({
    ...base,
    authIdentity: "auth-b",
    operation: "inspectGovernor",
  });
  assert.equal(Object.keys(otherAuth.value.leases).length, 0);

  const released = await Promise.all(leaseIds.map((leaseId) => worker({
    ...base,
    now: progressedAt,
    operation: "releaseLease",
    leaseId,
  })));
  assert.ok(released.every((result) => result.ok), JSON.stringify(released));
  assert.equal(Object.keys(inspectGovernor(box.scope, progressedAt).value.reservations).length, 0);

  const resetBase = { ...base, now: resetAt };
  const resetLeases = leaseIds.map((leaseId) => lease(leaseId, resetAt));
  const resetRegistrations = await Promise.all(resetLeases.map((value) => worker({
    ...resetBase,
    operation: "register-claim",
    lease: value,
  })));
  assert.equal(resetRegistrations.filter((result) => result.claim?.value?.status === "claimed").length, 1);
  assert.equal(resetRegistrations.filter((result) => result.claim?.value?.status === "waiting").length, 11);
  const resetWinnerIndex = resetRegistrations.findIndex((result) => result.claim?.value?.status === "claimed");
  const resetWinner = resetRegistrations[resetWinnerIndex].claim.value;
  assert.equal(publishProbe(
    box.scope,
    leaseIds[resetWinnerIndex],
    resetWinner.nonce,
    budgets(resetAt, { resetMs: secondResetMs }),
    resetAt, "core").ok, true);

  const resetScheduled = await Promise.all(resetLeases.map((value) => worker({
    ...resetBase,
    operation: "registerIntent",
    payload: intent(randomUUID(), value.id, resetAt),
  })));
  assert.ok(resetScheduled.every((result) => result.value?.status === "scheduled"), JSON.stringify(resetScheduled));
  const resetState = inspectGovernor(box.scope, resetAt).value;
  assert.equal(resetState.epochs.core, secondEpoch);
  const firstPhaseOrder = leaseIds.slice().sort(
    (left, right) => governorPhaseOffset(left, firstEpoch) - governorPhaseOffset(right, firstEpoch),
  );
  const secondPhaseOrder = leaseIds.slice().sort(
    (left, right) => governorPhaseOffset(left, secondEpoch) - governorPhaseOffset(right, secondEpoch),
  );
  assert.notDeepEqual(secondPhaseOrder, firstPhaseOrder);
  for (const reservation of Object.values(resetState.reservations)) {
    assert.ok(reservation.notBefore >= resetAt + governorPhaseOffset(reservation.leaseId, secondEpoch));
  }

  const resetReservationIds = resetScheduled.map((result) => result.value.reservationId);
  const earliest = Math.min(...Object.values(resetState.reservations).map((reservation) => reservation.notBefore));
  const starts = await Promise.all(resetReservationIds.map((reservationId) => worker({
    ...resetBase,
    now: earliest,
    operation: "startReservation",
    reservationId,
  })));
  assert.equal(starts.filter((result) => result.value?.status === "started").length, 1);
  assert.equal(starts.filter((result) => result.value?.status === "waiting").length, 11);
});

test("twelve workers oversubscribe five spendable Core units and retain the local reserve", async (t) => {
  const box = sandbox(t, { authIdentity: "paced-five-unit-window" });
  const leaseIds = Array.from({ length: 12 }, () => randomUUID());
  const base = { root: box.root, host: "github.com",
    authIdentity: "paced-five-unit-window", now: NOW };
  const registrations = await Promise.all(leaseIds.map((leaseId) => worker({
    ...base, operation: "registerLease", payload: lease(leaseId),
  })));
  assert.ok(registrations.every((result) => result.ok), JSON.stringify(registrations));
  publishInitial(box.scope, leaseIds[0], NOW, budgets(NOW, { remaining: 1005 }));
  const initial = inspectGovernor(box.scope, NOW).value;
  const initiallySpendable = governorAvailableForGrant(initial, "core", NOW).spendable;
  assert.ok(initiallySpendable > 0 && initiallySpendable <= 5);
  const results = await Promise.all(leaseIds.map((leaseId) => worker({
    ...base, operation: "registerIntent", payload: intent(randomUUID(), leaseId),
  })));
  assert.ok(results.every((result) => result.ok), JSON.stringify(results));
  const scheduled = results.filter((result) => result.value.status === "scheduled");
  const paced = results.filter((result) => result.value.status === "waiting" &&
    result.value.reason === "reset" && result.value.resetMs === initial.budgets.core.resetMs);
  const waitingLeaseIds = leaseIds.filter((_, index) => results[index].value.status === "waiting");
  assert.ok(scheduled.length > 0 && scheduled.length <= initiallySpendable,
    JSON.stringify(results.map((result) => result.value)));
  assert.equal(scheduled.length + paced.length, 12,
    JSON.stringify(results.map((result) => result.value)));
  const state = inspectGovernor(box.scope, NOW).value;
  assert.equal(Object.keys(state.reservations).length, scheduled.length);
  assert.ok(Object.values(state.reservations).reduce((sum, reservation) =>
    sum + reservation.costs.core, 0) <= 5);
  assert.equal(new Set(Object.values(state.reservations)
    .map((reservation) => reservation.notBefore)).size, scheduled.length);
  assert.ok(Object.values(state.reservations).every((reservation) =>
    reservation.notBefore >= NOW && reservation.notBefore < initial.budgets.core.resetMs));
  assert.equal(governorAvailableForGrant(state, "core", NOW).spendable,
    initiallySpendable - scheduled.length);
  // The lane deliberately spreads admitted grants across the hour. The first
  // worker starts at its actual slot; the later slots remain reserved until
  // their owners reobserve/heartbeat, and no additional worker can charge.
  const firstGrant = scheduled.sort((left, right) =>
    left.value.notBefore - right.value.notBefore)[0];
  const started = await worker({ ...base, now: firstGrant.value.notBefore,
    operation: "startReservation", reservationId: firstGrant.value.reservationId });
  assert.equal(started.value.status, "started", JSON.stringify(started));
  const issuedAt = firstGrant.value.notBefore;
  const settled = completeReservation(box.scope, firstGrant.value.reservationId,
    { outcome: "measured-success", actualCost: { core: 1, graphql: 0 } }, issuedAt + 1);
  assert.equal(settled.ok, true, JSON.stringify(settled));
  assert.equal(settled.value.actualCosts.core, 1);
  const charged = inspectGovernor(box.scope, issuedAt + 1).value;
  assert.equal(charged.reservations[firstGrant.value.reservationId].actualCosts.core, 1);
  assert.equal(charged.reservations[firstGrant.value.reservationId].status, "completed");
  assert.ok(charged.budgets.core.remaining - charged.budgets.core.knownLocalUsed >= 1000);
  const extra = registerIntent(box.scope, intent(randomUUID(), waitingLeaseIds[0],
    issuedAt + 2));
  assert.equal(extra.ok, true);
  assert.notEqual(extra.value.status, "scheduled", JSON.stringify(extra.value));
  const resetAt = initial.budgets.core.resetMs + 1;
  box.setNow(resetAt);
  const renewed = await Promise.all(waitingLeaseIds.map((leaseId) => worker({
    ...base, now: resetAt, operation: "registerLease", payload: lease(leaseId, resetAt),
  })));
  assert.ok(renewed.every((result) => result.ok), JSON.stringify(renewed));
  const resetClaim = claimProbe(box.scope, waitingLeaseIds[0], resetAt, "core");
  assert.equal(resetClaim.value.status, "claimed");
  const resetPublish = publishProbe(box.scope, waitingLeaseIds[0], resetClaim.value.nonce,
    budgets(resetAt, { remaining: 5000 }), resetAt, "core");
  assert.equal(resetPublish.ok, true);
  const resumed = await Promise.all(waitingLeaseIds.map((leaseId) => worker({
    ...base, now: resetAt, operation: "registerIntent",
    payload: intent(randomUUID(), leaseId, resetAt),
  })));
  assert.ok(resumed.some((result) => result.ok && result.value.status === "scheduled"),
    JSON.stringify(resumed));
  assert.ok(resumed.filter((result) => result.value?.status === "scheduled")
    .every((result) => result.value.notBefore >= resetAt));
});

test("real probe and request owner crashes recover without releasing uncertain cost", async (t) => {
  const probeBox = sandbox(t);
  const ownerId = randomUUID();
  const waiterId = randomUUID();
  const base = { root: probeBox.root, host: "github.com", authIdentity: "auth-a", now: NOW };
  const probeOwner = spawnReady({
    ...base,
    operation: "claim-hold",
    lease: lease(ownerId),
    holdMs: 10_000,
  }, t);
  const claimed = await probeOwner.ready;
  assert.equal(claimed.claim.value.status, "claimed");
  probeOwner.child.kill("SIGKILL");
  await new Promise((resolve) => probeOwner.child.once("exit", resolve));
  registerLease(probeBox.scope, lease(waiterId));
  assert.equal(claimProbe(probeBox.scope, waiterId, NOW + GOVERNOR_PROBE_LEASE_MS - 1, "core").value.status, "waiting");
  assert.equal(claimProbe(probeBox.scope, waiterId, NOW + GOVERNOR_PROBE_LEASE_MS + 1, "core").value.status, "claimed");

  const requestBox = sandbox(t, { authIdentity: "auth-request" });
  const requestLeaseId = randomUUID();
  registerLease(requestBox.scope, lease(requestLeaseId));
  publishInitial(requestBox.scope, requestLeaseId);
  const grant = registerIntent(requestBox.scope, intent(randomUUID(), requestLeaseId)).value;
  const requestOwner = spawnReady({
    root: requestBox.root,
    host: "github.com",
    authIdentity: "auth-request",
    now: grant.notBefore,
    operation: "start-hold",
    reservationId: grant.reservationId,
    holdMs: 10_000,
  }, t);
  const started = await requestOwner.ready;
  assert.equal(started.started.value.status, "started");
  requestOwner.child.kill("SIGKILL");
  await new Promise((resolve) => requestOwner.child.once("exit", resolve));
  const afterExpiry = NOW + GOVERNOR_LEASE_TTL_MS + 1;
  const state = inspectGovernor(requestBox.scope, afterExpiry).value;
  assert.equal(state.leases[requestLeaseId], undefined);
  assert.equal(state.reservations[grant.reservationId].status, "started");
});

test("an expired GraphQL control owner frees the probe slot but retains its charge", (t) => {
  const box = sandbox(t);
  const ownerId = randomUUID();
  const waiterId = randomUUID();
  assert.equal(registerLease(box.scope, lease(ownerId)).ok, true);
  assert.equal(registerLease(box.scope, lease(waiterId)).ok, true);
  const first = claimProbe(box.scope, ownerId, NOW, "graphql");
  assert.equal(first.value.status, "claimed");
  const issued = inspectGovernor(box.scope, NOW).value;
  issued.controlReceipts.graphql.receipt.dispatches = [{ sequence: 1,
    operation: "graphql-observer", costs: { core: 0, graphql: 1 }, issuedAt: NOW,
    terminalAt: null, childPid: process.pid, childBirth: null, neverStarted: false }];
  assert.equal(writeGovernorState(box.scope.path, issued).ok, true);
  const takeoverAt = NOW + GOVERNOR_PROBE_LEASE_MS + 1;
  const second = claimProbe(box.scope, waiterId, takeoverAt, "graphql");
  assert.equal(second.value.status, "claimed");
  assert.notEqual(second.value.nonce, first.value.nonce);
  const ledger = inspectGovernor(box.scope, takeoverAt).value;
  assert.equal(ledger.debt.graphql.unresolvedUnits, 1);
  assert.equal(ledger.controlReceipts.graphql.intentId, second.value.nonce);
  assert.equal(publishProbe(box.scope, ownerId, first.value.nonce, budgets(takeoverAt),
    takeoverAt, "graphql").reason, "stale");
});

test("a suspended real lock owner is never replaced and a killed owner recovers", async (t) => {
  const box = sandbox(t);
  const command = JSON.stringify({
    root: box.root,
    host: "github.com",
    authIdentity: "auth-a",
    now: NOW,
    operation: "hold-lock",
    holdMs: 10_000,
  });
  const child = spawn(process.execPath, [WORKER, command], { stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
  await new Promise((resolve, reject) => {
    child.stdout.once("data", (chunk) => chunk.toString().includes("ready") ? resolve() : reject(new Error("worker did not lock")));
    child.once("error", reject);
  });
  child.kill("SIGSTOP");
  assert.equal(withGovernorLock(box.scope, () => ({ ok: true }), { waitMs: 10 }).reason, "busy");
  child.kill("SIGKILL");
  await new Promise((resolve) => child.once("exit", resolve));
  assert.equal(withGovernorLock(box.scope, () => ({ ok: true, value: "recovered" }), { waitMs: 100 }).value, "recovered");
});

test("governor health is redacted and discriminates stale, waiting, blocked, and healthy", (t) => {
  const { scope } = sandbox(t);
  assert.equal(governorHealth(inspectGovernor(scope, NOW), NOW).status, "stale");
  const leaseId = randomUUID();
  registerLease(scope, lease(leaseId));
  assert.equal(claimProbe(scope, leaseId, NOW, "core").value.status, "claimed");
  assert.equal(governorHealth(inspectGovernor(scope, NOW), NOW).status, "waiting for probe");
  const claim = inspectGovernor(scope, NOW).value.probeClaims.core;
  publishProbe(scope, leaseId, claim.nonce, budgets(), NOW, "core");
  // One resource published is not a healthy account while the other has never
  // been observed. Independent claims do not mean independent health.
  assert.equal(governorHealth(inspectGovernor(scope, NOW), NOW).status, "stale");
  const graphqlClaim = claimProbe(scope, leaseId, NOW, "graphql");
  assert.equal(graphqlClaim.value.status, "claimed");
  publishProbe(scope, leaseId, graphqlClaim.value.nonce, budgets(), NOW, "graphql");
  assert.equal(governorHealth(inspectGovernor(scope, NOW), NOW).status, "healthy");
  recordResourceBlock(scope, "core", NOW + 60_000, "rate-limit");
  const health = governorHealth(inspectGovernor(scope, NOW), NOW);
  assert.equal(health.status, "blocked");
  assert.deepEqual(Object.keys(health).sort(), ["debtGroups", "leases", "quiescentGroups", "resources", "status"]);
  assert.equal(health.debtGroups, 0);
  assert.equal(health.quiescentGroups, 0);
});


test("a queued HTTP call rechecks a newly shared resource block without changing its started charge", (t) => {
  const box = sandbox(t, { authIdentity: "queued-http-shared-block" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const grant = registerIntent(box.scope, intent(randomUUID(), leaseId)).value;
  const at = grant.notBefore;
  box.setNow(at);
  assert.equal(startReservation(box.scope, grant.reservationId, at).value.status, "started");
  assert.equal(inspectAdmittedHttpStart(box.scope, "catalog:actions-workflows", at).ok, true);
  const resetMs = inspectGovernor(box.scope, at).value.budgets.core.resetMs;
  const crossingClock = [resetMs - 1, resetMs];
  assert.equal(inspectAdmittedHttpStart(box.scope, "catalog:actions-workflows", () => crossingClock.shift()).reason, "budget-reset",
    "a reset crossed during inspection must prevent the actual HTTP start");
  assert.equal(crossingClock.length, 0);
  assert.equal(recordResourceBlock(box.scope, "core", resetMs, "rate-limit").ok, true);
  assert.deepEqual(inspectAdmittedHttpStart(box.scope, "catalog:actions-workflows", at), {
    ok: false, reason: "blocked", resource: "core", retryAt: resetMs,
  });
  assert.equal(inspectAdmittedHttpStart(box.scope, "tab:issues", at).ok, true);
  assert.equal(inspectAdmittedHttpStart(box.scope, "tab:actions-runs", resetMs).reason, "budget-reset");
  const reservation = inspectGovernor(box.scope, at).value.reservations[grant.reservationId];
  assert.equal(reservation.status, "started");
  assert.deepEqual(reservation.costs, { core: 1, graphql: 0 });
  assert.equal(reservation.actualCosts, null);
  assert.equal(completeReservation(box.scope, grant.reservationId, { outcome: "rejected" }, at).ok, true);
  assert.deepEqual(inspectGovernor(box.scope, at).value.reservations[grant.reservationId].actualCosts, { core: 1, graphql: 0 });
});


test("SET-06 setup admission and receipt outcomes preserve one declared request and its observation", async (t) => {
  for (const mode of ["denied", "retryable", "blocked"]) {
    const at = Date.now();
    const box = sandbox(t, { authIdentity: `setup-${mode}`, now: at });
    const leaseId = randomUUID();
    registerLease(box.scope, lease(leaseId, at));
    publishInitial(box.scope, leaseId, at, budgets(at, { remaining: mode === "denied" ? 0 : 5000 }));
    const lockPath = `${box.scope.path}.lock`;
    const nonce = randomUUID();
    let calls = 0;
    const result = await runAdmittedOperation({
      scope: box.scope, leaseId, operation: "setup:actions-workflows", now: box.now,
      waitMs: GOVERNOR_PHASE_WINDOW_MS + 2_000,
      wait: async (ms) => box.setNow(box.now() + ms + 1),
      run: async () => {
        const response = await ghApi(["repos/acme/widget/actions/workflows?per_page=100&page=1"], {
          operation: "setup:actions-workflows", includeHeaders: true,
          run: (args, options) => runGh(args, { ...options,
            execute: () => { calls += 1; return closedGh('HTTP/2 200 OK\r\n\r\n{"total_count":0,"workflows":[]}'); } }),
        });
        const observation = parseActionsSetup(response.body, response.headers);
        const checkedAt = box.now();
        if (mode === "retryable") writeFileSync(lockPath, JSON.stringify({ pid: process.pid, nonce }));
        if (mode === "blocked") writeFileSync(box.scope.path, "corrupt ledger");
        return { ...response, observation, checkedAt };
      },
    });
    if (mode === "denied") {
      assert.equal(result.ok, false); assert.equal(calls, 0); continue;
    }
    assert.equal(calls, 1);
    if (mode === "blocked") {
      assert.equal(result.ok, false);
      assert.match(result.error.message, /receipt settlement blocked/);
      continue;
    }
    assert.equal(result.ok, true, result.error?.message);
    assert.equal(result.value.observation.title, "No workflows found");
    assert.equal(result.value.checkedAt, box.now());
    const charged = JSON.parse(readFileSync(box.scope.path, "utf8")).reservations[result.reservationId];
    assert.equal(charged.status, "started");
    assert.equal(charged.costs.core, 1);
    assert.equal(releaseGovernorLock(lockPath, nonce), true);
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline && inspectGovernor(box.scope, box.now()).value.reservations[result.reservationId].status !== "completed") {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const settled = inspectGovernor(box.scope, box.now()).value.reservations[result.reservationId];
    assert.equal(settled.status, "completed");
    assert.equal(settled.actualCosts.core, 1);
    assert.equal(calls, 1);
  }
});

// ---------- Debt-journal compaction (2026-10-26 plan) ----------

function journalControlReceipt(scope, resource, at, bootId) {
  const costs = { core: 0, graphql: 0, [resource]: 1 };
  return {
    leaseId: randomUUID(), intentId: randomUUID(), costs, actualCosts: null,
    accountedCosts: { core: 0, graphql: 0 }, notBefore: at, status: "started",
    epochs: { core: null, graphql: null }, startedAt: at, completedAt: null, outcome: null,
    receipt: {
      scopeHash: scope.hash, ownerNonce: randomUUID(), generation: randomUUID(),
      ownerPid: process.pid, ownerBirth: "owner-birth", bootId,
      deadline: at + 60_000, allowance: { ...costs },
      dispatches: [{ sequence: 1, operation: "graphql-observer", costs: { ...costs },
        issuedAt: at, terminalAt: at, childPid: null, childBirth: null, neverStarted: false }],
    },
  };
}

// Fills the journal to its cap with single-unit groups that have known owners,
// except the last one, which is the owner-less shared group, and sets the debt
// totals the loader checks against the groups.
function fillJournal(state, { quiescent, at, resources = () => "graphql", bootId = () => null }) {
  const totals = { core: 0, graphql: 0 };
  for (let index = 0; index < GOVERNOR_MAX_DEBT_GROUPS; index += 1) {
    const resource = resources(index);
    const id = index === GOVERNOR_MAX_DEBT_GROUPS - 1 ? UNKNOWN_DEBT_GROUP_ID : randomUUID();
    state.debtGroups[id] = testDebtGroup({ resource, at, quiescent,
      ownerNonce: id === UNKNOWN_DEBT_GROUP_ID ? null : randomUUID(), bootId: bootId(index) });
    totals[resource] += 1;
  }
  for (const resource of RATE_RESOURCES) {
    state.debt[resource] = quiescent
      ? { unresolvedUnits: 0, unresolvedCount: 0, quiescentUnits: totals[resource], quiescentCount: totals[resource], revision: 1 }
      : { unresolvedUnits: totals[resource], unresolvedCount: totals[resource], quiescentUnits: 0, quiescentCount: 0, revision: 1 };
  }
}

test("a full quiescent debt journal compacts before a claim retires its control receipt", (t) => {
  // The researched 2026-10-19 ledger: 128 quiescent single-unit groups (120 GraphQL,
  // 8 core, one of them owner-less), one started GraphQL control receipt with a
  // terminal dispatch whose generation has no group, and no live probe claim.
  const box = sandbox(t, { authIdentity: "full-quiescent-journal" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const state = inspectGovernor(box.scope, NOW).value;
  const at = NOW - 1;
  fillJournal(state, { quiescent: true, at,
    resources: (index) => (index < 120 ? "graphql" : "core"),
    bootId: (index) => `boot-${index % 2}` });
  state.controlReceipts.graphql = journalControlReceipt(box.scope, "graphql", at, "boot-0");
  state.observers.graphql.nextAt = NOW;
  assert.equal(writeGovernorState(box.scope.path, state).ok, true);
  assert.equal(Object.keys(inspectGovernor(box.scope, NOW).value.debtGroups).length, GOVERNOR_MAX_DEBT_GROUPS);

  const claimAt = NOW + 1;
  const claim = claimProbe(box.scope, leaseId, claimAt, "graphql");
  assert.equal(claim.ok, true, JSON.stringify(claim));
  assert.equal(claim.value.status, "claimed");
  const compacted = inspectGovernor(box.scope, claimAt);
  assert.equal(compacted.ok, true, "the compacted ledger must load");
  const groups = Object.values(compacted.value.debtGroups);
  assert.equal(groups.length, 3, "one merged group per boot plus the retired receipt's own group");
  // The loader rejects a ledger whose group sums differ from its debt totals,
  // so a successful round trip also proves the merged groups add up.
  const reloaded = normalizeGovernorState(JSON.parse(serializeGovernorState(compacted.value)), claimAt);
  assert.ok(reloaded, "the compacted ledger round-trips through serialization");
  assert.deepEqual(reloaded.debt, compacted.value.debt);
  const debt = compacted.value.debt;
  assert.equal(debt.graphql.unresolvedUnits + debt.graphql.quiescentUnits, 121);
  assert.equal(debt.core.unresolvedUnits + debt.core.quiescentUnits, 8);
  for (const group of groups) {
    assert.equal(group.sealed, true);
    if (group.ownerNonce === null) assert.equal(group.unknownChild, true);
  }
  assert.equal(acknowledgeSealedGeneration(box.scope,
    { generation: UNKNOWN_DEBT_GROUP_ID, ownerNonce: randomUUID() }, randomUUID(), claimAt).value.status,
  "absent", "a merged-away generation is already the acknowledged outcome");

  const published = publishProbe(box.scope, leaseId, claim.value.nonce, budgets(claimAt), claimAt, "graphql");
  assert.equal(published.ok, true, JSON.stringify(published));
  const retired = inspectGovernor(box.scope, claimAt).value;
  assert.equal(retired.debt.graphql.quiescentUnits + retired.debt.graphql.unresolvedUnits, 1,
    "publishing retires the merged quiescent GraphQL debt and keeps the receipt retired this claim");
  assert.equal(retired.debt.core.quiescentUnits, 8, "a GraphQL publication leaves core debt alone");
  assert.equal(Object.values(retired.debtGroups).some((group) => group.units.graphql > 1), false);
});

test("a full journal of unsettled owner generations reports debt-journal-full and settles by itself", (t) => {
  const box = sandbox(t, { authIdentity: "full-unsettled-journal" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const state = inspectGovernor(box.scope, NOW).value;
  fillJournal(state, { quiescent: false, at: NOW - 1 });
  // An explicit boot id keeps the shared-group lookup from matching the
  // owner-less group whatever coordinationBootId() returns on the test host.
  state.controlReceipts.graphql = journalControlReceipt(box.scope, "graphql", NOW - 1, "boot-live");
  state.observers.graphql.nextAt = NOW;
  assert.equal(writeGovernorState(box.scope.path, state).ok, true);
  const before = readFileSync(box.scope.path);

  const claim = claimProbe(box.scope, leaseId, NOW + 1, "graphql");
  assert.equal(claim.ok, false);
  assert.equal(claim.reason, "debt-journal-full");
  assert.ok(Number.isFinite(claim.retryAt) && claim.retryAt > NOW + 1, "a full journal names when to retry");
  assert.ok(claim.retryAt <= NOW + 1 + BUDGET_PROBE_MS, "retry is bounded by the probe interval");
  assert.deepEqual(readFileSync(box.scope.path), before, "a rejected claim writes nothing");
  assert.equal(inspectGovernor(box.scope, NOW + 1).value.debt.graphql.unresolvedUnits, GOVERNOR_MAX_DEBT_GROUPS);

  const settledAt = NOW + IDENTITY_UNCERTAIN_MAX_MS + 1;
  assert.equal(registerLease(box.scope, lease(leaseId, settledAt), settledAt).ok, true);
  const settled = inspectGovernor(box.scope, settledAt).value;
  assert.ok(Object.keys(settled.debtGroups).length < GOVERNOR_MAX_DEBT_GROUPS,
    "outliving the uncertainty window quiesces the generations and compaction merges them");
  assert.equal(settled.debt.graphql.quiescentUnits, GOVERNOR_MAX_DEBT_GROUPS);
  assert.equal(settled.debt.graphql.unresolvedUnits, 0);
  const later = claimProbe(box.scope, leaseId, settledAt + 1, "graphql");
  assert.equal(later.ok, true, JSON.stringify(later));
  assert.equal(later.value.status, "claimed");
});

test("compaction waits for a live probe claim and the merged group retires on the next publication", (t) => {
  const box = sandbox(t, { authIdentity: "compaction-live-claim" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const claimAt = NOW + 1;
  const live = claimNow(box.scope, leaseId, claimAt, "core");
  assert.ok(live.value.leaseUntil > claimAt);
  const state = inspectGovernor(box.scope, claimAt).value;
  fillJournal(state, { quiescent: true, at: NOW - 1, resources: () => "core" });
  assert.equal(writeGovernorState(box.scope.path, state).ok, true);

  assert.equal(heartbeatLease(box.scope, leaseId, { core: 1, graphql: 0 }, claimAt + 1, "actions").ok, true);
  assert.equal(Object.keys(inspectGovernor(box.scope, claimAt + 1).value.debtGroups).length,
    GOVERNOR_MAX_DEBT_GROUPS, "a live claim's snapshot keeps every group intact");

  const expiredAt = live.value.leaseUntil + 1;
  assert.equal(heartbeatLease(box.scope, leaseId, { core: 1, graphql: 0 }, expiredAt, "actions").ok, true);
  const merged = inspectGovernor(box.scope, expiredAt).value;
  assert.equal(Object.keys(merged.debtGroups).length, 1, "one boot, one merged quiescent group");
  const [group] = Object.values(merged.debtGroups);
  assert.equal(group.units.core, GOVERNOR_MAX_DEBT_GROUPS);
  assert.equal(group.counts.core, GOVERNOR_MAX_DEBT_GROUPS);
  assert.equal(group.quiescent, true);
  assert.equal(group.barrierAt, NOW - 1);
  assert.equal(merged.debt.core.quiescentUnits, GOVERNOR_MAX_DEBT_GROUPS);

  const next = claimNow(box.scope, leaseId, expiredAt + 1, "core");
  assert.equal(publishProbe(box.scope, leaseId, next.value.nonce, budgets(expiredAt + 1), expiredAt + 1, "core").ok, true);
  const retired = inspectGovernor(box.scope, expiredAt + 1).value;
  assert.equal(retired.debt.core.quiescentUnits, 0);
  assert.equal(retired.debt.core.quiescentCount, 0);
  assert.deepEqual(retired.debtGroups, {});
});

test("journals below the compaction threshold keep their per-generation groups", (t) => {
  const box = sandbox(t, { authIdentity: "small-journal-untouched" });
  const leaseId = randomUUID();
  registerLease(box.scope, lease(leaseId));
  publishInitial(box.scope, leaseId);
  const state = inspectGovernor(box.scope, NOW).value;
  const count = DEBT_JOURNAL_COMPACT_AT - 1;
  for (let index = 0; index < count; index += 1) {
    state.debtGroups[randomUUID()] = testDebtGroup({ at: NOW - 1 });
  }
  state.debt.core = { unresolvedUnits: 0, unresolvedCount: 0, quiescentUnits: count, quiescentCount: count, revision: 1 };
  assert.equal(writeGovernorState(box.scope.path, state).ok, true);
  assert.equal(heartbeatLease(box.scope, leaseId, { core: 1, graphql: 0 }, NOW + 1, "actions").ok, true);
  assert.equal(Object.keys(inspectGovernor(box.scope, NOW + 1).value.debtGroups).length, count);
});
