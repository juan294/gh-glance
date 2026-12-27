import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { dirname, join } from "node:path";
import { createServer } from "node:net";
import { test } from "node:test";

import {
  collectorSocketPath, createCollectorFrameDecoder, createCollectorService, encodeCollectorFrame, normalizeCollectorConfig,
} from "../../index.mjs";
import { captureAsync, waitForAwk, waitForScreen } from "./capture.mjs";

const ENTRY = new URL("../../index.mjs", import.meta.url).pathname;
const FIXTURES = new URL("./fixtures/", import.meta.url).pathname;
const CONFIG = { version: 1,
  providers: { personal: { type: "gh", host: "github.com" } },
  targets: [{ host: "github.com", repo: "acme/widget", provider: "personal" }] };

async function waitForExit(child, timeoutMs = 5_000) {
  if (child.exitCode !== null) return child.exitCode;
  let timer;
  try {
    return await Promise.race([
      once(child, "exit").then(([code]) => code),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("child exit timed out")), timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

test("COL-05: serve and bridge run without a TTY or terminal escapes", async (t) => {
  const root = mkdtempSync("/tmp/ggc-pty-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, "collector.json");
  writeFileSync(config, JSON.stringify(CONFIG), { mode: 0o600 });
  chmodSync(config, 0o600);
  const env = { ...process.env, XDG_CONFIG_HOME: root };
  const service = spawn(process.execPath, [ENTRY, "--serve", "--config", config], {
    env, stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => service.kill("SIGTERM"));
  let stderr = "";
  service.stderr.on("data", (chunk) => { stderr += chunk; });
  for (let index = 0; index < 100 && !stderr.includes("collector listening"); index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.match(stderr, /collector listening/);
  assert.equal(stderr.includes(`${String.fromCharCode(27)}[`), false);
  assert.equal(service.stdout.readableLength, 0);

  const bridge = spawn(process.execPath, [ENTRY, "--collector-stdio"], {
    env, stdio: ["pipe", "pipe", "pipe"],
  });
  t.after(() => { if (bridge.exitCode === null) bridge.kill("SIGTERM"); });
  bridge.stdin.end('{"type":"hello","protocolVersion":1}\n');
  let output = "";
  bridge.stdout.on("data", (chunk) => { output += chunk; });
  await waitForExit(bridge);
  assert.match(output, /"type":"welcome"/);
  assert.equal(output.includes(`${String.fromCharCode(27)}[`), false);
  service.kill("SIGTERM");
  await waitForExit(service);
});

test("COL-05: Windows collector modes reject before endpoint creation", async () => {
  if (process.platform === "win32") return;
  const script = `import { createCollectorService } from ${JSON.stringify(new URL("../../index.mjs", import.meta.url).href)};
    await createCollectorService({ config:{}, runtime:{subscribe(){}}, platform:'win32' });`;
  await assert.rejects(new Promise((resolve, reject) => execFile(process.execPath,
    ["--input-type=module", "--eval", script], (error, stdout, stderr) =>
      error ? reject(Object.assign(error, { stderr })) : resolve(stdout))), /unsupported on Windows/);
});

test("COL-03: a real local dashboard renders shared collector data without GitHub preflight", async (t) => {
  const root = mkdtempSync("/tmp/ggc-dashboard-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const snapshot = { generation: 1, rows: [], pageInfo: { loadedPages: 1, hasNextPage: false },
    lastSuccessAt: Date.now(), lastChangedAt: Date.now(), nextDueAt: Date.now() + 60_000,
    hold: null, meta: { at: Date.now(), truncated: false }, securityNotes: [],
    securityBlind: false, capabilities: {} };
  const demands = [];
  const subscriptions = [];
  const runtime = {
    subscribe({ resource, demand, onSnapshot }) {
      subscriptions.push({ resource, demand });
      queueMicrotask(() => onSnapshot(snapshot));
      return { updateDemand(demand) { demands.push({ resource, demand }); }, refresh() {}, inspect() {}, close() {} };
    },
    close() {},
  };
  const service = await createCollectorService({
    config: normalizeCollectorConfig(CONFIG),
    pathOptions: { env: { XDG_CONFIG_HOME: root }, platform: process.platform },
    runtime,
  });
  t.after(() => service.close());
  for (const [option, background] of [["--background off", false], ["", true]]) {
    subscriptions.length = 0;
    demands.length = 0;
    const result = await captureAsync({
      cols: 80, rows: 20, signal: "none", settle: 12, configHome: root,
      args: `--connect local --repo acme/widget --tab actions ${option}`,
      stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Shared") { ok=1 }') + "printf 2; sleep .3; printf q",
    });
    assert.ok(result.liveScreen.statusHistory.some((line) => /Shared/.test(line)));
    assert.ok(result.liveScreen.statusHistory.every((line) => !/Watching.*(?:stale|Disconnected)/i.test(line)));
    assert.doesNotMatch(result.raw, /API budget paused|budget-reset/);
    assert.equal(result.everShown(/API budget paused|budget-reset/), false, "the screen showed a budget pause");
    assert.deepEqual(subscriptions.map(({ resource }) => resource).sort(), ["actions", "issues", "prs", "security"]);
    for (const { resource, demand } of subscriptions) {
      assert.equal(demand.background, background);
      assert.equal(demand.active, resource === "actions");
    }
    assert.ok(demands.every(({ demand }) => demand.background === background));
    assert.ok(demands.some(({ resource, demand }) => resource === "actions" && demand.active === false));
    assert.ok(demands.some(({ resource, demand }) => resource === "issues" && demand.active === true));
  }
});

test("COL-03: a cold local connection renders Disconnected before any snapshot", async (t) => {
  const root = mkdtempSync("/tmp/ggc-cold-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = await captureAsync({
    cols: 80, rows: 20, signal: "none", settle: 8, configHome: root,
    args: "--connect local --repo acme/widget --tab actions",
    stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Disconnected") { ok=1 }') + "printf q",
  });
  assert.ok(result.liveScreen.statusHistory.some((line) => /Disconnected/.test(line)));
  assert.doesNotMatch(result.raw, /Watching.*Disconnected/);
  assert.equal(result.everShown(/Watching.*Disconnected/), false, "the screen showed Watching beside Disconnected");
});

test("COL-01/06: foreground collector performs governor-backed acquisition while the client makes zero gh calls", async (t) => {
  const root = mkdtempSync("/tmp/ggc-production-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, "collector.json");
  const serverCalls = join(root, "server.calls");
  const clientCalls = join(root, "client.calls");
  writeFileSync(config, JSON.stringify(CONFIG), { mode: 0o600 });
  const fixturePath = `${FIXTURES}:${process.env.PATH}`;
  const service = spawn(process.execPath, [ENTRY, "--serve", "--config", config], {
    env: { ...process.env, PATH: fixturePath, XDG_CONFIG_HOME: root, GH_CONFIG_DIR: root,
      GH_GLANCE_FIXTURE_LOG: serverCalls },
    stdio: ["ignore", "ignore", "pipe"],
  });
  t.after(() => service.kill("SIGTERM"));
  let stderr = "";
  service.stderr.on("data", (chunk) => { stderr += chunk; });
  for (let index = 0; index < 200 && !stderr.includes("collector listening"); index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.match(stderr, /collector listening/);
  const result = await captureAsync({
    cols: 80, rows: 20, signal: "none", settle: 20, configHome: root,
    args: "--connect local --repo acme/widget --tab actions --background all",
    env: { PATH: fixturePath, GH_GLANCE_FIXTURE_LOG: clientCalls, GH_GLANCE_CAPTURE_LIVE_FLUSH: "1" },
    stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Shared") && index($0, "ago") { ok=1 }', 200) +
      "sleep .2; printf q",
  });
  const serverLog = existsSync(serverCalls) ? readFileSync(serverCalls, "utf8") : "";
  const clientLog = existsSync(clientCalls) ? readFileSync(clientCalls, "utf8") : "";
  assert.ok(result.liveScreen.statusHistory.some((line) => /Shared/.test(line)),
    JSON.stringify({ statuses: result.liveScreen.statusHistory, serverLog, clientLog, stderr }));
  assert.match(serverLog, /(?:actions\/runs|issues\.page|pulls\.page)/);
  assert.doesNotMatch(serverLog, /lists\.keys/);
  assert.equal(clientLog, "");
  const opened = await captureAsync({
    cols: 100, rows: 24, signal: "none", settle: 20, configHome: root,
    args: "--connect local --repo acme/widget --tab actions --background off",
    env: { GH_GLANCE_CAPTURE_LIVE_FLUSH: "1" },
    stdin: waitForScreen([/Shared/, /pin actions/]) + "printf j; sleep .2; printf d; " +
      waitForScreen(/standalone only/) + "printf '\\r'; sleep .5; printf q",
  });
  assert.deepEqual(opened.fixtureCalls, ["open https://github.com/acme/widget/actions/runs/101"]);
  service.kill("SIGTERM");
  await waitForExit(service);
});

test("COL on-demand: real collector refreshes secondary data exactly on request", async (t) => {
  const root = mkdtempSync("/tmp/ggc-demand-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, "collector.json");
  const serverCalls = join(root, "server.calls");
  const clientCalls = join(root, "client.calls");
  writeFileSync(config, JSON.stringify(CONFIG), { mode: 0o600 });
  const fixturePath = `${FIXTURES}:${process.env.PATH}`;
  const service = spawn(process.execPath, [ENTRY, "--serve", "--config", config], {
    env: { ...process.env, PATH: fixturePath, XDG_CONFIG_HOME: root, GH_CONFIG_DIR: root,
      GH_GLANCE_FIXTURE_LOG: serverCalls },
    stdio: ["ignore", "ignore", "pipe"],
  });
  t.after(() => service.kill("SIGTERM"));
  let stderr = "";
  service.stderr.on("data", (chunk) => { stderr += chunk; });
  for (let index = 0; index < 200 && !stderr.includes("collector listening"); index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.match(stderr, /collector listening/);
  const result = await captureAsync({
    cols: 80, rows: 20, signal: "none", settle: 40, configHome: root,
    args: "--connect local --repo acme/widget --tab issues --refresh 2 --background on-demand",
    env: { PATH: fixturePath, GH_GLANCE_FIXTURE_LOG: clientCalls },
    stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Cached") { ok=1 }', 200) +
      "sleep 6; printf r; sleep 6; printf q",
  });
  const serverLog = existsSync(serverCalls) ? readFileSync(serverCalls, "utf8") : "";
  const clientLog = existsSync(clientCalls) ? readFileSync(clientCalls, "utf8") : "";
  assert.ok(result.liveScreen.statusHistory.some((line) => /Cached/.test(line)),
    JSON.stringify({ statuses: result.liveScreen.statusHistory, serverLog, clientLog, stderr }));
  assert.equal(serverLog.split("\n").filter((line) => line.startsWith("graphql issues.page")).length, 2, serverLog);
  assert.doesNotMatch(serverLog, /actions\/runs|pulls\.page|alerts/);
  assert.equal(clientLog, "");
  const cachedAge = result.finalFrame.lines.join("\n").match(/Cached\s+(\d+)s/);
  assert.ok(cachedAge && Number(cachedAge[1]) >= 2,
    `collector cached age did not advance: ${result.finalFrame.lines.join("\n")}`);
  service.kill("SIGTERM");
  await waitForExit(service);
});

// TF-18 (docs/plans/2026-11-28-refresh-on-terminal-focus.md): connected mode
// never installs the terminal focus entry point, so a stale focus-in sends no
// collector refresh. Same setup as "COL on-demand" above.
test("TF-18 terminal focus-in in connected mode sends no collector refresh", async (t) => {
  const root = mkdtempSync("/tmp/ggc-focus-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, "collector.json");
  const serverCalls = join(root, "server.calls");
  const clientCalls = join(root, "client.calls");
  writeFileSync(config, JSON.stringify(CONFIG), { mode: 0o600 });
  const fixturePath = `${FIXTURES}:${process.env.PATH}`;
  const service = spawn(process.execPath, [ENTRY, "--serve", "--config", config], {
    env: { ...process.env, PATH: fixturePath, XDG_CONFIG_HOME: root, GH_CONFIG_DIR: root,
      GH_GLANCE_FIXTURE_LOG: serverCalls },
    stdio: ["ignore", "ignore", "pipe"],
  });
  t.after(() => service.kill("SIGTERM"));
  let stderr = "";
  service.stderr.on("data", (chunk) => { stderr += chunk; });
  for (let index = 0; index < 200 && !stderr.includes("collector listening"); index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.match(stderr, /collector listening/);
  const result = await captureAsync({
    cols: 80, rows: 20, signal: "none", settle: 45, configHome: root,
    args: "--connect local --repo acme/widget --tab issues --refresh 2 --background on-demand",
    env: { PATH: fixturePath, GH_GLANCE_FIXTURE_LOG: clientCalls },
    // Past the 15 s minimum age, then long enough for a refresh to reach the server.
    stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Cached") { ok=1 }', 200) +
      "sleep 17; printf '\\033[I'; sleep 2; printf q",
  });
  const serverLog = existsSync(serverCalls) ? readFileSync(serverCalls, "utf8") : "";
  const clientLog = existsSync(clientCalls) ? readFileSync(clientCalls, "utf8") : "";
  assert.ok(result.liveScreen.statusHistory.some((line) => /Cached/.test(line)),
    JSON.stringify({ statuses: result.liveScreen.statusHistory, serverLog, stderr }));
  assert.equal(result.focus1004Enter, 1, "focus reporting must be on in connected mode too");
  assert.equal(serverLog.split("\n").filter((line) => line.startsWith("graphql issues.page")).length, 1,
    serverLog);
  assert.equal(clientLog, "");
  assert.equal(result.exitCode, 0);
  service.kill("SIGTERM");
  await waitForExit(service);
});

for (const [background, label, failure] of [["all", "Stale", "disconnect"], ["on-demand", "Cached", "app-auth"]]) {
  test(`FE-M1: repeated old collector snapshots stay ${label} until ${failure}`, async (t) => {
    const root = mkdtempSync("/tmp/ggc-stale-");
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const sourceAt = Date.now() - 20 * 60_000;
    const rows = [{ number: 41, title: "SIGTERM erases the terminal scrollback",
      author: "juan294", label: "bug", updatedAt: new Date(sourceAt).toISOString(), url: "" }];
    let deliveries = 0;
    let service;
    const runtime = {
      subscribe({ resource, onSnapshot, onHold }) {
        const snapshot = { generation: 1, rows: resource === "issues" ? rows : [],
          pageInfo: { loadedPages: 1, hasNextPage: false },
          lastSuccessAt: sourceAt, lastChangedAt: sourceAt, nextDueAt: sourceAt + 60_000,
          hold: null, meta: { at: sourceAt, truncated: false }, securityNotes: [],
          securityBlind: false, capabilities: {} };
        const deliver = () => { if (resource === "issues") deliveries += 1; onSnapshot(snapshot); };
        queueMicrotask(deliver);
        const timer = setInterval(deliver, 250);
        return { updateDemand() {}, inspect() {}, close() { clearInterval(timer); },
          refresh() {
            if (!existsSync(join(root, "fail"))) return;
            clearInterval(timer);
            if (failure === "disconnect") void service.close();
            else onHold("app-auth");
          } };
      },
      close() {},
    };
    service = await createCollectorService({ config: normalizeCollectorConfig(CONFIG),
      pathOptions: { env: { XDG_CONFIG_HOME: root }, platform: process.platform }, runtime });
    t.after(() => service.close());
    const result = await captureAsync({ cols: 80, rows: 20, signal: "none", settle: 20,
      configHome: root, args: `--connect local --repo acme/widget --tab issues --background ${background}`,
      env: { GH_GLANCE_CAPTURE_LIVE_FLUSH: "1" },
      stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', `index($0, "${label}") && index($0, "20m") { ok=1 }`) +
        `sleep 1; touch '${root}/fail'; printf r; ` +
        waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Disconnected") && index($0, "20m") { ok=1 }') +
        "sleep .3; printf q",
    });
    const statuses = result.liveScreen.statusHistory;
    assert.ok(statuses.some((line) => line.includes(label) && line.includes("20m")), statuses.join(" -> "));
    assert.ok(deliveries >= 2, "repeated deliveries keep the original source age");
    const final = result.finalFrame.lines.join("\n");
    assert.match(final, /Disconnected/);
    assert.match(final, /20m/);
    assert.match(final, /SIGTERM erases/);
    assert.equal(result.exitCode, 0);
  });
}

test("collector refusal survives refresh and Events, then clears on reconnect to an allowed repository", async (t) => {
  const root = mkdtempSync("/tmp/ggc-refusal-");
  const subscribed = [];
  const start = (repo) => createCollectorService({
    config: normalizeCollectorConfig({ ...CONFIG, targets: [{ ...CONFIG.targets[0], repo }] }),
    pathOptions: { env: { XDG_CONFIG_HOME: root }, platform: process.platform },
    runtime: { subscribe({ resource, onSnapshot }) {
      subscribed.push(resource);
      const at = Date.now();
      if (resource === "actions") queueMicrotask(() => onSnapshot({ generation: 1, rows: [],
        pageInfo: { loadedPages: 1, hasNextPage: false }, lastSuccessAt: at, lastChangedAt: at, nextDueAt: at + 60_000,
        hold: null, meta: { at, truncated: false }, securityNotes: [], securityBlind: false, capabilities: {} }));
      return { updateDemand() {}, refresh() {}, inspect() {}, close() {} };
    } },
  });
  let service;
  t.after(async () => { await service?.close(); rmSync(root, { recursive: true, force: true }); });
  service = await start("acme/widget");
  const common = { rows: 22, signal: "none", configHome: root, env: { GH_GLANCE_CAPTURE_LIVE_FLUSH: "1" } };
  const allowed = await captureAsync({ ...common, cols: 80, settle: 15,
    args: "--connect local --repo acme/widget",
    stdin: waitForScreen(/Shared/) + "printf q" });
  assert.equal(allowed.everShown(/Shared/), true);
  assert.deepEqual(allowed.fixtureCalls, []);
  assert.equal(subscribed.length, 4);
  const marker = join(root, "refusal-seen");
  const run = captureAsync({ ...common, cols: 105, settle: 45,
    args: "--connect local --repo acme/other",
    stdin: waitForScreen(/Choose an allowed repository/, 45) +
      "printf r; sleep 1.4; printf 5; " + waitForScreen(/Actions: Collector does not serve/, 45) +
      "printf 1; sleep .4; touch \"$HOME/refusal-seen\"; " +
      waitForScreen(/Shared/, 130) + "printf q" });
  for (let i = 0; i < 500 && !existsSync(marker); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  const before = subscribed.length;
  await service.close();
  await new Promise((resolve) => setTimeout(resolve, 1300));
  service = await start("acme/other");
  const result = await run;
  assert.equal(before, 4);
  assert.equal(subscribed.length, 8);
  assert.equal(result.everShown(/Choose an allowed repository[\s\S]*Collector does not serve this repository/), true);
  assert.equal(result.everShown(/GitHub status[\s\S]*Actions: Collector does not serve/), true);
  assert.equal(result.everShown(/Collector connection unavailable/), true);
  assert.equal(result.everShown(/unknown-subscription|target-not-allowed/), false);
  assert.match(result.finalFrame.lines.join("\n"), /Shared/);
  assert.doesNotMatch(result.finalFrame.lines.join("\n"), /allowed repository|Restore connection/);
  assert.deepEqual(result.fixtureCalls, []);
  assert.equal(result.exitCode, 0);
});

test("sibling readiness leaves rejected tabs alone until their own snapshot", async (t) => {
  const root = mkdtempSync("/tmp/ggc-mixed-");
  const path = collectorSocketPath({ env: { XDG_CONFIG_HOME: root } });
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const serverEpoch = "11111111-1111-4111-8111-111111111111";
  // A scripted peer can reject just two subscriptions on the same connection.
  const server = createServer((socket) => {
    const send = (frame) => socket.write(encodeCollectorFrame({ ...frame, serverEpoch }));
    let actionId;
    const decoder = createCollectorFrameDecoder({ onFrame({ type, id, resource, force }) {
      if (type === "hello") send({ type: "welcome", protocolVersion: 1, capabilities: { chunks: true, maxSubscriptions: 64 } });
      if (type === "subscribe" && resource === "actions") actionId = id;
      if (type === "subscribe" && ["actions", "issues"].includes(resource)) {
        send({ type: "error", id, generation: 0, code: "target-not-allowed" });
      }
      if (type === "subscribe" && resource === "prs" || type === "refresh" && id === actionId && force) {
        const at = Date.now();
        send({ type: "snapshot", id, generation: 1, serverNow: at, snapshot: {
          resource: resource ?? "actions", generation: 1, rows: [], pageInfo: null, lastSuccessAt: at,
          lastChangedAt: at, nextDueAt: at + 60_000, hold: null, meta: { at, truncated: false },
          securityNotes: [], securityBlind: false, capabilities: {} } });
      }
    } });
    socket.on("data", (chunk) => decoder.push(chunk));
  });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  server.listen(path);
  await once(server, "listening");
  const result = await captureAsync({ cols: 140, rows: 22, signal: "none", configHome: root, settle: 35,
    args: "--connect local --repo acme/widget", env: { GH_GLANCE_CAPTURE_LIVE_FLUSH: "1" },
    stdin: waitForScreen(/Choose an allowed repository/) + "sleep 1.3; printf 3; " +
      waitForScreen(/\[3:Pull requests[\s\S]*Shared/) + "printf 1; sleep .4; printf R; " +
      waitForScreen(/\[1:Actions[\s\S]*Shared/) + "sleep .3; printf 5; " +
      waitForScreen(/Actions: Cleared: Collector/) + "printf q" });
  assert.equal(result.exitCode, 0);
  assert.equal(result.everShown(/\[3:Pull requests[\s\S]*Shared/), true);
  const events = result.finalFrame.lines.join("\n");
  assert.match(events, /Actions: Cleared: Collector/);
  assert.match(events, /Issues: Collector does not serve/);
  assert.doesNotMatch(events, /Issues: Cleared: Collector/);
  assert.deepEqual(result.fixtureCalls, []);
});
