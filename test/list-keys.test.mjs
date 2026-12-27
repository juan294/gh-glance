import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import * as app from "../index.mjs";
import { graphqlResponseFor, readGraphqlDocument } from "./pty/fixtures/graphql-response.mjs";

const names = (count) => Array.from({ length: count }, (_, i) => `owner/repo-${i}`);
const rows = (count) => Array.from({ length: count }, (_, i) => ({ number: i + 1, updatedAt: "2026-12-09T01:00:00Z" }));
const connection = (count) => ({ totalCount: count, nodes: rows(count) });

test("LK-01 the bounded key document queries both ordered lists in all 32 slots", () => {
  const { query, points } = app.GRAPHQL_QUERIES.keys;
  assert.equal(app.LIST_KEYS_SLOTS, 32);
  assert.equal(app.ACQUISITION_MAX_LIVE_TARGETS, app.LIST_KEYS_SLOTS);
  assert.equal(points, 2);
  assert.equal(query.match(/\$\w+:\w+!/g).length, 97);
  const fields = "(first:$k,states:OPEN,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{number updatedAt}}";
  for (let i = 0; i < 32; i++) {
    assert.ok(query.includes(`r${i}:repository(owner:$o${i},name:$n${i}) @include(if:$u${i}){issues${fields} pullRequests${fields}}`));
  }
  assert.match(query, /rateLimit\{cost limit used remaining resetAt\}/);
  assert.ok(Buffer.byteLength(query) < 12000);
});

test("LK-02 every key slot supplies typed variables, including unused slots", () => {
  for (const count of [0, 1, 13, 32]) {
    const { slots, variables } = app.listKeyVariables(names(count));
    assert.deepEqual(slots, names(count));
    const input = JSON.parse(app.graphqlInput("keys", variables));
    assert.equal(input.variables.k, 10);
    for (let i = 0; i < 32; i++) {
      assert.equal(input.variables[`o${i}`], i < count ? "owner" : "-");
      assert.equal(input.variables[`n${i}`], i < count ? `repo-${i}` : "-");
      assert.equal(input.variables[`u${i}`], i < count);
    }
  }
  for (const invalid of [names(33), ["noslash"], ["Owner/repo"], ["o/n", "o/n"]]) {
    assert.throws(() => app.listKeyVariables(invalid));
  }
});

test("LK-03 a partial response isolates missing or malformed repositories", () => {
  const repo = { issues: connection(12), pullRequests: connection(0) };
  const full = app.parseListKeys({ status: 200, data: { r0: repo } }, names(1));
  assert.equal(full.usable, true);
  assert.deepEqual(full.repositories[names(1)[0]], {
    state: "ok", issues: { total: 12, pairs: rows(10) }, prs: { total: 0, pairs: [] },
  });
  const result = app.parseListKeys({ status: 200, failure: new Error("gh exited 1"),
    data: { r0: repo, r1: null, r2: repo, r3: { ...repo, issues: { totalCount: 0.1, nodes: [] } },
      r4: { ...repo, issues: { totalCount: 1, nodes: [{ number: 1 }] } } } }, names(5));
  assert.equal(result.usable, true);
  assert.deepEqual(Object.values(result.repositories).map(r => r.state),
    ["ok", "unavailable", "ok", "unavailable", "unavailable"]);
  for (const page of [{ status: 502, data: { r0: repo } }, { status: 200, data: null }]) {
    assert.deepEqual(app.parseListKeys(page, names(1)), { usable: false, repositories: {} });
  }
});

test("LK-04 verdict compares newer keys by number and distinguishes an empty list from no rows", () => {
  const pairs = rows(2), entry = { total: 2, pairs };
  const held = { rows: pairs, total: 2, lastSuccessAt: 1 };
  const cases = [
    [entry, { rows: null }, "changed"], [entry, { total: 4, lastSuccessAt: 2 }, "same"],
    [entry, { total: 3 }, "changed"], [entry, { total: null }, "changed"],
    [entry, { rows: pairs.slice(1) }, "changed"],
    [entry, { rows: [pairs[1], { ...pairs[0], updatedAt: "older" }] }, "changed"],
    [{ total: 50, pairs: rows(10) }, { total: 50, rows: rows(50) }, "same"],
    [entry, { rows: [...pairs].reverse() }, "same"], [null, {}, "unknown"],
    [{ total: 0, pairs: [] }, { total: 0, rows: [] }, "same"],
  ];
  for (const [key, overrides, expected] of cases) {
    assert.equal(app.listKeysVerdict({ entry: key, observedAt: 2, held: { ...held, ...overrides } }), expected);
  }
});

