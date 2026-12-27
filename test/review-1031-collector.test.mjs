import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { EventEmitter } from "node:events";
import fs, { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  acquisitionStorePath,
  createCollectorAcquisitionRuntime,
  createSshCollectorClient,
  encodeCollectorFrame,
  normalizeCollectorConfig,
} from "../index.mjs";

// Regression tests for the 2026-10-31 review findings on collector
// multi-target isolation and collector status (PC-01, PC-02, PC-06, PC-07).

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
const APP_PROVIDER = {
  type: "github-app",
  host: "github.com",
  clientId: "Iv1.fixture-client",
  installationId: 123456,
  privateKeyFile: "/private/app.pem",
  repositoryIds: [101, 202],
  permissions: { metadata: "read", actions: "read", issues: "read", pull_requests: "read" },
};
const REPOSITORIES = {
  "acme/widget": { id: "R_widget", databaseId: 101 },
  "acme/gadget": { id: "R_gadget", databaseId: 202 },
};
const DEMAND = { active: true, background: true, floorMs: 5_000, pages: 1 };
// A short budget window keeps governor pacing out of the test duration.
const BUDGET_WINDOW_MS = 60_000;

function privatePathOptions(t) {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-review-1031-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { env: { XDG_CONFIG_HOME: root }, platform: "linux", home: root };
}

function tokenResponse(provider, token, expiresAt) {
  return {
    status: 201,
    headers: { "x-ratelimit-resource": "core", "x-ratelimit-remaining": "4999" },
    body: JSON.stringify({ token, expires_at: new Date(expiresAt).toISOString(),
      repositories: provider.repositoryIds.map((id) => ({ id })), permissions: provider.permissions }),
  };
}

function ghResponse(resource, body, at, { status = "200 OK" } = {}) {
  return `HTTP/2 ${status}\r\nx-ratelimit-resource: ${resource}\r\n` +
    `x-ratelimit-limit: 5000\r\nx-ratelimit-used: 1\r\nx-ratelimit-remaining: 4999\r\n` +
    `x-ratelimit-reset: ${Math.ceil((at + BUDGET_WINDOW_MS) / 1000)}\r\netag: fixture-etag\r\n\r\n${JSON.stringify(body)}`;
}

// A fake `gh` child. The response is computed after runGh writes stdin, so a
// GraphQL fixture can answer by the repository variables it was sent. A
// `failure` response rejects the way a non-zero gh exit does.
function ghChild(respond) {
  const child = new EventEmitter();
  child.pid = process.pid;
  let input = null;
  child.stdin = { on() {}, end(value) { input = value; } };
  const pending = new Promise((resolve, reject) => setTimeout(() => {
    const { stdout, delayMs = 0, failure = null } = respond(input);
    setTimeout(() => {
      if (failure) {
        const error = new Error(`Command failed: gh\n${failure}`);
        error.code = 1;
        error.stdout = stdout;
        error.stderr = failure;
        reject(error);
      } else {
        resolve({ stdout, stderr: "" });
      }
      child.emit("close", failure ? 1 : 0);
    }, delayMs);
  }, 0));
  pending.child = child;
  return pending;
}

