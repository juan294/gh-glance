// `--doctor` is a report meant to be pasted into a chat window or attached to a
// bug report, which makes it a disclosure surface before it is a diagnostic.
// These tests pin the two properties that follow from that: nothing
// credential-shaped survives redaction, and the classification the report
// prints is the one the dashboard's own predicates would reach -- because a
// report that guesses differently from the code is worse than no report.
//
// package.json globs test/*.test.mjs, so this file needs no config change.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

import {
  BUDGET_SNAPSHOT_TTL_MS,
  HARD_STORAGE_REASONS,
  presentRecovery,
  GOVERNOR_LOCK_ORPHAN_MS,
  GOVERNOR_LEASE_TTL_MS,
  GOVERNOR_MAX_DEBT_GROUPS,
  acquisitionStorePath,
  claimProbe,
  claimListKeys,
  publishListKeys,
  listKeysPath,
  classify,
  createAcquisitionEngine,
  createIdentityCoordinator,
  createQuotaScope,
  doctorAcquisitionLockDiagnostic,
  inspectGovernor,
  publishProbe,
  readIdentityQuotaState,
  redact,
  registerLease,
  recordRecoveryTransition,
  recoveryCause,
  requestManualProbe,
  setRuntimeAcquisitionHold,
  crashDiagnostic,
  verboseLogLine,
} from "../index.mjs";
import { agedGovernorV6 } from "./fixtures/aged-governor-v6.mjs";
import { testDebtGroup } from "./fixtures/debt-group.mjs";

const execFileAsync = promisify(execFile);
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = join(REPO, "index.mjs");
const FIXTURE_BIN = join(REPO, "test", "pty", "fixtures");

test("redact removes every token shape, anywhere in the text", () => {
  for (const token of [
    "gho_0123456789abcdefghij",
    "ghp_ABCDEFGHIJKLMNOPQRST",
    "ghu_0123456789abcdefghij",
    "ghs_0123456789abcdefghij",
    "ghr_0123456789abcdefghij",
    "github_pat_11ABCDE_0123456789abcdefghij",
  ]) {
    const out = redact(`token is ${token} ok`);
    assert.ok(!out.includes(token), token);
    assert.ok(out.includes("<redacted-token>"), token);
  }
});

test("redact strips credentials from proxy and remote URLs", () => {
  const out = redact("HTTPS_PROXY=http://alice:hunter2@proxy.corp:8080");
  assert.ok(!out.includes("hunter2"), out);
  assert.ok(out.includes("proxy.corp:8080"), out);

  // gh quotes the URL it failed on, so a remote with an embedded credential is
  // a real path for one to reach the report.
  const remote = redact("https://octocat:ghp_ABCDEFGHIJKLMNOPQRST@github.com/acme/widget.git");
  assert.ok(!remote.includes("ghp_ABCDEFGHIJKLMNOPQRST"), remote);
  assert.ok(!remote.includes("octocat:"), remote);
});

test("redact leaves ordinary diagnostic text intact", () => {
  // The verbatim tenant error is the payload of the whole command. Redaction
  // that ate it would defeat the purpose.
  const s = "HTTP 403: Resource protected by organization SAML enforcement";
  assert.equal(redact(s), s);
  assert.equal(redact("gh version 2.97.0 (2026-07-01)"), "gh version 2.97.0 (2026-07-01)");
});

test("OBS-06: verbose and crash formatters redact credentials and never add response bodies", () => {
  const token = "ghp_ABCDEFGHIJKLMNOPQRST";
  const verbose = verboseLogLine(
    ["api", `https://octocat:${token}@github.com/acme/widget`],
    100,
    `FAILED ${token}`,
    125,
  );
  const crash = crashDiagnostic("crashed", new Error(`request ${token} failed`));
  for (const output of [verbose, crash]) {
    assert.doesNotMatch(output, new RegExp(token));
    assert.match(output, /<redacted/);
    assert.doesNotMatch(output, /RAW_RESPONSE_BODY_MUST_NOT_RENDER/);
  }
});

test("classify agrees with the dashboard's own predicates", () => {
  assert.equal(classify(null), "ok");
  assert.equal(classify({ stderr: "HTTP 403: API rate limit exceeded" }), "rate-limited");
  assert.equal(
    classify({ stderr: "HTTP 403: Resource protected by organization SAML enforcement" }),
    "auth-problem",
  );
  assert.equal(classify({ stderr: "HTTP 404: Not Found" }), "unavailable");
  assert.equal(classify({ stderr: "dial tcp: lookup api.github.com" }), "other");
});

test("rate limiting outranks the auth marker", () => {
  // Both arrive as a 403. Reading a rate limit as a permissions problem would
  // put the endpoint on the wrong ladder and tell the user to re-authorize
  // something that is fine -- so the ordering is asserted, not assumed.
  assert.equal(classify({ stderr: "HTTP 403: API rate limit exceeded" }), "rate-limited");
});

