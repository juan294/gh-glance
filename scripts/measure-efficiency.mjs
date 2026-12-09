import { createHash, createHmac, generateKeyPairSync } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer as createNetServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import {
  ACQUISITION_CLAIM_TTL_MS,
  fetchGraphqlPage,
  LIST_KEYS_MIN_PERIOD_MS,
  failProbeClaim,
  listKeysVerdict,
  listKeysServing,
  keyedListDueAt,
  readListKeys,
  refreshListKeys,
  runAdmittedOperation,
  operationCost,
  releaseLease,
  ISSUE_ROW,
  PR_ROW,
  acquisitionDiagnostics,
  acquisitionQueryForTab,
  acquisitionStorePath,
  admitGovernorOperation,
  claimProbe,
  createAcquisitionEngine,
  createCollectorAcquisitionRuntime,
  createCollectorService,
  createCollectorSourceAgeTracker,
  createGovernorScope,
  GOVERNOR_LEASE_TTL_MS,
  createIdentityCoordinator,
  createQuotaScope,
  createSshCollectorClient,
  createSshCollectorTransport,
  inspectGovernor,
  loadAcquisitionStore,
  maintainControlLease,
  normalizeCollectorConfig,
  publishProbe,
  registerIntent,
  registerLease,
  startReservation,
  projectCollectorSnapshot,
  webhookQueuePath,
} from "../index.mjs";
import {
  createOracleState,
  handleOracleRequest,
  identifyOracleRequest,
  oracleEntityKey,
} from "../test/fixtures/request-oracle.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = join(HERE, "..");
const DEFAULT_WORKLOAD = join(REPOSITORY_ROOT, "test/fixtures/workloads/multi-instance-v1.json");
const DEFAULT_BASELINE = join(REPOSITORY_ROOT,
  "docs/plans/2026-09-05-multi-instance-efficiency-phases/phase-1-baseline.json");
const CAPTURE_STARTUP = join(REPOSITORY_ROOT, "test/fixtures/capture-request-baseline.mjs");
const DASHBOARD = join(REPOSITORY_ROOT, "index.mjs");
const FIXTURE_SSH = join(REPOSITORY_ROOT, "test/fixtures/ssh");
const WEBHOOK_EVENTS = JSON.parse(readFileSync(join(REPOSITORY_ROOT,
  "test/fixtures/webhook-events.json"), "utf8"));
const execFileAsync = promisify(execFile);
const START_AT = 1_800_000_000_000;
const ACCESS_FULL = "a".repeat(64);
const ACCESS_RESTRICTED = "b".repeat(64);
const OBSERVER_GRAPHQL = [
  "api", "graphql", "-f",
  "query=query { rateLimit { cost used remaining resetAt } }",
];
const QUERY_OPERATIONS = {
  actions: ["actions.runs"],
  issues: ["issues.page"],
  prs: ["pulls.page"],
  security: ["security.dependabot", "security.code", "security.secret"],
};
let cachedFixturePrivateKeyPem = null;

function deterministicUuid(...parts) {
  const hash = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function deterministicIdFactory(namespace) {
  let sequence = 0;
  return (...parts) => deterministicUuid(namespace,
    ...(parts.length > 0 ? parts : ["sequence", sequence++]));
}

function percentile(values, fraction) {
  if (values.length === 0) return null;
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.min(ordered.length - 1, Math.floor(ordered.length * fraction))];
}

export function evaluateEligibleQueryGaps(queries, { endAt, floorMs = 5_000 } = {}) {
  if (!Number.isFinite(endAt) || !Number.isFinite(floorMs) || floorMs < 5_000) {
    throw new Error("invalid eligible-query measurement bounds");
  }
  const grace = (interval) => Math.max(2 * interval, 15_000);
  const measured = queries.map(({ repository, resource, eligibleAt, firstPolicyMs = floorMs,
    observations = [], holds = [], activations = [] }) => {
    const successes = [...observations].sort((a, b) => a.lastSuccessAt - b.lastSuccessAt);
    const exclusions = holds.filter(({ injected, reported, startAt, endAt: holdEnd }) =>
      injected === true && reported === true && Number.isFinite(startAt) &&
      Number.isFinite(holdEnd) && holdEnd > startAt)
      .sort((left, right) => left.startAt - right.startAt);
    const eligibleMs = (start, end) => {
      let excludedMs = 0;
      let coveredUntil = start;
      for (const hold of exclusions) {
        if (hold.startAt >= end) break;
        const from = Math.max(start, coveredUntil, hold.startAt);
        const until = Math.min(end, hold.endAt);
        if (until > from) excludedMs += until - from;
        coveredUntil = Math.max(coveredUntil, hold.endAt);
      }
      return Math.max(0, end - start - excludedMs);
    };
    let maximum = { maxOverdueMs: 0, allowedMs: grace(firstPolicyMs), generation: null,
      trace: [] };
    let largestBreachMs = Number.NEGATIVE_INFINITY;
    let maxOverdueMs = 0;
    const consider = (start, end, allowedMs, generation, label) => {
      const overdue = eligibleMs(start, end);
      maxOverdueMs = Math.max(maxOverdueMs, overdue);
      const breachMs = overdue - allowedMs;
      if (breachMs >= largestBreachMs) {
        largestBreachMs = breachMs;
        maximum = {
        maxOverdueMs: overdue, allowedMs, generation,
        trace: [`${repository}/${resource}`, `generation ${generation ?? "none"}`,
          `${label} ${start}..${end}`, `eligible overdue ${overdue}ms`,
          `allowed ${allowedMs}ms`],
        };
      }
    };
    if (successes.length === 0) {
      consider(eligibleAt, endAt, grace(firstPolicyMs), null, "no source success");
    } else {
      consider(eligibleAt, successes[0].lastSuccessAt, grace(firstPolicyMs),
        successes[0].generation, "first source success");
      for (let index = 0; index < successes.length; index += 1) {
        const current = successes[index];
        const nextAt = successes[index + 1]?.lastSuccessAt ?? endAt;
        const interval = Math.max(floorMs, current.nextDueAt - current.lastSuccessAt);
        consider(current.nextDueAt, nextAt, grace(interval), current.generation,
          successes[index + 1] ? "next source success" : "end of observation");
      }
    }
    for (const activatedAt of activations) {
      if (!Number.isFinite(activatedAt) || activatedAt < eligibleAt || activatedAt >= endAt) continue;
      const next = successes.find(({ lastSuccessAt }) => lastSuccessAt >= activatedAt);
      consider(activatedAt, next?.lastSuccessAt ?? endAt, grace(floorMs),
        next?.generation ?? null, "foreground activation");
    }
    return { repository, resource, successes: successes.length,
      firstSuccessDelayMs: successes.length > 0 ? successes[0].lastSuccessAt - eligibleAt : null,
      response200: successes.filter(({ status }) => status === 200).length,
      response304: successes.filter(({ status }) => status === 304).length,
      maximumSuccessGapMs: successes.length > 0
        ? Math.max(successes[0].lastSuccessAt - eligibleAt,
          ...successes.slice(1).map((value, index) =>
            value.lastSuccessAt - successes[index].lastSuccessAt),
          endAt - successes.at(-1).lastSuccessAt) : endAt - eligibleAt,
      ...maximum, maxOverdueMs,
      passed: successes.length > 0 && largestBreachMs <= 0,
      largestBreachMs,
      excludedHolds: exclusions.length };
  });
  const worst = measured.reduce((current, candidate) =>
    current === null || candidate.largestBreachMs > current.largestBreachMs
      ? candidate : current, null);
  return { passed: measured.length > 0 && measured.every(({ passed }) => passed),
    queries: measured, worst };
}

async function within(promise, timeoutMs, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(
          typeof message === "function" ? message() : message,
        )), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function fixturePrivateKeyPem() {
  if (cachedFixturePrivateKeyPem === null) {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    cachedFixturePrivateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });
  }
  return cachedFixturePrivateKeyPem;
}

async function freeLoopbackPort() {
  const server = createNetServer();
  await new Promise((resolvePort, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolvePort);
  });
  const port = server.address().port;
  await new Promise((resolveClose) => server.close(resolveClose));
  return port;
}

function postLoopback(port, body, headers) {
  return new Promise((resolvePost, reject) => {
    const request = httpRequest({ hostname: "127.0.0.1", port,
      path: "/webhooks/github", method: "POST", headers }, (response) => {
      response.resume();
      response.once("end", () => resolvePost(response.statusCode));
    });
    request.once("error", reject);
    request.end(body);
  });
}

function actionArgs(repository, etag = null) {
  const args = ["api", "-i", `repos/${repository}/actions/runs?per_page=60&page=1`];
  if (etag) args.push("-H", `If-None-Match: ${etag}`);
  return args;
}

function actionPayload(repository, version = 1, state = "quiet") {
  return {
    workflow_runs: [{
      id: version,
      name: `${repository} CI v${version}`,
      display_title: `${repository} CI v${version}`,
      run_number: version,
      head_branch: "develop",
      status: state === "running" ? "in_progress" : "completed",
      conclusion: state === "running" ? null : "success",
      created_at: "2026-09-05T00:00:00Z",
      updated_at: "2026-09-05T00:01:00Z",
      html_url: `https://github.com/${repository}/actions/runs/${version}`,
    }],
  };
}

function actionRow(repository, payload) {
  const run = payload.workflow_runs[0];
  return {
    databaseId: run.id,
    displayTitle: run.display_title,
    workflowName: run.name,
    number: run.run_number,
    headBranch: run.head_branch,
    status: run.status,
    conclusion: run.conclusion,
    startedAt: run.created_at,
    updatedAt: run.updated_at,
    url: run.html_url ?? `https://github.com/${repository}/actions/runs/${run.id}`,
  };
}

function publication(repository, response, previous, completedAt, floorMs) {
  const changed = response.status === 200;
  const entityBody = changed ? response.body.trim() : previous.entities[0].body;
  const payload = JSON.parse(entityBody);
  const rows = changed ? [actionRow(repository, payload)] : previous.rows;
  return {
    rows,
    pageInfo: { loadedPages: 1, hasNextPage: false },
    raw: JSON.stringify(rows),
    entities: [{ key: "actions\0runs", etag: response.headers.etag, body: entityBody }],
    lastSuccessAt: completedAt,
    lastChangedAt: changed ? completedAt : previous.lastChangedAt,
    nextDueAt: completedAt + floorMs,
    hold: null,
    capabilities: {},
    meta: { at: completedAt, truncated: false },
    securityNotes: [],
    securityBlind: false,
    requestMetrics: {
      httpRequests: 1,
      rest200: changed ? 1 : 0,
      rest304: response.status === 304 ? 1 : 0,
      coreUnits: response.event.cost.core,
      graphqlUnits: response.event.cost.graphql,
      failedRequests: 0,
    },
  };
}

function observerBudget(response, resource) {
  if (resource === "core") {
    return {
      limit: Number(response.headers["x-ratelimit-limit"]),
      used: Number(response.headers["x-ratelimit-used"]),
      remaining: Number(response.headers["x-ratelimit-remaining"]),
      resetMs: Number(response.headers["x-ratelimit-reset"]) * 1000,
      source: "core-observer",
      receivedAt: response.event.at,
      cost: response.event.cost.core,
    };
  }
  const rate = JSON.parse(response.body).data.rateLimit;
  return {
    limit: rate.limit,
    used: rate.used,
    remaining: rate.remaining,
    resetMs: Date.parse(rate.resetAt),
    source: "graphql-observer",
    receivedAt: response.event.at,
    cost: response.event.cost.graphql,
  };
}

function queryFor(repository, accessKey = ACCESS_FULL) {
  return acquisitionQueryForTab("actions", { host: "github.com", accessKey }, repository, 1);
}

function expandRepositories(topology) {
  if (Array.isArray(topology.subscribers)) return topology.subscribers.map(({ repository }) => repository);
  if (topology.repositoryPattern) {
    return Array.from({ length: topology.panes }, (_, pane) =>
      topology.repositoryPattern.replace("{pane}", String(pane)));
  }
  return Array.from({ length: topology.panes }, (_, pane) =>
    topology.repositories[pane % topology.repositories.length]);
}

function readScenario(path) {
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  const scenario = manifest.scenarios?.find(({ id }) => id === "sustained-hour");
  if (!scenario || scenario.clock !== "injected" || !Array.isArray(scenario.topologies) ||
      !Array.isArray(scenario.timeline)) throw new Error("invalid sustained efficiency workload");
  const responseLatencyMs = manifest.defaults?.responseLatencyMs;
  if (!Number.isSafeInteger(responseLatencyMs) || responseLatencyMs < 0) {
    throw new Error("invalid sustained response latency");
  }
  return { manifest, scenario: { ...scenario, responseLatencyMs } };
}

function fixtureEvent(state, event, now) {
  if (event.type === "externalSpend") {
    state.scriptedEvents.push({ type: "externalSpend", at: now,
      resource: event.resource, amount: event.amount });
  } else if (event.type === "primaryReset") {
    state.scriptedEvents.push({ type: "reset", at: now, resetMs: now + 3_600_000 });
  } else if (event.type === "secondaryHold") {
    state.scriptedEvents.push({ type: "throttle", at: now,
      durationMs: event.durationMs, format: "seconds" });
  } else if (event.type === "observerFailure") {
    state.scriptedEvents.push({ type: "response", at: now,
      operation: `${event.resource}.observer`, response: { status: 503 } });
  }
}