test("LK-05 list keys and row mappers agree on the same fixture data and detect an edit and a closure", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-key-agreement-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "fixture.json");
  const previous = process.env.GH_GLANCE_ATTENTION_FILE;
  process.env.GH_GLANCE_ATTENTION_FILE = file;
  t.after(() => {
    if (previous === undefined) delete process.env.GH_GLANCE_ATTENTION_FILE;
    else process.env.GH_GLANCE_ATTENTION_FILE = previous;
  });
  const sources = { issues: rows(3), prs: rows(2) };
  const save = () => writeFileSync(file, JSON.stringify({ repositories: { "owner/repo": { sources } } }));
  const data = (kind, variables) => JSON.parse(graphqlResponseFor(readGraphqlDocument(app.graphqlInput(kind, variables))).body).data;
  const { slots, variables } = app.listKeyVariables(["owner/repo"]);
  const keys = () => app.parseListKeys({ status: 200, data: data("keys", variables) }, slots).repositories["owner/repo"];
  save();
  const original = {};
  const verdict = (kind) => app.listKeysVerdict({ entry: keys()[kind], held: original[kind], observedAt: 2 });
  for (const [kind, field, map] of [["issues", "issues", app.ISSUE_ROW], ["prs", "pullRequests", app.PR_ROW]]) {
    const page = data(kind, { owner: "owner", name: "repo", after: null, first: 50 }).repository[field];
    original[kind] = { total: page.totalCount, rows: page.nodes.map(map), lastSuccessAt: 1 };
    assert.deepEqual(original[kind].rows.map(r => r.number), sources[kind].map(r => r.number));
    assert.equal(verdict(kind), "same");
  }
  sources.issues[0].updatedAt = "2026-12-09T02:00:00Z";
  sources.prs.pop();
  save();
  assert.equal(verdict("issues"), "changed");
  assert.equal(verdict("prs"), "changed");
});

function keyStore(t) {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-key-store-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = { coordinationRoot: root, host: "github.com", accessKey: "a".repeat(64) };
  let at = 100000;
  const options = { pid: 101, now: () => at, kill: () => {} };
  return { scope, options, advance(ms) { at += ms; }, path: app.listKeysPath(scope) };
}
const repoKeys = { "a/b": { state: "ok", issues: { total: 0, pairs: [] }, prs: { total: 0, pairs: [] } } };
test("KS-01/04 missing, invalid and oversized files recover under the persistence lock", t => {
  const { scope, options, path } = keyStore(t);
  assert.equal(app.readListKeys(scope).status, "missing");
  const { nonce } = app.claimListKeys(scope, options);
  assert.ok(app.publishListKeys(scope, nonce, { outcome: "ok", repositories: repoKeys }, options).ok);
  const bytes = readFileSync(path, "utf8");
  if (process.platform !== "win32") {
    chmodSync(path, 0o644);
    assert.equal(app.readListKeys(scope).status, "unreadable");
    const privateClaim = app.claimListKeys(scope, options);
    assert.ok(app.publishListKeys(scope, privateClaim.nonce, { outcome: "ok", repositories: repoKeys }, options).ok);
    assert.equal(statSync(path).mode & 0o777, 0o600);
  }
  assert.deepEqual(app.readListKeys(scope).repositories, repoKeys);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  for (const raw of ["{", bytes.replace('"version":1', '"version":3'), bytes.replace('"version":1','"surprise":1,"version":1'),
    bytes.replace('"total":0', '"total":0,"extra":2'), " ".repeat(300 * 1024)]) {
    writeFileSync(path, raw);
    assert.equal(app.readListKeys(scope).status, "unreadable");
  }
  writeFileSync(path + ".lock", "");
  assert.equal(app.claimListKeys(scope, options).ok, false);
  assert.equal(readFileSync(path, "utf8").length, 300 * 1024);
  utimesSync(path + ".lock", new Date(0), new Date(0));
  const recovered = app.claimListKeys(scope, options);
  assert.equal(recovered.ok, true);
  assert.equal(app.publishListKeys(scope, recovered.nonce, { outcome: "ok", repositories: repoKeys }, options).ok, true);
  assert.equal(app.readListKeys(scope).generation, 1);
});