// The report itself. --doctor exits before ink is imported, so a plain child
// process is enough -- no pty needed.
async function doctor({ env = {}, args = [], probe = true } = {}) {
  const root = env.XDG_CONFIG_HOME ?? mkdtempSync(join(tmpdir(), "gh-glance-doctor-case-"));
  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      [ENTRY, "--doctor", ...(probe ? ["--probe"] : []), ...args],
      {
      cwd: REPO,
      env: {
        ...(process.env.NODE_V8_COVERAGE ? { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE } : {}),
        PATH: `${FIXTURE_BIN}:${dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: root,
        GH_CONFIG_DIR: root,
        GH_GLANCE_FIXTURE_LOG: "/dev/null",
        ...env,
        XDG_CONFIG_HOME: root,
      },
      maxBuffer: 8 * 1024 * 1024,
      },
    );
    return stdout;
  } finally {
    if (!env.XDG_CONFIG_HOME) rmSync(root, { recursive: true, force: true });
  }
}

// Seed a prior successful synthetic /user observation through the identity
// seam. Tests then exercise the same v2 quota ledger as the spawned doctor.
async function seededDoctorScope(root, now = Date.now()) {
  const coordinator = createIdentityCoordinator({
    host: "github.com",
    pathOptions: { env: { XDG_CONFIG_HOME: root } },
    env: { HOME: root, GH_CONFIG_DIR: root, XDG_CONFIG_HOME: root },
    now: () => now,
    runLocalToken: async () => "fixture-keyring-token\n",
    requestIdentity: async () => ({
      status: 200,
      body: { id: 1, login: "octocat" },
      rateLimit: { resource: "core", limit: 5000, used: 1, remaining: 4999,
        resetMs: Math.floor((now + 3_600_000) / 1000) * 1000 },
      etag: '"fixture-user-v1"',
    }),
  });
  const resolved = await coordinator.refresh();
  assert.equal(resolved.ok, true, JSON.stringify(resolved));
  const scope = createQuotaScope(coordinator.current(), { root: coordinator.root });
  coordinator.close();
  return scope;
}

function probeBlock(report, name) {
  const marker = `  ${name}\n`;
  const start = report.indexOf(marker);
  assert.notEqual(start, -1, `missing ${name} probe in report`);
  const end = report.indexOf("\n\n", start);
  return report.slice(start, end === -1 ? undefined : end);
}

test("OBS-02: plain --doctor is local-only and invokes no GitHub API command", async (t) => {
  // execFile gives the child a pipe for stdout, which is precisely the
  // condition the dashboard refuses to start under (exit 1). A reporting
  // command must return before that guard.
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-local-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const acquisition = createAcquisitionEngine({ pathOptions: { env: { XDG_CONFIG_HOME: root } } });
  t.after(() => acquisition.close());
  const subscribed = acquisition.subscribe({
    host: "github.com",
    repositoryId: "R_DOCTOR",
    repository: "acme/widget",
    accessKey: "a".repeat(64),
    targetKey: "doctor-target",
    resource: "actions",
    queryVersion: 2,
    filters: {},
    pageSize: 60,
    cursorGeneration: "first",
  }, { active: true, floorMs: 5_000 });
  const otherAccess = acquisition.subscribe({
    host: "github.com",
    repositoryId: "R_DOCTOR",
    repository: "acme/widget",
    accessKey: "b".repeat(64),
    targetKey: "doctor-target",
    resource: "actions",
    queryVersion: 2,
    filters: {},
    pageSize: 60,
    cursorGeneration: "first",
  }, { active: true, floorMs: 5_000 });
  const now = Date.now();
  await acquisition.refresh(subscribed.value.id, { acquire: async () => ({
    rows: [{ databaseId: 1, displayTitle: "RAW_RESPONSE_BODY_MUST_NOT_RENDER" }],
    pageInfo: null,
    raw: "ghp_ABCDEFGHIJKLMNOPQRST raw response body",
    entities: [],
    lastSuccessAt: now,
    lastChangedAt: now,
    nextDueAt: now + 5_000,
    hold: null,
    capabilities: {},
    meta: { at: now, truncated: false },
    securityNotes: [],
    securityBlind: false,
  }) });
  assert.equal(otherAccess.ok, true);
  assert.equal(setRuntimeAcquisitionHold(
    acquisition,
    new Map([["actions", subscribed.value]]),
    "actions",
    "observer",
    "a".repeat(64),
  ).ok, true);
  const log = join(root, "gh.log");
  const out = await doctor({ probe: false, env: { XDG_CONFIG_HOME: root, GH_GLANCE_FIXTURE_LOG: log } });
  assert.match(out, /gh-glance doctor/);
  assert.match(out, /Authenticated hosts\n-+\nnot probed \(--probe not requested\)/);
  assert.match(out, /Repository target/);
  assert.match(out, /Environment/);
  assert.match(out, /Acquisition metrics/);
  assert.match(out, /^active queries\s+2$/m);
  assert.match(out, /^HTTP attempts\s+0$/m);
  assert.match(out, /^failed requests\s+0$/m);
  assert.match(out, /^queue wait \(measured\) {1,}0ms$/m);
  assert.match(out, /^query\s+actions: observer$/m);
  assert.equal(out.match(/^query\s+actions: observer$/gm)?.length, 1);
  assert.equal(out.match(/^query\s+actions: open$/gm)?.length, 1);
  assert.doesNotMatch(out, /RAW_RESPONSE_BODY_MUST_NOT_RENDER|ghp_ABCDEFGHIJKLMNOPQRST/);
  assert.match(out, /Endpoint probes/);
  assert.match(out, /disabled \(use --doctor --probe\)/);
  const calls = readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
  assert.ok(calls.every((line) => !line.includes('"api"') && !line.includes('"auth"')), calls.join("\n"));
});

test("D6: plain doctor reads the sole cached quota scope without an API call or a state write", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-cached-quota-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  const before = readFileSync(scope.path);
  const registryPath = join(root, "gh-glance", "coordination-v2", "registry.json");
  const registryBefore = readFileSync(registryPath);
  const log = join(root, "gh.log");
  const out = await doctor({ probe: false, args: ["--repo", "acme/widget"],
    env: { XDG_CONFIG_HOME: root, GH_GLANCE_FIXTURE_LOG: log } });
  assert.match(out, /API governor/);
  assert.match(out, /cached scope/i);
  assert.match(out, /core.*remaining/i);
  assert.match(out, /^next retry\s+unavailable$/m);
  assert.match(out, /^graphql observer age\s+unavailable$/m);
  assert.deepEqual(readFileSync(scope.path), before);
  assert.deepEqual(readFileSync(registryPath), registryBefore);
  const calls = existsSync(log) ? readFileSync(log, "utf8") : "";
  assert.doesNotMatch(calls, /"api"|"auth"/);
  assert.doesNotMatch(out, new RegExp(scope.quotaKey));
});

test("D6: plain doctor discloses ambiguous cached identity instead of selecting a quota", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-ambiguous-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  const registryPath = join(root, "gh-glance", "coordination-v2", "registry.json");
  const registry = JSON.parse(readFileSync(registryPath, "utf8"));
  const first = Object.values(registry.identities)[0];
  registry.identities["b".repeat(64)] = { ...first, quotaKey: "c".repeat(64), accessKey: "d".repeat(64) };
  writeFileSync(registryPath, JSON.stringify(registry));
  const out = await doctor({ probe: false, args: ["--repo", "acme/widget"],
    env: { XDG_CONFIG_HOME: root } });
  assert.match(out, /cached scope.*unavailable.*ambiguous/i);
  assert.doesNotMatch(out, new RegExp(scope.quotaKey));
});

test("D6: corrupt cached quota reports a usable redacted location and cause", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-corrupt-location-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  writeFileSync(scope.path, "{corrupt\n");
  const before = readFileSync(scope.path);
  const out = await doctor({ probe: false, args: ["--repo", "acme/widget"],
    env: { XDG_CONFIG_HOME: root } });
  assert.match(out, /^cached scope\s+unavailable \(corrupt\)$/m);
  assert.match(out, redactedStateFile(root));
  assert.doesNotMatch(out, new RegExp(scope.quotaKey));
  assert.deepEqual(readFileSync(scope.path), before);
});

test("D6: failed observer retry time is separate from the quota reset", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-observer-retry-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  const state = JSON.parse(readFileSync(scope.path, "utf8"));
  const nextAt = Date.now() + 60_000;
  state.observers.core = { ...state.observers.core, outcome: "failed", nextAt };
  writeFileSync(scope.path, `${JSON.stringify(state)}\n`);
  const out = await doctor({ probe: false, args: ["--repo", "acme/widget"],
    env: { XDG_CONFIG_HOME: root } });
  assert.match(out, new RegExp(`^next retry\\s+${new Date(nextAt).toISOString()}$`, "m"));
  assert.doesNotMatch(out, new RegExp(`^next retry\\s+${new Date(state.budgets.core.resetMs).toISOString()}$`, "m"));
});

test("D6: doctor reports cached recovery debt and retry without changing any coordination artifact", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-recovery-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  const at = Date.now();
  assert.equal(recordRecoveryTransition(scope, recoveryCause({ reason: "unwritable", resource: "core",
    at, retryAt: at + 60_000, sourceAt: at - 120_000, terminalizationBacklog: 2 })).ok, true);
  const coordination = join(root, "gh-glance", "coordination-v2");
  const before = Object.fromEntries(readdirSync(coordination).sort().map((name) => {
    const path = join(coordination, name);
    return [name, { data: readFileSync(path), mtimeMs: lstatSync(path).mtimeMs }];
  }));
  const out = await doctor({ probe: false, args: ["--repo", "acme/widget"],
    env: { XDG_CONFIG_HOME: root } });
  assert.match(out, /^recovery reason\s+core: unwritable$/m);
  assert.match(out, /^last failed transition\s+unwritable$/m);
  assert.match(out, /^core receipt units\s+0$/m);
  assert.match(out, /^core debt units\s+0$/m);
  assert.match(out, /^terminalization backlog\s+2 \(last recorded\)$/m);
  assert.match(out, /^next retry\s+\d{4}-\d\d-\d\dT/m);
  assert.deepEqual(readdirSync(coordination).sort(), Object.keys(before));
  for (const [name, old] of Object.entries(before)) {
    assert.deepEqual(readFileSync(join(coordination, name)), old.data, name);
    assert.equal(lstatSync(join(coordination, name)).mtimeMs, old.mtimeMs, name);
  }
});

test("D6: an unreadable recovery journal is reported as unavailable without changing it", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-recovery-unavailable-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  const journalPath = `${scope.path}.recovery.json`;
  writeFileSync(journalPath, "x".repeat(128 * 1024 + 1));
  const before = readFileSync(journalPath);
  const stamp = lstatSync(journalPath).mtimeMs;
  const out = await doctor({ probe: false, args: ["--repo", "acme/widget"],
    env: { XDG_CONFIG_HOME: root } });
  assert.match(out, /^recovery reason\s+diagnostic journal unavailable$/m);
  assert.doesNotMatch(out, /^recovery reason\s+none recorded$/m);
  assert.deepEqual(readFileSync(journalPath), before);
  assert.equal(lstatSync(journalPath).mtimeMs, stamp);
});

test("D6: plain doctor inspects aged v6 without backup, writes, or quota-fingerprint disclosure", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-v6-readonly-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  const now = Date.now();
  const old = agedGovernorV6(JSON.parse(readFileSync(scope.path, "utf8")), now);
  writeFileSync(scope.path, `${JSON.stringify(old)}\n`);
  const before = readFileSync(scope.path);
  const stamp = lstatSync(scope.path).mtimeMs;
  const out = await doctor({ probe: false, args: ["--repo", "acme/widget"],
    env: { XDG_CONFIG_HOME: root } });
  assert.match(out, /^core debt units\s+456$/m);
  assert.match(out, /^graphql debt units\s+162$/m);
  assert.deepEqual(readFileSync(scope.path), before);
  assert.equal(lstatSync(scope.path).mtimeMs, stamp);
  assert.equal(existsSync(`${scope.path}.pre-v7.backup`), false);
  assert.doesNotMatch(out, new RegExp(scope.quotaKey));
});

test("COL-02/05: local collector doctor reports source and never probes GitHub", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-collector-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const log = join(root, "gh.log");
  const out = await doctor({ probe: false, args: ["--connect", "local"],
    env: { XDG_CONFIG_HOME: root, GH_GLANCE_FIXTURE_LOG: log } });
  assert.match(out, /^source\s+local collector$/m);
  assert.match(out, /Local collector\n---------------/);
  assert.match(out, /^socket\s+not running$/m);
  assert.match(out, /^fallback\s+disabled$/m);
  const calls = readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
  assert.ok(calls.every((line) => !line.includes('"api"') && !line.includes('"auth"')));
});

test("SSH-03/07: SSH collector doctor is local-only and reports no fallback", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-ssh-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const log = join(root, "gh-calls.log");
  const out = await doctor({ probe: false, args: ["--connect", "ssh:studio", "--repo", "acme/widget"],
    env: { XDG_CONFIG_HOME: root, GH_GLANCE_FIXTURE_LOG: log } });
  assert.match(out, /source\s+SSH collector/);
  assert.match(out, /SSH collector[\s\S]*alias\s+studio[\s\S]*fallback\s+disabled/);
  const calls = existsSync(log) ? readFileSync(log, "utf8") : "";
  assert.doesNotMatch(calls, /\bapi\b|graphql|actions\/runs/);
});

test("OBS-03: doctor reports corrupt acquisition metadata instead of healthy zeros", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-corrupt-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = acquisitionStorePath({ env: { XDG_CONFIG_HOME: root } });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "{not-json\n");
  const out = await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } });
  assert.match(out, /^status\s+corrupt$/m);
  assert.doesNotMatch(out, /^status\s+healthy$/m);
});

test("OBS-03: doctor reports an aged empty or partial lock without changing it or calling the API", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-orphan-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = acquisitionStorePath({ env: { XDG_CONFIG_HOME: root } });
  const lockPath = `${path}.lock`;
  const engine = createAcquisitionEngine({ pathOptions: { env: { XDG_CONFIG_HOME: root } } });
  const subscribed = engine.subscribe({ host: "github.com", repositoryId: "R_DOCTOR_ORPHAN",
    repository: "acme/widget", accessKey: "a".repeat(64), targetKey: "doctor-orphan",
    resource: "actions", queryVersion: 2, filters: {}, pageSize: 60,
    cursorGeneration: "first" }, { active: true, floorMs: 5_000 });
  assert.equal(subscribed.ok, true);
  engine.close();
  const metadataBefore = readFileSync(path, "utf8");
  const log = join(root, "gh.log");
  for (const record of ["", '{"pid":4']) {
    writeFileSync(lockPath, record, { mode: 0o600 });
    const aged = new Date(Date.now() - GOVERNOR_LOCK_ORPHAN_MS - 1_000);
    utimesSync(lockPath, aged, aged);
    const before = statSync(lockPath);
    const out = await doctor({ probe: false, env: { XDG_CONFIG_HOME: root, GH_GLANCE_FIXTURE_LOG: log } });
    assert.match(out, /^lock\s+orphaned$/m);
    assert.match(out, /^status\s+unavailable$/m);
    assert.match(out, /^metadata\s+healthy$/m);
    assert.match(out, /^lock age\s+\d+s$/m);
    assert.equal(readFileSync(lockPath, "utf8"), record);
    assert.equal(statSync(lockPath).ino, before.ino);
    assert.equal(statSync(lockPath).mtimeMs, before.mtimeMs);
    assert.equal(readFileSync(path, "utf8"), metadataBefore);
    assert.doesNotMatch(out, /credential|accessKey|queryKey|nonce/i);
    const calls = existsSync(log) ? readFileSync(log, "utf8") : "";
    assert.doesNotMatch(calls, /\bapi\b|graphql|actions\/runs/);
  }
});

test("OBS-03: doctor detects a missing or changed snapshot artifact without repairing it", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-snapshot-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const engine = createAcquisitionEngine({ pathOptions: { env: { XDG_CONFIG_HOME: root } } });
  const subscribed = engine.subscribe({ host: "github.com", repositoryId: "R_DOCTOR_SNAPSHOT",
    repository: "acme/widget", accessKey: "a".repeat(64), targetKey: "doctor-snapshot",
    resource: "actions", queryVersion: 2, filters: {}, pageSize: 60,
    cursorGeneration: "first" }, { active: true, floorMs: 5_000 });
  assert.equal(subscribed.ok, true);
  const at = Date.now();
  const published = await engine.refresh(subscribed.value.id, { acquire: async () => ({
    rows: [{ databaseId: 1, displayTitle: "private row" }], pageInfo: null,
    raw: "private response", entities: [], lastSuccessAt: at, lastChangedAt: at,
    nextDueAt: at + 5_000, hold: null, capabilities: {},
    meta: { at, truncated: false }, securityNotes: [], securityBlind: false,
  }) });
  assert.equal(published.ok, true);
  engine.close();
  const path = acquisitionStorePath({ env: { XDG_CONFIG_HOME: root } });
  const artifact = Object.values(JSON.parse(readFileSync(path, "utf8")).queries)
    .find((record) => record.snapshot)?.snapshot.artifact;
  assert.ok(artifact);
  const artifactPath = join(`${path}.snapshots`, artifact);
  const healthy = await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } });
  assert.match(healthy, /^metadata\s+healthy$/m);
  assert.match(healthy, /^lock\s+unobstructed$/m);
  assert.doesNotMatch(healthy, /private row|private response|doctor-snapshot/);

  const metadataBefore = readFileSync(path, "utf8");
  const semantic = JSON.parse(readFileSync(artifactPath, "utf8"));
  semantic.meta.truncated = "invalid";
  const semanticBody = JSON.stringify(semantic);
  const semanticDigest = createHash("sha256").update(semanticBody).digest("hex");
  const semanticStore = JSON.parse(metadataBefore);
  const [queryKey, queryRecord] = Object.entries(semanticStore.queries)
    .find(([, record]) => record.snapshot);
  const semanticArtifact = `${queryKey}.${queryRecord.generation}.${semanticDigest}.json`;
  writeFileSync(join(`${path}.snapshots`, semanticArtifact), semanticBody, { mode: 0o600 });
  queryRecord.snapshot = { ...queryRecord.snapshot, artifact: semanticArtifact,
    digest: semanticDigest, bytes: Buffer.byteLength(semanticBody) };
  writeFileSync(path, JSON.stringify(semanticStore), { mode: 0o600 });
  const semanticallyInvalid = await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } });
  assert.match(semanticallyInvalid, /^metadata\s+corrupt$/m);
  writeFileSync(path, metadataBefore, { mode: 0o600 });

  writeFileSync(artifactPath, "changed", { mode: 0o600 });
  const changed = await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } });
  assert.match(changed, /^metadata\s+corrupt$/m);
  assert.match(changed, /^status\s+corrupt$/m);
  assert.equal(readFileSync(artifactPath, "utf8"), "changed");
  rmSync(artifactPath);
  const missing = await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } });
  assert.match(missing, /^metadata\s+corrupt$/m);
  assert.equal(existsSync(artifactPath), false);
});

test("OBS-03: doctor uses the runtime store schema before declaring metadata healthy", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-schema-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const engine = createAcquisitionEngine({ pathOptions: { env: { XDG_CONFIG_HOME: root } } });
  const subscribed = engine.subscribe({ host: "github.com", repositoryId: "R_DOCTOR_SCHEMA",
    repository: "acme/widget", accessKey: "a".repeat(64), targetKey: "doctor-schema",
    resource: "actions", queryVersion: 2, filters: {}, pageSize: 60,
    cursorGeneration: "first" }, { active: true, floorMs: 5_000 });
  assert.equal(subscribed.ok, true);
  engine.close();
  const path = acquisitionStorePath({ env: { XDG_CONFIG_HOME: root } });
  const persisted = JSON.parse(readFileSync(path, "utf8"));
  assert.match(await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } }),
    /^metadata\s+healthy$/m);
  const missingAliases = structuredClone(persisted);
  delete missingAliases.aliases;
  writeFileSync(path, JSON.stringify(missingAliases), { mode: 0o600 });
  assert.match(await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } }),
    /^metadata\s+corrupt$/m);
  const invalidGeneration = structuredClone(persisted);
  Object.values(invalidGeneration.queries)[0].generation = -1;
  writeFileSync(path, JSON.stringify(invalidGeneration), { mode: 0o600 });
  assert.match(await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } }),
    /^metadata\s+corrupt$/m);
});

test("OBS-03: doctor separates young contention, live and dead owners, and unwritable storage", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-lock-state-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = acquisitionStorePath({ env: { XDG_CONFIG_HOME: root } });
  const lockPath = `${path}.lock`;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  for (const record of ["", JSON.stringify({ pid: process.pid, nonce: randomUUID() }),
    JSON.stringify({ pid: 999_999_999, nonce: randomUUID() })]) {
    writeFileSync(lockPath, record, { mode: 0o600 });
    const out = await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } });
    assert.match(out, /^lock\s+(?:busy|orphaned)$/m);
    assert.doesNotMatch(out, /^lock\s+unobstructed$/m);
    assert.equal(readFileSync(lockPath, "utf8"), record);
    rmSync(lockPath);
  }
  chmodSync(dirname(path), 0o500);
  const blocked = await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } });
  assert.match(blocked, /^lock\s+unwritable$/m);
  chmodSync(dirname(path), 0o700);
});

test("OBS-03: indeterminate owner and recovery markers remain read-only blockers", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-unknown-lock-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lockPath = `${acquisitionStorePath({ env: { XDG_CONFIG_HOME: root } })}.lock`;
  mkdirSync(dirname(lockPath), { recursive: true, mode: 0o700 });
  const owner = JSON.stringify({ pid: 987_654_321, nonce: randomUUID() });
  writeFileSync(lockPath, owner, { mode: 0o600 });
  const aged = new Date(Date.now() - GOVERNOR_LOCK_ORPHAN_MS - 1_000);
  utimesSync(lockPath, aged, aged);
  const kill = () => { throw Object.assign(new Error("indeterminate"), { code: "EPERM" }); };
  const unknown = doctorAcquisitionLockDiagnostic(lockPath, { kill });
  assert.equal(unknown.status, "busy");
  assert.match(unknown.reason, /unknown/);
  assert.equal(readFileSync(lockPath, "utf8"), owner);
  rmSync(lockPath);

  const markerPath = `${lockPath}.recovery-${randomUUID()}`;
  writeFileSync(markerPath, "", { mode: 0o600 });
  utimesSync(markerPath, aged, aged);
  const orphaned = doctorAcquisitionLockDiagnostic(lockPath);
  assert.equal(orphaned.status, "orphaned");
  assert.match(orphaned.reason, /recovery marker/);
  assert.equal(existsSync(markerPath), true);
});

test("OBS-03: doctor rejects malformed quota projections and legacy summaries", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-receipts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const engine = createAcquisitionEngine({ pathOptions: { env: { XDG_CONFIG_HOME: root } } });
  t.after(() => engine.close());
  const subscribed = engine.subscribe({
    host: "github.com",
    repositoryId: "R_RECEIPT",
    repository: "acme/widget",
    accessKey: "a".repeat(64),
    targetKey: "doctor-receipt",
    resource: "actions",
    queryVersion: 2,
    filters: {},
    pageSize: 60,
    cursorGeneration: "first",
  }, { active: true, floorMs: 5_000 });
  const claim = await engine.refresh(subscribed.value.id, { force: true });
  await engine.refresh(subscribed.value.id, { started: {
    ...claim.value,
    receipt: {
      reservationId: "reservation:doctor",
      accessKey: "a".repeat(64),
      epochs: { core: "core:doctor" },
    },
  } });
  const path = acquisitionStorePath({ env: { XDG_CONFIG_HOME: root } });
  const persisted = JSON.parse(readFileSync(path, "utf8"));
  const scopeHash = "a".repeat(64);
  persisted.quotaProjections[scopeHash] = { revision: 1, units: { core: 1, graphql: 0 },
    at: Date.now(), status: "current" };

  const malformed = structuredClone(persisted);
  malformed.quotaProjections[scopeHash].units.core = -1;
  writeFileSync(path, JSON.stringify(malformed));
  assert.match(await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } }), /^status\s+corrupt$/m);

  const mismatched = structuredClone(persisted);
  mismatched.legacyUnverified.coreUnits = -1;
  writeFileSync(path, JSON.stringify(mismatched));
  assert.match(await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } }), /^status\s+corrupt$/m);

  const numericClaimId = structuredClone(persisted);
  numericClaimId.quotaProjections["0"] = numericClaimId.quotaProjections[scopeHash];
  delete numericClaimId.quotaProjections[scopeHash];
  writeFileSync(path, JSON.stringify(numericClaimId));
  assert.match(await doctor({ probe: false, env: { XDG_CONFIG_HOME: root } }), /^status\s+corrupt$/m);
});

test("OBS-02: --doctor --probe keeps the bounded admitted endpoint report", async () => {
  const out = await doctor();
  assert.match(out, /^ {2}Repository access$/m);
  // One block per diagnostic request, including the bounded Security priority lanes.
  assert.equal(out.match(/^ {2}classified {2}/gm)?.length, 11, out);
});

test("--doctor reports governor health without a raw scope identifier", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-governor-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = await doctor({
    env: { XDG_CONFIG_HOME: root },
    args: ["--repo", "acme/widget"],
  });
  assert.match(out, /API governor\n------------/);
  assert.match(out, /^status {12}healthy$/m);
  assert.match(out, /^live leases {7}0$/m);
  assert.match(out, /^core .*\(core-observer\)$/m);
  assert.match(out, /^graphql .*\(graphql-observer\)$/m);
  assert.ok(!/rate-governor-v1-|coordination-v2|quota-[0-9a-f]{64}|[0-9a-f]{64}/.test(out), out);
});

test("--doctor claims the core observer and uses its persisted ETag before calling user", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-observer-claim-"));
  const log = join(root, "gh.log");
  const rateSequence = join(root, "rate-sequence");
  writeFileSync(rateSequence, "0\n", { mode: 0o600 });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  const leaseId = randomUUID();
  const now = Date.now();
  assert.equal(registerLease(scope, {
    id: leaseId,
    expiresAt: now + GOVERNOR_LEASE_TTL_MS,
    floorMs: 5_000,
    activeTab: "actions",
    phaseSeed: { seed: leaseId, registeredAt: now },
    demand: { core: 2, graphql: 0 },
  }).ok, true);
  // Seeding the identity already published the core observer and its ETag, so
  // core is not due again for a minute; GraphQL never has been. Claim and
  // publish GraphQL alone -- the ledger then holds a GraphQL budget that only
  // the doctor's own claimed observer can move, which is what the used-count
  // assertion below actually tests.
  const claim = claimProbe(scope, leaseId, now, "graphql");
  assert.equal(claim.value.status, "claimed");
  const resetMs = Math.floor((now + 3_600_000) / 1_000) * 1_000;
  assert.equal(publishProbe(scope, leaseId, claim.value.nonce, {
    graphql: {
      source: "graphql-observer",
      budget: { limit: 5000, used: 0, remaining: 5000, resetMs },
    },
  }, now, "graphql").ok, true);
  // Both observers have to be due, and each is made due by naming its own
  // epoch: requestManualProbe only pulls an observer forward when the epoch it
  // is given matches that resource's. Asking with core's epoch alone worked
  // only when both resources happened to share one, which they do only when the
  // fixture derived both resets inside the same second -- every call computes
  // its own `now + 3600s`. Straddling a second boundary left GraphQL not due,
  // doctor rightly skipped its observer, and this test failed on CI for a race
  // in its own setup.
  const budgets = inspectGovernor(scope, now).value.budgets;
  for (const resource of ["core", "graphql"]) {
    assert.equal(
      requestManualProbe(scope, leaseId, budgets[resource].epoch, budgets[resource].observedAt, Date.now()).ok,
      true,
      resource,
    );
  }

  await doctor({
    env: {
      XDG_CONFIG_HOME: root,
      GH_GLANCE_FIXTURE_LOG: log,
      GH_GLANCE_FIXTURE_RATE_SEQUENCE_FILE: rateSequence,
    },
    args: ["--repo", "acme/widget"],
  });
  const calls = readFileSync(log, "utf8").split(/\r?\n/);
  const userCall = calls
    .find((line) => /(?:^| )user(?: |$)/.test(line));
  assert.ok(userCall, "doctor did not run the claimed core observer");
  assert.match(userCall, /If-None-Match: "fixture-user-v1"/);
  // /rate_limit is read once, for the report's display line, and never again:
  // it is no longer where spendable GraphQL capacity comes from. The claimed
  // observer query is, and it is the call that has to appear here.
  assert.equal(calls.filter((line) => /api rate_limit(?: |$)/.test(line)).length, 1);
  assert.ok(
    calls.some((line) => /^api -i graphql --input -/.test(line)),
    // This has failed on CI and never locally, so the failure has to carry its
    // own diagnosis: which gh calls were made, and what the governor thought
    // when it decided. Without them the next occurrence says only "no GraphQL
    // call happened", which is where the last investigation ran out of road.
    `doctor did not run the claimed GraphQL observer.\ngh calls:\n${
      calls.filter(Boolean).map((line) => `  ${line}`).join("\n") || "  (none)"
    }\ngovernor: ${JSON.stringify(inspectGovernor(scope, Date.now()).value, null, 1)}`,
  );
  const state = inspectGovernor(scope, Date.now()).value;
  // 1, from the observer's own meter -- not 10, which was the display probe's
  // sequence and is exactly the number that must no longer reach the ledger.
  assert.equal(state.budgets.graphql.used, 1,
    "doctor published the non-authoritative rate_limit body instead of the claimed observer");
  assert.ok(state.budgets.graphql.observedAt >= now);
});

test("--doctor reaches a contended live lock after its wait cell is initialized", async (t) => {
  const source = readFileSync(ENTRY, "utf8");
  const waitCellDeclaration = source.indexOf("const persistenceWaitCell =");
  const mainEntry = source.indexOf("if (IS_MAIN)");
  assert.ok(waitCellDeclaration >= 0 && waitCellDeclaration < mainEntry,
    "the lock wait cell must be initialized before the main doctor entry can use it");
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-live-lock-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  mkdirSync(dirname(scope.path), { recursive: true, mode: 0o700 });
  writeFileSync(
    `${scope.path}.lock`,
    `${JSON.stringify({ pid: process.pid, nonce: "doctor-live-test-owner" })}\n`,
    { mode: 0o600 },
  );

  const out = await doctor({
    env: { XDG_CONFIG_HOME: root },
    args: ["--repo", "acme/widget"],
  });
  assert.match(out, /gh-glance doctor/);
  assert.match(out, /API governor\n------------/);
  assert.match(out, /^status {12}unavailable \(busy\)$/m);
});

test("--doctor never prints a token that was planted in its environment", async () => {
  const planted = "ghp_PLANTEDTOKEN0123456789";
  const out = await doctor({
    env: {
      GH_TOKEN: planted,
      GH_ENTERPRISE_TOKEN: `${planted}X`,
      GITHUB_EMU_TOKEN: `${planted}Y`,
      HTTPS_PROXY: "http://alice:hunter2@proxy.corp:8080",
    },
  });
  assert.ok(!out.includes("PLANTEDTOKEN"), "a token value reached the report");
  assert.ok(!out.includes("hunter2"), "a proxy credential reached the report");
  assert.ok(!/Authorization/i.test(out), "an authorization header reached the report");
  // Presence is the useful signal and is still reported, including for a
  // variable the code never names explicitly.
  assert.match(out, /^GH_TOKEN {10}set$/m);
  assert.match(out, /^GITHUB_EMU_TOKEN {2}set$/m);
  assert.match(out, /^HTTPS_PROXY.*http:\/\/proxy\.corp:8080$/m);
});

test("--doctor reports rather than exits when gh is missing", async () => {
  // preflight() exits 3 on a missing gh and on a cwd outside a repository.
  // Those are exactly the conditions worth reporting.
  const out = await doctor({ env: { PATH: "/nonexistent" } });
  assert.match(out, /gh-glance doctor/);
  assert.match(out, /Endpoint probes/);
});

test("--doctor uses cached identity and admits no diagnostics when the budget probe fails", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-held-budget-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // Retain the verified identity and its accounted receipt, but make the
  // previous core observation too old to authorize diagnostics after failure.
  const scope = await seededDoctorScope(root, Date.now() - BUDGET_SNAPSHOT_TTL_MS - 1_000);
  assert.ok(Date.now() - inspectGovernor(scope, Date.now()).value.budgets.core.observedAt > BUDGET_SNAPSHOT_TTL_MS);
  const log = join(root, "gh.log");
  const message = "HTTP 403: Resource protected by organization SAML enforcement";
  const out = await doctor({ env: { XDG_CONFIG_HOME: root, GH_GLANCE_FIXTURE_LOG: log, GH_GLANCE_FIXTURE_FAIL: message } });
  assert.match(out, /^REST core {9}unavailable$/m);
  assert.equal(out.match(/^ {2}classified {2}skipped$/gm)?.length, 11, out);
  assert.match(out, /github\.com: octocat \(verified\)/);
  const calls = readFileSync(log, "utf8").split(/\r?\n/).filter(Boolean);
  assert.equal(calls.filter((call) => call.startsWith("auth status")).length, 0);
  // The control observer shares its argv with every data document, so the
  // fixture's semantic log line is what distinguishes them: no data query was
  // answered, which is the property this test is about. The 11 skipped
  // classifications above are the other half of the proof.
  assert.equal(calls.filter((call) => /^graphql (?:issues|pulls|repository)\./.test(call)).length, 0);
  assert.equal(calls.filter((call) => /^(?:issue|pr|run|repo) /.test(call) || call.includes("/actions/") || call.includes("/alerts")).length, 0);
});

test("--doctor skips a REST diagnostic whose paced slot is still in the future", async () => {
  const message = "To get started with GitHub CLI, please run: gh auth login";
  const out = await doctor({
    env: { GH_GLANCE_FIXTURE_FAIL: message, GH_GLANCE_FIXTURE_FAIL_ON: "graphql" },
  });
  const block = probeBlock(out, "Issues (first page)");
  assert.match(block, /^ {2}classified {2}skipped$/m, block);
  assert.ok(!block.includes(message), block);
});

test("--doctor skips a GraphQL diagnostic whose paced slot is still in the future", async () => {
  const message =
    "GraphQL: Could not resolve to a Repository with the name 'Nvteca/cashflor-forecast'. (repository)";
  const out = await doctor({
    env: { GH_GLANCE_FIXTURE_FAIL: message, GH_GLANCE_FIXTURE_FAIL_ON: "graphql" },
  });
  const block = probeBlock(out, "Issues (first page)");
  assert.match(block, /^ {2}classified {2}skipped$/m, block);
  assert.ok(!block.includes(message), block);
});

test("--doctor reports paced repository access separately", async () => {
  const message =
    "GraphQL: Could not resolve to a Repository with the name 'Nvteca/cashflor-forecast'. (repository)";
  const out = await doctor({
    env: { GH_GLANCE_FIXTURE_FAIL: message, GH_GLANCE_FIXTURE_FAIL_ON: "graphql" },
  });
  const repositoryBlock = probeBlock(out, "Repository access");
  assert.match(repositoryBlock, /^ {2}classified {2}(?:skipped|unavailable)$/m, repositoryBlock);
  if (/^ {2}classified {2}unavailable$/m.test(repositoryBlock)) {
    assert.ok(repositoryBlock.includes(message), repositoryBlock);
  }

  for (const name of ["Actions runs", "Actions workflows"]) {
    const actions = probeBlock(out, name);
    assert.match(actions, /^ {2}classified {2}(?:skipped|ok)$/m, actions);
  }
  for (const name of ["Issues (first page)", "Pull requests (first page)"]) {
    const block = probeBlock(out, name);
    assert.match(block, /^ {2}classified {2}skipped$/m, block);
  }
});

test("--doctor reports the host-qualified target it was given", async () => {
  const out = await doctor({ args: ["--repo", "tenant.ghe.com/acme/widget"] });
  assert.match(out, /^host {14}tenant\.ghe\.com$/m);
  assert.match(out, /^slug {14}acme\/widget$/m);
  assert.match(
    out,
    // The repository probe is an explicit GraphQL document now, and the host
    // still travels as --hostname rather than as path text.
    /argv {8}gh api -i graphql --input - --hostname tenant\.ghe\.com/,
  );
  // The D2 guard, stated in the report: the host travels as --hostname and
  // never as path text.
  assert.match(out, /argv {8}gh api -i repos\/acme\/widget\/.*--hostname tenant\.ghe\.com/);
  assert.ok(!out.includes("repos/tenant.ghe.com/"), out);
});

// GH_GLANCE_REFRESH is substituted in the IS_MAIN entry block, so unlike the
// --refresh flag it cannot be reached by calling validateArgs directly. These
// spawn a real child, which is the wiring under test.
test("plain doctor projects shared key demand for the default background mode", async () => {
  const report = await doctor({ probe: false });
  assert.match(report, /^projected demand\s+~192-792 REST \+ ~256-360 GraphQL per hour \(floor 5s, background all, "actions" active\)$/m);
});

test("GH_GLANCE_REFRESH sets the interval and is reported by name", async () => {
  const report = await doctor({ env: { GH_GLANCE_REFRESH: "30" }, args: ["--background", "all"] });
  assert.match(report, /GH_GLANCE_REFRESH\s+30/);
  assert.match(report, /projected demand .*floor 30s/);
  // Actions and Security contribute 180 REST calls. The shared read reserves
  // 240 GraphQL points, plus 16 for quiet lists or 40 at their timed cadence.
  assert.match(report, /~180 REST \+ ~256-280 GraphQL per hour/);
  assert.doesNotMatch(report, /this config spends/);
});

test("--refresh beats GH_GLANCE_REFRESH", async () => {
  const report = await doctor({ env: { GH_GLANCE_REFRESH: "30" }, args: ["--refresh", "10", "--background", "all"] });
  assert.match(report, /projected demand .*floor 10s/);
  // Active Actions spans 120-360 REST requests per hour. Hidden Security
  // adds 72 and the timed list interval reaches its two-minute minimum.
  assert.match(report, /~192-432 REST \+ ~256-360 GraphQL per hour/);
});

test("--background off is reported and removes inactive demand from the projection", async () => {
  const report = await doctor({ args: ["--background", "off"] });
  assert.match(report, /projected demand .*background off/);
  // Only the tab being watched is requested at all, so GraphQL -- which only
  // Issues and Pull requests spend -- projects to nothing.
  assert.match(report, /~120-720 REST \+ ~0 GraphQL per hour/);
});

test("an out-of-range GH_GLANCE_REFRESH exits 2 naming the variable", async () => {
  // The same exit code and the same two messages a bad --refresh gets: a value
  // that arrived by environment must not fail more quietly than one typed.
  await assert.rejects(
    () => doctor({ env: { GH_GLANCE_REFRESH: "1" } }),
    (err) => err.code === 2 && /GH_GLANCE_REFRESH must be between/.test(err.stderr),
  );
});

// The `state file` doctor line for a configuration root: the directory is
// shown, the quota fingerprint is withheld.
function redactedStateFile(root) {
  const coordination = join(root, "gh-glance", "coordination-v2").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^state file\\s+${coordination}/quota-\\[redacted\\]\\.json`, "m");
}

const REPAIR_LINE = /^repair\s+quit every gh-glance pane, then move the state file, its \.recovery\.json and registry\.json/m;

test("D6: doctor reports debt-journal occupancy from the cached ledger without writing it", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-journal-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  const empty = await doctor({ probe: false, args: ["--repo", "acme/widget"], env: { XDG_CONFIG_HOME: root } });
  assert.match(empty, new RegExp(`^debt groups\\s+0/${GOVERNOR_MAX_DEBT_GROUPS} \\(0 quiescent\\)$`, "m"));
  const state = JSON.parse(readFileSync(scope.path, "utf8"));
  const at = Date.now() - 1000;
  for (let index = 0; index < GOVERNOR_MAX_DEBT_GROUPS; index += 1) {
    state.debtGroups[randomUUID()] = testDebtGroup({ at });
  }
  state.debt.core = { unresolvedUnits: 0, unresolvedCount: 0, quiescentUnits: GOVERNOR_MAX_DEBT_GROUPS,
    quiescentCount: GOVERNOR_MAX_DEBT_GROUPS, revision: 1 };
  writeFileSync(scope.path, `${JSON.stringify(state)}\n`);
  const before = readFileSync(scope.path);
  const stamp = lstatSync(scope.path).mtimeMs;
  const out = await doctor({ probe: false, args: ["--repo", "acme/widget"], env: { XDG_CONFIG_HOME: root } });
  assert.match(out, new RegExp(`^debt groups\\s+${GOVERNOR_MAX_DEBT_GROUPS}/${GOVERNOR_MAX_DEBT_GROUPS} \\(${GOVERNOR_MAX_DEBT_GROUPS} quiescent\\)$`, "m"));
  assert.match(out, new RegExp(`^core debt units\\s+${GOVERNOR_MAX_DEBT_GROUPS}$`, "m"));
  assert.doesNotMatch(out, /^repair\s/m, "occupancy alone is not a hard failure");
  assert.deepEqual(readFileSync(scope.path), before);
  assert.equal(lstatSync(scope.path).mtimeMs, stamp);
});

