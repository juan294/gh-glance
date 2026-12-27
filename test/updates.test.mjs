// The published-version check behind the Updates panel. Only the network, the
// clock and the helper programs are replaced; installations are real directory
// trees and the helpers are real child processes.

import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync,
  statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  answerUpdateReminder, claimUpdateCheck, claimUpdateReminder, clipboardCommand, comparePublishedVersions,
  createTerminalReportScanner, createUpdateClicks,
  createUpdateController, createUpdateStore, detectInstallation, emptyUpdateState, fetchPublishedVersion,
  finishUpdateCheck, nextLocalMidnight, observeTerminalReports, parsePublishedVersion, runDesktopHelper,
  shouldEnableMouseReporting, updateCheckDue, updateMouseEnabled,
  updatePanelContent, updatePanelHints, updatePanelLayout, updatePolicy, updateRefusal,
} from "../index.mjs";

const run = promisify(execFile);
const ENTRY = fileURLToPath(new URL("../index.mjs", import.meta.url));
const ESC = String.fromCharCode(27);
const URL_LATEST = "https://registry.npmjs.org/gh-glance/latest";
const flush = async () => { for (let turn = 0; turn < 8; turn += 1) await new Promise((resolve) => setImmediate(resolve)); };

function temporary(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gh-glance-updates-unit-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// ---------- Versions and policy ----------

test("only a complete three-part version is accepted", () => {
  assert.deepEqual(parsePublishedVersion("0.23.0"), [0, 23, 0]);
  assert.deepEqual(parsePublishedVersion("10.200.3000"), [10, 200, 3000]);
  for (const value of [undefined, null, 1, "", "1.2", "1.2.3.4", "v1.2.3", "01.2.3", "1.02.3", "1.2.3-beta.1", "1.2.3+1",
    " 1.2.3", "1.2.3 ", "1.2.3\n", `1.2.3${ESC}[2J`, "1.2.x", "-1.2.3", "١.٢.٣", "9007199254740992.0.0",
    `1.2.${"3".repeat(60)}`]) {
    assert.equal(parsePublishedVersion(value), null, JSON.stringify(value));
  }
});

test("versions compare by number from left to right", () => {
  for (const [older, newer] of [["0.9.9", "0.10.0"], ["0.23.0", "0.23.1"], ["0.99.99", "1.0.0"], ["1.9.0", "2.0.0"]]) {
    assert.ok(comparePublishedVersions(older, newer) < 0, `${older} < ${newer}`);
    assert.ok(comparePublishedVersions(newer, older) > 0, `${newer} > ${older}`);
  }
  assert.equal(comparePublishedVersions("0.23.0", "0.23.0"), 0);
  assert.equal(comparePublishedVersions("0.23.0-dev", "0.23.0"), null);
});

test("the update policy accepts four names and treats anything else as off", () => {
  const policy = (env) => updatePolicy(env).policy;
  assert.equal(policy({}), "prompt");
  assert.equal(policy({ GH_GLANCE_UPDATES: "  " }), "prompt");
  for (const name of ["prompt", "notify", "manual", "off"]) {
    assert.equal(policy({ GH_GLANCE_UPDATES: ` ${name.toUpperCase()} ` }), name);
  }
  assert.equal(policy({ GH_GLANCE_UPDATES: "0" }), "off");
  assert.equal(policy({ GH_GLANCE_UPDATES: "yes" }), "off");
  assert.match(updatePolicy({ GH_GLANCE_UPDATES: "yes" }).reason, /accepts prompt, notify, manual, off/);
  assert.doesNotMatch(updatePolicy({ GH_GLANCE_UPDATES: "yes" }).reason, /yes/);
  // A declined or redirected status check is a declined public request.
  for (const status of ["off", "0", "https://status.example.test/summary.json", "nonsense"]) {
    assert.equal(policy({ GH_GLANCE_GITHUB_STATUS: status }), "manual", status);
    assert.equal(policy({ GH_GLANCE_GITHUB_STATUS: status, GH_GLANCE_UPDATES: "notify" }), "notify", status);
  }
  assert.equal(policy({ GH_GLANCE_GITHUB_STATUS: " " }), "prompt");
});

test("only an interactive github.com pane outside CI may check", () => {
  const pane = { env: {}, platform: "linux", interactive: true, host: "github.com", repository: "acme/widget",
    setupProblem: false };
  assert.equal(updateRefusal(pane), null);
  assert.equal(updateRefusal({ ...pane, platform: "darwin" }), null);
  for (const [change, reason] of [
    [{ env: { GH_GLANCE_UPDATES: "off" } }, /^Updates off\. Set GH_GLANCE_UPDATES=manual and restart\.$/],
    [{ platform: "win32" }, /macOS and Linux/],
    [{ env: { CI: "true" } }, /CI/],
    [{ env: { CONTINUOUS_INTEGRATION: "1", GH_GLANCE_UPDATES: "manual" } }, /CI/],
    [{ interactive: false }, /interactive/],
    [{ host: "tenant.ghe.com" }, /^Updates require a github\.com target\.$/],
    // The status monitor accepts an unknown host. This check must not.
    [{ host: null }, /github\.com target/],
    [{ repository: null }, /repository/],
    [{ setupProblem: true }, /repository/],
  ]) assert.match(updateRefusal({ ...pane, ...change }) ?? "", reason, JSON.stringify(change));
});

// ---------- The request ----------

const manifest = (version, extra = {}) => Response.json({ name: "gh-glance", version, ...extra });

test("the lookup sends one bare request and keeps only the version", async () => {
  const seen = [];
  const reply = await fetchPublishedVersion({ fetchImpl: async (url, init) => {
    seen.push({ url, init });
    return manifest("0.24.0", { homepage: "https://evil.example/", scripts: { postinstall: "curl evil" },
      dist: { tarball: "https://evil.example/x.tgz" } });
  } });
  assert.deepEqual(reply, { ok: true, version: "0.24.0" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, URL_LATEST);
  const { signal, ...init } = seen[0].init;
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(init, { headers: { accept: "application/json" }, credentials: "omit", redirect: "error",
    referrerPolicy: "no-referrer" });
});

test("every unusable reply becomes a fixed reason", async () => {
  const unexpected = { ok: false, reason: "npm returned an unexpected response." };
  const replies = {
    "HTTP 500": () => new Response("secret detail", { status: 500 }),
    "HTTP 304": () => new Response(null, { status: 304 }),
    "HTTP 203": () => Response.json({ name: "gh-glance", version: "0.24.0" }, { status: 203 }),
    "not JSON": () => new Response("<html>"),
    "an array": () => Response.json([{ name: "gh-glance", version: "0.24.0" }]),
    "null": () => Response.json(null),
    "another package": () => Response.json({ name: "other", version: "0.24.0" }),
    "no version": () => Response.json({ name: "gh-glance" }),
    "a prerelease": () => manifest("0.24.0-beta.1"),
    "a control sequence": () => manifest(`0.24.0${ESC}[2J`),
    "empty": () => new Response(""),
  };
  for (const [name, reply] of Object.entries(replies)) {
    assert.deepEqual(await fetchPublishedVersion({ fetchImpl: async () => reply() }), unexpected, name);
  }
  assert.deepEqual(await fetchPublishedVersion({ fetchImpl: async () => { throw new TypeError("getaddrinfo secret.host"); } }),
    { ok: false, reason: "Could not reach registry.npmjs.org." });
});

test("the body is limited to 64 KiB, declared or streamed, and an unread body is cancelled", async () => {
  // A reply that is valid except for its size, in small chunks.
  const text = JSON.stringify({ name: "gh-glance", version: "0.24.0" });
  const body = (bytes, chunk = 4096) => {
    const source = Buffer.from(text.padEnd(bytes));
    const state = { cancelled: false };
    let at = 0;
    state.stream = new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(source.subarray(at, at + chunk)));
        at += chunk;
        if (at >= source.length) controller.close();
      },
      cancel() { state.cancelled = true; },
    }, { highWaterMark: 0 });
    return state;
  };
  const reply = (state, init) => fetchPublishedVersion({ fetchImpl: async () => new Response(state.stream, init) });
  assert.deepEqual(await reply(body(64 * 1024)), { ok: true, version: "0.24.0" }, "exactly 64 KiB is allowed");
  assert.equal((await reply(body(64 * 1024 + 1))).ok, false);
  const declared = body(100);
  assert.equal((await reply(declared, { headers: { "content-length": String(64 * 1024 + 1) } })).ok, false);
  assert.equal(declared.cancelled, true);
  const refused = body(100);
  assert.equal((await reply(refused, { status: 404 })).ok, false);
  assert.equal(refused.cancelled, true);
});

test("one deadline covers a transport that ignores its signal, before and during the body", async () => {
  const hung = await fetchPublishedVersion({ timeoutMs: 20, fetchImpl: () => new Promise(() => {}) });
  assert.match(hung.reason, /did not answer/);
  const stalled = await fetchPublishedVersion({ timeoutMs: 20,
    fetchImpl: async () => new Response(new ReadableStream({ pull: () => new Promise(() => {}) })) });
  assert.match(stalled.reason, /did not answer/);
  // A reply that arrives after the deadline is released without being read.
  let deliver;
  let cancelled = false;
  const late = await fetchPublishedVersion({ timeoutMs: 20, fetchImpl: () => new Promise((resolve) => { deliver = resolve; }) });
  assert.equal(late.ok, false);
  deliver(new Response(new ReadableStream({ cancel() { cancelled = true; } })));
  await flush();
  assert.equal(cancelled, true);
});

// ---------- Installation ----------

function program(path) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "#!/bin/sh\necho executed >> \"$0.log\"\n");
  chmodSync(path, 0o755);
  return path;
}

function packageAt(directory, version = "0.23.0") {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "index.mjs"), "");
  writeFileSync(join(directory, "package.json"), JSON.stringify({ name: "gh-glance", version }));
  return join(directory, "index.mjs");
}

function homebrew(root, { keg = "0.23.0", brew = true, manifest: version } = {}) {
  const prefix = join(root, "homebrew");
  const entry = packageAt(join(prefix, "Cellar/gh-glance", keg, "libexec/lib/node_modules/gh-glance"), version);
  if (brew) program(join(prefix, "bin/brew"));
  return { prefix, detect: (change = {}) => detectInstallation({ entry, running: "0.23.0",
    env: { PATH: join(prefix, "bin") }, ...change }) };
}

function globalNpm(root, name = "node-v24") {
  const prefix = join(root, name);
  const entry = packageAt(join(prefix, "lib/node_modules/gh-glance"));
  for (const tool of ["node", "npm"]) program(join(prefix, "bin", tool));
  symlinkSync("../lib/node_modules/gh-glance/index.mjs", join(prefix, "bin/gh-glance"));
  chmodSync(entry, 0o755);
  return { prefix, entry, execPath: join(prefix, "bin/node"),
    detect: (change = {}) => detectInstallation({ entry: join(prefix, "bin/gh-glance"), running: "0.23.0",
      env: { PATH: join(prefix, "bin") }, execPath: join(prefix, "bin/node"), ...change }) };
}

const UNKNOWN = { kind: "unknown", command: null, prefix: null };

test("a Homebrew keg offers brew only when the first brew on PATH owns it", (t) => {
  const root = temporary(t);
  const { prefix, detect } = homebrew(root);
  const found = { kind: "homebrew", command: "brew upgrade gh-glance", prefix };
  assert.deepEqual(detect(), found);
  // The shell can use NVM's Node and npm at the same time.
  const nvm = globalNpm(root, ".nvm/versions/node/v24");
  assert.deepEqual(detect({ env: { PATH: `${nvm.prefix}/bin:${prefix}/bin` }, execPath: nvm.execPath }), found);
  assert.equal(existsSync(join(prefix, "bin/brew.log")), false, "detection executed brew");
  // Homebrew's own npm could rewrite the keg, so nothing falls through to it.
  for (const tool of ["node", "npm", "gh-glance"]) program(join(prefix, "bin", tool));
  const other = join(root, "other");
  program(join(other, "bin/brew"));
  for (const env of [{}, { PATH: "" }, { PATH: join(root, "missing") }, { PATH: `${nvm.prefix}/bin` },
    { PATH: `${other}/bin:${prefix}/bin` }]) {
    assert.deepEqual(detect({ env }), UNKNOWN, JSON.stringify(env));
  }
});

test("a Homebrew revision matches the running version and the usual brew link is followed", (t) => {
  const revised = homebrew(join(temporary(t), "a"), { keg: "0.23.0_2" });
  assert.equal(revised.detect().kind, "homebrew");
  const linked = homebrew(join(temporary(t), "b"), { brew: false });
  program(join(linked.prefix, "Homebrew/bin/brew"));
  mkdirSync(join(linked.prefix, "bin"), { recursive: true });
  symlinkSync("../Homebrew/bin/brew", join(linked.prefix, "bin/brew"));
  assert.equal(linked.detect().kind, "homebrew");
  for (const options of [{ keg: "0.22.0" }, { keg: "0.23.0_" }, { keg: "0.23.0_x" }, { keg: "0.23.01" },
    { manifest: "0.24.0" }]) {
    assert.deepEqual(homebrew(join(temporary(t), "c"), options).detect(), UNKNOWN, JSON.stringify(options));
  }
});

test("a global npm install needs its own prefix for gh-glance, npm and the running Node", (t) => {
  const root = temporary(t);
  const { prefix, detect } = globalNpm(root);
  const found = { kind: "npm", command: "npm update -g gh-glance", prefix };
  assert.deepEqual(detect(), found);
  assert.deepEqual(detect({ env: { PATH: `${prefix}/bin`, npm_config_prefix: prefix, PREFIX: "" } }), found);
  assert.equal(existsSync(join(prefix, "bin/npm.log")), false, "detection executed npm");
  const other = globalNpm(root, "node-v22");
  for (const [name, change] of Object.entries({
    "another prefix first": { env: { PATH: `${other.prefix}/bin:${prefix}/bin` } },
    "another Node running": { execPath: other.execPath },
    "an explicit npm prefix": { env: { PATH: `${prefix}/bin`, NPM_CONFIG_PREFIX: other.prefix } },
    "an explicit PREFIX": { env: { PATH: `${prefix}/bin`, PREFIX: other.prefix } },
    "no tools": { env: { PATH: "/nonexistent" } },
    "another running version": { running: "0.22.0" },
  })) assert.deepEqual(detect(change), UNKNOWN, name);
  // npm from elsewhere updates a different tree.
  const elsewhere = program(join(root, "elsewhere/npm"));
  assert.deepEqual(detect({ env: { PATH: `${dirname(elsewhere)}:${prefix}/bin` } }), UNKNOWN);
});

