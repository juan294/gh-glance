import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import fs from "node:fs";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import {
  adoptPersistedSnapshot,
  dashboardCachePath,
  dashboardCacheTarget,
  loadDashboardCache,
  mergeDashboardCacheSnapshots,
  nextSecurityRaw,
  saveDashboardCache,
  serializeDashboardCache,
  collectorCachedSourceAge,
  sshCollectorCacheIdentity,
} from "../index.mjs";

function withTemporaryRoot(run) {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-dashboard-cache-"));
  try {
    return run(root);
  } finally {
    // The root came from this exact mkdtempSync call. Never broaden cleanup to
    // tmpdir() or to a cache parent supplied by somebody else.
    rmSync(root, { recursive: true, force: true });
  }
}

function cachePath(root) {
  return join(root, "config", "gh-glance", "dashboard-cache.json");
}

const NOW = 1_723_456_789_000;

function actionsTab(title = "cached action") {
  return {
    data: [
      {
        databaseId: 101,
        displayTitle: title,
        workflowName: "CI",
        number: 12,
        headBranch: "develop",
        status: "completed",
        conclusion: "success",
        startedAt: "2026-08-11T05:00:00Z",
        updatedAt: "2026-08-11T05:01:00Z",
        // Rows carry their own page URL now; opening one reads it from here
        // rather than spending a request to be told what it is.
        url: "https://github.com/acme/widget/actions/runs/101",
      },
    ],
    meta: { at: NOW, truncated: false },
    lastOk: NOW,
  };
}

function issuesTab(title = "cached issue") {
  return {
    data: [
      {
        number: 42,
        title,
        author: "octocat",
        label: "bug",
        updatedAt: "2026-08-11T05:02:00Z",
        url: "https://github.com/acme/widget/issues/42",
      },
    ],
    meta: { at: NOW + 1, truncated: false },
    lastOk: NOW + 1,
  };
}

function securityTab() {
  return {
    data: [],
    meta: { at: NOW + 2, truncated: false },
    lastOk: NOW + 2,
  };
}

function cacheFor(
  target,
  tabs = { actions: actionsTab() },
  { securityNotes = [], securityBlind = false, updatedAt = NOW } = {},
) {
  return { [target]: { tabs, securityNotes, securityBlind, updatedAt } };
}

test("dashboard cache path shares the private gh-glance config directory", () => {
  withTemporaryRoot((root) => {
    assert.equal(
      dashboardCachePath({ env: { XDG_CONFIG_HOME: root }, platform: process.platform, home: root }),
      join(root, "gh-glance", "dashboard-cache.json"),
    );
  });
});

test("SSH-06: remote source evidence round-trips under collector identity", () => {
  withTemporaryRoot((root) => {
    const target = dashboardCacheTarget({ repo: "acme/widget", host: "github.com",
      account: sshCollectorCacheIdentity("studio") });
    const source = { kind: "ssh", collector: sshCollectorCacheIdentity("studio"),
      serverEpoch: "11111111-1111-4111-8111-111111111111",
      lastSuccessAt: NOW - 5_000, lastChangedAt: NOW - 10_000,
      ageMs: 5_000, clientCheckpointAt: NOW };
    const cache = cacheFor(target, { actions: { ...actionsTab(), lastOk: source.lastSuccessAt, source } });
    const path = cachePath(root);
    assert.equal(saveDashboardCache(path, cache).ok, true);
    const loaded = loadDashboardCache(path, target).entry.tabs.actions;
    assert.deepEqual(loaded.source, source);
    assert.equal(collectorCachedSourceAge(loaded, NOW + 2_000), 7_000);
    assert.equal(collectorCachedSourceAge(loaded, NOW - 2_000), 5_000);
  });
});