async function within(promise, timeoutMs = 5_000, label = "collector") {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

function repositoryFromPath(path) {
  return Object.keys(REPOSITORIES).find((candidate) => path.startsWith(`repos/${candidate}/`)) ?? null;
}

// One GitHub App provider with two configured targets, resolved through the
// production defaultResolve/defaultProduce path (no resolveProvider or produce
// injection). PC-01 also keeps the default target identity read.
function twoTargetRuntime(t, { provider = APP_PROVIDER, rest, readCore = null, injectTargetIdentity = false } = {}) {
  const config = normalizeCollectorConfig({ version: 1, providers: { app: provider },
    targets: Object.keys(REPOSITORIES).map((repo) => ({ host: "github.com", repo, provider: "app" })) });
  const requests = [];
  const diagnostics = [];
  const executeGh = (command, args) => {
    assert.equal(command, "gh");
    if (args.includes("graphql")) {
      return ghChild((raw) => {
        const input = JSON.parse(raw ?? "{}");
        const at = Date.now();
        const rateLimit = { cost: 1, limit: 5_000, used: 1, remaining: 4_999,
          resetAt: new Date(at + BUDGET_WINDOW_MS).toISOString() };
        const repo = input.variables?.owner ? `${input.variables.owner}/${input.variables.name}` : null;
        if (repo && REPOSITORIES[repo]) {
          requests.push({ kind: "identity", repo });
          // The first target's identity answer is slower, so the second target
          // resolves through the shared provider while the first is waiting.
          return { stdout: ghResponse("graphql", { data: { rateLimit, repository: {
            id: REPOSITORIES[repo].id, nameWithOwner: repo } } }, at),
          delayMs: repo === "acme/widget" ? 40 : 5 };
        }
        requests.push({ kind: "graphql-observer" });
        return { stdout: ghResponse("graphql", { data: { rateLimit } }, at) };
      });
    }
    const path = String(args.find((arg) => String(arg).startsWith("repos/")) ?? "");
    const repo = repositoryFromPath(path);
    requests.push({ kind: "rest", repo, path: path.split("?")[0] });
    return ghChild(() => rest({ repo, path, at: Date.now() }));
  };
  const pathOptions = privatePathOptions(t);
  if (provider.type === "gh") {
    // The default user provider bootstraps with a real gh process. Give it only
    // the offline fixture and a private token/config throughout its lifetime.
    const fixture = fileURLToPath(new URL("./pty/fixtures/", import.meta.url));
    const env = { PATH: `${fixture}:${dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: pathOptions.home, GH_CONFIG_DIR: pathOptions.home, XDG_CONFIG_HOME: pathOptions.home,
      GH_TOKEN: "synthetic-catalog-account-one", GH_GLANCE_FIXTURE_USER_ID: "41", GH_HOST: "github.com" };
    for (const [key, value] of Object.entries(env)) {
      const original = process.env[key];
      process.env[key] = value;
      t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
    }
  }
  const runtime = createCollectorAcquisitionRuntime({ config, pathOptions,
    executeGh,
    onDiagnostic: (event) => diagnostics.push(event),
    githubAppOptions: { readPrivateKey: () => PRIVATE_KEY,
      requestToken: async () => tokenResponse(provider, "installation-token", Date.now() + 3_600_000) },
    ...(injectTargetIdentity ? { resolveTargetIdentity: async ({ target }) => ({
      id: REPOSITORIES[target.repo].id, nameWithOwner: target.repo }) } : {}),
    ...(provider.type === "gh" ? { readBudgets: async () => ({
      core: { budget: { resource: "core", limit: 5000, remaining: 4999, used: 1,
        resetMs: Date.now() + BUDGET_WINDOW_MS }, receivedAt: Date.now(), cost: 1 },
    }) } : {}),
    readInstallationCore: async () => {
      requests.push({ kind: "core-observer" });
      await readCore?.();
      return { budget: { resource: "core", limit: 5_000, remaining: 4_999, used: 1,
        resetMs: Date.now() + BUDGET_WINDOW_MS }, etag: "app-core", receivedAt: Date.now(), cost: 1 };
    },
  });
  t.after(() => runtime.close());
  const snapshots = new Map(config.targets.map((target) => [target.repo, []]));
  const waiters = new Map();
  const handles = new Map();
  const nextSnapshot = (repo, afterGeneration, accept = () => true) => new Promise((resolve) => {
    waiters.set(repo, { afterGeneration, accept, resolve });
  });
  const subscribe = (repo, resource) => {
    const target = config.targets.find((candidate) => candidate.repo === repo);
    handles.set(repo, runtime.subscribe({ target, resource, demand: DEMAND,
      onSnapshot(snapshot) {
        snapshots.get(repo).push(snapshot);
        const waiter = waiters.get(repo);
        if (waiter && snapshot.generation > waiter.afterGeneration && waiter.accept(snapshot)) {
          waiters.delete(repo);
          waiter.resolve(snapshot);
        }
      },
      onHold(hold) { diagnostics.push({ hold, repo }); } }));
    return handles.get(repo);
  };
  const settle = (label, promises) => within(Promise.all(promises), 20_000, label).catch((error) => {
    throw new Error(`${error.message}: ${JSON.stringify({ diagnostics, requests })}`);
  });
  return { config, runtime, requests, diagnostics, snapshots, handles, subscribe, nextSnapshot, settle };
}

function sentinelRun(repo) {
  return { databaseId: REPOSITORIES[repo].databaseId, displayTitle: `sentinel ${repo}`,
    workflowName: "CI", number: 1, headBranch: "main", status: "completed", conclusion: "success",
    startedAt: "2026-10-31T00:00:00Z", updatedAt: "2026-10-31T00:01:00Z", workflowId: 1,
    url: `https://github.com/${repo}/actions/runs/${REPOSITORIES[repo].databaseId}` };
}

test("PC-01 (#163): two targets on one provider keep their own repository through default resolution", async (t) => {
  // Holds a budget read until a second operation joins it (or 250 ms pass),
  // so the two targets' operations interleave after both have resolved
  // through the shared provider.
  let waiting = [];
  const budgetRendezvous = () => new Promise((resolve) => {
    waiting.push(resolve);
    const release = () => { const ready = waiting; waiting = []; for (const done of ready) done(); };
    if (waiting.length >= 2) release();
    else setTimeout(() => { if (waiting.includes(resolve)) release(); }, 250);
  });
  const fixture = twoTargetRuntime(t, {
    readCore: budgetRendezvous,
    rest: ({ repo, path, at }) => ({ stdout: repo && path.includes("/actions/runs")
      ? ghResponse("core", [sentinelRun(repo)], at)
      : ghResponse("core", { total_count: 0, workflows: [] }, at) }),
  });
  const repos = Object.keys(REPOSITORIES);
  const withRows = (snapshot) => snapshot.rows.length > 0;
  // Concurrent initialization (target identity and first poll).
  const initialPending = repos.map((repo) => fixture.nextSnapshot(repo, 0, withRows));
  for (const repo of repos) fixture.subscribe(repo, "actions");
  const initial = await fixture.settle("two-target initialization", initialPending);
  // Concurrent forced polls on already-initialized targets.
  const refreshed = repos.map((repo, index) => fixture.nextSnapshot(repo, initial[index].generation, withRows));
  for (const repo of repos) fixture.handles.get(repo).refresh(true);
  await fixture.settle("two-target polling", refreshed);
  const identityReads = fixture.requests.filter((request) => request.kind === "identity")
    .map((request) => request.repo);
  assert.deepEqual([...new Set(identityReads)].sort(), ["acme/gadget", "acme/widget"],
    `target identity read another target's repository: ${JSON.stringify(fixture.requests)}`);
  for (const repo of repos) {
    for (const snapshot of fixture.snapshots.get(repo)) {
      assert.deepEqual(snapshot.rows.map((row) => row.displayTitle ?? row.title),
        snapshot.rows.length ? [`sentinel ${repo}`] : [],
        `${repo} received another target's rows: ${JSON.stringify(fixture.requests)}`);
    }
  }
});

test("collector Actions polls reuse workflow names per target until a forced refresh", async (t) => {
  let label = "initial";
  const fixture = twoTargetRuntime(t, { injectTargetIdentity: true, rest: ({ repo, path, at }) => ({
    stdout: ghResponse("core", path.includes("/actions/runs")
      ? [{ ...sentinelRun(repo), workflowName: "" }]
      : [{ id: 1, name: `${repo} ${label}` }], at),
  }) });
  const repos = Object.keys(REPOSITORIES);
  for (const repo of repos) fixture.subscribe(repo, "actions");
  for (let poll = 0; poll < 4; poll++) {
    const forced = poll === 3;
    if (forced) label = "forced";
    const handles = repos.map((repo) => fixture.handles.get(repo));
    await fixture.settle("catalog poll", handles.map((handle) =>
      poll === 0 ? handle.whenCurrentPollSettled() : handle.refresh(forced)));
    for (const repo of repos) {
      const reads = fixture.requests.filter((r) => r.kind === "rest" && r.repo === repo);
      assert.equal(reads.filter((r) => r.path.endsWith("/runs")).length, poll + 1);
      assert.equal(reads.filter((r) => r.path.endsWith("/workflows")).length, forced ? 2 : 1);
      const snapshot = fixture.snapshots.get(repo).at(-1);
      assert.equal(snapshot.rows[0].workflowName, `${repo} ${label}`);
      assert.equal(Object.hasOwn(snapshot, "catalog"), false);
    }
  }
});

test("a delayed Actions catalog cannot supply names to a rebound collector subscription", async (t) => {
  let label = "initial";
  let began;
  const delayedRead = new Promise((resolve) => { began = resolve; });
  const fixture = twoTargetRuntime(t, { provider: { type: "gh", host: "github.com" },
    injectTargetIdentity: true, rest: ({ repo, path, at }) => {
      if (path.includes("/actions/runs")) {
        return { stdout: ghResponse("core", [{ ...sentinelRun(repo), workflowName: "" }], at) };
      }
      // Wake the test before ghChild delivers this captured response on its next timer.
      // The awaiting test starts invalidation in a microtask before that timer can run.
      if (label === "obsolete") began();
      return { stdout: ghResponse("core", [{ id: 1, name: label }], at) };
    },
  });
  const target = fixture.config.targets[0];
  const handle = fixture.subscribe(target.repo, "actions");
  await fixture.settle("initial Actions catalog", [handle.whenCurrentPollSettled()]);
  assert.equal(fixture.snapshots.get(target.repo).at(-1)?.rows[0]?.workflowName, "initial");
  label = "obsolete";
  const oldPoll = handle.refresh(true);
  await fixture.settle("obsolete Actions catalog request", [delayedRead]);
  label = "new access";
  process.env.GH_TOKEN = "synthetic-catalog-account-two";
  process.env.GH_GLANCE_FIXTURE_USER_ID = "42";
  await fixture.settle("catalog rebind", [oldPoll, fixture.runtime.invalidate({
    host: target.host, repo: target.repo, provider: target.provider, resource: "actions", accessRemoved: true,
  })]);
  const names = fixture.snapshots.get(target.repo).flatMap((snap) => snap.rows.map((row) => row.workflowName));
  assert.equal(names.includes("obsolete"), false);
  assert.equal(names.at(-1), "new access");
  assert.equal(fixture.requests.filter((r) => r.path?.endsWith("/workflows")).length, 3);
});

// Dependabot is the only granted Security source, so each Security poll makes
// exactly one REST request per repository unless a backoff replays it. The
// capability backoff is process-wide, so each test uses its own installation
// (and therefore its own access key).
function dependabotProvider(installationId) {
  return { ...APP_PROVIDER, installationId,
    permissions: { ...APP_PROVIDER.permissions, vulnerability_alerts: "read" } };
}
const DISABLED = "gh: Dependabot alerts are disabled for this repository. (HTTP 403)";

function dependabotRest({ repo, path, at }) {
  assert.match(path, /\/dependabot\/alerts/);
  if (repo === "acme/widget") {
    return { stdout: ghResponse("core", { message: "Dependabot alerts are disabled for this repository." }, at,
      { status: "403 Forbidden" }), failure: DISABLED };
  }
  return { stdout: ghResponse("core", [{ number: 7, state: "open", created_at: "2026-10-30T00:00:00Z",
    severity: "high", title: "Prototype pollution", detail: "lodash" }], at) };
}

function dependabotRequests(fixture, repo) {
  return fixture.requests.filter((request) => request.kind === "rest" && request.repo === repo).length;
}

test("PC-02 (#165): one repository's Dependabot 403 does not hide another repository's alerts", async (t) => {
  const fixture = twoTargetRuntime(t, { provider: dependabotProvider(2001), rest: dependabotRest,
    injectTargetIdentity: true });
  const widget = fixture.nextSnapshot("acme/widget", 0);
  fixture.subscribe("acme/widget", "security");
  const widgetSnapshot = await fixture.settle("repository A security", [widget]);
  assert.deepEqual(widgetSnapshot[0].rows, []);
  assert.equal(dependabotRequests(fixture, "acme/widget"), 1);
  // Repository B polls inside A's 60 s backoff window.
  const gadget = fixture.nextSnapshot("acme/gadget", 0);
  fixture.subscribe("acme/gadget", "security");
  const [gadgetSnapshot] = await fixture.settle("repository B security", [gadget]);
  assert.equal(dependabotRequests(fixture, "acme/gadget"), 1,
    "repository B must request its own Dependabot alerts");
  assert.deepEqual(gadgetSnapshot.rows.map((row) => row.id), ["dependabot-7"]);
  // The other two sources are not granted to the fixture App; only the
  // Dependabot verdict is the invariant here.
  assert.equal(gadgetSnapshot.securityNotes.some((note) => /Dependabot/.test(note)), false);
  assert.equal(Object.hasOwn(gadgetSnapshot.capabilities ?? {}, "dependabot"), false);
});

test("PC-02 (#165): another repository's success does not reset a repository's backoff ladder", async (t) => {
  const fixture = twoTargetRuntime(t, { provider: dependabotProvider(2002), rest: dependabotRest,
    injectTargetIdentity: true });
  const gadget = fixture.nextSnapshot("acme/gadget", 0);
  fixture.subscribe("acme/gadget", "security");
  const [gadgetFirst] = await fixture.settle("repository B security", [gadget]);
  const widget = fixture.nextSnapshot("acme/widget", 0);
  fixture.subscribe("acme/widget", "security");
  const [widgetFirst] = await fixture.settle("repository A security", [widget]);
  assert.equal(dependabotRequests(fixture, "acme/widget"), 1);
  // A forced refresh bypasses B's own backoff and succeeds, which clears the
  // backoff entry for the key it is bound to.
  const gadgetForced = fixture.nextSnapshot("acme/gadget", gadgetFirst.generation);
  fixture.handles.get("acme/gadget").refresh(true);
  await fixture.settle("repository B forced success", [gadgetForced]);
  assert.equal(dependabotRequests(fixture, "acme/gadget"), 2);
  // An ordinary manual refresh of A inside its window must replay A's
  // backoff instead of re-probing the disabled endpoint.
  const widgetAgain = fixture.nextSnapshot("acme/widget", widgetFirst.generation);
  fixture.handles.get("acme/widget").refresh(false);
  const [widgetSecond] = await fixture.settle("repository A replay", [widgetAgain]);
  assert.equal(dependabotRequests(fixture, "acme/widget"), 1,
    "repository B's success reset repository A's backoff ladder");
  assert.equal(widgetSecond.capabilities?.dependabot?.verdict, "unavailable");
});

const EPOCH = "11111111-1111-4111-8111-111111111111";
const OTHER_EPOCH = "22222222-2222-4222-8222-222222222222";

class FakeTransport extends EventEmitter {
  writable = true;
  writes = [];
  write(value) { this.writes.push(String(value)); return true; }
  destroy() {
    if (!this.writable) return;
    this.writable = false;
    this.emit("close");
  }
}

function protocolSnapshot(generation, at) {
  return { resource: "actions", generation, rows: [], pageInfo: { loadedPages: 1, hasNextPage: false },
    lastSuccessAt: at, lastChangedAt: at, nextDueAt: at + 5_000, hold: null, meta: { at, truncated: false },
    securityNotes: [], securityBlind: false, capabilities: {} };
}

function sshClientFixture() {
  const transports = [];
  const timers = [];
  const ready = [];
  const delivered = [];
  const client = createSshCollectorClient({ alias: "studio",
    createTransport() { const transport = new FakeTransport(); transports.push(transport); return transport; },
    random: () => 0,
    setTimeout(callback, delay) { const timer = { callback, delay, unref() {} }; timers.push(timer); return timer; },
    clearTimeout() {},
    onReady: (value) => ready.push(value) });
  client.subscribe({ id: "one", host: "github.com", repo: "acme/widget", resource: "actions",
    demand: { active: false, background: false, floorMs: 5_000, pages: 1 },
    onSnapshot: (snapshot) => delivered.push(snapshot.generation) });
  const welcome = (transport, serverEpoch = EPOCH) => transport.emit("data", Buffer.from(encodeCollectorFrame({
    type: "welcome", protocolVersion: 1, serverEpoch, capabilities: { chunks: true, maxSubscriptions: 64 } })));
  const send = (transport, generation, serverEpoch = EPOCH) => transport.emit("data", Buffer.from(
    encodeCollectorFrame({ type: "snapshot", id: "one", serverEpoch, generation, serverNow: 2_000,
      snapshot: protocolSnapshot(generation, 1_000) })));
  const reconnect = () => {
    transports.at(-1).destroy();
    timers.at(-1).callback();
    const transport = transports.at(-1);
    transport.emit("connect");
    return transport;
  };
  return { client, transports, ready, delivered, welcome, send, reconnect };
}

test("PC-06 (#170): an equal-generation replay after a same-epoch reconnect acknowledges the connection", (t) => {
  const fixture = sshClientFixture();
  t.after(() => fixture.client.close());
  const first = fixture.transports[0];
  first.emit("connect");
  fixture.welcome(first);
  fixture.send(first, 5);
  assert.deepEqual(fixture.ready, [true]);
  assert.deepEqual(fixture.delivered, [5]);
  // The same snapshot again on the same connection is not a new delivery.
  fixture.send(first, 5);
  assert.deepEqual(fixture.delivered, [5]);
  const second = fixture.reconnect();
  fixture.welcome(second);
  // The server replays its cached generation 5 for the new subscription.
  fixture.send(second, 5);
  assert.equal(second.writable, true);
  assert.deepEqual(fixture.ready, [true, false, true],
    "a live same-epoch connection must leave Disconnected on an equal-generation replay");
  assert.deepEqual(fixture.delivered, [5, 5],
    "the replay must be delivered so the App restores its snapshot marker");
  fixture.send(second, 5);
  fixture.send(second, 4);
  assert.deepEqual(fixture.delivered, [5, 5], "repeats and older generations stay rejected");
});

test("PC-06 (#170): an older generation or another epoch's frame does not acknowledge a reconnect", (t) => {
  const fixture = sshClientFixture();
  t.after(() => fixture.client.close());
  const first = fixture.transports[0];
  first.emit("connect");
  fixture.welcome(first);
  fixture.send(first, 5);
  const second = fixture.reconnect();
  fixture.welcome(second);
  fixture.send(second, 4);
  fixture.send(second, 5, OTHER_EPOCH);
  assert.deepEqual(fixture.ready, [true, false]);
  assert.deepEqual(fixture.delivered, [5]);
});

function collectorTimers(t) {
  const config = normalizeCollectorConfig({ version: 1,
    providers: { personal: { type: "gh", host: "github.com" } },
    targets: [{ host: "github.com", repo: "acme/widget", provider: "personal" }] });
  const timers = new Set();
  let produced = 0;
  const pathOptions = privatePathOptions(t);
  let at = 1_800_000_000_000;
  let checks = 0;
  const provider = { host: "github.com", kind: "user", id: 7, login: "octo",
    quotaKey: "q".repeat(64), accessKey: "a".repeat(64), credentialKey: "c".repeat(64),
    generation: 1, observedAt: 1 };
  const runtime = createCollectorAcquisitionRuntime({ config, pathOptions, now: () => at,
    setTimeout(callback, delay) { const timer = { callback, delay, unref() {} }; timers.add(timer); return timer; },
    clearTimeout(timer) { timers.delete(timer); },
    resolveProvider: async () => provider,
    refreshProvider: async () => { checks += 1; return provider; },
    resolveTargetIdentity: async () => ({ id: "R_widget", nameWithOwner: "acme/widget" }),
    async produce({ markStarted }) {
      produced += 1;
      await markStarted();
      const rows = Array.from({ length: 50 }, (_, i) => ({ number: i + 1, title: `Issue ${i} v${produced}` }));
      return { rows, entities: [], raw: JSON.stringify(produced),
        pageInfo: { loadedPages: 1, hasNextPage: false }, lastSuccessAt: at, lastChangedAt: at,
        nextDueAt: at + 30_000, hold: null, capabilities: {}, requestMetrics: {},
        uncertainReceipts: [], repositoryIdentity: { id: "R_widget", nameWithOwner: "acme/widget" },
        meta: { at, truncated: false }, securityNotes: [], securityBlind: false };
    },
  });
  t.after(() => runtime.close());
  const subscribe = () => {
    const deliveries = [];
    const holds = [];
    let notify = () => {};
    const handle = runtime.subscribe({ target: config.targets[0], resource: "issues", demand: DEMAND,
      onSnapshot(snapshot) { deliveries.push(snapshot.generation); notify(); }, onHold(reason) { holds.push(reason); } });
    const next = (count) => within(new Promise((resolve) => {
      notify = () => { if (deliveries.length >= count) resolve(); };
      notify();
    }), 5_000, "collector delivery");
    return { handle, deliveries, holds, next };
  };
  const wake = async (subscribers, delay = 5_000, staggered = false) => {
    at += delay;
    const due = [...timers];
    timers.clear();
    for (const timer of due) {
      const pending = timer.callback();
      if (staggered) await pending;
    }
    for (const { handle } of subscribers) await handle.whenCurrentPollSettled();
  };
  return { subscribe, wake, timers, path: acquisitionStorePath(pathOptions), produced: () => produced, checks: () => checks };
}

test("PC-07 (#173): follower wakes do not re-send an unchanged generation", async (t) => {
  const { subscribe, wake, produced } = collectorTimers(t);
  const producer = subscribe();
  await producer.next(1);
  await producer.handle.whenCurrentPollSettled();
  // A second connection's subscription is a follower of the same query.
  const follower = subscribe();
  await follower.next(1);
  await follower.handle.whenCurrentPollSettled();
  for (let index = 0; index < 3; index += 1) await wake([producer, follower]);
  assert.equal(produced(), 1);
  assert.deepEqual(follower.deliveries, [1],
    "an unchanged generation must not be re-sent on each follower wake");
  assert.deepEqual(producer.deliveries, [1]);
  // A new generation still reaches both subscribers once.
  producer.handle.refresh(true);
  await producer.next(2);
  await follower.next(2);
  await producer.handle.whenCurrentPollSettled();
  await wake([producer, follower]);
  assert.deepEqual(follower.deliveries, [1, 2]);
  // A new connection's subscription still receives the current snapshot.
  const reconnected = subscribe();
  await reconnected.next(1);
  await reconnected.handle.whenCurrentPollSettled();
  await wake([producer, follower, reconnected]);
  assert.deepEqual(reconnected.deliveries, [2]);
});

for (const damage of ["missing", "truncated"]) {
  test(`collector resumes on the next poll after a ${damage} snapshot is restored`, async (t) => {
    const { subscribe, wake, timers, path, produced } = collectorTimers(t);
    const reader = subscribe();
    await reader.handle.whenCurrentPollSettled();
    const record = () => Object.values(JSON.parse(readFileSync(path)).queries)[0];
    const artifact = join(`${path}.snapshots`, record().snapshot.artifact);
    const saved = readFileSync(artifact);
    for (let i = 0; i < 5; i += 1) await wake([reader]);
    if (damage === "missing") unlinkSync(artifact);
    else writeFileSync(artifact, "{");
    assert.equal(reader.handle.inspect().status, "unavailable");
    await wake([reader]);
    assert.deepEqual(reader.holds, ["disconnected"]);
    assert.equal(produced(), 1);
    assert.deepEqual(reader.deliveries, [1]);
    assert.equal(record().claim, null, "failed read must release the unstarted producer claim");
    assert.deepEqual([...timers].map((timer) => timer.delay), [1_000]);
    writeFileSync(artifact, saved);
    await wake([reader], 1_000);
    assert.equal(produced(), 2);
    assert.deepEqual(reader.deliveries, [1, 2]);
    assert.deepEqual(reader.holds, ["disconnected"]);
    reader.handle.close();
    assert.equal(record().claim, null);
  });
}

function countPollReads(t, path) {
  const counts = { metadata: 0, payload: 0, bytes: 0 };
  const read = fs.readFileSync;
  const intercept = t.mock.method(fs, "readFileSync", (file, ...args) => {
    const data = read(file, ...args);
    if (file === path) counts.metadata += 1;
    if (String(file).startsWith(`${path}.snapshots/`)) {
      counts.payload += 1;
      counts.bytes += Buffer.byteLength(data);
    }
    return data;
  });
  syncBuiltinESMExports();
  t.after(() => {
    intercept.mock.restore();
    syncBuiltinESMExports();
  });
  return counts;
}

for (const [size, staggered] of [[1, false], [10, false], [10, true]]) {
  test(`unchanged timer polls read only metadata for ${size} readers, staggered=${staggered}`, async (t) => {
    const { subscribe, wake, timers, path, produced, checks } = collectorTimers(t);
    const reads = countPollReads(t, path);
    const readers = [];
    for (let i = 0; i < size; i += 1) {
      const before = reads.bytes;
      const reader = subscribe();
      readers.push(reader);
      await reader.handle.whenCurrentPollSettled();
      assert.deepEqual(reader.deliveries, [1]);
      if (i > 0) assert.ok(reads.bytes > before, "a late reader must validate the payload");
    }
    const initial = { ...reads, checks: checks() };
    for (let i = 0; i < 5; i += 1) {
      assert.deepEqual([...timers].map((timer) => timer.delay), Array(size).fill(5_000));
      await wake(readers, 5_000, staggered);
    }
    assert.equal(checks() - initial.checks, size * 5);
    assert.equal(reads.metadata - initial.metadata, size * 5);
    assert.equal(reads.payload - initial.payload, 0, "delivered snapshots should not be read again");
    assert.equal(reads.bytes, initial.bytes);
    assert.equal(produced(), 1);
    for (const reader of readers) {
      assert.deepEqual(reader.deliveries, [1]);
      assert.equal(reader.handle.inspect().lastSuccessAt, 1_800_000_000_000);
    }
    assert.deepEqual([...timers].map((timer) => timer.delay), Array(size).fill(5_000));
    await wake(readers, 5_000, staggered);
    await wake(readers, 5_000, staggered);
    assert.equal(produced(), 2);
    for (const reader of readers) {
      assert.deepEqual(reader.deliveries, [1, 2]);
      assert.equal(reader.handle.inspect().lastSuccessAt, 1_800_000_030_000);
    }
  });
}

test("page growth and demand transitions still read the delivered snapshot", async (t) => {
  const { subscribe, wake, timers, path, produced } = collectorTimers(t);
  const reader = subscribe();
  await reader.handle.whenCurrentPollSettled();
  const reads = countPollReads(t, path);
  reader.handle.updateDemand({ ...DEMAND, pages: 2 });
  await wake([reader]);
  assert.ok(reads.payload > 0);
  reader.handle.updateDemand({ ...DEMAND, active: false, background: false });
  assert.equal(timers.size, 0);
  const before = reads.payload;
  reader.handle.updateDemand(DEMAND);
  await reader.handle.whenCurrentPollSettled();
  assert.ok(reads.payload > before, "resuming demand must check the file");
  assert.deepEqual(reader.deliveries, [1]);
  assert.equal(produced(), 1);
});

test("a late reader validates a fresh generation before its first delivery", async (t) => {
  const { subscribe, wake, path, produced } = collectorTimers(t);
  const first = subscribe();
  await first.handle.whenCurrentPollSettled();
  first.handle.close();
  const record = Object.values(JSON.parse(readFileSync(path)).queries)[0];
  const artifact = join(`${path}.snapshots`, record.snapshot.artifact);
  const bytes = readFileSync(artifact);
  writeFileSync(artifact, Buffer.alloc(bytes.length));
  const late = subscribe();
  await late.handle.whenCurrentPollSettled();
  assert.deepEqual(late.deliveries, []);
  assert.deepEqual(late.holds, ["disconnected"]);
  assert.equal(produced(), 1);
  writeFileSync(artifact, bytes);
  await wake([late], 1_000);
  assert.deepEqual(late.deliveries, [1]);
  assert.equal(produced(), 1);
});