test("a checkout, a link, a project dependency and a missing file stay unknown", (t) => {
  const root = temporary(t);
  const { prefix, entry } = globalNpm(root);
  const env = { PATH: `${prefix}/bin` };
  const execPath = join(prefix, "bin/node");
  const checkout = packageAt(join(root, "src/gh-glance"));
  assert.deepEqual(detectInstallation({ entry: checkout, running: "0.23.0", env, execPath }), UNKNOWN);
  // npm link: the global name leads out of the global tree.
  rmSync(dirname(entry), { recursive: true });
  symlinkSync(dirname(checkout), dirname(entry));
  assert.deepEqual(detectInstallation({ entry: join(prefix, "bin/gh-glance"), running: "0.23.0", env, execPath }), UNKNOWN);
  const dependency = packageAt(join(root, "project/node_modules/gh-glance"));
  assert.deepEqual(detectInstallation({ entry: dependency, running: "0.23.0", env, execPath }), UNKNOWN);
  assert.deepEqual(detectInstallation({ entry: join(root, "gone.mjs"), running: "0.23.0", env, execPath }), UNKNOWN);
  assert.deepEqual(detectInstallation({ env }), UNKNOWN, "this checkout is not an installation");
});

// ---------- Helpers ----------

const shell = (script) => ["/bin/sh", "-c", script];