test("D6: doctor names the state file and the three-file remedy only for hard storage reasons", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-repair-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  const at = Date.now();
  const redacted = redactedStateFile(root);

  assert.equal(recordRecoveryTransition(scope, recoveryCause({ reason: "debt-journal-full", resource: "core",
    at, retryAt: at + 60_000 })).ok, true);
  const transient = await doctor({ probe: false, args: ["--repo", "acme/widget"], env: { XDG_CONFIG_HOME: root } });
  assert.match(transient, /^recovery reason\s+core: debt-journal-full$/m);
  assert.doesNotMatch(transient, /^repair\s/m);
  assert.doesNotMatch(transient, redacted);

  assert.equal(recordRecoveryTransition(scope, recoveryCause({ reason: "accounting-overflow", resource: "core",
    at: at + 1 })).ok, true);
  const journalBefore = readFileSync(`${scope.path}.recovery.json`, "utf8");
  const hard = await doctor({ probe: false, args: ["--repo", "acme/widget"], env: { XDG_CONFIG_HOME: root } });
  assert.match(hard, /^recovery reason\s+core: accounting-overflow$/m);
  assert.match(hard, redacted);
  assert.match(hard, REPAIR_LINE);
  assert.doesNotMatch(hard, new RegExp(scope.quotaKey));
  assert.equal(readFileSync(`${scope.path}.recovery.json`, "utf8"), journalBefore, "doctor never writes the journal");
});