test("KS-04 a lock open failure reports unwritable and preserves the key document", t => {
  const { scope, options, path } = keyStore(t);
  const initial = app.claimListKeys(scope, options);
  assert.ok(app.publishListKeys(scope, initial.nonce, { outcome: "ok", repositories: repoKeys }, options).ok);
  const before = readFileSync(path, "utf8");
  const original = fs.openSync;
  const mock = t.mock.method(fs, "openSync", (...args) => {
    if (args[0] === path + ".lock") throw Object.assign(Error("fixture read-only filesystem"), { code: "EROFS" });
    return original(...args);
  });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(app.claimListKeys(scope, options), { ok: false, reason: "unwritable" });
    assert.equal(readFileSync(path, "utf8"), before);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});

test("KS-02/03 claims expire or recover a dead reader; stale writes cannot replace a winner", t => {
  const { scope, options, advance, path } = keyStore(t);
  const first = app.claimListKeys(scope, options);
  const second = { ...options, pid: 102 };
  assert.equal(app.claimListKeys(scope, second).retryAt, options.now() + 45000);
  const replacement = app.claimListKeys(scope, { ...second, kill: () => { throw Object.assign(Error(), { code: "ESRCH" }); } });
  assert.equal(replacement.ok, true);
  advance(45000);
  const current = app.claimListKeys(scope, options);
  assert.equal(current.ok, true);
  const raw = readFileSync(path, "utf8");
  for (const old of [first, replacement]) {
    assert.equal(app.publishListKeys(scope, old.nonce, { outcome: "ok", repositories: {} }, options).reason, "stale");
    assert.equal(readFileSync(path, "utf8"), raw);
  }
  assert.equal(app.publishListKeys(scope, current.nonce, { outcome: "ok", repositories: repoKeys }, options).ok, true);
  const observed = options.now();
  assert.equal(app.claimListKeys(scope, second).retryAt, observed + 30000);
  for (const outcome of ["deferred", "failed"]) {
    advance(30000);
    const claim = app.claimListKeys(scope, options);
    const retryAt = options.now() + 10000;
    assert.equal(app.publishListKeys(scope, claim.nonce, { outcome, reason: "fixture", retryAt }, options).ok, true);
    const view = app.readListKeys(scope);
    assert.equal(view.generation, 1);
    assert.equal(view.observedAt, observed);
    assert.equal(view.nextDueAt, retryAt);
    assert.equal(view.status, outcome);
    assert.deepEqual(view.repositories, repoKeys);
  }
});

test("KS-05/06 serving and change deadlines preserve the timed fallback and hidden minimum interval", () => {
  const nowMs = 1000000;
  for (const [status, age, expected] of [["ok",150000,true],["ok",150001,false],["failed",100000,true],["failed",151000,false],
    ["failed",null,false],["deferred",900000,true],["missing",0,false],["unreadable",0,false]]) {
    assert.equal(app.listKeysServing({ status, observedAt: age === null ? null : nowMs-age }, nowMs), expected);
  }
  for (const [selected, age, delay] of [[true,10000,0],[false,null,0],[false,10000,110000],[false,200000,0]]) {
    assert.equal(app.keyedListDueAt({ selected, nowMs, lastOkAt: age === null ? null : nowMs-age, intervalMs: 120000 }), nowMs + delay);
  }
});