test("the clipboard helper follows the platform and the display server", () => {
  assert.deepEqual(clipboardCommand({ platform: "darwin", env: {} }), ["pbcopy"]);
  assert.deepEqual(clipboardCommand({ platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" } }), ["wl-copy"]);
  assert.deepEqual(clipboardCommand({ platform: "linux", env: { DISPLAY: ":0" } }), ["xclip", "-selection", "clipboard"]);
  assert.equal(clipboardCommand({ platform: "linux", env: {} }), null);
  assert.equal(clipboardCommand({ platform: "win32", env: { DISPLAY: ":0" } }), null);
});

test("a helper receives the exact bytes and no credential, preload or shell setting", async (t) => {
  const root = temporary(t);
  const env = { PATH: process.env.PATH, HOME: root, LANG: "en_US.UTF-8", DISPLAY: ":7", GH_TOKEN: "synthetic",
    GITHUB_TOKEN: "synthetic", NPM_TOKEN: "synthetic", TYPESAFE_API_KEY: "synthetic", NODE_OPTIONS: "--import=x",
    BROWSER: "sh -c evil", BASH_ENV: "/evil", GH_REPO: "acme/widget", GH_GLANCE_UPDATES: "manual" };
  await runDesktopHelper(shell(`cat > '${root}/stdin'; /usr/bin/env > '${root}/env'`),
    { input: "brew upgrade gh-glance", env });
  assert.equal(readFileSync(join(root, "stdin"), "utf8"), "brew upgrade gh-glance");
  const names = readFileSync(join(root, "env"), "utf8").split("\n").filter(Boolean).map((line) => line.split("=")[0]);
  // The shell adds these itself. While coverage is measured, Node adds its own setting to every child.
  const added = ["PWD", "SHLVL", "_", "OLDPWD", "__CF_USER_TEXT_ENCODING", ...(process.env.NODE_V8_COVERAGE ? ["NODE_V8_COVERAGE"] : [])];
  assert.deepEqual(names.filter((name) => !added.includes(name)).sort(),
    ["DISPLAY", "HOME", "LANG", "PATH"]);
});

test("a helper succeeds only when it exits cleanly after taking its input", async () => {
  await runDesktopHelper(shell("exit 0"));
  // A program left behind to serve the clipboard must not hold the panel.
  const started = performance.now();
  await runDesktopHelper(shell("cat > /dev/null; sleep 5 & exit 0"), { input: "text" });
  assert.ok(performance.now() - started < 2500);
  await assert.rejects(runDesktopHelper(shell("cat > /dev/null; exit 3"), { input: "text" }));
  await assert.rejects(runDesktopHelper(["/nonexistent/helper"], { input: "text" }));
  await assert.rejects(runDesktopHelper(["/nonexistent/helper"]));
  await assert.rejects(runDesktopHelper(shell("exec 0<&-; sleep .2; exit 0"), { input: "x".repeat(4 * 1024 * 1024) }));
});

test("a helper that hangs or is cancelled is stopped", async (t) => {
  const root = temporary(t);
  const hang = shell(`echo $$ > '${root}/pid'; exec sleep 30`);
  const gone = async () => {
    const pid = Number(readFileSync(join(root, "pid"), "utf8"));
    for (let turn = 0; turn < 100; turn += 1) {
      try { process.kill(pid, 0); } catch { return true; }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return false;
  };
  const started = performance.now();
  await assert.rejects(runDesktopHelper(hang, { timeoutMs: 300 }));
  assert.ok(performance.now() - started < 5_000);
  assert.equal(await gone(), true);
  const controller = new AbortController();
  const pending = runDesktopHelper(hang, { signal: controller.signal });
  setTimeout(() => controller.abort(), 200);
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(await gone(), true);
  await assert.rejects(runDesktopHelper(hang, { signal: AbortSignal.abort() }), { name: "AbortError" });
});

// ---------- Layout ----------

const HOMEBREW = { kind: "homebrew", command: "brew upgrade gh-glance", prefix: "/opt/homebrew" };
const NPM = { kind: "npm", command: "npm update -g gh-glance", prefix: "/home/someone/.nvm/versions/node/v24.24.0" };
const newer = (installation = HOMEBREW, change = {}) => updatePanelContent({ state: "newer", running: "0.23.0",
  latest: "0.24.0", checkedAt: 0, installation, ...change });
const plain = (layout) => layout.lines.map(({ marker = "", text }) => marker + text);

test("a wide panel shows the versions, the command, the warnings and the choice together", () => {
  const layout = updatePanelLayout(newer(), { width: 75, height: 18 });
  assert.deepEqual(plain(layout), [
    "Update available",
    "Published: v0.24.0. You have v0.23.0.",
    "L Release notes",
    "",
    "You installed gh-glance with Homebrew.",
    "  brew upgrade gh-glance",
    "Homebrew may take time to catch up with npm.",
    "After upgrading, restart your panes and check gh-glance --version.",
    "",
    "> Copy command",
  ]);
  assert.equal(layout.edge, "1 of 1");
  assert.equal(layout.pages, 1);
  const npm = plain(updatePanelLayout(newer(NPM), { width: 75, height: 18 })).join("\n");
  assert.match(npm, /probably a global npm install/);
  assert.match(npm, /npm update -g gh-glance/);
  assert.match(npm, /npm must use this prefix: \/home\/someone/);
});

test("the smallest panel pages every word above one pinned action", () => {
  for (const installation of [HOMEBREW, NPM, UNKNOWN]) {
    const content = newer(installation);
    const read = [];
    let pages = 1;
    for (let page = 0; page < pages; page += 1) {
      const layout = updatePanelLayout(content, { width: 19, height: 4, page });
      pages = layout.pages;
      assert.equal(layout.lines.length, 4);
      assert.ok(plain(layout).every((line) => [...line].length <= 19), JSON.stringify(plain(layout)));
      assert.equal(plain(layout).at(-1), installation === UNKNOWN ? ">Installation guide" : ">Copy command");
      read.push(...plain(layout).slice(0, 3));
    }
    assert.ok(pages > 1);
    const compact = (lines) => lines.join("").replace(/\s/g, "");
    assert.equal(compact(read), compact(content.details.map(({ text }) => text)));
    // A page number from a taller or older layout is brought back in range.
    assert.equal(updatePanelLayout(content, { width: 19, height: 4, page: 99 }).page, pages - 1);
  }
});

test("a very long npm prefix is shown to its last character", () => {
  const prefix = `/home/${"deep-directory/".repeat(40)}end`;
  const lines = plain(updatePanelLayout(newer({ ...NPM, prefix }), { width: 60, height: 60 }));
  assert.ok(lines.join("").replace(/\s/g, "").includes(prefix));
  // Text is wrapped in chunks. A character on the edge of one stays whole.
  for (let size = 260; size < 300; size += 1) {
    const edge = `/home/${"a".repeat(size)}\u{1F680}/end`;
    const shown = plain(updatePanelLayout(newer({ ...NPM, prefix: edge }), { width: 75, height: 60 }));
    assert.ok(shown.every((line) => line.isWellFormed()), `prefix of ${size}`);
  }
});

test("several choices keep the selection by name and drop the gap at 19 cells", () => {
  const choices = [["copy", "Copy command"], ["later", "Remind me tomorrow"], ["skip", "Skip this version"]]
    .map(([id, label]) => ({ id, label }));
  const content = { ...newer(), choices };
  const small = updatePanelLayout(content, { width: 19, height: 4, selected: "later" });
  assert.equal(plain(small).at(-1), ">Remind me tomorrow");
  assert.equal([...plain(small).at(-1)].length, 19);
  assert.match(small.edge, /^Page 1\/\d+ · 2 of 3$/);
  assert.equal(updatePanelLayout(content, { width: 75, height: 18, selected: "later" }).edge, "2 of 3");
  assert.deepEqual(plain(updatePanelLayout(content, { width: 75, height: 18, selected: "later" })).slice(-3),
    ["  Copy command", "> Remind me tomorrow", "  Skip this version"]);
  assert.equal(updatePanelLayout(content, { width: 75, height: 18, selected: "gone" }).selected, "copy");
});

test("the frame edge names the page and the choice, as far as they fit", () => {
  const content = newer(HOMEBREW, { reason: "npm did not answer within 5 seconds." });
  for (let width = 19; width <= 75; width += 1) {
    for (let height = 4; height <= 20; height += 1) {
      const { edge, page, pages } = updatePanelLayout(content, { width, height, page: 99 });
      assert.ok(edge.length < width, `${width}x${height}: ${edge}`);
      assert.ok(pages > 1 ? edge.includes(`${page + 1}/${pages}`) && edge.endsWith("1 of 1") : edge === "1 of 1");
    }
  }
  const reading = updatePanelContent({ state: "failed", running: "0.23.0", reason: "x ".repeat(200) });
  assert.match(updatePanelLayout(reading, { width: 30, height: 5 }).edge, /^Page 1\/\d+$/);
  assert.equal(updatePanelLayout(reading, { width: 75, height: 18 }).edge, null);
});

test("a pane below the supported size says so and offers no action", () => {
  for (const size of [{ width: 18, height: 10 }, { width: 40, height: 3 }, { width: 5, height: 1 }]) {
    const layout = updatePanelLayout(newer(), size);
    assert.ok(layout.lines.length <= size.height && layout.lines.length > 0);
    assert.match(plain(layout)[0], /^E/);
    assert.deepEqual(layout.actions, []);
    assert.equal(layout.selected, null);
    assert.deepEqual(updatePanelHints(layout).map(({ label }) => label), ["Back", "Quit"]);
  }
});

test("only the state that offers an action enables it", () => {
  const actions = (state, change = {}) => {
    const content = updatePanelContent({ state, running: "0.23.0", latest: "0.23.0", checkedAt: 0, reason: null,
      installation: HOMEBREW, ...change });
    return [content.choices.map(({ id }) => id), content.actions];
  };
  assert.deepEqual(actions("checking"), [[], []]);
  assert.deepEqual(actions("refused", { reason: "Updates off." }), [[], []]);
  assert.deepEqual(actions("copied"), [[], []]);
  assert.deepEqual(actions("failed", { reason: "x" }), [[], ["retry"]]);
  assert.deepEqual(actions("failed", { reason: "x", retryAt: 1000 }), [[], []]);
  assert.deepEqual(actions("current"), [[], ["notes", "retry"]]);
  assert.deepEqual(actions("unknown-build"), [[], ["notes"]]);
  assert.deepEqual(actions("newer", { latest: "0.24.0" }), [["copy"], ["copy", "notes", "retry"]]);
  assert.deepEqual(actions("newer", { latest: "0.24.0", installation: UNKNOWN }), [["guide"], ["guide", "notes", "retry"]]);
});

// ---------- The controller ----------

function harness({ replies = ["0.24.0"], installations = [HOMEBREW], env = { DISPLAY: ":0" }, target = {},
  runHelper = async () => {}, running = "0.23.0" } = {}) {
  const clock = { at: 1_000_000, wall: 0, timers: new Map(), id: 0 };
  const seen = { requests: [], helpers: [], signals: [], changes: 0, detections: 0 };
  const pane = { interactive: true, host: "github.com", repository: "acme/widget", setupProblem: false, ...target };
  const updates = createUpdateController({
    running, env, platform: "linux", target: () => pane, onChange: () => { seen.changes += 1; },
    fetchImpl: (_url, { signal }) => {
      const reply = replies[Math.min(seen.requests.length, replies.length - 1)];
      seen.requests.push(clock.at);
      seen.signals.push(signal);
      if (typeof reply === "function") return reply(signal);
      return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(manifest(reply));
    },
    detect: () => installations[Math.min(seen.detections++, installations.length - 1)],
    runHelper: (argv, options) => { seen.helpers.push({ argv, ...options }); return runHelper(argv, options); },
    monotonic: () => clock.at, now: () => clock.at + clock.wall,
    setTimer: (callback, delay) => { clock.timers.set(++clock.id, { callback, due: clock.at + delay }); return clock.id; },
    clearTimer: (id) => clock.timers.delete(id),
  });
  const size = { width: 75, height: 18 };
  const paint = () => { updates.view(size); updates.paint(); };
  return { updates, seen, pane, clock, size, paint,
    text: () => plain(updates.view(size)).join("\n"),
    key: (input, key = {}) => { const used = updates.handleKey(input, key); paint(); return used; },
    advance: (ms) => {
      clock.at += ms;
      for (const [id, timer] of [...clock.timers]) if (timer.due <= clock.at) { clock.timers.delete(id); timer.callback(); }
    } };
}

const held = () => {
  const gate = {};
  gate.reply = new Promise((resolve) => { gate.release = (version) => resolve(manifest(version)); });
  return gate;
};

test("one lookup answers repeated keys, and the result replaces the loading text", async () => {
  const gate = held();
  const { updates, seen, key, text, paint } = harness({ replies: [() => gate.reply] });
  updates.open();
  paint();
  for (const input of ["U", "r", "r", "U", "\r"]) key(input);
  assert.match(text(), /^Checking for updates/);
  assert.equal(seen.requests.length, 1);
  gate.release("0.24.0");
  await flush();
  assert.match(text(), /^Update available\nPublished: v0\.24\.0\. You have v0\.23\.0\./);
});

test("an equal or older published version is not offered", async () => {
  for (const version of ["0.23.0", "0.22.9"]) {
    const { updates, key, text, paint, seen } = harness({ replies: [version] });
    updates.open();
    await flush();
    paint();
    assert.match(text(), new RegExp(`^Up to date\\nPublished: v${version.replaceAll(".", "\\.")}\\. You have v0\\.23\\.0\\.`));
    key("", { return: true });
    assert.deepEqual(seen.helpers, []);
  }
});

test("a build without a release version makes no request", () => {
  const { updates, seen, text } = harness({ running: "0.23.0-dev" });
  updates.open();
  assert.match(text(), /^Cannot compare this build\nYou have 0\.23\.0-dev\./);
  assert.deepEqual([seen.requests.length, seen.detections], [0, 0]);
});

test("a refused pane explains itself without a request or an installation check", () => {
  for (const options of [{ env: { GH_GLANCE_UPDATES: "off" } }, { target: { host: "tenant.ghe.com" } }, { target: { host: null } }]) {
    const { updates, seen, text } = harness(options);
    updates.open();
    assert.match(text(), /^Updates unavailable\nUpdates (off|require)/);
    assert.deepEqual([seen.requests.length, seen.detections], [0, 0]);
  }
});

test("closing cancels the lookup and a late reply changes nothing", async () => {
  const gate = held();
  const { updates, seen, key, paint, clock } = harness({ replies: [() => gate.reply] });
  updates.open();
  paint();
  assert.equal(key("", { escape: true }), true);
  assert.equal(updates.isOpen(), false);
  assert.equal(seen.signals[0].aborted, true);
  const changes = seen.changes;
  gate.release("0.24.0");
  await flush();
  assert.equal(seen.changes, changes);
  assert.equal(updates.view({ width: 75, height: 18 }), null);
  assert.equal(clock.timers.size, 0);
});

test("a pane waits 60 seconds between requests and says when it may retry", async () => {
  const { updates, seen, key, text, paint, advance } = harness({ replies: [new TypeError("offline"), "0.24.0"] });
  updates.open();
  await flush();
  paint();
  assert.match(text(), /^Update check unavailable\nCould not reach registry\.npmjs\.org\.\nr Retry after \d\d:\d\d:\d\d$/);
  key("r");
  key("", { escape: true });
  advance(1000);
  updates.open();
  paint();
  key("r");
  assert.equal(seen.requests.length, 1, "reopening is not a way around the gap");
  assert.match(text(), /Retry after/);
  const changes = seen.changes;
  advance(59_000);
  assert.ok(seen.changes > changes, "the panel must render again when a retry becomes possible");
  paint();
  assert.match(text(), /\nr Retry$/);
  key("r");
  await flush();
  assert.equal(seen.requests.length, 2);
  assert.match(text(), /^Update available/);
});

test("the offered retry works even when the wall clock moves", async () => {
  for (const jump of [3_600_000, -3_600_000]) {
    const { updates, seen, key, text, paint, advance, clock } = harness({ replies: [new TypeError("offline")] });
    updates.open();
    await flush();
    clock.wall += jump;
    paint();
    assert.match(text(), /r Retry after/);
    key("r");
    assert.equal(seen.requests.length, 1);
    advance(60_000);
    paint();
    assert.match(text(), /\nr Retry$/);
    key("r");
    assert.equal(seen.requests.length, 2);
  }
});

test("a failed recheck keeps today's result and names the failure", async () => {
  const { updates, key, text, paint, advance } = harness({ replies: ["0.24.0", new TypeError("offline")] });
  updates.open();
  await flush();
  advance(60_000);
  paint();
  key("r");
  await flush();
  assert.match(text(), /^Update available/);
  assert.match(text(), /The last check failed: Could not reach/);
  advance(24 * 60 * 60_000);
  assert.match(text(), /^Update check unavailable/);
});

test("losing the target cancels the lookup, and repository setup takes the pane back", async () => {
  const gate = held();
  const { updates, seen, pane, text } = harness({ replies: [() => gate.reply] });
  updates.open();
  pane.host = "tenant.ghe.com";
  updates.sync();
  assert.equal(seen.signals[0].aborted, true);
  assert.match(text(), /github\.com target/);
  gate.release("0.24.0");
  await flush();
  assert.match(text(), /github\.com target/);
  pane.setupProblem = true;
  updates.sync();
  assert.equal(updates.isOpen(), false);
});

test("an open panel stays readable past midnight and after its target becomes valid", async () => {
  const checked = harness();
  checked.updates.open();
  await flush();
  checked.advance(24 * 60 * 60_000);
  assert.match(checked.text(), /^Update check unavailable\nNothing was checked today\.\nr Retry$/);
  const corrected = harness({ target: { host: null } });
  corrected.updates.open();
  corrected.pane.host = "github.com";
  corrected.updates.sync();
  corrected.paint();
  assert.match(corrected.text(), /Nothing was checked today\.\nr Retry$/);
  corrected.key("r");
  await flush();
  assert.match(corrected.text(), /^Update available/);
  assert.match(corrected.text(), /brew upgrade gh-glance/);
});

test("a key acts only on what the terminal already shows", async () => {
  const { updates, seen, text, paint } = harness();
  updates.open();
  await flush();
  // The panel exists but no frame with it was written yet.
  assert.equal(updates.handleKey("", { return: true }), true);
  assert.equal(updates.handleKey("L", {}), true);
  assert.deepEqual(seen.helpers, []);
  paint();
  assert.match(text(), /> Copy command/);
  updates.handleKey("", { return: true });
  await flush();
  assert.equal(seen.helpers.length, 1);
});

test("a result that replaced the painted frame needs a new frame before Enter", async () => {
  const gate = held();
  const { updates, seen, paint } = harness({ replies: [() => gate.reply] });
  updates.open();
  paint();
  gate.release("0.24.0");
  await flush();
  updates.handleKey("", { return: true });
  await flush();
  assert.deepEqual(seen.helpers, []);
});

test("a key that moves nothing draws nothing", async () => {
  const { updates, seen, key, paint } = harness();
  updates.open();
  await flush();
  paint();
  const before = seen.changes;
  for (const input of ["j", "k", "x"]) key(input);
  key("", { pageUp: true });
  key("", { pageDown: true });
  assert.equal(seen.changes, before);
});

test("Copy sends the exact command once, confirms, then returns", async () => {
  let finish;
  const { updates, seen, key, text, paint, advance } = harness({ runHelper: () => new Promise((resolve) => { finish = resolve; }) });
  updates.open();
  await flush();
  paint();
  for (let press = 0; press < 5; press += 1) key("", { return: true });
  key("L");
  assert.equal(seen.helpers.length, 1);
  assert.deepEqual(seen.helpers[0].argv, ["xclip", "-selection", "clipboard"]);
  assert.equal(seen.helpers[0].input, "brew upgrade gh-glance");
  finish();
  await flush();
  assert.match(text(), /^Command copied/);
  advance(1499);
  assert.equal(updates.isOpen(), true);
  advance(1);
  assert.equal(updates.isOpen(), false);
});

test("a held key never reaches the tab after the panel closes", async () => {
  const { updates, key, paint, advance, clock } = harness();
  updates.open();
  await flush();
  paint();
  key("", { return: true });
  await flush();
  for (let repeat = 0; repeat < 60; repeat += 1) {
    advance(33);
    assert.equal(key("", { return: true }), true, `repeat ${repeat}`);
  }
  assert.equal(updates.isOpen(), false);
  // Another key is the user's own, and so is the same key after a pause.
  assert.equal(key("j"), false);
  clock.at += 251;
  assert.equal(key("", { return: true }), false);
  updates.open();
  paint();
  key("", { escape: true });
  // Some desktops wait up to 660 ms before a held key repeats.
  advance(900);
  assert.equal(key("", { escape: true }), true, "a held Esc must not quit the dashboard");
  advance(40);
  assert.equal(key("", { escape: true }), true);
  clock.at += 251;
  assert.equal(key("", { escape: true }), false, "separate presses are not swallowed one after another");
});

test("another key ends the hold, so a second Esc is the user's own", async () => {
  const { updates, key, paint, advance } = harness();
  updates.open();
  await flush();
  paint();
  key("", { escape: true });
  advance(100);
  assert.equal(key("w"), false);
  advance(100);
  assert.equal(key("", { escape: true }), false);
});

test("a key held while repository setup takes the pane back stays with the panel", async () => {
  const { updates, pane, key, paint } = harness();
  updates.open();
  await flush();
  paint();
  key("x");
  key("", { return: true });
  pane.setupProblem = true;
  updates.sync();
  assert.equal(updates.isOpen(), false);
  assert.equal(key("", { return: true }), true, "a held Enter must not start gh repo create");
});

test("a failed copy keeps the command visible and Enter retries it", async () => {
  let fail = true;
  const { updates, seen, key, text, paint } = harness({ runHelper: async () => { if (fail) throw new Error("secret detail"); } });
  updates.open();
  await flush();
  paint();
  key("", { return: true });
  await flush();
  paint();
  assert.match(text(), /Could not copy\. Press Enter to retry/);
  assert.match(text(), /brew upgrade gh-glance/);
  assert.doesNotMatch(text(), /secret/);
  fail = false;
  key("", { return: true });
  await flush();
  assert.equal(seen.helpers.length, 2);
  assert.match(text(), /^Command copied/);
});

test("without a display there is no helper to run, and the command stays visible", async () => {
  const { updates, seen, key, text, paint } = harness({ env: {} });
  updates.open();
  await flush();
  paint();
  key("", { return: true });
  await flush();
  assert.deepEqual(seen.helpers, []);
  assert.match(text(), /Could not copy/);
  assert.match(text(), /brew upgrade gh-glance/);
});

test("Copy stops when the installation changed, until the new command is on the screen", async () => {
  const { updates, seen, text, paint } = harness({ installations: [HOMEBREW, NPM] });
  updates.open();
  await flush();
  paint();
  // Two presses reach the panel before the frame with the other command.
  updates.handleKey("", { return: true });
  updates.handleKey("", { return: true });
  await flush();
  assert.deepEqual(seen.helpers, []);
  assert.match(text(), /The installation changed[^]*npm update -g gh-glance/);
  paint();
  updates.handleKey("", { return: true });
  await flush();
  assert.equal(seen.helpers[0].input, "npm update -g gh-glance");
});

test("the links are fixed, and the guide is offered only without a known installer", async () => {
  const opened = async (installation, input, runHelper) => {
    const { updates, seen, key, text, paint } = harness({ installations: [installation], runHelper });
    updates.open();
    await flush();
    paint();
    key(input);
    await flush();
    return { urls: seen.helpers.map(({ argv }) => argv.at(-1)), text: text() };
  };
  const releases = "https://github.com/juan294/gh-glance/releases";
  const guide = "https://github.com/juan294/gh-glance/blob/main/docs/user-manual.md#install";
  assert.deepEqual((await opened(HOMEBREW, "L")).urls, [releases]);
  assert.deepEqual((await opened(HOMEBREW, "I")).urls, []);
  assert.deepEqual((await opened(UNKNOWN, "I")).urls, [guide]);
  assert.doesNotMatch((await opened(UNKNOWN, "x")).text, /brew upgrade|npm update/);
  const failed = await opened(UNKNOWN, "I", async () => { throw new Error("no browser"); });
  assert.match(failed.text.replace(/\n/g, ""), /Could not open a browser\. Press I to retry, or open:https:\/\/github\.com\/juan294\/gh-glance\/blob\/main\/docs\/user-manual\.md#install/);
});

test("a check that ends around a copy leaves the confirmation as it is", async () => {
  for (const [latest, copiedFirst] of [["0.24.0", true], ["0.25.0", true], ["0.23.0", false], ["0.24.0", false]]) {
    const reply = held();
    let copied;
    const { updates, clock, key, text, paint, advance } = harness({ replies: ["0.24.0", () => reply.reply],
      runHelper: () => new Promise((resolve) => { copied = resolve; }) });
    updates.open();
    await flush();
    paint();
    advance(60_000);
    paint();
    key("", { return: true });
    key("r");
    const steps = [async () => { copied(); await flush(); }, async () => { reply.release(latest); await flush(); paint(); }];
    for (const step of copiedFirst ? steps : steps.toReversed()) await step();
    paint();
    assert.match(text(), /^Command copied\n {2}brew upgrade gh-glance$/, `${latest} ${copiedFirst}`);
    advance(1_500);
    assert.equal(updates.isOpen(), false);
    assert.equal(clock.timers.size, 0);
  }
});

test("closing or disposing stops a helper and leaves no timer", async () => {
  for (const stop of [(updates) => updates.handleKey("", { escape: true }), (updates) => updates.dispose()]) {
    const { updates, seen, key, paint, clock } = harness({ runHelper: () => new Promise(() => {}) });
    updates.open();
    await flush();
    paint();
    key("", { return: true });
    stop(updates);
    assert.equal(seen.helpers[0].signal.aborted, true);
    assert.equal(clock.timers.size, 0);
  }
  const { updates, seen } = harness();
  updates.dispose();
  updates.open();
  assert.equal(updates.isOpen(), false);
  assert.equal(seen.requests.length, 0);
});

// ---------- The shared record ----------

const NOON = new Date(2026, 11, 26, 12, 0, 0).getTime();
const DAY = 24 * 60 * 60_000;
const stateFile = (root) => join(root, "gh-glance/updates/state.json");

// A configuration directory with a gh-glance folder, and a store on it.
function sharedRecord(t, options = {}) {
  const root = temporary(t);
  mkdirSync(join(root, "gh-glance"), { mode: 0o700 });
  const path = stateFile(root);
  return { root, path, store: createUpdateStore({ path, ...options }),
    seed(change = {}, mode = 0o600) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const text = typeof change === "string" ? change : `${JSON.stringify({ ...emptyUpdateState(), ...change })}\n`;
      writeFileSync(path, text, { mode });
      chmodSync(path, mode);
      return text;
    },
    saved: () => JSON.parse(readFileSync(path, "utf8")) };
}
const found = (version, checkedAt = NOON) => ({ latest: { version, checkedAt },
  attempt: { uuid: randomUUID(), start: checkedAt, state: "ok" } });

test("a missing record is empty, and only a change creates private files", (t) => {
  const { root, path, store } = sharedRecord(t);
  assert.deepEqual(store.read(), { fault: null, record: emptyUpdateState() });
  assert.equal(existsSync(dirname(path)), false, "reading creates nothing");
  assert.equal(store.update(() => ({ due: false })).status, "unchanged");
  assert.equal(existsSync(path), false);
  const next = { ...emptyUpdateState(), skippedVersion: "0.24.0" };
  assert.equal(store.update(() => ({ next })).status, "saved");
  assert.deepEqual(store.read(), { fault: null, record: next });
  assert.equal(statSync(dirname(path)).mode & 0o777, 0o700);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dirname(path)), ["state.json"], "no lock or temporary file stays");
  assert.deepEqual(readdirSync(join(root, "gh-glance")), ["updates"]);
  const missing = createUpdateStore({ path: stateFile(join(root, "new")) });
  assert.equal(missing.update(() => ({ next })).status, "saved", "a new user has no gh-glance folder yet");
});

test("a record that cannot be trusted is reported and left as it was", (t) => {
  const good = { ...emptyUpdateState(), ...found("0.24.0") };
  const cases = {
    "not JSON": ["{", "damaged"],
    "empty file": ["", "damaged"],
    "an extra field": [{ command: "rm" }, "damaged"],
    "a version with a suffix": [{ skippedVersion: "0.24.0-rc.1" }, "damaged"],
    "a negative time": [{ prompted: -1 }, "damaged"],
    "a time outside the calendar": [{ remindAfter: 8.64e15 + 1 }, "damaged"],
    "an unknown attempt state": [{ attempt: { ...good.attempt, state: "maybe" } }, "damaged"],
    "an attempt without an id": [{ attempt: { start: 1, state: "ok" } }, "damaged"],
    "an older schema": [{ version: 0 }, "damaged"],
    "more than 4 KiB": [`${JSON.stringify(good)}${" ".repeat(4096)}`, "damaged"],
    "a later schema": [{ version: 2, extra: true }, "newer"],
  };
  for (const [name, [content, fault]] of Object.entries(cases)) {
    const { path, store, seed } = sharedRecord(t);
    const bytes = seed(content);
    assert.deepEqual(store.read(), { fault, record: null }, name);
    assert.deepEqual(store.update(() => assert.fail("must not decide")), { ok: true, status: "fault", fault }, name);
    assert.equal(readFileSync(path, "utf8"), bytes, name);
    assert.deepEqual(readdirSync(dirname(path)), ["state.json"], name);
  }
});

test("links, foreign permissions and special files are refused, not repaired", async (t) => {
  const refused = (box, name) => {
    assert.equal(box.store.read().fault, "unsafe", name);
    assert.equal(box.store.update(() => assert.fail("must not decide")).fault, "unsafe", name);
  };
  const mode = (path) => statSync(path).mode & 0o777;
  const linked = sharedRecord(t);
  mkdirSync(dirname(linked.path), { mode: 0o700 });
  writeFileSync(join(linked.root, "elsewhere"), "{}", { mode: 0o600 });
  symlinkSync(join(linked.root, "elsewhere"), linked.path);
  refused(linked, "a linked record");
  assert.equal(readFileSync(join(linked.root, "elsewhere"), "utf8"), "{}");

  const folder = sharedRecord(t);
  mkdirSync(join(folder.root, "other"), { mode: 0o700 });
  symlinkSync(join(folder.root, "other"), dirname(folder.path));
  refused(folder, "a linked folder");
  assert.deepEqual(readdirSync(join(folder.root, "other")), []);

  const open = sharedRecord(t);
  open.seed({});
  chmodSync(dirname(open.path), 0o755);
  refused(open, "a folder others can read");
  assert.equal(mode(dirname(open.path)), 0o755);

  const shared = sharedRecord(t);
  chmodSync(join(shared.root, "gh-glance"), 0o770);
  refused(shared, "a configuration folder others can write");
  assert.equal(mode(join(shared.root, "gh-glance")), 0o770);

  const readable = sharedRecord(t);
  readable.seed({}, 0o644);
  refused(readable, "a record others can read");
  assert.equal(mode(readable.path), 0o644);

  const pipe = sharedRecord(t);
  mkdirSync(dirname(pipe.path), { mode: 0o700 });
  await run("mkfifo", ["-m", "600", pipe.path]);
  refused(pipe, "a named pipe");
});

test("a lock name that is not a small private file stops the change before the lock reads it", (t) => {
  for (const suffix of [".lock", ".lock.recovery-1", ".lock.quarantine-1"]) {
    const { root, path, store, seed } = sharedRecord(t);
    const bytes = seed({ skippedVersion: "0.24.0" });
    writeFileSync(join(root, "victim"), "keep", { mode: 0o644 });
    symlinkSync(join(root, "victim"), `${path}${suffix}`);
    assert.equal(store.update(() => assert.fail("must not decide")).fault, "unsafe", suffix);
    assert.equal(readFileSync(join(root, "victim"), "utf8"), "keep");
    assert.equal(statSync(join(root, "victim")).mode & 0o777, 0o644);
    assert.equal(readFileSync(path, "utf8"), bytes);
  }
});

test("a live lock is reported as busy, and the lock of a dead process is recovered", async (t) => {
  const { path, store, seed, saved } = sharedRecord(t);
  seed({});
  const lock = (pid) => writeFileSync(`${path}.lock`, JSON.stringify({ pid, nonce: randomUUID() }), { mode: 0o600 });
  const next = { ...emptyUpdateState(), skippedVersion: "0.24.0" };
  lock(process.pid);
  assert.deepEqual(store.update(() => assert.fail("must not decide")), { status: "busy" });
  assert.equal(saved().skippedVersion, null);
  const child = spawn(process.execPath, ["--version"], { stdio: "ignore" });
  await new Promise((resolve) => { child.once("exit", resolve); });
  lock(child.pid);
  assert.equal(store.update(() => ({ next })).status, "saved");
  assert.equal(saved().skippedVersion, "0.24.0");
  assert.deepEqual(readdirSync(dirname(path)), ["state.json"]);
});

test("a temporary name that is taken or replaced keeps the other file and the record", (t) => {
  const uuid = randomUUID();
  const next = { ...emptyUpdateState(), skippedVersion: "0.24.0" };
  const taken = sharedRecord(t, { uuid: () => uuid });
  const bytes = taken.seed({});
  writeFileSync(`${taken.path}.${uuid}.tmp`, "foreign", { mode: 0o600 });
  assert.equal(taken.store.update(() => ({ next })).fault, "unwritable");
  assert.equal(readFileSync(`${taken.path}.${uuid}.tmp`, "utf8"), "foreign");
  assert.equal(readFileSync(taken.path, "utf8"), bytes);

  const replaced = sharedRecord(t, { observe(temporary) {
    renameSync(temporary, `${temporary}.moved`);
    writeFileSync(temporary, "foreign", { mode: 0o600 });
  } });
  replaced.seed({});
  assert.equal(replaced.store.update(() => ({ next })).fault, "unwritable");
  const [name] = readdirSync(dirname(replaced.path)).filter((entry) => entry.endsWith(".tmp"));
  assert.equal(readFileSync(join(dirname(replaced.path), name), "utf8"), "foreign");
  assert.equal(replaced.saved().skippedVersion, null);

  const failing = sharedRecord(t, { observe() { throw new Error("disk full"); } });
  failing.seed({});
  assert.equal(failing.store.update(() => ({ next })).fault, "unwritable");
  assert.deepEqual(readdirSync(dirname(failing.path)), ["state.json"], "its own temporary file is removed");
});

test("a record or folder that is read-only stays as it is and says so", { skip: process.getuid?.() === 0 }, (t) => {
  for (const [name, mode, writable] of [["folder", 0o500, 0o700], ["record", 0o400, 0o600]]) {
    const { path, store, seed } = sharedRecord(t);
    const bytes = seed({});
    const target = name === "folder" ? dirname(path) : path;
    chmodSync(target, mode);
    try {
      assert.equal(store.read().fault, null);
      assert.equal(store.update((record) => ({ next: record })).fault, "unwritable", name);
      assert.equal(readFileSync(path, "utf8"), bytes);
      assert.equal(statSync(target).mode & 0o777, mode, "the permissions stay as they were");
    } finally { chmodSync(target, writable); }
  }
});

// ---------- Days and decisions on the record ----------

test("a day is the user's local calendar day, also when it has 23 or 25 hours", (t) => {
  const zone = process.env.TZ;
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  process.env.TZ = "Europe/Madrid";
  const at = (text) => new Date(text).getTime();
  for (const [date, hours] of [["2027-03-28", 23], ["2026-10-25", 25], ["2026-12-26", 24]]) {
    const start = at(`${date}T00:00:00`);
    assert.equal(nextLocalMidnight(start) - start, hours * 3_600_000, date);
    const late = nextLocalMidnight(start) - 1;
    const record = { ...emptyUpdateState(), ...found("0.24.0", start) };
    assert.equal(updateCheckDue(record, late), false, `${date} still has its check`);
    assert.equal(updateCheckDue(record, late + 1), true, `${date} is over`);
    const later = { ...record, remindAfter: nextLocalMidnight(start) };
    assert.deepEqual(claimUpdateReminder(later, { running: "0.23.0", at: late }), {});
  }
});

test("a check is due once a day, whatever happened to the last one", () => {
  const due = (attempt, latest = null) => updateCheckDue({ ...emptyUpdateState(), latest,
    attempt: attempt && { uuid: randomUUID(), ...attempt } }, NOON);
  assert.equal(due(null), true);
  for (const state of ["pending", "ok", "failed"]) {
    assert.equal(due({ start: NOON - 3_600_000, state }), false, state);
    assert.equal(due({ start: NOON - DAY, state }), true, `${state} yesterday`);
    assert.equal(due({ start: NOON + 3_600_000, state }), false, `${state} later today, after the clock moved back`);
    assert.equal(due({ start: NOON + DAY, state }), true, `${state} tomorrow`);
  }
  assert.equal(due({ start: NOON - DAY, state: "ok" }, { version: "0.24.0", checkedAt: NOON - 1 }), false);
  assert.equal(due({ start: NOON - DAY, state: "ok" }, { version: "0.24.0", checkedAt: NOON + 1 }), true,
    "a result from the future proves nothing");
});

test("a claim respects a live attempt and the shared minimum gap", () => {
  const uuid = randomUUID();
  const claim = (attempt, at, asked = true) => claimUpdateCheck({ ...emptyUpdateState(), skippedVersion: "0.24.0",
    prompted: 5, attempt: attempt && { uuid: randomUUID(), ...attempt } }, { asked, uuid, at }).next ?? null;
  assert.deepEqual(claim(null, NOON), { ...emptyUpdateState(), skippedVersion: "0.24.0", prompted: 5,
    attempt: { uuid, start: NOON, state: "pending" } });
  assert.equal(claim({ start: NOON - 9_999, state: "pending" }, NOON), null);
  assert.equal(claim({ start: NOON - 59_999, state: "failed" }, NOON), null);
  assert.ok(claim({ start: NOON - 60_000, state: "failed" }, NOON));
  assert.equal(claim({ start: NOON - 60_000, state: "failed" }, NOON, false), null, "today's automatic slot is used");
  assert.ok(claim({ start: NOON + 1, state: "pending" }, NOON), "a start in the future holds nothing back");
  const midnight = nextLocalMidnight(NOON);
  assert.equal(claim({ start: midnight - 1_000, state: "ok" }, midnight + 1_000, false), null, "the gap crosses midnight");
  assert.ok(claim({ start: midnight - 1_000, state: "ok" }, midnight + 59_000, false));
});

test("only the attempt that is still live can publish, and nothing else changes", () => {
  const uuid = randomUUID();
  const record = { ...emptyUpdateState(), latest: { version: "0.23.0", checkedAt: 1 }, skippedVersion: "0.24.0",
    attempt: { uuid, start: NOON, state: "pending" } };
  const finish = (change, options) => finishUpdateCheck({ ...record, ...change },
    { uuid, reply: { ok: true, version: "0.24.0" }, at: NOON + 9_999, ...options });
  assert.deepEqual(finish().next, { ...record, latest: { version: "0.24.0", checkedAt: NOON + 9_999 },
    attempt: { uuid, start: NOON, state: "ok" } });
  assert.deepEqual(finish({}, { reply: { ok: false, reason: "x" } }).next,
    { ...record, attempt: { uuid, start: NOON, state: "failed" } });
  assert.deepEqual(finish({}, { at: NOON + 10_000 }), { superseded: true });
  assert.deepEqual(finish({ attempt: { uuid: randomUUID(), start: NOON, state: "pending" } }), { superseded: true });
  assert.deepEqual(finish({ attempt: null }), { superseded: true });
});

test("a reminder is due once a day for one unanswered newer release of today", () => {
  const record = { ...emptyUpdateState(), ...found("0.24.0", NOON - 1) };
  const claim = (change, running, at) => claimUpdateReminder({ ...record, ...change }, { running, at });
  const due = (change = {}, running = "0.23.0", at = NOON) => claim(change, running, at).next !== undefined;
  assert.deepEqual(claim({}, "0.23.0", NOON), { next: { ...record, prompted: NOON } });
  assert.equal(due({}, "0.24.0"), false);
  assert.equal(due({}, "0.25.0"), false);
  assert.equal(due({ skippedVersion: "0.24.0" }), false);
  assert.equal(due({ skippedVersion: "0.23.5" }), true, "only that exact version was skipped");
  assert.equal(due({ remindAfter: nextLocalMidnight(NOON) }), false);
  assert.equal(due({ remindAfter: nextLocalMidnight(NOON) + 1 }), true, "a deferral past tomorrow is not credible");
  assert.equal(due({ prompted: NOON - 1 }), false);
  assert.equal(due({ prompted: NOON + 60_000 }), false, "the clock moved back a little");
  assert.equal(due({ prompted: NOON + DAY }), true);
  assert.equal(due({ prompted: NOON - DAY }), true);
  assert.equal(due({ attempt: { ...record.attempt, state: "failed" } }), false, "a failed refresh hides the menu");
  assert.equal(due({}, "0.23.0", NOON + DAY), false, "yesterday's result is not enough");
});

test("the last answer for the shown release wins", () => {
  const record = { ...emptyUpdateState(), ...found("0.24.0", NOON - 1) };
  const answer = (from, action, version = "0.24.0", at = NOON) => answerUpdateReminder(from, { action, version, at });
  const skipped = answer(record, "skip").next;
  assert.deepEqual([skipped.skippedVersion, skipped.remindAfter], ["0.24.0", null]);
  for (const action of ["later", "copy"]) {
    const deferred = answer(skipped, action).next;
    assert.deepEqual([deferred.skippedVersion, deferred.remindAfter], [null, nextLocalMidnight(NOON)]);
    assert.deepEqual([answer(deferred, "skip").next.skippedVersion, answer(deferred, "skip").next.remindAfter], ["0.24.0", null]);
  }
  assert.deepEqual(answer(record, "skip", "0.23.9"), { changed: true });
  assert.deepEqual(answer(record, "skip", "0.24.0", NOON + DAY), { changed: true });
});

// ---------- Several panes on one record ----------

// Panes share a clock, a calendar and the real record. `reply` answers npm.
function panes(t, { at = NOON, seed = null, reply = async () => "0.24.0" } = {}) {
  const box = sharedRecord(t);
  if (seed) box.seed(seed);
  const clock = { at, timers: new Map(), id: 0 };
  // Lets the clock pass one more millisecond after it was read `after` times.
  const tick = { after: Infinity };
  const now = () => { if (tick.after-- === 0) clock.at += 1; return clock.at; };
  const requests = [];
  const npm = { reply };
  const pane = ({ policy = "prompt", ready = true, running = "0.23.0", installation = HOMEBREW, store = createUpdateStore({ path: box.path }),
    runHelper = async () => {}, target = {}, start = true } = {}) => {
    const state = { ready, fault: false, touched: false };
    const place = { interactive: true, host: "github.com", repository: "acme/widget", setupProblem: false, ...target };
    const helpers = [];
    const updates = createUpdateController({
      running, platform: "linux", env: { DISPLAY: ":0", GH_GLANCE_UPDATES: policy }, target: () => place, store,
      status: () => state, touched: () => state.touched, detect: () => installation,
      runHelper: (argv, options) => { helpers.push(options.input); return runHelper(argv, options); },
      fetchImpl: async (_url, { signal }) => {
        requests.push({ at: clock.at, signal, locked: existsSync(`${box.path}.lock`) });
        return manifest(await npm.reply(requests.length));
      },
      monotonic: () => clock.at, now,
      setTimer: (callback, delay) => { clock.timers.set(++clock.id, { callback, due: clock.at + delay }); return clock.id; },
      clearTimer: (id) => clock.timers.delete(id),
    });
    // The request limit is real time. A pane left open would save its failed
    // check after the folder of the test is gone, and create that folder again.
    t.after(() => updates.dispose());
    const size = { width: 75, height: 18 };
    const view = () => updates.view(size);
    const paint = () => { view(); updates.paint(); };
    const self = { updates, state, place, helpers, view, paint, notice: () => updates.notice(), open: () => updates.isOpen(),
      text: () => plain(view()).join("\n"),
      async press(...inputs) {
        // A person reads a menu that opened by itself before answering it.
        if (updates.isOpen() && !self.answered) { paint(); clock.at += 500; }
        self.answered = true;
        for (const input of inputs) {
          paint();
          const special = { enter: { return: true }, escape: { escape: true }, down: { downArrow: true }, up: { upArrow: true } }[input];
          if (input === "U") updates.open();
          else updates.handleKey(special ? "" : input, special ?? {});
          await flush();
        }
        paint();
      } };
    if (start) updates.sync();
    return self;
  };
  const advance = async (ms) => {
    // In steps, so that a timer armed by another timer also fires in order.
    const until = clock.at + ms;
    for (;;) {
      const next = Math.min(...[...clock.timers.values()].map(({ due }) => due));
      if (next > until) break;
      clock.at = Math.max(clock.at, next);
      for (const [id, timer] of [...clock.timers]) if (timer.due <= clock.at) { clock.timers.delete(id); timer.callback(); }
      await flush();
    }
    clock.at = until;
    await flush();
  };
  return { ...box, clock, tick, requests, npm, pane, advance };
}
const gate = () => { const door = {}; door.wait = new Promise((resolve) => { door.open = resolve; }); return door; };

test("two new panes share one request, one menu and one notice", async (t) => {
  const door = gate();
  const { pane, requests, advance, saved } = panes(t, { reply: () => door.wait });
  const both = [pane(), pane()];
  await flush();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].locked, false, "no lock is held during the request");
  assert.deepEqual(both.map((one) => one.notice()), [null, null]);
  door.open("0.24.0");
  await flush();
  await advance(250);
  assert.equal(requests.length, 1);
  assert.deepEqual(both.map((one) => one.notice()), ["0.24.0", "0.24.0"]);
  assert.equal(both.filter((one) => one.open()).length, 1);
  assert.equal(saved().prompted !== null, true);
  const shown = both.find((one) => one.open());
  assert.match(shown.text(), /Update available[^]*> Copy command\n {2}Remind me tomorrow\n {2}Skip this version$/);
  assert.match(shown.text(), /GH_GLANCE_UPDATES=notify/);
  await shown.press("escape");
  assert.equal(shown.open(), false);
  assert.equal(shown.notice(), "0.24.0", "the footer keeps the notice");
});