test("D6: a known identity with a missing ledger is corrupt; no registry means a fresh ledger", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-registry-guard-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  const now = Date.now();
  rmSync(scope.path);
  const known = { identities: { octocat: { quotaKey: scope.quotaKey } }, attempts: {} };
  assert.equal(readIdentityQuotaState(known, scope, now).reason, "corrupt",
    "a registry that still lists the quota key refuses to treat the missing ledger as new");
  const fresh = readIdentityQuotaState({ identities: {}, attempts: {} }, scope, now);
  assert.equal(fresh.ok, true);
  assert.equal(fresh.missing, true);
  // The registry on disk still lists the identity, so doctor must show the
  // remedy that names registry.json even though no journal can name a reason.
  const out = await doctor({ probe: false, args: ["--repo", "acme/widget"], env: { XDG_CONFIG_HOME: root } });
  assert.match(out, /^cached scope\s+unavailable \(corrupt\)$/m, "doctor reports the reason the panes act on");
  assert.match(out, redactedStateFile(root));
  assert.match(out, REPAIR_LINE);
  assert.match(out, /^debt groups\s+unavailable$/m);
});

test("OBS-REGRESS-05: a failed budget check shows automatic retry without ledger repair", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-probe-failed-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  const at = Date.now();
  const retryAt = at + 60_000;
  const cause = recoveryCause({ reason: "probe-failed", resource: "core", at, retryAt });
  assert.equal(recordRecoveryTransition(scope, cause).ok, true);
  const out = await doctor({ probe: false, args: ["--repo", "acme/widget"],
    env: { XDG_CONFIG_HOME: root } });
  assert.match(out, /^recovery reason\s+core: probe-failed$/m);
  assert.match(out, new RegExp(`^next retry\\s+${new Date(retryAt).toISOString()}$`, "m"));
  assert.doesNotMatch(out, /^repair\s/m);
  assert.equal(HARD_STORAGE_REASONS.includes("probe-failed"), false);
  const copy = presentRecovery(cause, { nowMs: at });
  assert.match(copy.join("\n"), /GitHub budget check failed/);
  assert.match(copy.join("\n"), /Retry automatically at the shown time/);
});

