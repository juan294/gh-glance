// Test-only preload for the published-version check. The product has no
// endpoint, path or installation override, so this file replaces the two
// external boundaries inside an isolated child instead: `fetch`, and the
// helpers that open a browser or write the clipboard.
//
// The deny-by-default fetch stub is installed before the setting that enables
// checks. No network request is ever forwarded. Every call is recorded, including the
// ones that are refused.
import childProcess from "node:child_process";
import crypto from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const REGISTRY = "https://registry.npmjs.org/gh-glance/latest";
const GITHUB_STATUS = "https://www.githubstatus.com/api/v2/summary.json";
const HELPERS = new Set(["pbcopy", "wl-copy", "xclip", "open", "xdg-open"]);

const configPath = process.env.GH_GLANCE_TEST_UPDATE_IO;
if (!configPath) throw new Error("GH_GLANCE_TEST_UPDATE_IO must name the update fixture");
const { log, policy, replies = [], helper = {}, githubStatus, crash, ids = [] } = JSON.parse(readFileSync(configPath, "utf8"));
if (!log) throw new Error("the update fixture needs a log path");
const record = (event) => appendFileSync(log, `${JSON.stringify({ at: Date.now(), pid: process.pid, ...event })}\n`);

function untilReleased(path, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => { clearInterval(timer); reject(signal.reason); };
    const timer = setInterval(() => {
      if (!path || !existsSync(path)) return;
      clearInterval(timer);
      signal?.removeEventListener("abort", stop);
      resolve();
    }, 10);
    // Like a real request that was given up, it must not keep the pane alive.
    if (!signal) timer.unref();
    signal?.addEventListener("abort", stop, { once: true });
  });
}

let registryCalls = 0;
const loadData = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const target = String(url);
  // Ink's layout engine loads its embedded module this way. It is not network I/O.
  if (target.startsWith("data:")) return loadData(url, init);
  if (target === GITHUB_STATUS && githubStatus) {
    record({ type: "status-request" });
    return Response.json({ components: [], incidents: [] });
  }
  if (target !== REGISTRY) {
    record({ type: "unexpected-request", url: target.slice(0, 200) });
    throw new TypeError("the update fixture refuses this address");
  }
  const { signal } = init;
  record({ type: "registry-request", written: process.stdout.bytesWritten });
  signal?.addEventListener("abort", () => record({ type: "registry-abort" }), { once: true });
  const reply = replies[Math.min(registryCalls, replies.length - 1)] ?? { error: "no reply configured" };
  registryCalls += 1;
  if (reply.hold) {
    // `ignoreAbort` models a transport that delivers after it was cancelled.
    await untilReleased(reply.hold, reply.ignoreAbort ? null : signal);
    record({ type: "registry-released" });
  }
  if (reply.error) throw new TypeError(reply.error);
  return new Response(reply.body ?? JSON.stringify({ name: "gh-glance", version: reply.version, ...reply.extra }), { status: reply.status ?? 200, headers: reply.headers });
};

// A crash that the test asks for while the dashboard is running.
if (crash) {
  setInterval(() => { if (existsSync(crash)) throw new Error("synthetic crash"); }, 50).unref();
}

const spawn = childProcess.spawn;
// The replacement helper is a real child, so it proves what the environment and
// standard input deliver. Row opens go through execFile and stay untouched.
let helperCalls = 0;
childProcess.spawn = function (command, args, options, ...rest) {
  if (!HELPERS.has(command)) return spawn.call(this, command, args, options, ...rest);
  const outcome = [helper].flat()[Math.min(helperCalls, [helper].flat().length - 1)] ?? {};
  helperCalls += 1;
  const files = `${log}.helper-${helperCalls}`;
  record({ type: "helper", command, args, files, stdio: options?.stdio });
  if (outcome.missing) return spawn.call(this, "/nonexistent/gh-glance-helper", args, options, ...rest);
  return spawn.call(this, "/bin/sh", ["-c",
    'trap "" PIPE; /usr/bin/env > "$1.env"; /bin/cat > "$1.stdin"; /bin/sleep "$2"; echo done > "$1.done"; exit "$3"',
    "sh", files, String(outcome.seconds ?? 0), String(outcome.exit ?? 0)], options, ...rest);
};
// The first IDs of the pane decide when it may ask GitHub for the first time.
const { randomUUID } = crypto;
crypto.randomUUID = (...args) => ids.shift() ?? randomUUID(...args);
syncBuiltinESMExports();

// Only now may checks run. A null policy leaves the setting unset, which is the
// default a real user gets.
if (policy === null) delete process.env.GH_GLANCE_UPDATES;
else if (policy !== undefined) process.env.GH_GLANCE_UPDATES = policy;
if (githubStatus) delete process.env.GH_GLANCE_GITHUB_STATUS;