test("no menu opens after a key, and an equal release shows nothing", async (t) => {
  const busy = panes(t);
  const typed = [busy.pane({ start: false }), busy.pane({ start: false })];
  for (const one of typed) { one.state.touched = true; one.updates.sync(); }
  await flush();
  await busy.advance(8_000);
  assert.deepEqual(typed.map((one) => [one.open(), one.notice()]), [[false, "0.24.0"], [false, "0.24.0"]]);
  assert.equal(busy.saved().prompted, null, "nothing was claimed");
  const equal = panes(t, { reply: async () => "0.23.0" });
  const quiet = [equal.pane(), equal.pane()];
  await flush();
  await equal.advance(8_000);
  assert.deepEqual(quiet.map((one) => [one.open(), one.notice()]), [[false, null], [false, null]]);
  assert.equal(equal.requests.length, 1);
});

test("separate configuration roots do not hold each other back", async (t) => {
  const [one, two] = [panes(t), panes(t)];
  const shown = [one.pane(), two.pane()];
  await flush();
  assert.deepEqual([one.requests.length, two.requests.length], [1, 1]);
  assert.deepEqual(shown.map((pane) => pane.open()), [true, true]);
});

test("the menu waits for a confirmed tab and an answer, but not longer than eight seconds", async (t) => {
  const late = panes(t);
  const slow = late.pane({ ready: false });
  await flush();
  assert.equal(slow.open(), false);
  await late.advance(7_999);
  slow.state.ready = true;
  slow.updates.sync();
  await flush();
  assert.equal(slow.open(), true);

  const over = panes(t);
  const missed = over.pane({ ready: false });
  await over.advance(8_001);
  missed.state.ready = true;
  missed.updates.sync();
  await flush();
  await over.advance(60 * 60_000);
  assert.equal(missed.open(), false);
  assert.equal(over.saved().prompted, null);
  assert.equal(missed.notice(), "0.24.0");

  for (const [after, opens] of [[7_999, true], [8_001, false]]) {
    const door = gate();
    const box = panes(t, { reply: () => door.wait });
    const one = box.pane();
    await box.advance(after);
    door.open("0.24.0");
    await flush();
    assert.equal(one.open(), opens, `an answer after ${after} ms`);
    assert.equal(box.saved().prompted !== null, opens);
    assert.equal(one.notice(), "0.24.0");
  }
});

