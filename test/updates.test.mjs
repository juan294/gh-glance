// The published-version check behind the Updates panel. Only the network, the
// clock and the helper programs are replaced; installations are real directory
// trees and the helpers are real child processes.

import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  clipboardCommand, comparePublishedVersions, createTerminalReportScanner, createUpdateController, detectInstallation,
  fetchPublishedVersion, observeTerminalReports, parsePublishedVersion, runDesktopHelper, updatePanelContent,
  updatePanelHints, updatePanelLayout, updatePolicy, updateRefusal,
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
  // The shell adds these three itself.
  assert.deepEqual(names.filter((name) => !["PWD", "SHLVL", "_", "OLDPWD", "__CF_USER_TEXT_ENCODING"].includes(name)).sort(),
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
const plain = (layout) => layout.lines.map(({ text }) => text);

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