test("doctor reports shared keys fallback, recovery, deferral and capacity", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-keys-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  const pathOptions = { env: { XDG_CONFIG_HOME: root } };
  const engine = createAcquisitionEngine({ pathOptions });
  t.after(() => engine.close());
  const query = { host: "github.com", repositoryId: "R_DOCTOR", repository: "acme/widget",
    accessKey: scope.accessKey, targetKey: "doctor-target", resource: "actions", queryVersion: 2,
    filters: {}, pageSize: 60, cursorGeneration: "first" };
  for (let i = 0; i < 96; i++) assert.equal(engine.subscribe(query, { active: true, floorMs: 5_000 }).ok, true);
  const report = (args = ["--background", "all"]) => doctor({ probe: false, args, env: pathOptions.env });
  const absent = await report();
  assert.match(absent, /shared list keys\s+unreadable, timed refresh in use/);
  assert.match(absent, /background refresh\s+96 of 128 coordination slots in use, limited/);
  const at = Date.now();
  function publish(result, time) {
    const options = { now: () => time };
    const claim = claimListKeys(scope, options);
    assert.equal(claim.ok, true);
    assert.equal(publishListKeys(scope, claim.nonce, result, options).ok, true);
  }
  publish({ outcome: "failed", reason: "transport", retryAt: at - 1000 }, at - 5000);
  assert.match(await report(), /shared list keys\s+failed \(transport\), timed refresh in use/);
  publish({ outcome: "deferred", reason: "reserve", retryAt: at + 100 }, at);
  assert.match(await report(), /shared list keys\s+deferred until /);
  publish({ outcome: "ok", repositories: {} }, at + 101);
  assert.match(await report(), /shared list keys\s+ok, read \d+s ago/);
  const doc = JSON.parse(readFileSync(listKeysPath(scope), "utf8"));
  writeFileSync(listKeysPath(scope), JSON.stringify({ ...doc, outcome: "deferred", nextDueAt: 1e17 }));
  assert.match(await report(), /shared list keys\s+unreadable, timed refresh in use/);
  writeFileSync(listKeysPath(scope), "broken");
  assert.match(await report(), /shared list keys\s+unreadable, timed refresh in use/);
  assert.match(await report(["--background", "off"]), /shared list keys\s+not in use/);
  assert.match(await report(["--background", "all", "--connect", "local"]), /shared list keys\s+not in use/);
});