test("a fault or a key during startup ends the chance for good", async (t) => {
  for (const disturb of [(one) => { one.state.fault = true; }, (one) => { one.state.touched = true; }]) {
    const { pane, saved } = panes(t);
    const one = pane({ ready: false });
    await flush();
    disturb(one);
    one.updates.sync();
    Object.assign(one.state, { ready: true, fault: false, touched: false });
    one.updates.sync();
    await flush();
    assert.equal(one.open(), false);
    assert.equal(saved().prompted, null);
  }
});

test("a key that arrives while the menu is claimed stays with the tab, and the claim stays spent", async (t) => {
  const box = panes(t);
  const real = createUpdateStore({ path: box.path });
  const one = box.pane({ store: { ...real, update(decide) {
    const outcome = real.update(decide);
    if (outcome.record?.prompted) one.state.touched = true;
    return outcome;
  } } });
  await flush();
  assert.equal(one.open(), false);
  assert.notEqual(box.saved().prompted, null);
  assert.equal(one.notice(), "0.24.0");
  const next = box.pane();
  await flush();
  assert.equal(next.open(), false, "no other pane shows it today");
});

test("a failed check uses the day's slot, and r may ask again after a minute", async (t) => {
  const box = panes(t, { reply: async () => { throw new TypeError("offline"); } });
  const [one, two] = [box.pane(), box.pane()];
  await flush();
  await box.advance(2 * 60 * 60_000);
  assert.equal(box.requests.length, 1);
  assert.deepEqual([one.notice(), two.notice()], [null, null]);
  await two.press("U");
  assert.equal(box.requests.length, 2, "U asks when there is no result of today");
  assert.match(two.text(), /Could not reach registry\.npmjs\.org\.\nr Retry after/);
  await one.press("U");
  assert.match(one.text(), /npm gave no usable answer\.\nr Retry after/);
  box.npm.reply = async () => "0.24.0";
  await box.advance(60_000);
  await one.press("r");
  assert.equal(box.requests.length, 3);
  assert.match(one.text(), /^Update available/);
  await two.press("escape", "U");
  assert.equal(box.requests.length, 3, "a result of today is shown at once");
  assert.match(two.text(), /^Update available/);
});

test("a new day brings one new check, at midnight or when the gap ends", async (t) => {
  const midnight = nextLocalMidnight(NOON);
  const box = panes(t);
  const quiet = [box.pane({ policy: "notify" }), box.pane({ policy: "notify" })];
  await flush();
  box.npm.reply = async () => "0.24.1";
  await box.advance(midnight - NOON + 250);
  assert.equal(box.requests.length, 2);
  assert.equal(box.requests[1].at, midnight);
  await box.advance(1_000);
  assert.deepEqual(quiet.map((one) => one.notice()), ["0.24.1", "0.24.1"]);
  const near = panes(t, { at: midnight - 10_000 });
  near.pane({ policy: "notify" });
  await flush();
  await near.advance(59_999);
  assert.equal(near.requests.length, 1);
  await near.advance(1);
  assert.deepEqual(near.requests.map(({ at }) => at), [midnight - 10_000, midnight + 50_000]);
});

test("a pane learns about another pane's later result within an hour, without a menu", async (t) => {
  const box = panes(t, { seed: found("0.23.0", NOON - 3_600_000) });
  const [one, two] = [box.pane(), box.pane()];
  await flush();
  assert.equal(box.requests.length, 0);
  await one.press("U", "r");
  assert.equal(box.requests.length, 1);
  assert.equal(two.notice(), null);
  await box.advance(60 * 60_000);
  assert.equal(two.notice(), "0.24.0");
  assert.equal(two.open(), false);
  assert.equal(box.requests.length, 1);
});

test("a pane that joins another check says so and reads its answer", async (t) => {
  const door = gate();
  const box = panes(t, { reply: () => door.wait });
  box.pane();
  await flush();
  const other = box.pane();
  await other.press("U");
  assert.match(other.text(), /^Checking in another pane/);
  await other.press("r");
  door.open("0.24.0");
  await flush();
  assert.match(other.text(), /^Checking in another pane/);
  await box.advance(250);
  assert.match(other.text(), /^Update available/);
  assert.equal(box.requests.length, 1);
});

test("Esc stops a lookup the panel started, and keeps one that was running already", async (t) => {
  const box = panes(t, { reply: () => new Promise(() => {}) });
  const one = box.pane();
  await one.press("U");
  assert.match(one.text(), /^Checking for updates/);
  await one.press("escape");
  assert.equal(box.requests[0].signal.aborted, false);
  const manual = panes(t, { seed: { attempt: { uuid: randomUUID(), start: NOON - 60_000, state: "failed" } },
    reply: () => new Promise(() => {}) });
  const asked = manual.pane();
  await asked.press("U");
  assert.equal(manual.requests.length, 1);
  await asked.press("escape");
  assert.equal(manual.requests[0].signal.aborted, true);
  assert.equal(manual.saved().attempt.state, "pending", "the slot stays used");
});

test("a writer that vanished holds others back for ten seconds, and a late one publishes nothing", async (t) => {
  const door = gate();
  const box = panes(t, { reply: () => door.wait });
  const slow = box.pane({ policy: "notify" });
  await flush();
  // The machine slept: the request deadline never fired, but the claim expired.
  box.clock.at += 61_000;
  const other = box.pane({ policy: "notify" });
  box.npm.reply = async () => "0.24.1";
  await other.press("U");
  assert.equal(box.requests.length, 2);
  assert.equal(box.saved().latest.version, "0.24.1");
  door.open("0.24.0");
  await flush();
  assert.equal(box.saved().latest.version, "0.24.1");
  assert.equal(slow.notice(), "0.24.1");
});

// ---------- Reminder answers ----------

const TOMORROW = nextLocalMidnight(NOON);
const answers = ({ skippedVersion, remindAfter }) => [skippedVersion, remindAfter];

test("each answer is saved, closes the menu and keeps the footer", async (t) => {
  for (const [keys, expected] of [
    [["escape"], [null, TOMORROW]],
    [["down", "enter"], [null, TOMORROW]],
    [["down", "down", "enter"], ["0.24.0", null]],
    [["enter"], [null, TOMORROW]],
  ]) {
    const box = panes(t);
    const one = box.pane();
    await flush();
    await one.press(...keys);
    assert.deepEqual(answers(box.saved()), expected, keys.join());
    if (keys.length === 1 && keys[0] === "enter") {
      assert.deepEqual(one.helpers, ["brew upgrade gh-glance"]);
      assert.match(one.text(), /^Command copied/);
      await box.advance(1_500);
    }
    assert.equal(one.open(), false, keys.join());
    assert.equal(one.notice(), "0.24.0");
    const next = box.pane();
    await flush();
    assert.equal(next.open(), false);
  }
});

test("a key meant for the tab does not answer a menu that just opened by itself", async (t) => {
  const key = { enter: ["", { return: true }], down: ["", { downArrow: true }], escape: ["", { escape: true }], j: ["j", {}], l: ["L", {}] };
  const start = async () => {
    const box = panes(t);
    const one = box.pane();
    await flush();
    assert.equal(one.open(), true);
    return { box, one, send: async (name) => { assert.equal(one.updates.handleKey(...key[name]), true); await flush(); } };
  };
  const { box, one, send } = await start();
  // The time counts from the first frame of the menu, not from its opening or an earlier frame.
  one.updates.paint();
  await box.advance(300);
  one.paint();
  const before = one.text();
  for (const wait of [0, 250, 249]) {
    await box.advance(wait);
    for (const name of ["j", "down", "l", "enter"]) await send(name);
    one.updates.click("skip");
    await flush();
    one.paint();
    assert.equal(one.text(), before, `${wait}`);
  }
  assert.deepEqual([one.helpers, answers(box.saved())], [[], [null, null]]);
  await box.advance(1);
  await send("enter");
  assert.deepEqual(one.helpers, ["brew upgrade gh-glance"]);
  const other = await start();
  other.one.paint();
  await other.send("escape");
  assert.equal(other.one.open(), false, "Esc always leaves the menu");
  const asked = await start();
  asked.one.paint();
  await asked.send("escape");
  asked.one.updates.open();
  asked.one.paint();
  await asked.send("enter");
  assert.deepEqual(asked.one.helpers, ["brew upgrade gh-glance"], "U was a request, so the panel answers at once");
});