test("KS-07 refresh claims once, meters partial success and records only advisory failures", async t => {
  const { scope, options, advance } = keyStore(t);
  let page = { status: 200, ok: false, failure: Error("partial"), data: {
    r0: { issues: connection(0), pullRequests: connection(0) }, r1: null },
    observations: [{ resource: "graphql" }], observedCost: 1 };
  let calls = 0, settled, refused = false, rejectAfterRun = false;
  const refresh = (targets = ["a/b", "c/d"]) => app.refreshListKeys(scope, "lease", undefined, {
    ...options, targets,
    admit: async ({ operation, priority, run }) => {
      assert.equal(operation, "keys:lists");
      assert.equal(priority, "background");
      if (refused) return { ok: false, skipped: true, decision: { value: { reason: "reserve", resetMs: options.now()+10000 } } };
      settled = await run();
      if (rejectAfterRun) throw Error("terminalization failed");
      return settled.overrun ? { ok: false, error: Error("settlement blocked") } : { ok: true, value: settled };
    },
    fetchPage: async (kind, { variables }) => {
      assert.equal(kind, "keys");
      assert.equal(variables.u1, true);
      assert.equal(variables.u2, false);
      calls++;
      assert.equal((await refresh()).claim.pid, options.pid);
      if (page instanceof Error) throw page;
      return page;
    },
  });
  assert.equal((await refresh([])).status, "missing");
  let view = await refresh();
  assert.equal(calls, 1);
  assert.equal(view.status, "ok");
  assert.equal(view.repositories["c/d"].state, "unavailable");
  assert.equal(settled.ok, true);
  assert.equal(settled.requestMetrics.graphqlUnits, 1);
  assert.deepEqual(settled.budgetObservations, page.observations);
  advance(30000);
  refused = true;
  view = await refresh();
  assert.equal(view.status, "deferred");
  assert.equal(view.nextDueAt, options.now()+10000);
  assert.equal(calls, 1);
  advance(10000);
  refused = false;
  for (const failure of [Error("transport"), { status: 502, data: null }]) {
    page = failure;
    view = await refresh();
    assert.equal(view.status, "failed");
    assert.equal(view.nextDueAt, options.now()+60000);
    advance(60000);
  }
  page = { status: 200, data: {} };
  rejectAfterRun = true;
  assert.equal((await refresh()).status, "failed");
  rejectAfterRun = false;
  advance(60000);
  const resetMs = options.now()+180000;
  page = { status: 200, data: {}, overrun: true, observedCost: 3, observations: [{ resource: "graphql", resetMs }] };
  view = await refresh();
  assert.equal(view.reason, "overrun");
  assert.ok(view.nextDueAt >= resetMs);
  assert.ok(app.operationPausedUntil("keys:lists", options.now()) >= resetMs);
  app.operationPausedUntil("keys:lists", view.nextDueAt + 1);
});

test("a far-future shared deferral retains its deadline and schedules a representable timer", t => {
  const { scope, options } = keyStore(t);
  const retryAt = options.now() + 2 ** 32;
  const { nonce } = app.claimListKeys(scope, options);
  assert.ok(app.publishListKeys(scope, nonce, { outcome: "deferred", reason: "reserve", retryAt }, options).ok);
  const view = app.readListKeys(scope);
  const next = app.listKeysWakeAt(view, options.now(), 1999);
  assert.ok(next > options.now() + app.LIST_KEYS_MIN_PERIOD_MS);
  assert.ok(next - options.now() <= 2 ** 31 - 1);
  assert.equal(app.readListKeys(scope).nextDueAt, retryAt);
});

test("a list key claim distinguishes busy and invalid locks and recovers", (t) => {
  const { scope, options, path } = keyStore(t);
  const lock = path + ".lock";
  writeFileSync(lock, "");
  assert.equal(app.claimListKeys(scope, options).reason, "busy");
  fs.unlinkSync(lock);
  fs.mkdirSync(lock);
  assert.equal(app.claimListKeys(scope, options).reason, "unwritable");
  assert.equal(app.readListKeys(scope).status, "missing");
  fs.rmdirSync(lock);
  const claim = app.claimListKeys(scope, options);
  assert.equal(claim.ok, true);
  assert.equal(app.publishListKeys(scope, claim.nonce, { outcome: "ok", repositories: repoKeys }, options).ok, true);
  assert.deepEqual(app.readListKeys(scope).repositories, repoKeys);
});