test("missing, corrupt, and future dashboard caches return no entry without throwing", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const target = dashboardCacheTarget({ repo: "acme/widget", host: "github.com", cwd: root });

    const missing = loadDashboardCache(path, target);
    assert.equal(missing.entry, null);
    assert.equal(missing.error ?? null, null);

    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "not json\n", "utf8");
    const corrupt = loadDashboardCache(path, target);
    assert.equal(corrupt.entry, null);
    assert.ok(corrupt.error instanceof Error, "corrupt JSON should retain nonfatal metadata");

    const futureDocument = JSON.parse(serializeDashboardCache(cacheFor(target)));
    futureDocument.version += 1;
    writeFileSync(path, `${JSON.stringify(futureDocument)}\n`, "utf8");
    const future = loadDashboardCache(path, target);
    assert.equal(future.entry, null);
  });
});

test("valid dashboard data round-trips by target and tab", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const firstTarget = dashboardCacheTarget({
      repo: "acme/one",
      host: "github.com",
      cwd: join(root, "ignored-one"),
    });
    const secondTarget = dashboardCacheTarget({
      repo: "tenant.example/acme/two",
      host: "tenant.example",
      cwd: join(root, "ignored-two"),
    });
    const cache = Object.freeze({
      [firstTarget]: Object.freeze({
        tabs: Object.freeze({
          actions: Object.freeze(actionsTab("first target")),
          security: Object.freeze(securityTab()),
        }),
        securityNotes: Object.freeze(["Code scanning: not enabled"]),
        securityBlind: true,
        updatedAt: NOW + 2,
      }),
      [secondTarget]: Object.freeze({
        tabs: Object.freeze({ issues: Object.freeze(issuesTab("second target")) }),
        securityNotes: Object.freeze([]),
        securityBlind: false,
        updatedAt: NOW + 1,
      }),
    });
    const before = structuredClone(cache);

    assert.equal(saveDashboardCache(path, cache).ok, true);
    assert.deepEqual(loadDashboardCache(path, firstTarget).entry, before[firstTarget]);
    assert.deepEqual(loadDashboardCache(path, secondTarget).entry, before[secondTarget]);
    assert.deepEqual(cache, before, "cache persistence must not mutate live session state");
  });
});

test("dashboard cache bounds recent targets and rows", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const targets = Array.from({ length: 33 }, (_, index) =>
      dashboardCacheTarget({ repo: `acme/repo-${index}`, host: "github.com", cwd: root }),
    );
    const cache = Object.fromEntries(
      targets.map((target, index) => {
        const tab = actionsTab(`target ${index}`);
        tab.data = Array.from({ length: 61 }, (_, row) => ({
          ...tab.data[0],
          databaseId: index * 1000 + row,
          displayTitle: `target ${index} row ${row}`,
        }));
        return [
          target,
          {
            tabs: { actions: tab },
            securityNotes: [],
            securityBlind: false,
            updatedAt: NOW + index,
          },
        ];
      }),
    );

    assert.equal(saveDashboardCache(path, cache).ok, true);
    const document = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(Object.keys(document.targets).length, 32);
    assert.equal(Object.hasOwn(document.targets, targets[0]), false);
    assert.equal(document.targets[targets.at(-1)].tabs.actions.data.length, 60);
    assert.equal(document.targets[targets.at(-1)].tabs.actions.meta.truncated, true);
  });
});

test("a blind Security result forces an identical healthy payload to commit again", () => {
  const healthyRaw = '[{"number":1}]';
  const afterBlind = nextSecurityRaw(healthyRaw, "unavailable:rate limit", true);
  assert.equal(afterBlind, null);
  assert.equal(nextSecurityRaw(afterBlind, healthyRaw, false), healthyRaw);
});