test("a panel opened with U offers the same answers without the explanation, also after a skip", async (t) => {
  const box = panes(t, { seed: { ...found("0.24.0"), skippedVersion: "0.24.0" } });
  const one = box.pane();
  await flush();
  assert.equal(one.open(), false);
  await one.press("U");
  assert.match(one.text(), /> Copy command\n {2}Remind me tomorrow\n {2}Skip this version$/);
  assert.doesNotMatch(one.text(), /GH_GLANCE_UPDATES/);
  await one.press("escape");
  assert.deepEqual(answers(box.saved()), [null, TOMORROW], "the last answer wins");
});

test("an unknown installer keeps the guide on I and still offers the answers", async (t) => {
  const box = panes(t);
  const one = box.pane({ installation: UNKNOWN });
  await flush();
  assert.match(one.text(), /I Installation guide[^]*> Remind me tomorrow\n {2}Skip this version$/);
  await one.press("down", "enter");
  assert.deepEqual(answers(box.saved()), ["0.24.0", null]);
});

test("Esc saves nothing where no reminder is offered", async (t) => {
  const current = panes(t, { reply: async () => "0.23.0" });
  const checking = panes(t, { reply: () => new Promise(() => {}) });
  const failed = panes(t, { reply: async () => { throw new TypeError("offline"); } });
  for (const box of [current, checking, failed]) {
    const one = box.pane();
    await flush();
    await one.press("U");
    const before = readFileSync(box.path, "utf8");
    await one.press("escape");
    assert.equal(one.open(), false);
    assert.equal(readFileSync(box.path, "utf8"), before);
  }
});

test("Esc before the first frame of the panel answers nothing", async (t) => {
  const box = panes(t);
  const one = box.pane();
  await flush();
  assert.equal(one.open(), true);
  one.updates.handleKey("", { escape: true });
  await flush();
  assert.equal(one.open(), false);
  assert.deepEqual(answers(box.saved()), [null, null]);
});

test("a copy that fails still postpones the reminder, once", async (t) => {
  const box = panes(t);
  let writes = 0;
  const real = createUpdateStore({ path: box.path });
  const one = box.pane({ runHelper: async () => { throw new Error("no clipboard"); },
    store: { ...real, update(decide) { const outcome = real.update(decide); writes += outcome.status === "saved"; return outcome; } } });
  await flush();
  const before = writes;
  await one.press("enter");
  assert.match(one.text(), /Could not copy\. Press Enter to retry/);
  assert.deepEqual(answers(box.saved()), [null, TOMORROW]);
  await one.press("enter");
  assert.equal(one.helpers.length, 2);
  await one.press("escape");
  assert.equal(one.open(), false);
  assert.equal(writes, before + 1, "neither the retry nor Esc saves again");
});

test("opposite answers in two panes: the last one saved wins", async (t) => {
  const box = panes(t, { seed: { ...found("0.24.0"), prompted: NOON } });
  const [one, two] = [box.pane(), box.pane()];
  await one.press("U");
  await two.press("U");
  await one.press("down", "down", "enter");
  assert.deepEqual(answers(box.saved()), ["0.24.0", null]);
  await two.press("down", "enter");
  assert.deepEqual(answers(box.saved()), [null, TOMORROW]);
});

test("an answer never applies to a release that was not on the screen", async (t) => {
  for (const key of ["escape", "enter"]) {
    const box = panes(t, { seed: { ...found("0.24.0", NOON - 120_000), prompted: NOON } });
    const [one, two] = [box.pane(), box.pane()];
    await one.press("U");
    box.npm.reply = async () => "0.24.1";
    await two.press("U", "r");
    assert.match(one.text(), /v0\.24\.0/);
    const before = readFileSync(box.path, "utf8");
    await one.press(key);
    assert.equal(one.open(), true, key);
    assert.match(one.text(), /The published version changed\. Read this again, then choose\.[^]*v0\.24\.1/);
    assert.equal(readFileSync(box.path, "utf8"), before);
    assert.deepEqual(one.helpers, []);
    await one.press(key);
    assert.deepEqual(answers(box.saved()), [null, TOMORROW]);
  }
});

test("an answer that cannot be saved keeps the choice, and Copy only leaves the reminder alone", async (t) => {
  const box = panes(t, { seed: { ...found("0.24.0"), skippedVersion: "0.24.0" } });
  const real = createUpdateStore({ path: box.path });
  let broken = true;
  const one = box.pane({ store: { ...real, update: (decide) => broken
    ? { ok: true, status: "fault", fault: "unwritable" } : real.update(decide) } });
  await one.press("U", "escape");
  assert.match(one.text(), /Reminder not saved\. Retry or Esc to close\.[^]*> Remind me tomorrow/);
  await one.press("escape");
  assert.equal(one.open(), false, "the second Esc closes without saving");
  assert.deepEqual(answers(box.saved()), ["0.24.0", null]);

  await one.press("U", "enter");
  assert.deepEqual(one.helpers, []);
  assert.match(one.text(), /Reminder not saved[^]*Copy only leaves the reminder unchanged\.[^]*> Copy command\n {2}Copy only\n/);
  await one.press("down", "enter");
  assert.deepEqual(one.helpers, ["brew upgrade gh-glance"]);
  assert.match(one.text(), /^Command copied/);
  assert.deepEqual(answers(box.saved()), ["0.24.0", null]);
  await box.advance(1_500);

  await one.press("U", "enter");
  broken = false;
  await one.press("enter");
  assert.equal(one.helpers.length, 2);
  assert.deepEqual(answers(box.saved()), [null, TOMORROW]);
});

test("a lock that is busy for a moment delays an answer, and one that stays busy refuses it", async (t) => {
  const box = panes(t, { seed: { ...found("0.24.0"), prompted: NOON } });
  const one = box.pane();
  await one.press("U");
  const lock = () => writeFileSync(`${box.path}.lock`, JSON.stringify({ pid: process.pid, nonce: randomUUID() }), { mode: 0o600 });
  lock();
  await one.press("escape");
  assert.equal(one.open(), true);
  await box.advance(25);
  rmSync(`${box.path}.lock`);
  await box.advance(100);
  assert.equal(one.open(), false);
  assert.deepEqual(answers(box.saved()), [null, TOMORROW]);
  await one.press("U");
  lock();
  await one.press("down", "down", "enter");
  await box.advance(375);
  assert.match(one.text(), /Reminder not saved/);
  assert.deepEqual(answers(box.saved()), [null, TOMORROW]);
});

test("a pane that lost the claim while the lock was busy follows without taking the lock", async (t) => {
  const box = panes(t);
  const store = createUpdateStore({ path: box.path });
  let locks = 0;
  const one = box.pane({ store: { ...store, update(decide) {
    locks += 1;
    if (locks > 1) return store.update(decide);
    // The winner commits its claim while this pane waits for the lock.
    box.seed({ attempt: { uuid: randomUUID(), start: NOON, state: "pending" } });
    return { status: "busy" };
  } } });
  await box.advance(25);
  assert.deepEqual([locks, box.requests.length], [1, 0]);
  box.seed(found("0.24.0", NOON + 100));
  await box.advance(225);
  assert.equal(one.notice(), "0.24.0", "it reads the answer of the winner");
});

test("an open panel that learns of another release asks for a new choice", async (t) => {
  const box = panes(t, { seed: { ...found("0.24.0"), prompted: NOON } });
  const one = box.pane();
  await one.press("U", "down", "down");
  assert.match(one.text(), /^> Skip this version$/m);
  box.seed({ ...found("0.24.1", NOON + 60_000), prompted: NOON });
  await box.advance(3_600_000);
  assert.match(one.text(), /The published version changed\. Read this again, then choose\./);
  assert.match(one.text(), /Published: v0\.24\.1\./);
  assert.match(one.text(), /^> Copy command$/m, "Enter no longer means Skip");
  // The same after the user asked for the check.
  await one.press("down");
  box.npm.reply = async () => "0.24.2";
  await one.press("r");
  assert.match(one.text(), /The published version changed.*\n[^]*v0\.24\.2[^]*^> Copy command$/m);
  await one.press("r");
  assert.deepEqual(answers(box.saved()), [null, null], "nothing was answered");
});

test("a change of release stays explained, also after a key, a helper or a failed save", async (t) => {
  const moved = /The published version changed\. Read this again, then choose\./;
  const later = { ...found("0.24.1", NOON + 60_000), prompted: NOON };
  // Enter arrives before the frame with the new release.
  const early = panes(t, { seed: { ...found("0.24.0"), prompted: NOON } });
  const first = early.pane();
  await first.press("U", "down", "down");
  first.paint();
  early.seed(later);
  await early.advance(3_600_000);
  first.updates.handleKey("", { return: true });
  await flush();
  assert.match(first.text(), moved);
  assert.deepEqual(answers(early.saved()), [null, null]);
  // A helper ends after the release changed.
  const opening = gate();
  const busy = panes(t, { seed: { ...found("0.24.0"), prompted: NOON } });
  const second = busy.pane({ runHelper: () => opening.wait });
  await second.press("U", "L");
  busy.seed(later);
  await busy.advance(3_600_000);
  opening.open();
  await flush();
  assert.match(second.text(), moved);
  // An answer for the earlier release could not be saved.
  const real = panes(t, { seed: { ...found("0.24.0"), prompted: NOON } });
  const store = createUpdateStore({ path: real.path });
  let broken = true;
  const third = real.pane({ store: { ...store, update: (decide) => broken ? { status: "fault", fault: "unwritable" } : store.update(decide) } });
  await third.press("U", "down", "down", "enter");
  assert.match(third.text(), /Reminder not saved/);
  broken = false;
  real.seed(later);
  await real.advance(3_600_000);
  assert.match(third.text(), moved);
  assert.doesNotMatch(third.text(), /Reminder not saved/);
  // The registry went back to the running version, so there is nothing to choose.
  const back = panes(t, { seed: { ...found("0.24.0"), prompted: NOON } });
  const fourth = back.pane();
  await fourth.press("U");
  back.seed({ ...found("0.23.0", NOON + 60_000), prompted: NOON });
  await back.advance(3_600_000);
  assert.match(fourth.text(), /^Up to date\nThe published version changed\.$/m);
});

test("a target that is refused when the answer arrives does not leave the panel checking", async (t) => {
  const door = gate();
  const box = panes(t, { reply: () => door.wait });
  const one = box.pane({ policy: "notify" });
  await flush();
  one.place.host = null;
  door.open("0.24.0");
  await flush();
  one.place.host = "github.com";
  one.updates.sync();
  box.npm.reply = async () => "0.24.0";
  await box.advance(60_000);
  await one.press("U", "r");
  assert.equal(one.notice(), "0.24.0");
  assert.match(one.text(), /^Update available/);
});

test("Copy when the day has just changed copies nothing and asks again", async (t) => {
  // Midnight comes after any one of the times that the key press looks at.
  const ends = new Set();
  for (let after = 0; after < 60; after += 1) {
    const box = panes(t, { at: nextLocalMidnight(NOON) - 1, seed: { ...found("0.24.0", NOON), prompted: NOON } });
    const one = box.pane();
    await one.press("U");
    one.paint();
    box.tick.after = after;
    one.updates.handleKey("", { return: true });
    await flush();
    const [title] = one.text().split("\n");
    assert.equal(one.helpers.length, title === "Command copied" ? 1 : 0, `${after}: ${title}`);
    ends.add(title);
  }
  assert.deepEqual([...ends].sort(), ["Command copied", "Update check unavailable"]);
});

test("a clock that moved back a day checks again and shows no result from the future", async (t) => {
  const box = panes(t);
  const one = box.pane({ policy: "notify" });
  await flush();
  assert.equal(one.notice(), "0.24.0");
  one.updates.dispose();
  box.clock.at = NOON - DAY;
  const door = gate();
  box.npm.reply = () => door.wait;
  const earlier = box.pane({ policy: "notify" });
  await flush();
  assert.equal(earlier.notice(), null);
  door.open("0.24.1");
  await flush();
  assert.equal(earlier.notice(), "0.24.1");
  assert.equal(box.requests.length, 2);
  assert.equal(box.saved().latest.checkedAt, NOON - DAY);
});

test("the menu opens once a day for all versions, and the footer follows the newest", async (t) => {
  const box = panes(t);
  let one = box.pane();
  await flush();
  assert.equal(one.open(), true);
  await one.press("escape");
  for (const version of ["0.24.1", "0.24.0"]) {
    box.npm.reply = async () => version;
    await box.advance(60_000);
    await one.press("U", "r");
    assert.equal(one.notice(), version);
    await one.press("escape");
    one.updates.dispose();
    one = box.pane();
    await flush();
    assert.equal(one.open(), false, `${version} after a restart`);
    assert.equal(one.notice(), version);
  }
  const tomorrow = box.pane({ start: false });
  box.clock.at = TOMORROW + 60_000;
  tomorrow.updates.sync();
  await flush();
  assert.equal(tomorrow.open(), true, "a new day brings the reminder back");
});

test("panes of different versions share one record and judge it for themselves", async (t) => {
  const box = panes(t);
  const [old, same, ahead] = ["0.23.0", "0.24.0", "0.25.0"].map((running) => box.pane({ running }));
  await flush();
  await box.advance(250);
  assert.deepEqual([old, same, ahead].map((one) => one.notice()), ["0.24.0", null, null]);
  assert.equal(box.requests.length, 1);
  assert.equal(old.open(), true);
});

// ---------- Settings and records that cannot be used ----------

test("notify shows the footer and never writes a reminder choice", async (t) => {
  for (const key of ["escape", "enter"]) {
    const box = panes(t, { seed: { skippedVersion: "0.24.0", remindAfter: 7 } });
    const one = box.pane({ policy: "notify" });
    await flush();
    assert.deepEqual([one.open(), one.notice()], [false, "0.24.0"]);
    await one.press("U");
    assert.match(one.text(), /> Copy command$/);
    assert.doesNotMatch(one.text(), /Remind|Skip/);
    await one.press(key);
    await box.advance(1_500);
    assert.equal(one.open(), false);
    assert.deepEqual(answers(box.saved()), ["0.24.0", 7]);
    assert.equal(box.saved().prompted, null);
    assert.equal(box.requests.length, 1);
  }
});