test("doctor shows timed refresh only for repositories that a shared key read cannot serve", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-doctor-partial-keys-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = await seededDoctorScope(root);
  let at = Date.now() - 70_000;
  function publish(result) {
    const options = { now: () => at };
    const claim = claimListKeys(scope, options);
    assert.ok(claim.ok);
    assert.ok(publishListKeys(scope, claim.nonce, result, options).ok);
  }
  async function line(repository) {
    const report = await doctor({ probe: false, args: ["--background", "all", "--repo", repository],
      env: { XDG_CONFIG_HOME: root } });
    return report.split("\n").find(value => value.startsWith("shared list keys"));
  }
  const emptyList = { total: 0, pairs: [] };
  publish({ outcome: "ok", repositories: {
    "acme/widget": { state: "ok", issues: emptyList, prs: emptyList },
    "acme/private": { state: "unavailable" },
  } });
  assert.match(await line("Acme/Widget"), /ok, read \d+s ago$/);
  for (const repo of ["acme/private", "acme/missing"]) {
    assert.match(await line(repo), /ok, read \d+s ago, timed refresh in use$/);
  }
  at += 31_000;
  publish({ outcome: "failed", reason: "transport", retryAt: at + 1000 });
  assert.match(await line("acme/widget"), /failed \(transport\)$/);
  assert.match(await line("acme/private"), /failed \(transport\), timed refresh in use$/);
  at += 2000;
  publish({ outcome: "deferred", reason: "reserve", retryAt: Date.now() + 60_000 });
  assert.match(await line("acme/widget"), /deferred until .*Z$/);
  assert.match(await line("acme/private"), /deferred until .*Z, timed refresh in use$/);
});
