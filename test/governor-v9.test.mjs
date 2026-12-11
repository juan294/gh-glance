import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import * as app from "../index.mjs";
import { populatedGovernorV7 } from "./fixtures/populated-governor-v7.mjs";

const NOW = Math.floor(Date.now() / 1000) * 1000;
function fixture(t, version = 8, live = false) {
  const root = mkdtempSync(join(tmpdir(), "glance-v9-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { XDG_CONFIG_HOME: root };
  const scope = app.createGovernorScope({ effectiveHost: "github.com", authIdentity: "fixture", env, now: () => NOW }).value;
  const { at, state } = populatedGovernorV7(scope, NOW, { includeLiveLease: live });
  state.version = version;
  const raw = JSON.stringify(state) + "\n";
  writeFileSync(scope.path, raw);
  return { scope, path: scope.path, at, state, raw };
}

test("GV9-01 the key read reserves two GraphQL points under protocol 9", () => {
  assert.equal(app.GOVERNOR_STATE_VERSION, 9);
  assert.deepEqual(app.operationCost("keys:lists"), { core: 0, graphql: 2 });
});

for (const version of [7, 8]) {
  test(`GV9-02/05 protocol ${version} preserves complete populated state on migration`, t => {
    const { path, at, state, raw } = fixture(t, version);
    const migrated = app.readGovernorState(path, at, { persistMigration: false });
    assert.deepEqual(migrated.value, { ...state, version: 9 });
    assert.equal(app.readGovernorState(path, at).ok, true);
    assert.equal(readFileSync(path + `.pre-v${version + 1}.backup`, "utf8"), raw);
  });

  test(`GV9-03/05 live protocol ${version} blocks writes until the last expiry`, t => {
    const { path, scope, at, state, raw } = fixture(t, version, true);
    const expiry = Math.max(...Object.values(state.leases).map(l => l.expiresAt));
    for (const result of [app.readGovernorState(path, at), app.registerLease(scope, {}, at)]) {
      assert.equal(result.reason, "restart-required");
      assert.equal(result.retryAt, expiry);
    }
    assert.equal(readFileSync(path, "utf8"), raw);
    assert.equal(app.readGovernorState(path, expiry).ok, true);
  });
}

test("GV9-04 incompatible backup names its path and rejected mutations preserve exact bytes", t => {
  const { path, raw, scope, at } = fixture(t);
  const backupPath = path + ".pre-v9.backup";
  writeFileSync(backupPath, "unrelated");
  const conflict = app.registerLease(scope, {}, at);
  assert.equal(conflict.reason, "backup-conflict");
  assert.equal(conflict.backupPath, backupPath);
  assert.ok(app.recoveryCause(conflict).action.includes(backupPath));
  assert.equal(readFileSync(path, "utf8"), raw);
  rmSync(backupPath);
  assert.equal(app.registerLease(scope, {}, at).ok, false);
  assert.equal(readFileSync(backupPath, "utf8"), raw);
  writeFileSync(path, raw);
  assert.equal(app.readGovernorState(path, at).ok, true);
  assert.equal(readFileSync(backupPath, "utf8"), raw);
});

test("GV9-06 future readers refuse protocol 10 without modifying it", t => {
  const { path, raw, at } = fixture(t, 10);
  assert.equal(app.readGovernorState(path, at).reason, "version-mismatch");
  assert.equal(readFileSync(path, "utf8"), raw);
});

test("GV9-07/08 background key receipts refund one point and respect a failed observer", t => {
  const { scope, path, state } = fixture(t);
  const at = NOW + 10000;
  scope.now = () => at;
  const initial = { ...app.emptyGovernorState(), budgets: state.budgets, epochs: state.epochs, observers: state.observers };
  assert.equal(app.writeGovernorState(path, initial).ok, true);
  const id = randomUUID();
  assert.equal(app.registerLease(scope, { id, expiresAt: at + 90000, floorMs: 5000, activeTab: "actions",
    phaseSeed: { seed: id, registeredAt: NOW }, demand: { core: 0, graphql: 2 } }, at).ok, true);
  const decision = app.admitGovernorOperation(scope, id, "keys:lists", "background", at);
  assert.equal(decision.value.status, "started");
  const cap = decision.value.receiptCapability;
  const before = app.inspectGovernor(scope, at).value.budgets.graphql.laneNextAt;
  const issue = app.issueGovernorDispatch(scope, cap, "keys:lists", at);
  assert.equal(issue.ok, true);
  assert.equal(app.terminalGovernorDispatch(scope, cap, issue.value.sequence, at).ok, true);
  assert.equal(app.completeReservation(scope, decision.value.reservationId, {
    outcome: "measured-success", actualCosts: { core: 0, graphql: 1 },
  }, at).ok, true);
  const ledger = app.inspectGovernor(scope, at).value;
  const receipt = ledger.reservations[decision.value.reservationId];
  assert.equal(receipt.receipt.dispatches[0].operation, "keys:lists");
  assert.equal(receipt.actualCosts.graphql, 1);
  assert.ok(ledger.budgets.graphql.laneNextAt < before);
  ledger.observers.graphql.outcome = "failed";
  assert.equal(app.writeGovernorState(path, ledger).ok, true);
  assert.equal(app.admitGovernorOperation(scope, id, "keys:lists", "background", at).value.reason, "probe-failed");
});

test("KS-07 a real overrun dispatch settles its failed receipt with counter evidence and a shared reset deadline", async t => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { scope, state } = fixture(t);
  const at = NOW + 10000;
  scope.now = () => at;
  const budget = state.budgets.graphql;
  const resetMs = budget.resetMs;
  const meter = { cost: 3, limit: budget.limit, remaining: budget.remaining-3, used: budget.used+3, resetAt: new Date(resetMs).toISOString() };
  const stdout = "HTTP/2 200 OK\r\n\r\n" + JSON.stringify({ data: { rateLimit: meter, r0: null } });
  scope.executeGh = (_command, _argv, options) => promisify(execFile)(process.execPath, ["-e",
    "process.stdin.resume();process.stdin.on('end',()=>process.stdout.write(process.argv[1]))", stdout], options);
  assert.equal(app.writeGovernorState(scope.path, { ...app.emptyGovernorState(), budgets: state.budgets, epochs: state.epochs, observers: state.observers }).ok, true);
  const id = randomUUID();
  assert.ok(app.registerLease(scope, { id, expiresAt: at + 90000, floorMs: 5000, activeTab: "actions",
    phaseSeed: { seed: id, registeredAt: NOW }, demand: { core: 0, graphql: 2 } }, at).ok);
  const partition = { coordinationRoot: dirname(scope.path), host: scope.host, accessKey: "b".repeat(64) };
  const view = await app.refreshListKeys(partition, id, undefined, { now: scope.now, targets: ["acme/widget"],
    admit: args => app.runAdmittedOperation({ ...args, scope }),
  });
  assert.equal(view.reason, "overrun");
  const ledger = app.inspectGovernor(scope, at).value;
  const [reservation] = Object.values(ledger.reservations);
  assert.equal(reservation.status, "completed");
  assert.notEqual(reservation.outcome, "measured-success");
  assert.equal(reservation.receipt.dispatches[0].operation, "keys:lists");
  assert.equal(ledger.budgets.graphql.used, meter.used);
  assert.equal(view.nextDueAt, resetMs + app.BUDGET_RESET_GRACE_MS);
  assert.equal(app.claimListKeys(partition, { now: () => at+60000 }).retryAt, view.nextDueAt);
  app.operationPausedUntil("keys:lists", view.nextDueAt);
});