function createVirtualScheduler(startAt, intervalFloorMs = 40_000) {
  let current = startAt;
  let sequence = 0;
  const timers = new Map();
  const pending = new Set();
  const schedule = (callback, delay, interval = null) => {
    const id = ++sequence;
    timers.set(id, { id, callback, at: current + Math.max(0, Number(delay) || 0), interval });
    return { id, unref() {} };
  };
  const clear = (handle) => timers.delete(handle?.id ?? handle);
  const flush = () => new Promise((resolveFlush) => setImmediate(resolveFlush));
  const nextTimer = (target) => {
    let selected = null;
    for (const candidate of timers.values()) {
      if (candidate.at > target) continue;
      if (selected === null || candidate.at < selected.at ||
          (candidate.at === selected.at && candidate.id < selected.id)) selected = candidate;
    }
    return selected;
  };
  return {
    now: () => current,
    set(value) { current = value; },
    elapse(duration) { current += Math.max(0, Number(duration) || 0); },
    setTimeout: (callback, delay) => schedule(callback, delay),
    clearTimeout: clear,
    setInterval: (callback, delay) => {
      const interval = Math.max(intervalFloorMs, Number(delay) || 1);
      return schedule(callback, interval, interval);
    },
    clearInterval: clear,
    async flush() { await flush(); },
    async advanceTo(target) {
      let steps = 0;
      let pendingError = null;
      const runTimer = async (next) => {
        if (++steps > 1_000) throw new Error(
          `virtual timer runaway at ${current - startAt}ms (${timers.size} timers, ${pending.size} polls)`,
        );
        current = Math.max(current, next.at);
        if (next.interval === null) timers.delete(next.id);
        else next.at += next.interval;
        const result = next.callback();
        if (!result || typeof result.then !== "function") return;
        const record = { settled: false };
        pending.add(record);
        result.then(() => { record.settled = true; }, (error) => {
          record.settled = true;
          pendingError ??= error;
        }).finally(() => pending.delete(record));
        while (!record.settled) {
          await flush();
          if (pendingError) throw pendingError;
          const nested = nextTimer(target);
          if (!nested) break;
          await runTimer(nested);
        }
      };
      for (;;) {
        await flush();
        if (pendingError) throw pendingError;
        const next = nextTimer(target);
        if (!next) break;
        await runTimer(next);
      }
      current = Math.max(current, target);
      await flush();
      if (pendingError) throw pendingError;
    },
  };
}

function includedResponse(response) {
  if (!response.include) return response.body;
  const phrase = response.status === 200 ? "OK" : response.status === 304
    ? "Not Modified" : response.status === 429 ? "Too Many Requests" : "Forbidden";
  return `HTTP/2 ${response.status} ${phrase}\r\n${Object.entries(response.headers)
    .map(([name, value]) => `${name}: ${value}`).join("\r\n")}\r\n\r\n${response.body}`;
}

function createOracleTransport(oracle, clock, credential, observations, responseLatencyMs = 0) {
  let active = 0;
  let maximumConcurrent = 0;
  const executeGh = (_command, argv) => {
    let input = null;
    let run;
    const child = new EventEmitter();
    child.pid = process.pid;
    const pending = new Promise((resolve, reject) => {
      run = () => {
        active += 1;
        maximumConcurrent = Math.max(maximumConcurrent, active);
        let finishObservation = null;
        try {
          const response = handleOracleRequest(oracle, {
            argv, input, credential: credential(), now: clock.now(),
          });
          // The oracle's connection projection omits the repository name,
          // while the collector requires that identity to prove canonical
          // target ownership before publishing a GraphQL snapshot.
          if (["issues.page", "pulls.page"].includes(response.event.operation) &&
              response.status === 200) {
            const envelope = JSON.parse(response.body);
            envelope.data.repository.nameWithOwner = response.event.repository;
            response.body = `${JSON.stringify(envelope)}\n`;
          }
          finishObservation = observations?.(response) ?? null;
          const latencyMs = Math.max(response.delayMs ?? 0, responseLatencyMs);
          clock.elapse(latencyMs);
          response.event.simulatedCompletedAt = clock.now();
          const complete = () => {
            try {
              const stdout = includedResponse(response);
              if (response.disconnect || response.partialKeys || response.status !== 200) {
                const error = new Error(response.disconnect ? "fixture transport disconnected" :
                  `fixture HTTP ${response.status}`);
                error.stdout = stdout;
                error.httpStarted = true;
                reject(error);
              } else resolve({ stdout, stderr: "" });
            } finally {
              finishObservation?.();
              active -= 1;
              child.emit("close", 0);
            }
          };
          complete();
        } catch (error) {
          active -= 1;
          reject(error);
          child.emit("close", 1);
        }
      };
    });
    child.stdin = {
      on() {},
      end(value = "") { input = String(value); queueMicrotask(run); },
    };
    pending.child = child;
    if (!argv.includes("--input")) queueMicrotask(run);
    return pending;
  };
  return { executeGh, maximumConcurrent: () => maximumConcurrent };
}

function createOracleBudgetReader(oracle, clock, credential) {
  return async (_signal, _host, { resources = ["core", "graphql"] } = {}) => {
    const budgets = {};
    for (const resource of resources) {
      const response = handleOracleRequest(oracle, {
        argv: resource === "core" ? ["api", "-i", "user"] : OBSERVER_GRAPHQL,
        credential: credential(), now: clock.now(),
      });
      if (response.status !== 200) return null;
      const observed = observerBudget(response, resource);
      budgets[resource] = {
        budget: { resource, limit: observed.limit, used: observed.used,
          remaining: observed.remaining, resetMs: observed.resetMs },
        receivedAt: observed.receivedAt,
        cost: observed.cost,
        ...(resource === "core" ? { etag: response.headers.etag } : {}),
      };
    }
    return budgets;
  };
}

function acquisitionEvidence(root, now) {
  const loaded = loadAcquisitionStore(acquisitionStorePath({ env: { XDG_CONFIG_HOME: root } }));
  if (!loaded.ok) throw new Error(`acquisition evidence unavailable: ${loaded.reason}`);
  return { state: loaded.value, diagnostics: acquisitionDiagnostics(loaded.value, { nowMs: now }) };
}