test("manual and off never touch the record or wake by themselves", async (t) => {
  const forbidden = { path: "/nowhere", read: () => assert.fail("read"), update: () => assert.fail("update") };
  const box = panes(t);
  const off = box.pane({ policy: "off", store: forbidden });
  const manual = box.pane({ policy: "manual", store: forbidden });
  await flush();
  assert.equal(box.clock.timers.size, 0);
  assert.equal(box.requests.length, 0);
  await off.press("U", "r");
  assert.match(off.text(), /Updates off/);
  assert.equal(box.requests.length, 0);
  await manual.press("U");
  assert.match(manual.text(), /> Copy command$/);
  assert.equal(manual.notice(), "0.24.0", "the footer keeps it for this session");
  assert.equal(off.notice(), null);
  await manual.press("escape");
  await box.advance(1_000);
  assert.equal(box.clock.timers.size, 0);
  await manual.press("U");
  assert.equal(box.requests.length, 1, "a known result is shown again without a request");
  await box.advance(60_000);
  await manual.press("r");
  assert.equal(box.requests.length, 2);
  assert.equal(existsSync(dirname(box.path)), false);
});

test("a record that cannot be used explains itself and allows a check for this pane only", async (t) => {
  for (const [content, mode, words] of [
    ["{", 0o600, /state\.json[^]*Close panes and move the update file aside, then restart\./],
    [{ version: 2 }, 0o600, /written by a newer gh-glance/],
    [{}, 0o644, /Use a private writable config directory and restart\./],
  ]) {
    const box = panes(t);
    const bytes = box.seed(content, mode);
    const one = box.pane();
    await flush();
    await box.advance(2 * 60 * 60_000);
    assert.equal(box.requests.length, 0, "no automatic check");
    await one.press("U");
    assert.equal(box.requests.length, 0);
    assert.match(one.text(), words);
    assert.match(one.text(), /r Check from this pane only/);
    await one.press("r");
    assert.equal(box.requests.length, 1);
    assert.match(one.text(), /^Update available/);
    assert.match(one.text(), words);
    assert.match(one.text(), /> Copy command$/, "no reminder can be saved");
    await one.press("escape");
    assert.deepEqual([one.open(), one.notice()], [false, "0.24.0"]);
    assert.equal(readFileSync(box.path, "utf8"), bytes);
  }
});

test("a folder that cannot be written blocks the automatic check and still allows r", { skip: process.getuid?.() === 0 }, async (t) => {
  const box = panes(t, { seed: {} });
  chmodSync(dirname(box.path), 0o500);
  let one;
  try {
    one = box.pane();
    await flush();
    await box.advance(60_000);
    assert.equal(box.requests.length, 0);
    await one.press("U");
    assert.match(one.text(), /Use a private writable config directory/);
    await one.press("r");
    assert.equal(box.requests.length, 1);
    assert.equal(one.notice(), "0.24.0");
  } finally { chmodSync(dirname(box.path), 0o700); }
  await one.press("escape");
  await box.advance(60 * 60_000);
  assert.equal(box.saved().latest.version, "0.24.0", "the next scheduled check uses the repaired folder");
});

test("a target that becomes unusable stops the timers, and one that becomes usable starts the check", async (t) => {
  const box = panes(t);
  const one = box.pane({ target: { host: null, repository: null } });
  await flush();
  assert.equal(box.requests.length, 0);
  assert.equal(existsSync(dirname(box.path)), false);
  Object.assign(one.place, { host: "github.com", repository: "acme/widget" });
  one.updates.sync();
  await flush();
  assert.equal(box.requests.length, 1);
  assert.equal(one.open(), true);
  one.place.host = "tenant.ghe.com";
  one.updates.sync();
  assert.equal(one.notice(), null);
  await one.press("escape");
  assert.equal(box.clock.timers.size, 0);
});

test("disposing a pane during its check leaves the claim and no timer", async (t) => {
  const box = panes(t, { reply: () => new Promise(() => {}) });
  const one = box.pane();
  await flush();
  one.updates.dispose();
  assert.equal(box.requests[0].signal.aborted, true);
  assert.equal(box.clock.timers.size, 0);
  assert.equal(box.saved().attempt.state, "pending");
  const next = box.pane();
  await box.advance(3 * 60 * 60_000);
  assert.equal(box.requests.length, 1);
  assert.equal(next.notice(), null);
  await next.press("U");
  assert.equal(box.requests.length, 2);
});

// ---------- Panes in processes of their own ----------

const WORKER = fileURLToPath(new URL("./fixtures/update-worker.mjs", import.meta.url));

// Starts panes as separate processes on one record. `say` sends one command and
// waits for the pane's own description of itself.
function processes(t, box) {
  const log = join(box.root, "requests.log");
  writeFileSync(log, "");
  const reply = join(box.root, "reply");
  const running = [];
  t.after(() => { for (const { child } of running) child.kill("SIGKILL"); });
  const start = async (change = {}) => {
    const child = spawn(process.execPath, [WORKER, JSON.stringify({ log, state: box.path, reply, ...change })],
      { stdio: ["pipe", "pipe", "inherit"] });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const exited = new Promise((resolve) => { child.once("exit", resolve); });
    const pane = { child, exited, async say(command) {
      child.stdin.write(`${command}\n`);
      return JSON.parse((await lines.next()).value);
    }, async until(command, check) {
      for (let turn = 0; turn < 500; turn += 1) {
        const view = await pane.say(command);
        if (check(view)) return view;
        await new Promise((resolve) => { setTimeout(resolve, 20); });
      }
      return assert.fail(`the pane never got there: ${check}`);
    } };
    running.push(pane);
    assert.equal((await lines.next()).value, "ready");
    return pane;
  };
  const events = (type) => readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line))
    .filter((event) => event.type === type);
  return { start, events, publish: (version) => { writeFileSync(`${reply}.new`, version); renameSync(`${reply}.new`, reply); } };
}
const LOOK = "look";

test("one request and one menu a day, for any number of panes, accounts and versions", { timeout: 120_000 }, async (t) => {
  const box = sharedRecord(t);
  const { start, events, publish } = processes(t, box);
  // Demand changes from day to day. The counts are samples, not limits.
  const today = nextLocalMidnight(Date.now() - DAY) + 12 * 3_600_000 - Date.now();
  let bytes = null;
  for (const [day, count] of [1, 16, 3, 0].entries()) {
    const offset = today + day * DAY;
    const before = events("request").length;
    const panesOfDay = await Promise.all(Array.from({ length: count }, (_unused, index) =>
      start({ offset, running: index % 3 === 2 ? "0.24.0" : "0.23.0", repository: index % 2 ? "acme/widget" : `other/repo-${index}` })));
    await Promise.all(panesOfDay.map((pane) => pane.say("sync")));
    if (count > 0) await panesOfDay[0].until(LOOK, () => events("request").length > before);
    publish("0.24.0");
    await Promise.all(panesOfDay.map((pane, index) => index % 3 === 2
      ? pane.until(LOOK, () => box.saved().latest?.version === "0.24.0") : pane.until(LOOK, ({ notice }) => notice === "0.24.0")));
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    const settled = await Promise.all(panesOfDay.map((pane) => pane.say(LOOK)));
    assert.equal(events("request").length - before, Math.min(count, 1), `day ${day}: ${count} panes`);
    assert.ok(settled.filter(({ open }) => open).length <= 1, `day ${day}: more than one menu`);
    if (count === 1) assert.equal(settled[0].open, true);
    if (count > 0) {
      const size = readFileSync(box.path).length;
      assert.ok(bytes === null || size === bytes, "the record does not grow with panes or repositories");
      bytes = size;
    }
    await Promise.all(panesOfDay.map((pane) => { pane.child.stdin.write("exit\n"); return pane.exited; }));
    rmSync(join(box.root, "reply"), { force: true });
  }
  assert.ok(events("request").every(({ pid, lockHolder }) => lockHolder !== pid), "a request ran under the pane's own lock");
  assert.deepEqual(readdirSync(dirname(box.path)), ["state.json"]);
});

test("a pane that dies during its check uses the day's slot, and r works again after a minute", { timeout: 60_000 }, async (t) => {
  const box = sharedRecord(t);
  const { start, events, publish } = processes(t, box);
  const winner = await start({ policy: "notify" });
  await winner.say("sync");
  await winner.until(LOOK, () => events("request").length === 1);
  winner.child.kill("SIGKILL");
  await winner.exited;
  publish("0.24.0");
  const next = await start({ policy: "notify" });
  await next.say("sync");
  assert.equal((await next.say(LOOK)).notice, null);
  assert.equal(events("request").length, 1);
  assert.equal(box.saved().attempt.state, "pending");
  const later = await start({ policy: "notify", offset: 61_000 });
  await later.say("sync");
  await later.say("open");
  await later.until(LOOK, ({ notice }) => notice === "0.24.0");
  assert.equal(events("request").length, 2);
});

test("a choice saved by one process survives a refresh that another one was running", { timeout: 60_000 }, async (t) => {
  const box = sharedRecord(t);
  const { start, events, publish } = processes(t, box);
  const at = Date.now();
  const midday = nextLocalMidnight(at - DAY) + 12 * 3_600_000 - at;
  box.seed({ ...found("0.24.0", at + midday - 120_000), prompted: at + midday - 120_000 });
  const [refreshing, choosing] = [await start({ offset: midday }), await start({ offset: midday })];
  await choosing.say("open");
  await refreshing.say("open");
  await refreshing.say("key r");
  await refreshing.until(LOOK, () => events("request").length === 1);
  await choosing.say("key down");
  await choosing.say("key down");
  await choosing.say("key enter");
  await choosing.until(LOOK, ({ open }) => !open);
  assert.equal(box.saved().skippedVersion, "0.24.0");
  assert.equal(box.saved().attempt.state, "pending");
  publish("0.24.1");
  await refreshing.until(LOOK, ({ notice }) => notice === "0.24.1");
  const saved = box.saved();
  assert.deepEqual([saved.latest.version, saved.attempt.state, saved.skippedVersion], ["0.24.1", "ok", "0.24.0"]);
});

// ---------- Paste and terminal reports ----------

test("terminal report scanner ignores reports inside a paste, however the paste is split", () => {
  const stream = `${ESC}[I${ESC}[200~a${ESC}[<0;1;1Mb${ESC}[I${ESC}[201~${ESC}[<0;2;2M`;
  const expected = [{ type: "focus-in" }, { type: "mouse", input: "[<0;2;2M" }];
  assert.deepEqual(createTerminalReportScanner()(stream, 0), expected);
  for (let cut = 1; cut < stream.length; cut += 1) {
    const scan = createTerminalReportScanner();
    assert.deepEqual([...scan(stream.slice(0, cut), 0), ...scan(stream.slice(cut), 5)], expected, `cut at ${cut}`);
  }
  // One byte at a time, each inside the window that joins a split report.
  const slow = createTerminalReportScanner();
  assert.deepEqual([...stream].flatMap((byte, index) => slow(byte, index * 15)), expected);
});

test("a paste has no time limit, and only a partial delimiter outlives a read", () => {
  const scan = createTerminalReportScanner();
  assert.deepEqual(scan(`${ESC}[20`, 0), []);
  assert.deepEqual(scan("0~", 10_000), []);
  assert.equal(scan.pasted, true);
  assert.deepEqual(scan(`${ESC}[<0;1;1M${ESC}[I`, 20_000), []);
  assert.equal(scan.pasted, true);
  assert.deepEqual(scan(`${ESC}[201`, 30_000), []);
  assert.deepEqual(scan("~", 40_000), []);
  assert.equal(scan.pasted, true);
  assert.deepEqual(scan(`${ESC}[I`, 50_000), [{ type: "focus-in" }]);
  assert.equal(scan.pasted, false);
  // A paste marker does not complete a report that was cut off before it.
  const cut = createTerminalReportScanner();
  assert.deepEqual([...cut(`${ESC}[<0;1;`, 0), ...cut(`${ESC}[200~x${ESC}[201~1M`, 1)], []);
});

test("the input tap announces a paste before Ink reads it and changes no byte", () => {
  const chunks = [`j${ESC}[200~U\r${ESC}[201~`, "k", null];
  const reports = [];
  const tapped = observeTerminalReports({ read: () => chunks.shift() }, (report) => reports.push(report), () => 0);
  assert.equal(tapped.read(), `j${ESC}[200~U\r${ESC}[201~`);
  assert.deepEqual(reports, [{ type: "paste", open: false }]);
  assert.equal(tapped.read(), "k");
  assert.equal(tapped.read(), null);
  assert.equal(reports.length, 1);
});

// ---------- Clicks ----------

test("clicks are off unless GH_GLANCE_UPDATE_MOUSE is 1", () => {
  for (const value of ["1", " 1 ", "\t1\n"]) assert.equal(updateMouseEnabled({ GH_GLANCE_UPDATE_MOUSE: value }), true);
  for (const value of [undefined, "", "0", "true", "yes", "11", "on"]) {
    assert.equal(updateMouseEnabled({ GH_GLANCE_UPDATE_MOUSE: value }), false, String(value));
  }
});

const mouse = (code, x, y, end = "M") => `${ESC}[<${code};${x + 1};${y + 1}${end}`;
const press = (x, y) => mouse(0, x, y);
const release = (x, y) => mouse(0, x, y, "m");

test("a read says what it held beside complete reports", () => {
  for (const [chunk, rest] of [
    [press(3, 3), null], [press(3, 3) + release(3, 3), null], [`${ESC}[I${press(3, 3)}`, null], [mouse(64, 1, 1), null],
    [ESC, "unfinished"], [`${ESC}[`, "unfinished"], [`${release(3, 3)}${ESC}[<0;1`, "unfinished"],
    ["q", "other"], [`${press(3, 3)}q${release(3, 3)}`, "other"], [`${press(3, 3)}${ESC}${release(3, 3)}`, "other"],
    [`${ESC}[A`, "other"], [`${press(3, 3)}\r`, "other"], [`${ESC}[200~${press(3, 3)}${ESC}[201~`, "other"],
    [`${press(3, 3)}${ESC}[20`, "other"], [`${ESC}[<0;1${press(3, 3)}`, "other"],
  ]) {
    const scan = createTerminalReportScanner();
    scan(chunk, 0);
    assert.equal(scan.rest, rest, JSON.stringify(chunk));
  }
  // The start of a report is one with the end of it for 20 ms. Later it was a
  // key, which says nothing about the read that comes after it.
  for (const [at, chunk, stalled] of [[20, ";4m", false], [21, release(3, 3), true]]) {
    const scan = createTerminalReportScanner();
    scan(`${ESC}[<0;4`, 0);
    assert.equal(scan.stalled, false);
    assert.equal(scan(chunk, at).length, 1);
    assert.deepEqual([scan.rest, scan.stalled], [null, stalled], `after ${at} ms`);
    scan(press(3, 3), at + 1);
    assert.equal(scan.stalled, false);
  }
  const pasted = createTerminalReportScanner();
  for (const chunk of [`${ESC}[200~`, press(3, 3), release(3, 3)]) {
    pasted(chunk, 0);
    assert.equal(pasted.rest, "other");
  }
});