test("invalid tabs are ignored independently", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const target = dashboardCacheTarget({ repo: "acme/widget", host: "github.com", cwd: root });
    const cache = cacheFor(target, {
      actions: actionsTab(),
      issues: issuesTab(),
      security: securityTab(),
    });
    const document = JSON.parse(serializeDashboardCache(cache));
    document.targets[target].tabs.issues.data = "not an array";
    document.targets[target].tabs.security.lastOk = -1;
    document.targets[target].tabs.prs = {
      data: [],
      meta: { at: "yesterday", truncated: false },
      lastOk: NOW,
    };
    document.targets[target].securityNotes = ["valid note", 42];
    document.targets[target].securityBlind = "yes";
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(document)}\n`, "utf8");

    const loaded = loadDashboardCache(path, target).entry;
    assert.deepEqual(loaded.tabs.actions, cache[target].tabs.actions);
    assert.equal(Object.hasOwn(loaded.tabs, "issues"), false);
    assert.equal(Object.hasOwn(loaded.tabs, "prs"), false);
    assert.equal(Object.hasOwn(loaded.tabs, "security"), false);
    assert.deepEqual(loaded.securityNotes, ["valid note"]);
    assert.equal(loaded.securityBlind, false);
  });
});

test("explicit repositories and inferred host-directory targets remain isolated", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const explicitOne = dashboardCacheTarget({
      repo: "acme/one",
      host: "github.com",
      cwd: join(root, "checkout-one"),
    });
    const explicitTwo = dashboardCacheTarget({
      repo: "acme/two",
      host: "github.com",
      cwd: join(root, "checkout-one"),
    });
    const explicitFromEnvironment = dashboardCacheTarget({
      repo: null,
      ghRepo: "acme/environment",
      host: "github.com",
      cwd: join(root, "checkout-one"),
    });
    const inferredOne = dashboardCacheTarget({
      repo: null,
      ghRepo: null,
      host: "github.com",
      cwd: join(root, "checkout-one"),
    });
    const inferredTwo = dashboardCacheTarget({
      repo: null,
      ghRepo: null,
      host: "github.com",
      cwd: join(root, "checkout-two"),
    });
    const inferredOtherHost = dashboardCacheTarget({
      repo: null,
      ghRepo: null,
      host: "tenant.example",
      cwd: join(root, "checkout-one"),
    });

    assert.equal(
      new Set([
        explicitOne,
        explicitTwo,
        explicitFromEnvironment,
        inferredOne,
        inferredTwo,
        inferredOtherHost,
      ]).size,
      6,
    );
    assert.equal(
      dashboardCacheTarget({
        repo: "acme/one",
        ghRepo: "ignored/environment",
        host: "github.com",
        cwd: join(root, "different-checkout"),
      }),
      explicitOne,
      "--repo identity must take precedence over GH_REPO and cwd",
    );
    assert.equal(saveDashboardCache(path, cacheFor(explicitOne)).ok, true);
    assert.ok(loadDashboardCache(path, explicitOne).entry);
    for (const target of [
      explicitTwo,
      explicitFromEnvironment,
      inferredOne,
      inferredTwo,
      inferredOtherHost,
    ]) {
      assert.equal(loadDashboardCache(path, target).entry, null, target);
    }
  });
});

test("the same repository remains isolated across account namespaces", () => {
  const first = dashboardCacheTarget({
    repo: "acme/widget",
    host: "github.com",
    account: "account-one",
  });
  const second = dashboardCacheTarget({
    repo: "acme/widget",
    host: "github.com",
    account: "account-two",
  });

  assert.notEqual(first, second);
});

test("stale writers merge unrelated dashboard targets from another process", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const first = dashboardCacheTarget({
      repo: "acme/one",
      host: "github.com",
      account: "account-one",
    });
    const second = dashboardCacheTarget({
      repo: "acme/two",
      host: "github.com",
      account: "account-two",
    });
    const sharedBase = {};

    assert.equal(
      saveDashboardCache(path, cacheFor(first), { base: sharedBase }).ok,
      true,
    );
    assert.equal(
      saveDashboardCache(path, cacheFor(second, { issues: issuesTab() }), {
        base: sharedBase,
      }).ok,
      true,
    );

    assert.ok(loadDashboardCache(path, first).entry);
    assert.ok(loadDashboardCache(path, second).entry);
  });
});

test("stale writers preserve same-target tabs across a later local save", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const target = dashboardCacheTarget({
      repo: "acme/one",
      host: "github.com",
      account: "shared-account",
    });
    const sharedBase = {};

    const first = saveDashboardCache(path, cacheFor(target), { base: sharedBase });
    assert.equal(first.ok, true);
    assert.equal(
      saveDashboardCache(path, cacheFor(target, { issues: issuesTab() }), {
        base: sharedBase,
      }).ok,
      true,
    );

    const firstUpdate = structuredClone(first.persisted);
    firstUpdate[target].tabs.actions = actionsTab("first update");
    firstUpdate[target].updatedAt = NOW + 3;
    const merged = saveDashboardCache(path, firstUpdate, { base: first.persisted });
    assert.equal(merged.ok, true);
    assert.ok(merged.persisted[target].tabs.issues);

    const secondUpdate = structuredClone(merged.persisted);
    secondUpdate[target].tabs.actions = actionsTab("second update");
    secondUpdate[target].updatedAt = NOW + 4;
    const saved = saveDashboardCache(path, secondUpdate, { base: merged.persisted });
    assert.equal(saved.ok, true);
    assert.equal(loadDashboardCache(path, target).entry.tabs.actions.data[0].displayTitle, "second update");
    assert.ok(loadDashboardCache(path, target).entry.tabs.issues);
  });
});

test("an indented v3 cache saves as compact JSON after a target changes", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const cache = cacheFor("one", { actions: actionsTab("déjà vu") });
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ version: 3, targets: cache }, null, 2));
    const base = loadDashboardCache(path, "one").cache;
    assert.deepEqual(base, cache);
    const next = { ...base, ...cacheFor("two") };
    assert.equal(saveDashboardCache(path, next, { base }).ok, true);
    const raw = readFileSync(path, "utf8");
    assert.deepEqual(JSON.parse(raw), { version: 3, targets: next });
    assert.equal(raw, JSON.stringify(JSON.parse(raw)) + "\n");
  });
});

test("merging shared dashboard entries skips their comparison serialization", () => {
  const shared = cacheFor("one").one;
  let reads = 0;
  const observed = new Proxy(shared, { get(target, prop, owner) {
    if (prop === "toJSON") reads++;
    return Reflect.get(target, prop, owner);
  } });
  const base = { one: observed };
  const disk = { one: { ...shared, updatedAt: NOW + 1 } };
  assert.deepEqual(mergeDashboardCacheSnapshots(base, disk, { ...base }), disk);
  assert.equal(reads, 0);
});

test("repeated dashboard saves atomically replace content without leaving a temp file", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const target = dashboardCacheTarget({ repo: "acme/widget", host: "github.com", cwd: root });
    const first = cacheFor(target, { actions: actionsTab("first") });
    const latest = cacheFor(target, {
      actions: actionsTab("latest"),
      issues: issuesTab(),
    });

    assert.equal(saveDashboardCache(path, first).ok, true);
    assert.equal(saveDashboardCache(path, latest).ok, true);

    assert.equal(readFileSync(path, "utf8"), serializeDashboardCache(latest));
    assert.deepEqual(readdirSync(dirname(path)), ["dashboard-cache.json"]);
  });
});

test("saving a dashboard cache requests private directory and file permissions", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const target = dashboardCacheTarget({ repo: "acme/widget", host: "github.com", cwd: root });
    mkdirSync(dirname(path), { recursive: true, mode: 0o755 });
    if (process.platform !== "win32") chmodSync(dirname(path), 0o755);

    assert.equal(saveDashboardCache(path, cacheFor(target)).ok, true);
    if (process.platform !== "win32") {
      assert.equal(statSync(dirname(path)).mode & 0o777, 0o700);
      assert.equal(statSync(path).mode & 0o777, 0o600);
    }
  });
});

test("a blocked dashboard cache parent is nonfatal and preserves the caller snapshot", () => {
  withTemporaryRoot((root) => {
    const blockedParent = join(root, "not-a-directory");
    const path = join(blockedParent, "dashboard-cache.json");
    const target = dashboardCacheTarget({ repo: "acme/widget", host: "github.com", cwd: root });
    const cache = Object.freeze({
      [target]: Object.freeze({
        tabs: Object.freeze({ actions: Object.freeze(actionsTab()) }),
        securityNotes: Object.freeze([]),
        securityBlind: false,
        updatedAt: NOW,
      }),
    });
    const before = structuredClone(cache);
    writeFileSync(blockedParent, "occupied\n", "utf8");

    const saved = saveDashboardCache(path, cache);

    assert.equal(saved.ok, false);
    assert.ok(saved.error instanceof Error);
    assert.deepEqual(cache, before, "failed storage must preserve live session state");
    assert.deepEqual(readdirSync(root), ["not-a-directory"]);
  });
});

test("a stale directory at the lock path cannot hang a real save", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const lock = path + ".lock";
    mkdirSync(lock, { recursive: true });
    fs.utimesSync(lock, new Date(0), new Date(Date.now() - 60_000));
    const child = spawnSync(process.execPath, ["--input-type=module", "-e",
      `import { saveDashboardCache } from "${new URL("../index.mjs", import.meta.url).href}";
      const started = performance.now();
      const result = saveDashboardCache(process.argv[1], {});
      if (performance.now() - started > 1500) process.exitCode = 2;
      if (result.ok || result.busy || !result.error) process.exitCode = 1;`, path],
    // Ends a hang only. A busy computer can need more than a second to start Node.
    { timeout: 20_000, killSignal: "SIGKILL", encoding: "utf8" });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    assert.equal(statSync(lock).isDirectory(), true);
    assert.deepEqual(readdirSync(dirname(path)), ["dashboard-cache.json.lock"]);
    fs.rmdirSync(lock);
    assert.equal(saveDashboardCache(path, {}).ok, true);
    assert.deepEqual(readdirSync(dirname(path)), ["dashboard-cache.json"]);
  });
});

test("persistence rejects links and reclaims only stale regular files", { skip: process.platform === "win32" }, () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const lock = path + ".lock";
    const target = join(root, "unrelated");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(target, "keep");
    fs.utimesSync(target, 0, 0);
    fs.symlinkSync(target, lock);
    assert.equal(saveDashboardCache(path, {}).ok, false);
    assert.equal(fs.readlinkSync(lock), target);
    assert.equal(readFileSync(target, "utf8"), "keep");
    fs.unlinkSync(lock);
    writeFileSync(lock, "");
    fs.utimesSync(lock, 0, 0);
    assert.equal(saveDashboardCache(path, {}).ok, true);
    assert.deepEqual(readdirSync(dirname(path)), ["dashboard-cache.json"]);
  });
});

test("inspection errors, unlink failures and repeated races share one persistence deadline", (t) => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const lock = path + ".lock";
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(lock, "");
    const stat = fs.lstatSync, remove = fs.unlinkSync, rename = fs.renameSync;
    const wall = Date.now();
    let elapsed = 0, writes = 0, fault;
    const error = (code) => Object.assign(new Error(code), { code });
    try {
      t.mock.method(performance, "now", () => elapsed);
      t.mock.method(Date, "now", () => wall - elapsed);
      t.mock.method(Atomics, "wait", (_cell, _index, _expected, ms) => {
        assert.ok(ms > 0 && ms <= 10 && elapsed + ms <= 250);
        elapsed += ms;
        if (fault === "release") remove(lock);
      });
      t.mock.method(fs, "lstatSync", (file, ...args) => {
        if (file === lock) {
          if (fault === "stat") throw error("EACCES");
          if (fault === "race") {
            if (elapsed === 0) elapsed = 3;
            throw error("ENOENT");
          }
        }
        return stat(file, ...args);
      });
      t.mock.method(fs, "unlinkSync", (file) => {
        if (file === lock && fault === "unlink") throw error("EPERM");
        if (file === lock && fault === "slow reclaim") elapsed = 251;
        return remove(file);
      });
      t.mock.method(fs, "renameSync", (...args) => { writes++; return rename(...args); });
      syncBuiltinESMExports();
      fault = "stat";
      assert.equal(saveDashboardCache(path, {}).error.code, "EACCES");
      for (fault of ["busy", "race"]) {
        elapsed = 0;
        assert.equal(saveDashboardCache(path, {}).busy, true);
        assert.equal(elapsed, 250);
      }
      elapsed = 0;
      fs.utimesSync(lock, 0, 0);
      fault = "unlink";
      assert.equal(saveDashboardCache(path, {}).error.code, "EPERM");
      fault = "slow reclaim";
      assert.equal(saveDashboardCache(path, {}).busy, true);
      assert.equal(writes, 0);
      elapsed = 0;
      writeFileSync(lock, "");
      fault = "release";
      assert.equal(saveDashboardCache(path, {}).ok, true);
      assert.equal(writes, 1);
      assert.equal(elapsed, 10);
      assert.deepEqual(readdirSync(dirname(path)), ["dashboard-cache.json"]);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
});

test("normalized stale writers merge independent changes without aliasing the inputs", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const save = (next, base) => saveDashboardCache(path, next, { normalized: true, base });
    const checkpoint = { kind: "ssh", collector: sshCollectorCacheIdentity("studio"),
      serverEpoch: "11111111-1111-4111-8111-111111111111", lastSuccessAt: NOW,
      lastChangedAt: NOW - 1000, ageMs: 2000, clientCheckpointAt: NOW + 2000 };
    const initial = { ...cacheFor("shared", { actions: actionsTab(), issues: issuesTab(), security: securityTab() }),
      ...cacheFor("remove"), ...cacheFor("untouched") };
    assert.equal(saveDashboardCache(path, initial).ok, true);
    const baseA = loadDashboardCache(path, "").cache;
    const baseB = loadDashboardCache(path, "").cache;
    const empty = { ...issuesTab(), data: [] };
    const fromA = { ...baseA, ...cacheFor("other"), ...cacheFor("shared", {
      ...baseA.shared.tabs, actions: actionsTab("earlier"), issues: empty,
    }, { securityNotes: ["partial"], securityBlind: true, updatedAt: NOW + 1 }) };
    assert.equal(save(fromA, baseA).ok, true);
    const fromB = { ...cacheFor("shared", {
      actions: { ...actionsTab("latest"), source: { ...checkpoint } }, issues: baseB.shared.tabs.issues,
    }, { updatedAt: NOW + 2 }), untouched: baseB.untouched };
    const result = save(fromB, baseB);
    assert.equal(result.ok, true);
    fromB.shared.tabs.actions.data[0].displayTitle = "changed after save";
    fromB.shared.tabs.actions.source.ageMs = 0;
    baseB.untouched.tabs.actions.data.length = 0;
    const expected = { ...cacheFor("shared", { actions: { ...actionsTab("latest"), source: checkpoint },
      issues: { ...issuesTab(), data: [] } }, { securityNotes: ["partial"], securityBlind: true, updatedAt: NOW + 2 }),
    ...cacheFor("untouched"), ...cacheFor("other") };
    assert.deepEqual(result.persisted, expected);
    assert.deepEqual(loadDashboardCache(path, "").cache, expected);
  });
});

test("normalized saves commit only valid bounded tabs and retain tie order", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const entries = Array.from({ length: 33 }, (_, i) => cacheFor("repo" + i));
    const input = Object.assign({}, ...entries);
    const rows = Array.from({ length: 61 }, (_, i) => actionsTab(String(i)).data[0]);
    input.repo0.tabs.actions.data = rows;
    input.repo0.tabs.issues = { ...issuesTab(), data: [{}] };
    const result = saveDashboardCache(path, input, { base: {}, normalized: true });
    assert.equal(result.ok, true);
    const expected = Array.from({ length: 32 }, (_, i) => "repo" + i);
    const disk = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(disk.version, 3);
    for (const targets of [disk.targets, result.persisted, loadDashboardCache(path, "").cache]) {
      assert.deepEqual(Object.keys(targets), expected);
      assert.equal(Object.hasOwn(targets.repo0.tabs, "issues"), false);
      assert.equal(targets.repo0.tabs.actions.meta.truncated, true);
      assert.deepEqual(targets.repo0.tabs.actions.data, rows.slice(0, 60));
    }
  });
});

// Nothing in these files can be kept, and nobody would remove them by hand.
for (const [name, bytes] of [["an empty file", ""], ["damaged JSON", "{not json"], ["a document without targets", '{"version":3}'],
  ["no version", '{"targets":{}}'], ["an older format", '{"version":2,"targets":{"old":{}}}']]) {
  test(`a normalized save replaces ${name} and keeps saving`, () => {
    withTemporaryRoot((root) => {
      const path = cachePath(root);
      assert.equal(saveDashboardCache(path, {}).ok, true);
      writeFileSync(path, bytes);
      assert.notEqual(loadDashboardCache(path, "").error, null);
      const first = saveDashboardCache(path, cacheFor("first"), { normalized: true, base: {} });
      assert.equal(first.ok, true);
      assert.deepEqual(loadDashboardCache(path, "").cache, cacheFor("first"));
      const next = { ...first.persisted, ...cacheFor("second") };
      assert.equal(saveDashboardCache(path, next, { normalized: true, base: first.persisted }).ok, true);
      assert.deepEqual(loadDashboardCache(path, "").cache, { ...cacheFor("first"), ...cacheFor("second") });
    });
  });
}

test("a file that is damaged while a pane runs gets back the rows that the pane saved before", () => {
  withTemporaryRoot((root) => {
    const path = cachePath(root);
    const base = { ...cacheFor("one"), ...cacheFor("two") };
    const persisted = saveDashboardCache(path, base).persisted;
    writeFileSync(path, "{");
    const result = saveDashboardCache(path, { ...persisted, ...cacheFor("three") }, { normalized: true, base: persisted });
    const expected = { ...base, ...cacheFor("three") };
    assert.deepEqual(result.persisted, expected);
    assert.deepEqual(loadDashboardCache(path, "").cache, expected);
  });
});

for (const fault of ["readFileSync", "renameSync", "future version"]) {
  test(`a failed normalized save preserves the file and both refs after ${fault}`, (t) => {
    withTemporaryRoot((root) => {
      const path = cachePath(root);
      const base = cacheFor("old");
      const next = { ...base, ...cacheFor("new") };
      const persisted = { current: base }, live = { current: next };
      const save = () => adoptPersistedSnapshot(saveDashboardCache(path, live.current, {
        normalized: true, base: persisted.current,
      }), persisted, live);
      assert.equal(saveDashboardCache(path, { ...base, ...cacheFor("other") }).ok, true);
      const current = readFileSync(path, "utf8");
      const blocked = fault === "future version" ? current.replace('"version":3', '"version":4') : current;
      if (fault === "future version") writeFileSync(path, blocked);
      try {
        if (fault !== "future version") {
          t.mock.method(fs, fault, () => { throw Object.assign(new Error(fault), { code: "EIO" }); });
          syncBuiltinESMExports();
        }
        assert.equal(save(), false);
        if (fault !== "future version") assert.equal(fs[fault].mock.callCount(), 1);
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
      }
      assert.equal(persisted.current, base);
      assert.equal(live.current, next);
      assert.deepEqual(readdirSync(dirname(path)), ["dashboard-cache.json"]);
      assert.equal(readFileSync(path, "utf8"), blocked);
      if (fault === "future version") writeFileSync(path, current);
      assert.equal(save(), true);
      assert.equal(persisted.current, live.current);
      const expected = { ...cacheFor("old"), ...cacheFor("new"), ...cacheFor("other") };
      assert.deepEqual(persisted.current, expected);
      assert.deepEqual(loadDashboardCache(path, "").cache, expected);
    });
  });
}