async function runCollectorCohort(now) {
  const root = mkdtempSync("/tmp/gge-remote-");
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  symlinkSync(DASHBOARD, join(bin, "gh-glance"));
  chmodSync(FIXTURE_SSH, 0o755);
  const config = normalizeCollectorConfig({
    version: 1,
    providers: { fixture: { type: "gh", host: "github.com" } },
    targets: [{ host: "github.com", repo: "acme/widget", provider: "fixture" }],
  });
  const target = config.targets[0];
  let releaseProvider;
  const providerGate = new Promise((resolveGate) => { releaseProvider = resolveGate; });
  let starts = 0;
  const serverOracle = createOracleState({ now });
  serverOracle.entities[oracleEntityKey(identifyOracleRequest(actionArgs("acme/widget")))] = {
    version: 1, payload: actionPayload("acme/widget"),
  };
  const diagnostics = [];
  const acquisitionRuntime = createCollectorAcquisitionRuntime({
    config,
    pathOptions: { env: { XDG_CONFIG_HOME: root }, platform: "linux" },
    now: () => now,
    setTimeout: () => ({ unref() {} }),
    clearTimeout: () => {},
    onDiagnostic: (event) => diagnostics.push(event),
    async resolveProvider() {
      await providerGate;
      return { host: "github.com", accessKey: ACCESS_FULL, generation: 1 };
    },
    async resolveTargetIdentity() {
      return { id: "R_efficiency", nameWithOwner: "acme/widget" };
    },
    async produce({ markStarted }) {
      const started = await markStarted();
      if (!started.ok) throw new Error(`collector start failed: ${started.reason}`);
      const response = handleOracleRequest(serverOracle, { argv: actionArgs("acme/widget"), now });
      starts = serverOracle.events.filter(({ operation }) => operation === "actions.runs").length;
      return publication("acme/widget", response, null, now, 60_000);
    },
  });
  let subscribed = 0;
  let releaseSubscribed;
  const allSubscribed = new Promise((resolveSubscribed) => { releaseSubscribed = resolveSubscribed; });
  const runtime = {
    ...acquisitionRuntime,
    subscribe(options) {
      const handle = acquisitionRuntime.subscribe(options);
      subscribed += 1;
      if (subscribed === 7) releaseSubscribed();
      return handle;
    },
  };
  const pathOptions = { env: { XDG_CONFIG_HOME: root }, platform: process.platform, home: root };
  const service = await createCollectorService({ config, runtime, pathOptions });
  const clientProcessStarts = [];
  const clients = Array.from({ length: 7 }, (_, index) => {
    const clientRoot = index < 3 ? "client-a" : "client-b";
    return createSshCollectorClient({
      alias: `fixture-${index}`,
      random: () => 0,
      createTransport: () => createSshCollectorTransport({
        alias: `fixture-${index}`,
        env: { PATH: `${bin}:${process.env.PATH}`, HOME: root },
        spawn_(command, args, options) {
          clientProcessStarts.push({ command, args: [...args], clientRoot });
          return spawn(FIXTURE_SSH, args, {
            ...options,
            env: { ...options.env, PATH: `${bin}:${process.env.PATH}`, HOME: root,
              GH_GLANCE_CLIENT_ROOT: clientRoot },
          });
        },
      }),
    });
  });
  try {
    const deliveries = clients.map((client, index) => new Promise((resolveDelivery) => {
      client.subscribe({
        id: `remote-${index}`,
        host: target.host,
        repo: target.repo,
        resource: "actions",
        demand: { active: true, background: true, floorMs: 5_000, pages: 1 },
        onSnapshot: resolveDelivery,
        onHold() {},
      });
    }));
    await within(allSubscribed, 5_000, "remote subscriptions timed out");
    releaseProvider();
    const snapshots = await within(Promise.all(deliveries), 5_000, () =>
      `collector cohort timed out (${subscribed} subscribed, ${starts} starts, ${JSON.stringify(diagnostics.slice(-3))})`);
    return {
      starts,
      deliveries: snapshots.length,
      generations: new Set(snapshots.map(({ generation }) => generation)).size,
      clientGithubRequests: clientProcessStarts.filter(({ command }) => command === "gh").length,
      clientRoots: new Set(clientProcessStarts.map(({ clientRoot }) => clientRoot)).size,
      clientProcessStarts: clientProcessStarts.length,
      sshOnly: clientProcessStarts.every(({ command, args }) => command === "ssh" &&
        args.at(-1) === "gh-glance --collector-stdio"),
      transport: "service+stdio+fake-ssh",
    };
  } finally {
    try {
      for (const client of clients) client.close();
    } finally {
      try {
        await service.close();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
}

async function runTopology(scenario, topology, root) {
  mkdirSync(root, { recursive: true });
  const clock = createVirtualScheduler(START_AT, topology.subscribers ? 5_000 : 40_000);
  const createId = deterministicIdFactory(topology.id);
  const oracle = createOracleState({ now: START_AT, limit: 5_000,
    publishedProbes: topology.subscribers
      ? { ...scenario.publishedProbes, graphql: { mode: "accurate" } }
      : scenario.publishedProbes });
  oracle.scriptedEvents.push({ type: "reset", at: START_AT + 1,
    resetMs: START_AT + 3_601_000 });
  oracle.credentials["fixture-restricted"] = {
    principal: "octocat",
    repositories: ["*"],
    permissions: ["actions.runs", "actions.workflows"],
  };
  const repositories = expandRepositories(topology);
  const subscriptions = topology.subscribers ?? repositories.map((repository) => ({
    repository, resource: "actions", active: true,
  }));
  for (const repository of new Set(repositories)) {
    const request = identifyOracleRequest(actionArgs(repository));
    oracle.entities[oracleEntityKey(request)] = { version: 1, payload: actionPayload(repository) };
  }
  const pinnedBefore = JSON.parse(handleOracleRequest(oracle,
    { argv: ["api", "rate_limit"], now: clock.now() }).body).resources.graphql.used;
  let credentialName = "fixture-full";
  let accessGeneration = 1;
  const latestTransportStart = new Map();
  const activeProducerStarts = new Map();
  const maximumProducerStarts = new Map();
  const transport = createOracleTransport(oracle, clock, () => credentialName, (response) => {
    const resource = Object.entries(QUERY_OPERATIONS)
      .find(([, operations]) => operations.includes(response.event.operation))?.[0];
    if (resource) {
      latestTransportStart.set(`${response.event.repository}:${resource}`, response.event.at);
      const loaded = loadAcquisitionStore(acquisitionStorePath({ env: { XDG_CONFIG_HOME: root } }));
      const active = loaded.ok ? Object.values(loaded.value.queries).filter(({ query, claim }) =>
        query.resource === resource && claim?.started) : [];
      const record = active.find(({ query }) => query.repository?.toLowerCase() ===
        response.event.repository.toLowerCase()) ?? (active.length === 1 ? active[0] : null);
      if (record) {
        const key = `${record.query.queryKey}:${record.claim.generation}`;
        const active = (activeProducerStarts.get(key) ?? 0) + 1;
        activeProducerStarts.set(key, active);
        maximumProducerStarts.set(key, Math.max(maximumProducerStarts.get(key) ?? 0, active));
        return () => activeProducerStarts.set(key, active - 1);
      }
    }
  }, scenario.responseLatencyMs);
  const config = normalizeCollectorConfig({ version: 1,
    providers: { fixture: { type: "gh", host: "github.com" } },
    targets: [...new Set(repositories)].map((repo) => ({ host: "github.com", repo, provider: "fixture" })),
  });
  let providerContext;
  const runtimeDiagnostics = [];
  const makeProvider = async () => {
    providerContext?.coordinator?.close();
    const coordinator = createIdentityCoordinator({
      host: "github.com",
      pathOptions: { env: { XDG_CONFIG_HOME: root } },
      env: { GH_TOKEN: `efficiency-${credentialName}` },
      now: clock.now,
      requestIdentity: async () => {
        const response = handleOracleRequest(oracle, {
          argv: ["api", "-i", "user"], credential: credentialName, now: clock.now(),
        });
        const budget = observerBudget(response, "core");
        return { status: response.status, body: JSON.parse(response.body),
          rateLimit: { resource: "core", limit: budget.limit, used: budget.used,
            remaining: budget.remaining, resetMs: budget.resetMs },
          etag: response.headers.etag };
      },
    });
    const resolved = await coordinator.refresh();
    if (!resolved.ok) throw new Error(`efficiency identity unavailable: ${resolved.reason}`);
    const identity = resolved.value;
    const scope = { ...createQuotaScope(identity, { root: coordinator.root, now: clock.now,
      identityProvider: coordinator.current }), identityCoordinator: coordinator,
    executeGh: transport.executeGh, providerType: "gh",
    httpWait: async (delay) => clock.elapse(delay) };
    providerContext = { coordinator, identity, scope, definition: { type: "gh", host: "github.com" },
      leaseId: deterministicUuid(topology.id, "provider", accessGeneration),
      credentialEnvironment: null, capabilities: null, readBudgets: null };
    return providerContext;
  };
  await makeProvider();
  clock.elapse(2);
  const providerForTarget = (target) => ({ ...providerContext,
    scope: { ...providerContext.scope, repository: target.repo } });
  const runtime = createCollectorAcquisitionRuntime({
    config,
    pathOptions: { env: { XDG_CONFIG_HOME: root }, platform: "linux", home: root },
    now: clock.now,
    createId,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    resolveProvider: async (_name, target) => providerForTarget(target),
    refreshProvider: async (_name, target) => providerForTarget(target),
    resolveTargetIdentity: async ({ target }) => ({ id: `R_${target.repo.replace(/[^A-Za-z0-9]/g, "_")}`,
      nameWithOwner: target.repo }),
    readBudgets: createOracleBudgetReader(oracle, clock, () => credentialName),
    onDiagnostic: (event) => runtimeDiagnostics.push({ ...event, at: clock.now() }),
  });
  const driveHandle = async (handle, repository) => {
    let settled = false;
    let failure = null;
    const operation = handle.whenCurrentPollSettled().then(
      () => { settled = true; },
      (error) => { settled = true; failure = error; },
    );
    for (let step = 0; !settled && step < 200; step += 1) {
      await clock.advanceTo(clock.now() + 1_000);
    }
    if (!settled) throw new Error(`efficiency ${repository} poll did not settle`);
    await operation;
    if (failure) throw failure;
  };
  const acknowledgments = [];
  const queueDelays = [];
  const latestChangeAt = new Map();
  const firstDeliveries = new Set();
  const sourceObservations = new Map();
  const dueGenerations = new Map([...new Set(repositories)].map((repository) =>
    [repository.toLowerCase(), new Set()]));
  const handles = [];
  const activeDemand = subscriptions.map(({ active }) => active !== false);
  const observerFailureEvents = (topology.events ?? [])
    .filter(({ type }) => type === "observerFailure");
  const observerTransitions = new Map();
  const sampleObserverTransitions = () => {
    if (observerFailureEvents.length === 0 ||
        !observerFailureEvents.some(({ atMs }) =>
          clock.now() >= START_AT + atMs && clock.now() <= START_AT + atMs + 180_000)) return;
    const state = inspectGovernor(providerContext.scope, clock.now());
    if (!state.ok) return;
    for (const { resource } of observerFailureEvents) {
      const observer = state.value.observers[resource];
      const transition = observerTransitions.get(resource) ?? {};
      if (!transition.failed && observer?.outcome === "failed") {
        transition.failed = { at: observer.at, sampledAt: clock.now() };
      } else if (transition.failed && !transition.recovered &&
          observer?.outcome === "healthy" && observer.at > transition.failed.at) {
        transition.recovered = { at: observer.at, sampledAt: clock.now() };
      }
      observerTransitions.set(resource, transition);
    }
  };
  for (const [subscriberIndex, subscriber] of subscriptions.entries()) {
    const { repository, resource } = subscriber;
    const queryLabel = `${repository.toLowerCase()}:${resource}`;
    let firstDelivery = false;
    const handle = runtime.subscribe({
      target: config.targets.find((target) => target.repo === repository),
      resource,
      demand: { active: subscriber.active !== false, background: true,
        floorMs: topology.subscribers ? 5_000 : scenario.tickMs, pages: 1 },
      onSnapshot(snapshot) {
        firstDelivery = true;
        const observations = sourceObservations.get(queryLabel) ?? new Map();
        if (Number.isFinite(snapshot.lastSuccessAt) && !observations.has(snapshot.lastSuccessAt)) {
          observations.set(snapshot.lastSuccessAt, {
            lastSuccessAt: snapshot.lastSuccessAt, nextDueAt: snapshot.nextDueAt,
            generation: snapshot.generation,
          });
          sourceObservations.set(queryLabel, observations);
        }
        if (Number.isSafeInteger(snapshot.generation)) {
          dueGenerations.get(repository.toLowerCase())?.add(snapshot.generation);
        }
        const deliveryKey = `${subscriberIndex}:${repository}:${resource}:${snapshot.generation}`;
        const firstForSubscriber = !firstDeliveries.has(deliveryKey);
        firstDeliveries.add(deliveryKey);
        const firstForQuery = subscriptions.findIndex((candidate) =>
          candidate.repository.toLowerCase() === repository.toLowerCase() &&
          candidate.resource === resource) === subscriberIndex;
        if (firstForSubscriber && !firstForQuery && latestTransportStart.has(queryLabel)) {
          queueDelays.push(Math.max(0, clock.now() - latestTransportStart.get(queryLabel)));
        }
        const changedAt = latestChangeAt.get(repository);
        if (resource === "actions" && changedAt !== undefined &&
            snapshot.rows.some(({ databaseId }) => Number(databaseId) > 1)) {
          acknowledgments.push(Math.max(0, clock.now() - changedAt));
          latestChangeAt.delete(repository);
        }
      },
      onHold(hold) {
        if (topology.subscribers) runtimeDiagnostics.push({
          stage: "subscription-hold", repository, resource, hold, at: clock.now(),
        });
      },
    });
    handles.push(handle);
    if (!topology.subscribers) {
      for (let turn = 0; !firstDelivery; turn += 1) {
        if (turn >= 200) throw new Error(`efficiency ${repository} initialization timed out: ${JSON.stringify({
          handle: handle.inspect(), diagnostics: runtimeDiagnostics.slice(-5),
          oracle: oracle.events.slice(-5).map(({ at, operation, status }) => ({ at, operation, status })),
          acquisition: acquisitionEvidence(root, clock.now()).diagnostics,
        })}`);
        await driveHandle(handle, repository);
      }
    }
  }
  if (topology.subscribers) await clock.advanceTo(START_AT + 15_000);
  const advance = async (at) => {
    try {
      while (clock.now() < at) {
        await clock.advanceTo(Math.min(at,
          clock.now() + (topology.subscribers ? 5_000 : scenario.tickMs)));
        sampleObserverTransitions();
      }
    } catch (error) {
      error.message += `; diagnostics=${JSON.stringify(runtimeDiagnostics.slice(-5))}`;
      error.message += `; oracle=${JSON.stringify(oracle.events.slice(-5).map(({ at, operation, status }) => ({ at, operation, status })))}`;
      throw error;
    }
  };
  try {
    await clock.flush();
    const timeline = [...scenario.timeline, ...(topology.events ?? []),
      ...(topology.demandChanges ?? []).map((change) => ({ ...change, type: "demandChange" }))]
      .sort((left, right) => left.atMs - right.atMs);
    for (const event of timeline) {
      if (event.atMs >= scenario.durationMs) continue;
      if (topology.disabledEvents?.includes(event.type)) continue;
      await advance(START_AT + event.atMs - 1);
      clock.set(START_AT + event.atMs);
      if (event.type === "change") {
          const repository = repositories.includes(event.repository) ? event.repository : repositories[0];
          const key = oracleEntityKey(identifyOracleRequest(actionArgs(repository)));
          oracle.entities[key] = { version: event.version,
            payload: actionPayload(repository, event.version, event.state) };
          latestChangeAt.set(repository, clock.now());
      } else if (["externalSpend", "primaryReset", "secondaryHold", "observerFailure"].includes(event.type)) {
        fixtureEvent(oracle, event, clock.now());
        if (event.type === "secondaryHold") {
          for (const handle of handles.slice(1)) {
            handle.updateDemand({ active: false, background: false,
              floorMs: topology.subscribers ? 5_000 : scenario.tickMs, pages: 1 });
          }
        }
      } else if (event.type === "producerLoss") {
        // The durable owner-death injection is exercised once by
        // runCombinedSafetyEvidence; ordinary cadence remains production-owned here.
      } else if (event.type === "accountSwitch") {
        credentialName = event.credential;
        accessGeneration += 1;
        await makeProvider();
        oracle.scriptedEvents.push({ type: "reset", at: clock.now() + 1,
          resetMs: clock.now() + 3_601_000 });
        clock.elapse(2);
      } else if (event.type === "forceRefresh") {
        const refresh = handles[0].refresh(true);
        await advance(clock.now() + scenario.tickMs);
        await refresh;
      } else if (event.type === "recovery" && event.from === "secondaryHold") {
        for (const [index, handle] of handles.entries()) {
          handle.updateDemand({ active: activeDemand[index], background: true,
            floorMs: topology.subscribers ? 5_000 : scenario.tickMs, pages: 1 });
        }
      } else if (event.type === "demandChange") {
        for (const [index, handle] of handles.entries()) {
          activeDemand[index] = event.activeIndices.includes(index);
          handle.updateDemand({ active: activeDemand[index], background: true,
            floorMs: topology.subscribers ? 5_000 : scenario.tickMs, pages: 1 });
        }
      }
      await advance(clock.now());
    }
    await advance(START_AT + scenario.durationMs - 1);
    const { diagnostics: diagnostic, state: acquisitionState } = acquisitionEvidence(root, clock.now());
    const queryState = Object.values(acquisitionState.queries).map((record) => ({
      repository: record.query.repository,
      resource: record.query.resource,
      generation: record.generation,
      claim: record.claim ? {
        started: record.claim.started, generation: record.claim.generation,
        claimedAt: record.claim.claimedAt, leaseUntil: record.claim.leaseUntil,
      } : null,
      hold: record.hold,
      lastSuccessAt: record.snapshot?.lastSuccessAt ?? null,
      nextDueAt: record.snapshot?.nextDueAt ?? null,
    }));
    const governor = inspectGovernor(providerContext.scope, clock.now());
    const governorState = governor.ok ? {
      budgets: Object.fromEntries(["core", "graphql"].map((resource) => [resource, {
        remaining: governor.value.budgets[resource]?.remaining,
        observedAt: governor.value.budgets[resource]?.observedAt,
        resetMs: governor.value.budgets[resource]?.resetMs,
        laneNextAt: governor.value.budgets[resource]?.laneNextAt,
      }])),
      observers: Object.fromEntries(["core", "graphql"].map((resource) => [resource, {
        outcome: governor.value.observers[resource]?.outcome,
        at: governor.value.observers[resource]?.at,
        nextAt: governor.value.observers[resource]?.nextAt,
      }])),
      intents: Object.values(governor.value.intents ?? {}).map(({ tab, priority, requestedAt, expiresAt }) =>
        ({ tab, priority, requestedAt, expiresAt })),
      scheduled: Object.values(governor.value.reservations ?? {})
        .filter(({ status }) => status === "scheduled")
        .map(({ operation, priority, notBefore }) => ({ operation, priority, notBefore })),
    } : { status: governor.reason };
    const pinnedAfter = JSON.parse(handleOracleRequest(oracle,
      { argv: ["api", "rate_limit"], now: clock.now() }).body).resources.graphql.used;
    const account = oracle.accounts.octocat;
    const graphqlResetIndex = oracle.events.findLastIndex(({ before, after }) =>
      after.graphql.used < before.graphql.used);
    const witnessedGraphqlCost = oracle.events.slice(Math.max(0, graphqlResetIndex))
      .reduce((total, { cost }) => total + cost.graphql, 0);
    const graphqlObserverCalls = oracle.events.filter(({ operation }) =>
      operation === "graphql.observer").length;
    const maximumProducersPerGeneration = Math.max(0, ...maximumProducerStarts.values());
    const duplicateProducerPerGeneration = [...maximumProducerStarts.values()].filter((starts) => starts > 1).length;
    const switchAt = START_AT + (scenario.timeline.find(({ type }) => type === "accountSwitch")?.atMs ?? Infinity);
    const afterSwitch = oracle.events.filter(({ at, observer }) => at > switchAt && !observer);
    const holdRecoveryAt = START_AT + (scenario.timeline.find(({ type, from }) =>
      type === "recovery" && from === "secondaryHold")?.atMs ?? Infinity);
    const resetAt = START_AT + (scenario.timeline.find(({ type }) => type === "primaryReset")?.atMs ?? Infinity);
    const minimumCoreRemaining = Math.min(...oracle.events.map(({ after }) => after.core.remaining));
    const repositoryProgress = Object.fromEntries([...new Set(repositories)].sort().map((repository) => {
      const requests = oracle.events.filter(({ operation, repository: eventRepository }) =>
        operation === "actions.runs" && eventRepository?.toLowerCase() === repository.toLowerCase());
      const successes = requests.filter(({ status }) => status < 400);
      return [repository.toLowerCase(), {
        dueGenerations: dueGenerations.get(repository.toLowerCase())?.size ?? 0,
        requests: requests.length,
        successes: successes.length,
        postHoldSuccesses: successes.filter(({ at }) => at >= holdRecoveryAt).length,
        postResetSuccesses: successes.filter(({ at }) => at >= resetAt).length,
      }];
    }));
    const observerWindows = Object.fromEntries(["core", "graphql"].map((resource) => {
      const injection = observerFailureEvents.find((event) => event.resource === resource);
      const failure = oracle.events.find(({ operation, status, at }) =>
        operation === `${resource}.observer` && status === 503 &&
        at >= START_AT + (injection?.atMs ?? Infinity));
      const recovery = failure && oracle.events.find(({ operation, status, at }) =>
        operation === `${resource}.observer` && status === 200 && at > failure.at);
      const transition = observerTransitions.get(resource);
      const reported = transition?.failed?.at >= failure?.at &&
        transition?.recovered?.at >= recovery?.at &&
        transition.recovered.at <= recovery.at + 5_000;
      return [resource, { injected: Boolean(injection && failure), reported: reported === true,
        startAt: transition?.failed?.at ?? failure?.at ?? null,
        endAt: transition?.recovered?.at ?? recovery?.at ?? null,
        observedFailed: transition?.failed ?? null, observedRecovered: transition?.recovered ?? null }];
    }));
    const validatedSourceSuccesses = [];
    const queryFreshness = evaluateEligibleQueryGaps(
      [...new Map(subscriptions.map(({ repository, resource }) =>
        [`${repository.toLowerCase()}:${resource}`, { repository: repository.toLowerCase(), resource }])).values()]
        .map(({ repository, resource }) => {
          const observed = [...(sourceObservations.get(`${repository}:${resource}`)?.values() ?? [])];
          let previousSuccessAt = START_AT;
          const validated = observed.sort((left, right) => left.lastSuccessAt - right.lastSuccessAt)
            .map((snapshot) => {
            // A transport can complete before the collector publishes its
            // snapshot, especially when other queries advance the virtual
            // clock concurrently. Tie each publication to new source evidence
            // in its own query since the previous publication.
            const event = oracle.events.filter((candidate) =>
              candidate.repository?.toLowerCase() === repository &&
              QUERY_OPERATIONS[resource].includes(candidate.operation) &&
              [200, 304].includes(candidate.status) &&
              candidate.simulatedCompletedAt > previousSuccessAt &&
              candidate.simulatedCompletedAt <= snapshot.lastSuccessAt)
              .sort((left, right) => right.simulatedCompletedAt - left.simulatedCompletedAt)[0];
            previousSuccessAt = snapshot.lastSuccessAt;
            return event ? { ...snapshot, status: event.status } : null;
          }).filter(Boolean);
          validatedSourceSuccesses.push(...validated.map(({ lastSuccessAt }) =>
            ({ resource, at: lastSuccessAt })));
          const subscriber = subscriptions.find((item) =>
            item.repository.toLowerCase() === repository && item.resource === resource);
          const matchingIndices = subscriptions.flatMap((item, index) =>
            item.repository.toLowerCase() === repository && item.resource === resource ? [index] : []);
          let wasActive = matchingIndices.some((index) => subscriptions[index].active !== false);
          const activations = [];
          for (const change of [...(topology.demandChanges ?? [])]
            .sort((left, right) => left.atMs - right.atMs)) {
            const active = matchingIndices.some((index) => change.activeIndices.includes(index));
            if (active && !wasActive) activations.push(START_AT + change.atMs);
            wasActive = active;
          }
          return { repository, resource, eligibleAt: START_AT,
            firstPolicyMs: subscriber?.active === false
              ? resource === "security" ? 300_000 : 120_000
              : topology.subscribers ? 5_000 : scenario.tickMs,
            observations: validated, activations,
            holds: [resource === "issues" || resource === "prs" ?
              observerWindows.graphql : observerWindows.core] };
        }),
      { endAt: clock.now(), floorMs: topology.subscribers ? 5_000 : scenario.tickMs },
    );
    const oracleTrace = Object.fromEntries(queryFreshness.queries.map(({ repository, resource }) => {
      const events = oracle.events.filter((event) =>
        event.repository?.toLowerCase() === repository &&
        QUERY_OPERATIONS[resource].includes(event.operation));
      const brief = ({ at, operation, status }) => ({ at, operation, status });
      return [`${repository}:${resource}`, { count: events.length,
        first: events.slice(0, 5).map(brief), last: events.slice(-5).map(brief) }];
    }));
    const observerFailures = Object.fromEntries(["core", "graphql"].map((resource) => {
      const failures = oracle.events.filter(({ operation, status }) =>
        operation === `${resource}.observer` && status === 503);
      const sourceResources = resource === "core" ? ["actions", "security"] : ["issues", "prs"];
      const failedAt = failures.at(-1)?.at ?? null;
      const recoveredAt = failedAt === null ? null : oracle.events.find(({ operation, status, at }) =>
        operation === `${resource}.observer` && status === 200 && at > failedAt)?.at ?? null;
      const window = observerWindows[resource];
      const nextSourceAt = window.reported
        ? validatedSourceSuccesses.filter((success) =>
          sourceResources.includes(success.resource) && success.at >= window.endAt)
          .map(({ at }) => at).sort((left, right) => left - right)[0] ?? null : null;
      return [resource, { observed: failures.length,
        failedAt, recoveredAt,
        reportedHold: window.reported,
        excludedWindow: window.reported ? { startAt: window.startAt, endAt: window.endAt } : null,
        postRecoveryDelayMs: nextSourceAt === null ? null : nextSourceAt - window.endAt,
        observerTrace: failedAt === null ? [] : oracle.events.filter(({ operation, at }) =>
          operation === `${resource}.observer` && at >= failedAt - 60_000 &&
          at <= (recoveredAt ?? failedAt + 120_000) + 20_000)
          .map(({ at, status }) => ({ at, status })),
        sourceTrace: failedAt === null ? [] : oracle.events.filter(({ operation, at }) =>
          sourceResources.some((source) => QUERY_OPERATIONS[source].includes(operation)) &&
          at >= failedAt - 20_000 && at <= (recoveredAt ?? failedAt + 120_000) + 20_000)
          .map(({ at, operation, status, repository }) => ({ at, operation, status, repository })),
        postFailureValidatedSourceSuccess: failures.length > 0 &&
          validatedSourceSuccesses.some((success) =>
            sourceResources.includes(success.resource) && success.at > failures.at(-1).at),
        observerHealthyAtEnd: governorState.observers?.[resource]?.outcome === "healthy" }];
    }));
    return {
      id: topology.id,
      panes: topology.panes,
      ...(topology.clientsByRoot ? { clientsByRoot: topology.clientsByRoot } : {}),
      simulatedDurationMs: scenario.durationMs,
      attributableStreams: new Set(repositories).size,
      maximumProducersPerGeneration,
      maximumConcurrentProducerRequests: transport.maximumConcurrent(),
      duplicateProducerPerGeneration,
      coalescedConsumers: Math.max(0, ...diagnostic.queries.map(({ coalescedConsumers }) => coalescedConsumers)),
      metrics: diagnostic.metrics,
      oracleEvents: oracle.events,
      acknowledgments,
      queueDelays,
      accountSwitchIsolated: topology.disabledEvents?.includes("accountSwitch") ||
        afterSwitch.some(({ credential }) => credential === "fixture-restricted") &&
        afterSwitch.every(({ credential }) => credential === "fixture-restricted"),
      progressAfterReset: oracle.events.some(({ at, status, observer }) =>
        !observer && status < 400 && at > resetAt),
      secondaryHoldObserved: oracle.events.some(({ status }) => status === 429),
      minimumCoreRemaining,
      minimumGraphqlRemaining: Math.min(...oracle.events.map(({ after }) => after.graphql.remaining)),
      pinnedGraphqlProbe: topology.subscribers ? null : { before: pinnedBefore, after: pinnedAfter,
        actualUsed: account.graphql.used, witnessedGraphqlCost, graphqlObserverCalls },
      repositoryProgress,
      queryFreshness,
      observerFailures,
      oracleTrace,
      queryState,
      governorState,
      runtimeDiagnostics: runtimeDiagnostics.reduce((counts, { stage, reason, hold, admissionReason, detail }) => {
        const key = `${stage}:${detail ?? admissionReason ?? reason ?? hold ?? "none"}`;
        counts[key] = (counts[key] ?? 0) + 1;
        return counts;
      }, {}),
    };
  } finally {
    for (const handle of handles) handle.close();
    await runtime.close();
  }
}

function actionPublication(repository, version, at) {
  const body = JSON.stringify(actionPayload(repository, version));
  return publication(repository, {
    status: 200,
    headers: { etag: `"safety-${version}"` },
    body,
    event: { cost: { core: 1, graphql: 0 } },
  }, null, at, 60_000);
}

async function claimAndStart(engine, subscriptionId, label) {
  const claimed = await engine.refresh(subscriptionId, { force: true });
  if (!claimed.ok || claimed.value.role !== "producer") {
    throw new Error(`safety ${label} claim unavailable`);
  }
  const started = await engine.refresh(subscriptionId, { started: claimed.value });
  if (!started.ok) throw new Error(`safety ${label} start failed: ${started.reason}`);
  return claimed.value;
}

async function runCombinedSafetyEvidence(root) {
  mkdirSync(root, { recursive: true });
  let now = START_AT;
  const timers = { setInterval: () => ({ unref() {} }), clearInterval: () => {} };
  const pathOptions = { env: { XDG_CONFIG_HOME: root } };
  const old = createAcquisitionEngine({ pathOptions, now: () => now, pid: 111, kill: () => {}, ...timers });
  const query = queryFor("acme/widget");
  const demand = { active: true, background: true, floorMs: 60_000, pages: 1 };
  const first = old.subscribe(query, demand);
  if (!first.ok) throw new Error(`safety subscription failed: ${first.reason}`);
  const initialClaim = await claimAndStart(old, first.value.id, "initial");
  const initialPublished = await old.refresh(first.value.id, { claim: { ...initialClaim, accessKey: ACCESS_FULL },
    publish: actionPublication("acme/widget", 1, now) });
  if (!initialPublished.ok) throw new Error(`safety initial publish failed: ${initialPublished.reason}`);
  const abandonedClaim = await claimAndStart(old, first.value.id, "abandoned");
  // The acquisition store no longer owns request uncertainty. Seed one real
  // started quota receipt and project its charge through the v7 ledger.
  const scope = { ...createGovernorScope({ effectiveHost: "github.com",
    authIdentity: "efficiency-safety", env: pathOptions.env, now: () => now }).value,
  accessKey: ACCESS_FULL };
  const leaseId = deterministicUuid("efficiency-safety-lease");
  const lease = { id: leaseId, expiresAt: now + GOVERNOR_LEASE_TTL_MS,
    floorMs: 5_000, activeTab: "actions",
    phaseSeed: { seed: leaseId, registeredAt: now },
    demand: { core: 1, graphql: 0 } };
  if (!registerLease(scope, lease, now).ok) throw new Error("safety quota lease unavailable");
  const probe = claimProbe(scope, leaseId, now, "core");
  if (!probe.ok || probe.value.status !== "claimed" || !publishProbe(scope, leaseId,
    probe.value.nonce, { core: { limit: 5000, used: 0, remaining: 5000,
      resetMs: now + 3_600_000 } }, now, "core").ok) {
    throw new Error("safety quota budget unavailable");
  }
  const intentId = deterministicUuid("efficiency-safety-intent");
  const grant = registerIntent(scope, { id: intentId, leaseId, tab: "actions",
    priority: "active", costs: { core: 1, graphql: 0 }, requestedAt: now,
    expiresAt: now + GOVERNOR_LEASE_TTL_MS }, now);
  if (!grant.ok || grant.value.status !== "scheduled") throw new Error("safety quota grant unavailable");
  now = grant.value.notBefore;
  const startedQuota = startReservation(scope, grant.value.reservationId, now);
  if (!startedQuota.ok || startedQuota.value.status !== "started") {
    throw new Error("safety quota receipt unavailable");
  }
  if (!old.syncQuotaProjection(scope).ok) throw new Error("safety quota projection unavailable");
  const retainedQuotaCoreUnits = old.diagnostics().value.outstandingQuota
    .find((projection) => projection.scopeHash === scope.hash)?.units?.core ?? 0;
  const retainedQuotaCharge = retainedQuotaCoreUnits >= 1;

  now += ACQUISITION_CLAIM_TTL_MS + 1;
  const deadOwner = (pid) => {
    if (pid === 111) { const error = new Error("dead"); error.code = "ESRCH"; throw error; }
  };
  const successor = createAcquisitionEngine({ pathOptions, now: () => now, pid: 222, kill: deadOwner, ...timers });
  const next = successor.subscribe(query, demand);
  const takeover = await claimAndStart(successor, next.value.id, "takeover");
  const takeoverPublished = await successor.refresh(next.value.id, { claim: { ...takeover, accessKey: ACCESS_FULL },
    publish: actionPublication("acme/widget", 2, now) });
  if (!takeoverPublished.ok) throw new Error(`safety takeover publish failed: ${takeoverPublished.reason}`);
  const stale = await old.refresh(first.value.id, { claim: { ...abandonedClaim, accessKey: ACCESS_FULL },
    publish: actionPublication("acme/widget", 99, now) });
  const retained = successor.inspect(next.value.id).value.snapshot;

  const restricted = successor.subscribe(queryFor("acme/widget", ACCESS_RESTRICTED), demand);
  const isolated = restricted.ok && restricted.value.snapshot === null;
  const restarted = createAcquisitionEngine({ pathOptions, now: () => now, pid: 333, kill: deadOwner, ...timers });
  const resumed = restarted.subscribe(query, demand, () => {}, { resumeFreshSnapshot: true });

  let wall = now;
  let monotonic = 0;
  const source = createCollectorSourceAgeTracker({ now: () => wall, monotonicNow: () => monotonic });
  const firstAge = source.observe({ lastSuccessAt: retained.lastSuccessAt, serverNow: now });
  const checkpoint = source.checkpoint();
  wall += 1_000;
  monotonic += 1_000;
  const reconnected = createCollectorSourceAgeTracker({ now: () => wall,
    monotonicNow: () => monotonic, checkpoint });
  const reconnectAge = reconnected.observe({ lastSuccessAt: retained.lastSuccessAt, serverNow: now + 1_000 });

  const note = "Dependabot alerts: permission not granted";
  const projected = projectCollectorSnapshot({
    resource: "security", generation: 1,
    rows: [{ id: "code-1", kind: "CodeQL", severity: "high", title: "SQL injection",
      detail: "src/query.mjs", createdAt: "2026-09-15T00:00:00Z" }],
    pageInfo: { loadedPages: 1, hasNextPage: false },
    lastSuccessAt: now, lastChangedAt: now, nextDueAt: now + 60_000,
    hold: null, meta: { at: now, truncated: false }, securityNotes: [note], securityBlind: false,
    capabilities: { dependabot: { verdict: "unavailable", until: now + 60_000, step: 0, note } },
  }, "security");

  const evidence = {
    staleCompletionFenced: !stale.ok && retained.rows[0].databaseId === 2,
    accessPartitionIsolated: isolated,
    securityCapabilityTruth: projected?.securityBlind === false &&
      projected?.securityNotes[0] === note && projected?.capabilities.dependabot?.verdict === "unavailable",
    restartRetention: resumed.ok && resumed.value.snapshot?.rows[0]?.databaseId === 2,
    reconnectAgeNonRegressing: reconnectAge >= firstAge + 1_000,
    producerLossRetainedUncertainty: retainedQuotaCharge,
    outstandingQuotaCoreUnits: retainedQuotaCoreUnits,
    producerLossRecovered: retained.rows[0].databaseId === 2,
  };
  old.close();
  successor.close();
  restarted.close();
  return evidence;
}

async function runAppWebhookEvidence(root) {
  mkdirSync(root, { recursive: true });
  const keyFile = join(root, "app.pem");
  const secretFile = join(root, "webhook-secret");
  const webhookSecret = Buffer.from("phase-twelve-webhook-secret");
  const installationToken = "phase-twelve-installation-token";
  writeFileSync(keyFile, fixturePrivateKeyPem(), { mode: 0o600 });
  writeFileSync(secretFile, webhookSecret, { mode: 0o600 });
  const port = await freeLoopbackPort();
  const providerDefinition = {
    type: "github-app", host: "github.com", clientId: "Iv1.efficiency",
    installationId: 101, privateKeyFile: keyFile, repositoryIds: [101],
    permissions: { metadata: "read", actions: "read", issues: "read", pull_requests: "read" },
  };
  const config = normalizeCollectorConfig({
    version: 1, providers: { app: providerDefinition },
    targets: [{ host: "github.com", repo: "acme/widget", provider: "app" }],
    webhook: {
      enabled: true, address: "127.0.0.1", port, secretFile,
      targets: [{ host: "github.com", repo: "acme/widget", provider: "app", resources: ["security"] }],
    },
  });
  let starts = 0;
  let snapshots = 0;
  let mints = 0;
  let jwtSigned = false;
  let tokenBound = false;
  let resolveInitial;
  const initial = new Promise((resolveInitial_) => { resolveInitial = resolveInitial_; });
  let resolveInvalidated;
  const invalidated = new Promise((resolveInvalidated_) => { resolveInvalidated = resolveInvalidated_; });
  const pathOptions = { env: { XDG_CONFIG_HOME: root }, platform: "linux", home: root };
  const runtime = createCollectorAcquisitionRuntime({
    config, pathOptions,
    githubAppOptions: {
      requestToken: async ({ headers }) => {
        mints += 1;
        const jwt = headers.authorization?.replace(/^Bearer /, "");
        jwtSigned = typeof jwt === "string" && jwt.split(".").length === 3;
        return { status: 201,
          headers: { "x-ratelimit-resource": "core", "x-ratelimit-remaining": "4999" },
          body: JSON.stringify({ token: installationToken,
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
            repositories: [{ id: 101 }], permissions: providerDefinition.permissions }) };
      },
    },
    resolveTargetIdentity: async () => ({ id: "101", nameWithOwner: "acme/widget" }),
    async produce({ markStarted, provider }) {
      const started = await markStarted();
      if (!started.ok) throw new Error(`App efficiency start failed: ${started.reason}`);
      starts += 1;
      tokenBound ||= provider.scope.credentialEnvironment?.GH_TOKEN === installationToken &&
        provider.coordinator.current()?.accessKey === provider.scope.accessKey;
      const at = Date.now();
      const note = "Dependabot alerts: permission not granted";
      const rows = [{ id: `code-${starts}`, kind: "CodeQL", severity: "high", title: "SQL injection",
        detail: "src/query.mjs", createdAt: "2026-09-15T00:00:00Z" }];
      return {
        rows, pageInfo: { loadedPages: 1, hasNextPage: false }, raw: JSON.stringify(rows), entities: [],
        lastSuccessAt: at, lastChangedAt: at, nextDueAt: at + 60_000, hold: null,
        capabilities: { dependabot: { verdict: "unavailable", until: at + 60_000, step: 0, note } },
        meta: { at, truncated: false }, securityNotes: [note], securityBlind: false,
        requestMetrics: { httpRequests: 1, rest200: 1, coreUnits: 1 }, uncertainReceipts: [],
        repositoryIdentity: { id: "101", nameWithOwner: "acme/widget" },
      };
    },
  });
  const handle = runtime.subscribe({
    target: config.targets[0], resource: "security",
    demand: { active: true, background: true, floorMs: 60_000, pages: 1 },
    onSnapshot(snapshot) {
      snapshots += 1;
      if (snapshots === 1) resolveInitial(snapshot);
      else resolveInvalidated(snapshot);
    },
    onHold() {},
  });
  const service = await createCollectorService({ config, pathOptions, runtime });
  try {
    const first = await within(initial, 2_000, "App efficiency subscription timed out");
    const body = Buffer.from(JSON.stringify(WEBHOOK_EVENTS.code_scanning_alert));
    const delivery = "12121212-1212-4212-8212-121212121212";
    const status = await postLoopback(port, body, {
      "content-type": "application/json", "content-length": String(body.length),
      "x-github-delivery": delivery, "x-github-event": "code_scanning_alert",
      "x-hub-signature-256": `sha256=${createHmac("sha256", webhookSecret).update(body).digest("hex")}`,
    });
    await within(invalidated, 4_000, "App webhook invalidation timed out");
    const queue = readFileSync(webhookQueuePath(pathOptions), "utf8");
    const persisted = readdirSync(root, { recursive: true }).filter((entry) =>
      typeof entry === "string" && entry.endsWith(".json")).map((entry) => {
      try { return readFileSync(join(root, entry), "utf8"); } catch { return ""; }
    }).join("\n");
    const emitted = JSON.stringify({ first, status, starts, snapshots });
    const noSecretLeak = !`${persisted}\n${emitted}`.includes(installationToken) &&
      !`${persisted}\n${emitted}`.includes(webhookSecret.toString()) &&
      !`${persisted}\n${emitted}`.includes("PRIVATE KEY");
    return {
      githubAppProvider: mints === 1 && jwtSigned && tokenBound &&
        first.capabilities.dependabot?.verdict === "unavailable",
      webhookInvalidation: status === 202 && starts === 2 && snapshots >= 2 &&
        queue.includes(delivery) && noSecretLeak,
    };
  } finally {
    handle.close();
    await service.close();
  }
}

function runReserveBoundaryEvidence(root) {
  mkdirSync(root, { recursive: true });
  const scope = createGovernorScope({ effectiveHost: "github.com", authIdentity: "efficiency-reserve",
    env: { XDG_CONFIG_HOME: root }, now: () => START_AT });
  if (!scope.ok) throw new Error(`reserve governor unavailable: ${scope.reason}`);
  const leaseId = deterministicUuid("reserve-boundary", "lease");
  const maintained = maintainControlLease(scope.value, leaseId, 60_000, "actions", START_AT);
  if (!maintained.ok) throw new Error(`reserve lease unavailable: ${maintained.reason}`);
  const budgets = {
    core: { limit: 5_000, used: 4_000, remaining: 1_000, resetMs: START_AT + 3_600_000 },
    graphql: { limit: 5_000, used: 4_000, remaining: 1_000, resetMs: START_AT + 3_600_000 },
  };
  for (const resource of ["core", "graphql"]) {
    const claim = claimProbe(scope.value, leaseId, START_AT, resource);
    if (!claim.ok || claim.value.status !== "claimed") throw new Error(`reserve ${resource} probe unavailable`);
    const published = publishProbe(scope.value, leaseId, claim.value.nonce, budgets, START_AT, resource);
    if (!published.ok) throw new Error(`reserve ${resource} publication unavailable`);
  }
  const admission = admitGovernorOperation(scope.value, leaseId, "tab:actions", "active", START_AT);
  const observed = inspectGovernor(scope.value, START_AT);
  if (!admission.ok || !observed.ok) throw new Error("reserve evidence unavailable");
  return {
    coreRemaining: observed.value.budgets.core.remaining,
    requestedCoreUnits: 1,
    status: admission.value.status,
    reason: admission.value.reason,
    refused: admission.value.status === "paused" && admission.value.reason === "reserve",
  };
}

function aggregateEvents(topologies) {
  const events = topologies.flatMap(({ oracleEvents }) => oracleEvents);
  const data = events.filter(({ observer }) => !observer);
  return {
    httpRequests: events.length,
    dataHttpRequests: data.length,
    rest200: data.filter(({ status, operation }) => status === 200 && operation.startsWith("actions.")).length,
    rest304: data.filter(({ status }) => status === 304).length,
    coreUnits: events.reduce((total, event) => total + event.cost.core, 0),
    graphqlUnits: events.reduce((total, event) => total + event.cost.graphql, 0),
    observerCalls: events.filter(({ observer }) => observer).length,
    observerCost: events.filter(({ observer }) => observer)
      .reduce((total, event) => total + event.cost.core + event.cost.graphql, 0),
    failedRequests: events.filter(({ status }) => status >= 400).length,
    provenCoreUnits: topologies.reduce((total, sample) => total + sample.metrics.coreUnits, 0),
    provenGraphqlUnits: topologies.reduce((total, sample) => total + sample.metrics.graphqlUnits, 0),
    uncertainCoreUnits: topologies.reduce((total, sample) => total + sample.metrics.uncertainCoreUnits, 0),
    uncertainGraphqlUnits: topologies.reduce((total, sample) =>
      total + sample.metrics.uncertainGraphqlUnits, 0),
    coalescedConsumers: Math.max(...topologies.map(({ coalescedConsumers }) => coalescedConsumers)),
    maximumConcurrentProducerRequests: Math.max(...topologies.map(
      ({ maximumConcurrentProducerRequests = 1 }) => maximumConcurrentProducerRequests)),
    costEvidence: {
      oracleCharged: true,
      acquisitionPersisted: true,
      oracleFields: ["coreUnits", "graphqlUnits", "observerCalls", "observerCost"],
      acquisitionFields: ["provenCoreUnits", "provenGraphqlUnits"],
      quotaFields: ["outstandingQuotaCoreUnits"],
      legacyUncertaintyFields: ["uncertainCoreUnits", "uncertainGraphqlUnits"],
    },
    perOperation: Object.fromEntries([...new Set(events.map(({ operation }) => operation))].sort().map((operation) => {
      const selected = events.filter((event) => event.operation === operation);
      return [operation, {
        httpRequests: selected.length,
        status200: selected.filter(({ status }) => status === 200).length,
        status304: selected.filter(({ status }) => status === 304).length,
        coreUnits: selected.reduce((total, event) => total + event.cost.core, 0),
        graphqlUnits: selected.reduce((total, event) => total + event.cost.graphql, 0),
      }];
    })),
  };
}

function sustainedBaselineComparison(baseline, workload) {
  const reasons = ["workload", "measurement-method"];
  if (baseline.runtime !== process.version) reasons.push("runtime");
  if (baseline.platform !== `${process.platform}/${process.arch}`) reasons.push("platform");
  return {
    status: "incompatible",
    baselineCommit: baseline.commit,
    baselineRuntime: baseline.runtime,
    baselinePlatform: baseline.platform,
    currentWorkload: workload,
    reasons,
    improvementPercent: null,
    note: "The Phase 1 sample is an eight-second legacy Actions-only PTY capture; this is an accelerated sustained-hour production-policy run. No numeric improvement is claimed.",
  };
}

function sampleKey(sample) {
  return `${sample.panes}:${sample.distinct === true ? "distinct" : "duplicate"}`;
}

function comparableMetric(baseline, current, lowerIsBetter = true) {
  if (!Number.isFinite(baseline) || !Number.isFinite(current)) {
    return { status: "unavailable", baseline: baseline ?? null, current: current ?? null,
      delta: null, improvementPercent: null };
  }
  const improvement = baseline === 0 ? null
    : (lowerIsBetter ? baseline - current : current - baseline) / baseline * 100;
  return { status: "comparable", baseline, current, delta: current - baseline,
    improvementPercent: improvement === null ? null : Number(improvement.toFixed(2)) };
}

export function compareStartupSlice(baseline, current) {
  const reasons = [];
  if (baseline.workload !== current.workload) reasons.push("workload");
  if (baseline.resourceMeasurement !== current.resourceMeasurement) reasons.push("measurement-method");
  if (baseline.runtime !== current.runtime) reasons.push("runtime");
  if (baseline.platform !== current.platform) reasons.push("platform");
  if (reasons.length > 0) {
    return {
      status: "incompatible",
      reasons,
      improvementPercent: null,
      samples: [],
      unavailable: {
        sourceToDisplayLatency: "The Phase 1 workload injected no source changes.",
        coalescedConsumers: "The Phase 1 capture exposed no coalescing metric.",
        queueWait: "The Phase 1 capture exposed no queue-wait metric.",
      },
    };
  }
  const baselineByKey = new Map(baseline.samples.map((sample) => [sampleKey(sample), sample]));
  const samples = current.samples.map((sample) => {
    const previous = baselineByKey.get(sampleKey(sample));
    if (!previous) return { key: sampleKey(sample), status: "unavailable", metrics: {} };
    return {
      key: sampleKey(sample),
      status: "comparable",
      metrics: {
        actionsRunRequests: comparableMetric(previous.actionsRunRequests, sample.actionsRunRequests),
        recordedFixtureStarts: comparableMetric(previous.recordedFixtureStarts, sample.recordedFixtureStarts),
        observers: comparableMetric(previous.observers, sample.observers),
        coreChargedUnits: comparableMetric(previous.coreChargedUnits, sample.coreChargedUnits),
        graphqlChargedUnits: comparableMetric(previous.graphqlChargedUnits, sample.graphqlChargedUnits),
        subprocessCount: comparableMetric(previous.subprocessCount, sample.subprocessCount),
        elapsedMs: comparableMetric(previous.elapsedMs, sample.elapsedMs),
        sampledCpuSeconds: comparableMetric(previous.resources?.sampledCpuSeconds,
          sample.resources?.sampledCpuSeconds),
        peakSampledRssKiB: comparableMetric(previous.resources?.peakSampledRssKiB,
          sample.resources?.peakSampledRssKiB),
        requestLatencyP50Ms: comparableMetric(previous.requestLatencyMs?.p50,
          sample.requestLatencyMs?.p50),
        requestLatencyP95Ms: comparableMetric(previous.requestLatencyMs?.p95,
          sample.requestLatencyMs?.p95),
        maxConcurrency: comparableMetric(previous.maxConcurrency, sample.maxConcurrency),
      },
    };
  });
  const baselineRequests = baseline.samples.reduce((total, sample) => total + sample.actionsRunRequests, 0);
  const currentRequests = current.samples.reduce((total, sample) => total + sample.actionsRunRequests, 0);
  const headline = comparableMetric(baselineRequests, currentRequests);
  return {
    status: "compatible",
    reasons: [],
    improvementPercent: headline.improvementPercent,
    headline: { metric: "actionsRunRequests", ...headline },
    samples,
    unavailable: {
      sourceToDisplayLatency: "The compatible Phase 1 workload injected no source changes.",
      coalescedConsumers: "The Phase 1 capture exposed no coalescing metric.",
      queueWait: "The Phase 1 capture exposed no queue-wait metric.",
    },
  };
}

export function efficiencyReleaseGate(comparison) {
  if (comparison.status !== "compatible") {
    return { passed: false, reason: comparison.status === "not-measured"
      ? "startup-slice-not-measured" : "incompatible-startup-slice" };
  }
  if (!(comparison.improvementPercent > 0)) {
    return { passed: false, reason: "non-positive-request-improvement" };
  }
  return { passed: true, reason: "positive-request-improvement" };
}

async function captureStartupSlice(root) {
  const output = join(root, "startup-slice.json");
  await execFileAsync(process.execPath, [CAPTURE_STARTUP, output], {
    cwd: REPOSITORY_ROOT,
    env: process.env,
    maxBuffer: 1024 * 1024,
  });
  return JSON.parse(readFileSync(output, "utf8"));
}

export async function runEfficiencyMeasurement({
  workloadPath = DEFAULT_WORKLOAD,
  baselinePath = DEFAULT_BASELINE,
  includeResources = true,
  includeStartupSlice = true,
  topologyIds = null,
} = {}) {
  const { manifest, scenario } = readScenario(workloadPath);
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  const root = mkdtempSync("/tmp/gge-");
  const cpuBefore = process.cpuUsage();
  const rssBefore = process.memoryUsage().rss;
  const wallStartedAt = performance.now();
  try {
    const topologies = [];
    const selectedTopologies = topologyIds === null
      ? scenario.topologies
      : scenario.topologies.filter(({ id }) => topologyIds.includes(id));
    for (const topology of selectedTopologies) {
      const sample = await runTopology(scenario, topology, join(root, topology.id));
      if (topology.transport === "collector") {
        const cohort = await runCollectorCohort(START_AT);
        Object.assign(sample, {
          clientGithubRequests: cohort.clientGithubRequests,
          clientRoots: cohort.clientRoots,
          collectorStreams: cohort.starts,
          collectorDeliveries: cohort.deliveries,
          collectorGenerations: cohort.generations,
          clientProcessStarts: cohort.clientProcessStarts,
          sshOnly: cohort.sshOnly,
          transport: cohort.transport,
        });
      }
      topologies.push(sample);
    }
    const wallTimeMs = Math.round(performance.now() - wallStartedAt);
    const cpu = process.cpuUsage(cpuBefore);
    const rssAfter = process.memoryUsage().rss;
    const metrics = aggregateEvents(topologies);
    const acknowledgments = topologies.flatMap(({ acknowledgments: values }) => values);
    const queueValues = topologies.flatMap(({ queueDelays: values }) => values);
    const eligibleQueries = topologies.flatMap(({ id, queryFreshness }) =>
      queryFreshness.queries.map((query) => ({ topology: id, ...query })));
    const worstEligibleQuery = eligibleQueries.reduce((current, candidate) =>
      current === null || candidate.largestBreachMs > current.largestBreachMs
        ? candidate : current, null);
    const remote = topologies.find(({ id }) => id === "two-machines");
    const safety = await runCombinedSafetyEvidence(join(root, "combined-safety"));
    const appWebhook = await runAppWebhookEvidence(join(root, "app-webhook"));
    const reserveBoundary = runReserveBoundaryEvidence(join(root, "reserve-boundary"));
    // Keep the legacy acquisition metrics for report readers, but give quota
    // projections their own field; v2 acquisition uncertainty is always zero.
    metrics.outstandingQuotaCoreUnits = safety.outstandingQuotaCoreUnits;
    const reportTopologies = topologies.map(({ oracleEvents: _oracleEvents, acknowledgments: _acknowledgments,
      queueDelays: _queueDelays, metrics: _metrics, ...sample }) => sample);
    const startupSlice = includeStartupSlice ? await captureStartupSlice(root) : null;
    const startupComparison = startupSlice
      ? compareStartupSlice(baseline, startupSlice)
      : { status: "not-measured", reasons: ["disabled"], improvementPercent: null, samples: [] };
    return {
      schema: 1,
      kind: "deterministic-efficiency-measurement",
      runtime: process.version,
      platform: `${process.platform}/${process.arch}`,
      workload: {
        manifestSchema: manifest.schema,
        id: scenario.id,
        simulatedDurationMs: scenario.durationMs,
        tickMs: scenario.tickMs,
      },
      topologies: reportTopologies,
      metrics,
      freshness: {
        sourceToDisplayMs: {
          samples: acknowledgments.length,
          p50: percentile(acknowledgments, 0.5),
          p95: percentile(acknowledgments, 0.95),
        },
        eligibleQueryGaps: {
          passed: eligibleQueries.length > 0 && eligibleQueries.every(({ passed }) => passed),
          queries: eligibleQueries.length,
          maxOverdueMs: Math.max(0, ...eligibleQueries.map(({ maxOverdueMs }) => maxOverdueMs)),
          worst: worstEligibleQuery,
        },
      },
      queueDelayMs: {
        kind: "shared-follower-delivery-after-producer-start",
        samples: queueValues.length,
        p50: percentile(queueValues, 0.5),
        p95: percentile(queueValues, 0.95),
        ...(queueValues.length === 0
          ? { unavailableReason: "No separate follower callback was observed in the accelerated in-process sample." }
          : {}),
      },
      correctness: {
        duplicateProducerPerGeneration: topologies.reduce((total, sample) =>
          total + sample.duplicateProducerPerGeneration, 0),
        remoteClientGithubRequests: remote?.clientGithubRequests ?? null,
        producerLossRecovered: safety.producerLossRecovered,
        accountSwitchIsolated: topologies.every(({ accountSwitchIsolated }) => accountSwitchIsolated),
        progressAfterReset: topologies.every(({ progressAfterReset }) => progressAfterReset),
        secondaryHoldObserved: topologies.every(({ secondaryHoldObserved }) => secondaryHoldObserved),
        producerLossRetainedUncertainty: safety.producerLossRetainedUncertainty,
        staleCompletionFenced: safety.staleCompletionFenced,
        accessPartitionIsolated: safety.accessPartitionIsolated,
        securityCapabilityTruth: safety.securityCapabilityTruth,
        restartRetention: safety.restartRetention,
        reconnectAgeNonRegressing: safety.reconnectAgeNonRegressing,
        reserveBoundaryApproached: reserveBoundary.coreRemaining === 1_000,
        reserveCrossingRefused: reserveBoundary.refused,
        reserveBoundary,
        minimumCoreRemaining: Math.min(...topologies.map(({ minimumCoreRemaining }) => minimumCoreRemaining)),
        minimumGraphqlRemaining: Math.min(...topologies.map(({ minimumGraphqlRemaining }) => minimumGraphqlRemaining)),
        pinnedGraphqlProbeStable: topologies.every(({ pinnedGraphqlProbe }) =>
          pinnedGraphqlProbe === null ||
          pinnedGraphqlProbe.before === pinnedGraphqlProbe.after &&
          pinnedGraphqlProbe.actualUsed === pinnedGraphqlProbe.witnessedGraphqlCost &&
          pinnedGraphqlProbe.graphqlObserverCalls === 0),
        e2e4Combinations: {
          standalone: safety.staleCompletionFenced && safety.producerLossRecovered,
          localCollector: remote?.collectorDeliveries === remote?.panes,
          sshClients: remote?.sshOnly === true && remote?.clientGithubRequests === 0,
          webhookInvalidation: appWebhook.webhookInvalidation,
          githubAppProvider: appWebhook.githubAppProvider,
        },
      },
      resources: includeResources ? {
        subprocessCount: remote?.clientProcessStarts ?? 0,
        wallTimeMs,
        sampledCpuSeconds: (cpu.user + cpu.system) / 1_000_000,
        peakSampledRssKiB: Math.ceil(Math.max(rssBefore, rssAfter) / 1024),
        note: "Accelerated runtime plus the observed SSH client bridge cohort; CPU/RSS cover the parent measurement process only and are not compared with the Phase 1 PTY sample.",
      } : {
        subprocessCount: remote?.clientProcessStarts ?? 0,
        wallTimeMs: null,
        sampledCpuSeconds: null,
        peakSampledRssKiB: null,
        note: "CPU/RSS sampling disabled; subprocessCount is the observed SSH client bridge cohort.",
      },
      baselineComparison: sustainedBaselineComparison(baseline, scenario.id),
      compatibleStartup: { measurement: startupSlice, comparison: startupComparison },
      releaseGate: efficiencyReleaseGate(startupComparison),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const KEY_LISTS = ["issues", "prs"];
const KEY_WORKLOAD = join(REPOSITORY_ROOT, "test/fixtures/workloads/hidden-list-keys-v1.json");

function keyWorkloadPanes(scenario, elapsed) {
  if (elapsed < (scenario.joinMs ?? 0) || elapsed >= (scenario.leaveMs ?? Infinity)) return 0;
  if (!scenario.peakPanes) return scenario.panes;
  const step = Math.floor(elapsed / scenario.stepMs);
  const increase = scenario.peakPanes - scenario.panes;
  return step <= increase ? scenario.panes + step : Math.max(scenario.panes, scenario.peakPanes - (step - increase));
}

function keyWorkloadChanges(scenario, duration) {
  const events = [];
  let seed = scenario.seed;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2**32; };
  for (let i = 0; i < (scenario.changes ?? 0); i++) {
    // Stratify the independent edits across the hour and rotate the affected
    // lists. Repeated changes to one busy list are a separate load below.
    const spacing = (duration - 480000) / scenario.changes;
    events.push({ at: Math.floor(420000 + (i + random()*0.8)*spacing),
      repo: scenario.duplicate ? 0 : 1 + i % (scenario.panes - 1), kind: KEY_LISTS[i % 2], single: true });
  }
  for (let offset = 0; offset < (scenario.busyDurationMs ?? 0); offset += scenario.busyStepMs) {
    events.push({ at: scenario.busyStartMs + offset, repo: 0, kind: "issues", single: false });
  }
  return events.sort((a,b) => a.at-b.at);
}

async function measureKeyScenario(scenario, workload, root) {
  // A fixed historical hour keeps both governor time and the envelope's
  // wall-clock sanity bound valid across runs.
  const start = 1_780_000_000_000;
  const clock = createVirtualScheduler(start, 40000);
  const elapsed = () => clock.now() - start;
  const pathOptions = { env: { XDG_CONFIG_HOME: root } };
  const oracle = createOracleState({ now: start });
  const account = oracle.accounts.octocat;
  if (scenario.resetAtMs) account.graphql.resetMs = start + scenario.resetAtMs;
  const coordinator = createIdentityCoordinator({ host: "github.com", pathOptions, now: clock.now,
    env: { GH_TOKEN: "synthetic-list-keys" }, requestIdentity: async () => {
      const response = handleOracleRequest(oracle, { argv: ["api","-i","user"], now: clock.now() });
      return { status: response.status, body: JSON.parse(response.body), rateLimit: { resource: "core", ...observerBudget(response, "core") } };
    } });
  const panes = new Map(), joins = [], leaves = [], changes = keyWorkloadChanges(scenario, workload.durationMs);
  const repoName = i => `acme/project-${i}`;
  const sourceKey = (repository, kind) => oracleEntityKey({ host: "github.com", repository, path: "graphql",
    operation: kind === "issues" ? "issues.page" : "pulls.page", pageSize: 50, cursor: null });
  const source = (repo, kind, at) => {
    const key = sourceKey(repoName(repo), kind);
    oracle.entities[key] = { version: (oracle.entities[key]?.version ?? 0) + 1,
      payload: [{ number: 1, title: `row-${at}`, updatedAt: new Date(start + at).toISOString(),
        url: `https://github.com/${repoName(repo)}/${kind === "prs" ? "pull" : kind}/1`,
        author: { login: "fixture" }, labels: { nodes: [] }, isDraft: false, headRefName: "develop", reviewDecision: null }] };
  };
  const totals = { fills: 0, singlesFetched: 0, busyFetches: 0, badReads: 0, missingSeen: 0, restoredSeen: 0,
    deferredTicks: 0, lostServing: 0, failedObserverTicks: 0, badSettlements: 0, failedReads: 0, scheduledGrants: 0, startedGrants: 0, underReserveGrants: 0 };
  const delays = [], accounted = new Set(), detected = new Set(), publishedSingles = new Set();
  const expectedChange = new Map(), keyEvents = [], keyOutcomes = [];
  let death = null, deadPid = null, finishDead, suspended, recoveredAt = null;
  let externalSpend = false, reset = false, changeIndex = 0, observerFailed = false;
  const kill = pid => { if (pid === deadPid) throw Object.assign(Error("departed"), { code: "ESRCH" }); };
  try {
    const resolved = await coordinator.refresh();
    if (!resolved.ok) throw Error(`fixture identity: ${resolved.reason}`);
    const scope = { ...createQuotaScope(resolved.value, { root: coordinator.root, now: clock.now, identityProvider: coordinator.current }),
      identityCoordinator: coordinator, providerType: "gh", httpWait: async ms => clock.elapse(Math.ceil(ms)),
      executeGh: createOracleTransport(oracle, clock, () => "fixture-full").executeGh };
    const registerPane = i => {
      const pid = 10000+i, repository = repoName(scenario.duplicate ? 0 : i);
      const leaseId = deterministicUuid(scenario.id, "pane", i);
      const engine = createAcquisitionEngine({ pathOptions, pid, kill, now: clock.now,
        setInterval: (callback, ms) => clock.setInterval(() => { if (deadPid !== pid) callback(); }, ms), clearInterval: clock.clearInterval });
      const pane = { pid, engine, leaseId, repository, held: {}, ids: {} };
      panes.set(i, pane);
      if (!maintainControlLease(scope, leaseId, 5000, "actions", clock.now()).ok) throw Error("key workload lease refused");
      for (const kind of KEY_LISTS) {
        if (!oracle.entities[sourceKey(repository, kind)]) source(scenario.duplicate ? 0 : i, kind, 0);
        const subscribed = engine.subscribe(acquisitionQueryForTab(kind, resolved.value, repository),
          { active: false, floorMs: 5000 }, snapshot => { pane.held[kind] = snapshot; }, { resumeFreshSnapshot: true });
        if (!subscribed.ok) throw Error(`key workload subscribe: ${subscribed.reason}`);
        pane.ids[kind] = subscribed.value.id;
        pane.held[kind] = subscribed.value.snapshot;
      }
      joins.push({ repository, at: elapsed() });
    };
    const removePane = i => {
      const pane = panes.get(i);
      if (!pane) return;
      pane.engine.close();
      releaseLease(scope, pane.leaseId);
      panes.delete(i);
      leaves.push({ repository: pane.repository, at: elapsed() });
    };
    const observe = pane => {
      const at = clock.now();
      const claim = claimProbe(scope, pane.leaseId, at, "graphql");
      if (!claim.ok) throw Error(`key observer claim: ${claim.reason}`);
      if (claim.value.status !== "claimed") return;
      if (elapsed() >= scenario.observerFailureMs && elapsed() < scenario.observerRecoveryMs) {
        if (!failProbeClaim(scope,pane.leaseId,claim.value.nonce,at,"graphql").ok) throw Error("observer failure not recorded");
        observerFailed = true;
        return;
      }
      const response = handleOracleRequest(oracle, { argv: OBSERVER_GRAPHQL, now: at });
      const budget = observerBudget(response, "graphql");
      const published = publishProbe(scope, pane.leaseId, claim.value.nonce, { graphql: budget }, at, "graphql");
      if (!published.ok) throw Error(`key observer publication: ${published.reason}`);
      observerFailed = false;
    };
    const admitted = async args => {
      let sawStart = false, countedBreach = false;
      const recordGrant = status => {
        if (status === "started") { sawStart = true; totals.startedGrants++; }
        else totals.scheduledGrants++;
        if (!countedBreach && account.graphql.remaining - operationCost(args.operation).graphql < account.graphql.limit * 0.2) {
          totals.underReserveGrants++;
          countedBreach = true;
        }
      };
      const result = await runAdmittedOperation({ ...args,
        admit: (...input) => {
          const decision = admitGovernorOperation(...input);
          const grant = decision.value;
          // Capture the real reservation before the bounded wait can cancel it.
          if (decision.ok && grant.reservationId && ["scheduled", "waiting", "started"].includes(grant.status)) {
            recordGrant(grant.status);
          }
          return decision;
        },
        wait: async delay => { clock.elapse(Math.ceil(delay)); return true; },
        run: signal => {
          if (!sawStart) recordGrant("started");
          return args.run(signal);
        } });
      if (args.operation === "keys:lists" && result.ok) {
        const receipt = inspectGovernor(scope, clock.now()).value.reservations[result.reservationId];
        if (receipt?.status !== "completed" || receipt?.outcome !== "measured-success" || receipt?.actualCosts?.graphql !== 1 ||
            receipt?.receipt.dispatches.length !== 1 || receipt.receipt.dispatches[0].terminalAt === null) totals.badSettlements++;
      }
      return result;
    };
    const readKeys = async pane => {
      const before = oracle.events.length;
      const view = await refreshListKeys(scope, pane.leaseId, undefined, { pid: pane.pid, kill, now: clock.now,
        targets: pane.engine.liveTargets(scope), admit: admitted,
        fetchPage: async (kind, options) => {
          const page = await fetchGraphqlPage(kind, options);
          if (death === null && elapsed() >= scenario.deathAtMs) {
            death = elapsed();
            deadPid = pane.pid;
            await new Promise(resolve => { finishDead = resolve; });
          }
          return page;
        } });
      if (view.status !== keyOutcomes.at(-1)?.status || view.reason !== keyOutcomes.at(-1)?.reason) {
        keyOutcomes.push({ at: elapsed(), status: view.status, reason: view.reason, retry: view.nextDueAt-start });
      }
      if (view.status === "failed" && deadPid !== pane.pid) totals.failedReads++;
      const event = oracle.events.slice(before).find(e => e.operation === "lists.keys");
      if (event && deadPid !== pane.pid) {
        const states = view.repositories;
        if (view.status !== "ok" || event.repositories.some(r => states[r]?.state !==
            (oracle.unavailableRepositories?.includes(r) ? "unavailable" : "ok"))) totals.badReads++;
        if (scenario.missingAtMs !== undefined) {
          const expected = Array.from({ length: scenario.panes }, (_, i) => repoName(i));
          if (Object.keys(states).length !== expected.length || event.repositories.length !== expected.length ||
              expected.some(r => !event.repositories.includes(r) || states[r]?.state !==
                (oracle.unavailableRepositories.includes(r) ? "unavailable" : "ok"))) totals.badReads++;
          if (states[repoName(0)]?.state === "unavailable") totals.missingSeen++;
          if (elapsed() >= scenario.restoreAtMs && states[repoName(0)]?.state === "ok") totals.restoredSeen++;
        }
        if (death !== null && recoveredAt === null) recoveredAt = elapsed();
      }
      return view;
    };
    const fetchRows = async (pane, kind, newerThan) => {
      const operation = `page:${kind}`;
      let skipped = false;
      try {
        const publication = await pane.engine.refresh(pane.ids[kind], { newerThan, acquire: async () => {
          const [owner, name] = pane.repository.split("/");
          const result = await admitted({ scope, leaseId: pane.leaseId, operation, priority: "background", now: clock.now,
            run: async () => {
              const page = await fetchGraphqlPage(kind, { operation, variables: { owner, name, first: 50, after: null } });
              return { ...page, budgetObservations: page.observations };
            } });
          if (!result.ok || !result.value.ok) {
            skipped = result.skipped === true;
            throw Error(`row read refused: ${result.decision?.value?.reason ?? result.error?.message ?? result.value?.reason}`);
          }
          const list = result.value.data.repository[kind === "issues" ? "issues" : "pullRequests"];
          const rows = list.nodes.map(kind === "issues" ? ISSUE_ROW : PR_ROW);
          const at = clock.now();
          return { rows, totalCount: list.totalCount, pageInfo: null, raw: JSON.stringify(rows), entities: [],
            lastSuccessAt: at, lastChangedAt: at, nextDueAt: at+120000, hold: null, capabilities: {},
            meta: { at, truncated: false }, securityNotes: [], securityBlind: false };
        } });
        if (!publication.ok) throw Error(`row publication failed: ${publication.reason}`);
        if (publication.value.role === "producer") {
          const target = pane.repository + "/" + kind;
          accounted.add(target);
          const change = expectedChange.get(target);
          if (change?.single && publication.value.snapshot.rows[0]?.updatedAt === new Date(start+change.at).toISOString() &&
              pane.held[kind]?.rows[0]?.updatedAt === publication.value.snapshot.rows[0].updatedAt) publishedSingles.add(change);
        }
      } catch (error) { if (!skipped) throw error; }
    };
    for (let tick = 0; tick < workload.durationMs; tick += workload.tickMs) {
      await clock.advanceTo(start+tick);
      const wanted = keyWorkloadPanes(scenario, tick);
      for (const i of [...panes.keys()]) if (i >= wanted) removePane(i);
      for (let i = 0; i < wanted; i++) if (!panes.has(i) && 10000+i !== deadPid) registerPane(i);
      if (!panes.size) continue;
      if (tick >= scenario.spendAtMs && !externalSpend) {
        account.graphql.remaining = 900;
        account.graphql.used = account.graphql.limit - 900;
        externalSpend = true;
      }
      if (tick >= scenario.resetAtMs && !reset) {
        Object.assign(account.graphql, { remaining: 5000, used: 0, resetMs: start + scenario.resetAtMs + 3600000 });
        reset = true;
      }
      oracle.unavailableRepositories = tick >= scenario.missingAtMs && tick < scenario.restoreAtMs ? [repoName(0)] : [];
      while (changeIndex < changes.length && changes[changeIndex].at <= tick) {
        const change = changes[changeIndex++];
        source(change.repo, change.kind, change.at);
        expectedChange.set(repoName(change.repo) + "/" + change.kind, change);
      }
      const live = [...panes.values()].filter(pane => pane.pid !== deadPid);
      if (tick % 40000 === 0) for (const pane of live) {
        if (!maintainControlLease(scope,pane.leaseId,5000,"actions",clock.now()).ok) throw Error("key workload heartbeat refused");
      }
      observe(live[0]);
      for (const pane of live) {
        let view = readListKeys(scope);
        if (clock.now() >= view.nextDueAt && (!view.claim || view.claim.leaseUntil <= clock.now() || view.claim.pid === deadPid)) {
          if (scenario.deathAtMs !== undefined && death === null && tick >= scenario.deathAtMs) {
            suspended = readKeys(pane);
            // Real work before the injected loss includes a dispatch and a
            // complete fixture response. Yield only until suspended or deferred.
            let done = false;
            suspended.finally(() => { done = true; });
            while (!finishDead && !done) await clock.flush();
            if (finishDead) continue;
          } else view = await readKeys(pane);
        }
        if (pane.pid === deadPid) continue;
        if (recoveredAt !== null && finishDead) { finishDead(); finishDead = null; await suspended; }
        if (tick >= scenario.spendAtMs && tick < scenario.resetAtMs) {
          if (view.status === "deferred") totals.deferredTicks++;
          if (!listKeysServing(view,clock.now())) totals.lostServing++;
        }
        if (observerFailed) totals.failedObserverTicks++;
        const repo = view.repositories[pane.repository];
        if (!listKeysServing(view,clock.now()) || repo?.state !== "ok") continue;
        for (const kind of KEY_LISTS) {
          const snapshot = pane.held[kind];
          const entry = repo[kind];
          const verdict = listKeysVerdict({ entry, observedAt: view.observedAt, held: {
            rows: snapshot?.rows ?? null, total: snapshot?.totalCount, lastSuccessAt: snapshot?.lastSuccessAt } });
          if (verdict !== "changed") continue;
          const change = expectedChange.get(pane.repository+"/"+kind);
          if (change?.single && !detected.has(change) && entry.pairs[0]?.updatedAt === new Date(start+change.at).toISOString()) {
            detected.add(change);
            delays.push(elapsed()-change.at);
          }
          if (keyedListDueAt({ nowMs: clock.now(), lastOkAt: snapshot?.lastSuccessAt, intervalMs: 120000, selected: false }) <= clock.now()) {
            await fetchRows(pane,kind,view.observedAt);
          }
        }
      }
    }
    if (finishDead) { finishDead(); finishDead = null; await suspended; }
    for (const event of oracle.events) if (event.operation === "lists.keys") keyEvents.push({ ...event, offset: event.at-start });
    const rowEvents = oracle.events.filter(e => ["issues.page","pulls.page"].includes(e.operation));
    totals.fills = accounted.size;
    totals.singlesFetched = publishedSingles.size;
    const singles = changes.filter(c => c.single);
    const exactSingleFetches = singles.every((c, i) => {
      const next = singles.slice(i+1).find(n => n.kind === c.kind && n.repo === c.repo);
      const operation = c.kind === "issues" ? "issues.page" : "pulls.page";
      return rowEvents.filter(e => e.operation === operation && e.repository === repoName(c.repo) &&
        e.at >= start+c.at && (!next || e.at < start+next.at)).length === 1;
    });
    totals.busyFetches = rowEvents.filter(e => e.repository === repoName(0) && e.operation === "issues.page" &&
      e.at >= start+scenario.busyStartMs && e.at < start+scenario.busyStartMs+scenario.busyDurationMs).length;
    const keyReads = keyEvents.length, keyUnits = keyEvents.reduce((sum,e) => sum+e.cost.graphql,0);
    const firstAfter = at => keyEvents.find(e => e.offset >= at)?.offset ?? Infinity;
    const contains = (repo, from, until) => keyEvents.some(e => e.offset >= from && e.offset <= until && e.repositories.includes(repo));
    const inside = (a,b) => keyEvents.filter(e => e.offset >= a && e.offset < b).length;
    const details = { keyReads, keyUnits, rowReads: rowEvents.length, ...totals, keyOutcomes };
    let criterion = false;
    switch (scenario.id) {
      case "K1": criterion = keyReads >= 100 && keyReads <= 121 && totals.fills === 26 && rowEvents.length === 26; break;
      case "K2": criterion = inside(0,scenario.joinMs) === 0 && firstAfter(scenario.joinMs)-scenario.joinMs <= 35000 &&
        keyEvents.every(e => e.offset <= scenario.leaveMs+90000); break;
      case "K3": criterion = joins.every(j => contains(j.repository,j.at,j.at+35000)) &&
        leaves.every(l => keyEvents.every(e => e.offset <= l.at+90000 || !e.repositories.includes(l.repository))); break;
      case "K4": case "K10":
        Object.assign(details, { detected: delays.length, delayP95Ms: percentile(delays,0.95), delayMaxMs: Math.max(0,...delays) });
        criterion = exactSingleFetches && publishedSingles.size === scenario.changes && delays.length === scenario.changes &&
          (scenario.id === "K4" ? details.delayP95Ms <= 35000 && details.delayMaxMs <= 40000 && totals.busyFetches > 0 && totals.busyFetches <= 11 &&
            rowEvents.length <= totals.fills+scenario.changes+12 : keyReads <= 121 && rowEvents.length === totals.fills+scenario.changes);
        break;
      case "K5":
        details.firstAfterResetMs = firstAfter(scenario.resetAtMs)-scenario.resetAtMs;
        criterion = inside(scenario.spendAtMs,scenario.resetAtMs) === 0 && totals.deferredTicks > 0 && totals.lostServing === 0 &&
          details.firstAfterResetMs <= 40000 && keyEvents.every(e => e.before.graphql.remaining >= 1002);
        break;
      case "K6":
        details.recoveryDelayMs = firstAfter(scenario.observerRecoveryMs)-scenario.observerRecoveryMs;
        criterion = totals.failedObserverTicks > 0 && inside(scenario.observerFailureMs,scenario.observerRecoveryMs) === 0 && details.recoveryDelayMs <= 65000;
        break;
      case "K7":
        details.readerRecoveryMs = recoveredAt === null || death === null ? null : recoveredAt-death;
        criterion = details.readerRecoveryMs !== null && details.readerRecoveryMs <= 85000 && keyReads <= 121; break;
      case "K8": criterion = totals.missingSeen > 0 && totals.restoredSeen > 0 && totals.badReads === 0 && totals.badSettlements === 0; break;
      case "K9": criterion = keyReads <= 121 && keyEvents.every(e => e.repositories.length === 32 && e.cost.graphql === 1); break;
    }
    return { id: scenario.id, ...details, passed: criterion && keyReads > 0 && keyUnits === keyReads && totals.failedReads === 0 &&
      totals.badSettlements === 0 && totals.badReads === 0 && totals.underReserveGrants === 0 };
  } finally {
    if (finishDead) { finishDead(); await suspended; }
    for (const pane of panes.values()) pane.engine.close();
    coordinator.close();
  }
}

export async function runListKeysMeasurement({ scenarioIds = null } = {}) {
  const workload = JSON.parse(readFileSync(KEY_WORKLOAD, "utf8"));
  const root = mkdtempSync("/tmp/gge-keys-");
  try {
    const results = [];
    for (const scenario of workload.scenarios) {
      if (!scenarioIds || scenarioIds.includes(scenario.id)) {
        results.push(await measureKeyScenario(scenario,workload,join(root,scenario.id)));
      }
    }
    return results;
  } finally { rmSync(root, { recursive: true, force: true }); }
}

function formatHiddenListKeys(results) {
  if (!results) return [];
  const churn = results.find(s => s.id === "K4");
  const pressure = results.find(s => s.id === "K5");
  return ["", "## Hidden list keys", "",
    `The simulated panes check every ${LIST_KEYS_MIN_PERIOD_MS / 1000} seconds when the governor admits the read.`, "",
    "| Scenario | Result | Key reads | Key points | Row reads |", "| --- | --- | ---: | ---: | ---: |",
    ...results.map(s => `| ${s.id} | ${s.passed ? "Pass" : "Fail"} | ${s.keyReads} | ${s.keyUnits} | ${s.rowReads} |`),
    "",
    ...(churn ? [`The panes detected ${churn.detected} single changes. Detection took ${churn.delayP95Ms} ms at the 95th percentile and ${churn.delayMaxMs} ms at most. The list that changed every 10 seconds fetched its rows ${churn.busyFetches} times in 20 minutes.`, ""] : []),
    ...(pressure ? [`The governor granted ${pressure.underReserveGrants} requests below the reserve. The first key read after the reset took ${pressure.firstAfterResetMs} ms to start.`] : [])];
}

export function formatEfficiencyMarkdown(report) {
  const freshness = report.freshness.sourceToDisplayMs;
  return [
    "# gh-glance efficiency measurement",
    "",
    `- Workload: ${report.workload.id}, ${report.workload.simulatedDurationMs} simulated ms`,
    `- Runtime: ${report.runtime} (${report.platform})`,
    `- Oracle requests: ${report.metrics.httpRequests} (${report.metrics.dataHttpRequests} data, ${report.metrics.observerCalls} observer)`,
    `- Actions REST data responses: ${report.metrics.rest200} 200, ${report.metrics.rest304} 304`,
    `- Oracle charged cost: ${report.metrics.coreUnits} core, ${report.metrics.graphqlUnits} GraphQL`,
    `- Acquisition proven cost: ${report.metrics.provenCoreUnits} core, ${report.metrics.provenGraphqlUnits} GraphQL`,
    `- Quota-authoritative outstanding core: ${report.metrics.outstandingQuotaCoreUnits}`,
    `- Observer calls/combined charged units: ${report.metrics.observerCalls}/${report.metrics.observerCost}`,
    `- Source-to-display p50/p95: ${freshness.p50 ?? "unavailable"}/${freshness.p95 ?? "unavailable"} ms`,
    `- Eligible query maximum overdue: ${report.freshness.eligibleQueryGaps.maxOverdueMs} ms (${report.freshness.eligibleQueryGaps.passed ? "pass" : "fail"})`,
    ...(report.freshness.eligibleQueryGaps.worst
      ? [`- Worst query: ${report.freshness.eligibleQueryGaps.worst.topology} ${report.freshness.eligibleQueryGaps.worst.repository}/${report.freshness.eligibleQueryGaps.worst.resource} generation ${report.freshness.eligibleQueryGaps.worst.generation ?? "none"}`]
      : []),
    `- Shared follower-delivery delay p50/p95: ${report.queueDelayMs.p50 ?? "unavailable"}/${report.queueDelayMs.p95 ?? "unavailable"} ms`,
    ...(report.queueDelayMs.unavailableReason ? [`- Follower-delivery delay note: ${report.queueDelayMs.unavailableReason}`] : []),
    `- Baseline comparison: ${report.baselineComparison.status}`,
    `- Improvement: not claimed (${report.baselineComparison.reasons.join(", ")})`,
    `- Compatible startup slice: ${report.compatibleStartup.comparison.status}`,
    `- Compatible startup request improvement: ${report.compatibleStartup.comparison.improvementPercent === null
      ? "not claimed" : `${report.compatibleStartup.comparison.improvementPercent}%`}`,
    "",
    report.baselineComparison.note,
    ...formatHiddenListKeys(report.hiddenListKeys),
    "",
  ].join("\n");
}

function parseOutputs(argv) {
  const outputs = { json: null, markdown: null };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (!["--json", "--markdown"].includes(option) || !argv[index + 1]) {
      throw new Error("usage: node scripts/measure-efficiency.mjs [--json path] [--markdown path]");
    }
    outputs[option.slice(2)] = resolve(argv[++index]);
  }
  return outputs;
}

async function main() {
  const outputs = parseOutputs(process.argv.slice(2));
  const report = await runEfficiencyMeasurement();
  report.hiddenListKeys = await runListKeysMeasurement();
  const json = `${JSON.stringify(report, null, 2)}\n`;
  const markdown = formatEfficiencyMarkdown(report);
  if (outputs.json) writeFileSync(outputs.json, json);
  if (outputs.markdown) writeFileSync(outputs.markdown, markdown);
  if (!outputs.json && !outputs.markdown) process.stdout.write(`${markdown}\n\`\`\`json\n${json}\`\`\`\n`);
  if (!report.releaseGate.passed || report.hiddenListKeys.some(s => !s.passed)) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await main();
}