// The same path as in the app: raw bytes through the tap to the click tracker.
function pointer() {
  const now = { at: 0, scene: "a" };
  const ran = [];
  const chunks = [];
  const targets = [{ id: "open", box: () => ({ x: 10, y: 5, width: 4, height: 1 }) }];
  const clicks = createUpdateClicks({ targets, scene: () => now.scene, run: (id) => ran.push(id), now: () => now.at });
  const tapped = observeTerminalReports({ read: () => chunks.shift() }, (report) => {
    if (report.type === "mouse") clicks.report(report.input);
    else if (report.type === "focus-out") clicks.cancel();
  }, () => now.at, (held) => clicks.read(held));
  clicks.paint();
  return { now, targets, ran, clicks, send(...writes) {
    for (const bytes of writes) {
      now.at += 100;
      chunks.push(bytes);
      assert.equal(tapped.read(), bytes, "the bytes reach Ink unchanged");
    }
    return ran.length;
  } };
}

test("a click runs on release, on every cell of the target and on no cell beside it", () => {
  const { ran, send } = pointer();
  for (let x = 8; x < 17; x += 1) {
    for (let y = 4; y < 7; y += 1) {
      const before = ran.length;
      send(press(x, y));
      assert.equal(ran.length, before, "a press alone does nothing");
      send(release(x, y));
      assert.equal(ran.length - before, y === 5 && x >= 10 && x < 14 ? 1 : 0, `${x},${y}`);
    }
  }
  assert.deepEqual([...new Set(ran)], ["open"]);
  assert.equal(pointer().send(press(10, 5), release(13, 5)), 1, "another cell of the same target");
  assert.equal(pointer().send(press(10, 5) + release(10, 5)), 1, "both reports in one read");
  assert.equal(pointer().send(release(10, 5)), 0, "a release without its press");
  assert.equal(pointer().send(press(10, 5), release(10, 5), release(10, 5)), 1, "one press is one click");
  assert.equal(pointer().send(ESC, press(10, 5), release(10, 5)), 1, "the first click after the Escape key");
});

test("anything but a plain left click on one target ends the click", () => {
  const down = press(10, 5), up = release(10, 5);
  for (const [name, ...writes] of [
    ["a drag away", down, mouse(32, 14, 5), release(14, 5)],
    ["a release outside", down, release(14, 5)],
    ["a drag that comes back", down, mouse(32, 14, 5), up],
    ["a drag inside", down, mouse(32, 11, 5), up],
    ["the middle button", mouse(1, 10, 5), mouse(1, 10, 5, "m")],
    ["the right button", mouse(2, 10, 5), mouse(2, 10, 5, "m")],
    ["Shift", mouse(4, 10, 5), mouse(4, 10, 5, "m")],
    ["Ctrl on release", down, mouse(16, 10, 5, "m")],
    ["the wheel in between", down, mouse(64, 10, 5), up],
    ["another button in between", down, mouse(2, 10, 5), up],
    ["lost focus", down, `${ESC}[O`, up],
    ["a key", down, "j", up],
    ["a key in the read of the press", `${down}j`, up],
    ["a key in the read of the release", down, `j${up}`],
    ["a key between both in one read", `${down}q${up}`],
    ["Escape between both in one read", `${down}${ESC}${up}`],
    ["Escape on its own", down, ESC, up],
    ["a paste of both", `${ESC}[200~${down}${up}${ESC}[201~`],
    ["a paste in parts", `${ESC}[200~`, down, up, `${ESC}[201~`],
    ["a paste in between", down, `${ESC}[200~x${ESC}[201~`, up],
    ["the start of an unknown sequence after the release", down, up + ESC],
    ["a cut release that stalled", down, up.slice(0, 5), up.slice(5)],
  ]) assert.equal(pointer().send(...writes), 0, name);
});

test("a release that arrives in two parts within 20 ms still clicks", () => {
  const { ran, send, now } = pointer();
  send(press(10, 5), release(10, 5).slice(0, 6));
  now.at -= 90;
  send(release(10, 5).slice(6));
  assert.deepEqual(ran, ["open"]);
});

test("a click needs the same target, in the same place, on a screen that did not change", () => {
  const moved = (change) => {
    const { now, targets, ran, clicks, send } = pointer();
    send(press(10, 5));
    change(now, targets);
    clicks.paint();
    send(release(10, 5));
    return ran;
  };
  assert.deepEqual(moved(() => {}), ["open"], "a frame that changed nothing, for example an animation");
  assert.deepEqual(moved((now) => { now.scene = "b"; }), []);
  assert.deepEqual(moved((_now, targets) => { targets.pop(); }), []);
  assert.deepEqual(moved((_now, [target]) => { target.box = () => ({ x: 9, y: 5, width: 4, height: 1 }); }), []);
  assert.deepEqual(moved((_now, [target]) => { target.id = "skip"; }), []);
  // A resize away and back is on the screen in between.
  const there = pointer();
  there.send(press(10, 5));
  for (const scene of ["b", "a"]) { there.now.scene = scene; there.clicks.paint(); }
  assert.equal(there.send(release(10, 5)), 0);
  // What was rendered but is not on the screen yet cannot be clicked.
  const { now, ran, clicks, send } = pointer();
  now.scene = "b";
  send(press(10, 5), release(10, 5));
  assert.deepEqual(ran, []);
  clicks.paint();
  send(press(10, 5), release(10, 5));
  assert.deepEqual(ran, ["open"]);
});

test("a run of quick clicks on one row counts once, also when the targets move", () => {
  const twice = (wait, change) => {
    const { now, targets, ran, clicks, send } = pointer();
    send(press(10, 5), release(10, 5));
    now.scene = "b";
    change(targets);
    clicks.paint();
    now.at += wait;
    send(press(11, 5), release(11, 5));
    return ran;
  };
  const other = ([target]) => { target.id = "skip"; };
  assert.deepEqual(twice(0, other), ["open"]);
  assert.deepEqual(twice(500, other), ["open", "skip"], "a click of its own, half a second later");
  assert.deepEqual(twice(0, () => {}), ["open"], "also on the same target");
  assert.deepEqual(twice(500, () => {}), ["open", "open"]);
  const { now, ran, send } = pointer();
  for (let click = 0; click < 5; click += 1) { send(press(10, 5), release(10, 5)); now.at += 160; }
  assert.deepEqual(ran, ["open"], "each click extends the run");
  for (const [key, clicks] of [[ESC, 2], ["j", 3]]) assert.equal(send(key, press(10, 5), release(10, 5)), clicks, "a key ends it");
  assert.deepEqual(twice(0, (targets) => { targets[0].id = "gone"; targets[0].box = () => ({ x: 10, y: 6, width: 4, height: 1 }); }), ["open"]);
});

test("a click while an answer waits for the lock changes nothing", async (t) => {
  const box = panes(t, { seed: { ...found("0.24.0"), prompted: NOON } });
  const one = box.pane();
  await one.press("U");
  writeFileSync(`${box.path}.lock`, JSON.stringify({ pid: process.pid, nonce: randomUUID() }), { mode: 0o600 });
  one.updates.click("later");
  await flush();
  one.paint();
  one.updates.click("skip");
  rmSync(`${box.path}.lock`);
  await box.advance(100);
  assert.equal(one.open(), false);
  assert.deepEqual(answers(box.saved()), [null, TOMORROW]);
});

test("a click on Copy while a helper runs does not move the selection", async (t) => {
  const box = panes(t, { seed: { ...found("0.24.0"), prompted: NOON } });
  const opening = gate();
  const one = box.pane({ runHelper: () => opening.wait });
  await one.press("U", "down", "down", "L");
  one.updates.click("copy");
  assert.match(one.text(), /^> Skip this version$/m);
  assert.equal(one.helpers.length, 1);
  opening.open();
  await flush();
  assert.match(one.text(), /^> Skip this version$/m);
});

test("a click on a choice saves exactly what its keys save", async (t) => {
  const answers = {};
  for (const [id, ...keys] of [["copy", "enter"], ["later", "down", "enter"], ["skip", "down", "down", "enter"]]) {
    const records = [];
    for (const clicked of [false, true]) {
      const { pane, advance, saved } = panes(t);
      const one = pane();
      await flush();
      if (!one.open()) await one.press("U");
      one.paint();
      if (clicked) { await advance(500); one.updates.click(id); await flush(); } else await one.press(...keys);
      records.push([{ ...saved(), attempt: null }, one.helpers]);
      await advance(5_000);
      assert.equal(one.open(), false, `${id} closes the panel`);
    }
    assert.deepEqual(records[1], records[0], id);
    answers[id] = records[0][0];
  }
  assert.deepEqual([answers.skip.skippedVersion, answers.later.skippedVersion], ["0.24.0", null]);
});

test("a click runs only a visible action of an open panel that is not busy with an answer", async () => {
  const { updates, seen, paint, advance } = harness({ env: { DISPLAY: ":0", GH_GLANCE_UPDATES: "manual" } });
  updates.click("copy");
  updates.open();
  updates.click("copy");
  await flush();
  updates.click("copy");
  assert.deepEqual(seen.helpers, [], "the result is not on the screen yet");
  paint();
  updates.click("skip");
  updates.click("open");
  assert.deepEqual(seen.helpers, []);
  updates.click("copy");
  await flush();
  assert.equal(seen.helpers.length, 1);
  paint();
  updates.click("copy");
  assert.equal(seen.helpers.length, 1, "the copy is confirmed already");
  advance(1_500);
  assert.equal(updates.isOpen(), false);
  updates.click("copy");
  assert.equal(seen.helpers.length, 1);
});

test("a click that fails leaves its choice selected, so Enter repeats it", async (t) => {
  let fails = true;
  const { pane } = panes(t);
  const one = pane({ runHelper: async () => { if (fails) throw new Error("no clipboard"); } });
  await flush();
  if (!one.open()) await one.press("U");
  await one.press("down", "down");
  one.updates.click("copy");
  await flush();
  assert.match(one.text(), /Could not copy\. Press Enter to retry/);
  assert.match(one.text(), /^> Copy command$/m);
  fails = false;
  await one.press("enter");
  assert.equal(one.helpers.length, 2);
  assert.match(one.text(), /^Command copied/);
});

test("a visible update target asks for the mouse in an interactive terminal", () => {
  const wanted = (interactive, updateTarget) => shouldEnableMouseReporting({ interactive, widthMode: false, updateTarget });
  assert.deepEqual([wanted(true, true), wanted(true, false), wanted(false, true)], [true, false, false]);
});

// ---------- Paths that must stay silent ----------

// Runs a real collector and bridge until the bridge was welcomed.
async function collector(t, env) {
  // A Unix socket path must be short.
  const root = mkdtempSync("/tmp/ggu-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, "collector.json");
  writeFileSync(config, JSON.stringify({ version: 1, providers: { personal: { type: "gh", host: "github.com" } },
    targets: [{ host: "github.com", repo: "acme/widget", provider: "personal" }] }), { mode: 0o600 });
  const children = [];
  const launch = (args) => {
    const child = spawn(process.execPath, [ENTRY, ...args], { env: { ...env, XDG_CONFIG_HOME: root } });
    children.push(child);
    return child;
  };
  const says = (stream, pattern) => new Promise((resolve, reject) => {
    let text = "";
    const timer = setTimeout(() => reject(new Error(`no ${pattern} in ${text}`)), 20_000);
    stream.on("data", (chunk) => { text += chunk; if (pattern.test(text)) { clearTimeout(timer); resolve(); } });
  });
  try {
    await says(launch(["--serve", "--config", config]).stderr, /collector listening/);
    const bridge = launch(["--collector-stdio"]);
    const welcomed = says(bridge.stdout, /"type":"welcome"/);
    bridge.stdin.end('{"type":"hello","protocolVersion":1}\n');
    await welcomed;
  } finally {
    await Promise.all(children.map((child) => child.exitCode !== null || child.signalCode !== null ? null
      : new Promise((resolve) => { child.once("exit", resolve); child.kill("SIGTERM"); })));
  }
  assert.equal(existsSync(join(root, "gh-glance/updates")), false);
}

test("no command outside the dashboard checks for updates", async (t) => {
  const root = temporary(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, "node"));
  copyFileSync(new URL("./pty/fixtures/gh", import.meta.url), join(bin, "gh-real"));
  const log = join(root, "io.jsonl");
  const io = join(root, "io.json");
  writeFileSync(log, "");
  // policy null leaves the setting unset: the product default.
  writeFileSync(io, JSON.stringify({ log, policy: null, replies: [{ version: "99.0.0" }], githubStatus: true }));
  const preload = new URL("./pty/fixtures/update-io.mjs", import.meta.url).href;
  const base = { PATH: `${bin}:/usr/bin:/bin`, HOME: root, XDG_CONFIG_HOME: join(root, "config"),
    GH_GLANCE_TEST_UPDATE_IO: io, NODE_OPTIONS: `--import=${preload}` };
  const fixtures = fileURLToPath(new URL("./pty/fixtures", import.meta.url));
  const withGh = { ...base, PATH: `${fixtures}:${base.PATH}` };
  const start = async (args, env = withGh) => {
    try {
      const { stdout } = await run(process.execPath, args, { env, cwd: root, timeout: 60_000 });
      return { code: 0, stdout };
    } catch (error) {
      return { code: error.code, stdout: error.stdout ?? "" };
    }
  };
  const repo = ["--repo", "acme/widget"];
  assert.equal((await start([ENTRY, "--version"])).stdout,
    `${JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version}\n`);
  assert.equal((await start([ENTRY, "--help"])).code, 0);
  assert.equal((await start([ENTRY, "--no-such-flag"])).code, 2);
  assert.equal((await start([ENTRY, ...repo])).code, 1, "redirected output");
  assert.equal((await start([ENTRY, "--doctor", ...repo])).code, 0);
  assert.equal((await start([ENTRY, "--doctor", "--probe", ...repo])).code, 0);
  assert.notEqual((await start([ENTRY, "--collector-stdio"])).code, 0, "no collector is running");
  assert.notEqual((await start([ENTRY, "--serve", "--config", join(root, "missing.json")])).code, 0);
  await collector(t, withGh);
  assert.notEqual((await start([ENTRY, ...repo], base)).code, 0, "gh is missing");
  assert.equal((await start(["--input-type=module", "--eval", `await import(${JSON.stringify(ENTRY)})`])).code, 0);
  assert.equal(readFileSync(log, "utf8"), "");
  assert.equal(existsSync(join(root, "config/gh-glance/updates")), false);
});
