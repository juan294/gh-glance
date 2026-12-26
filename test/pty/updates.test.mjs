// The Updates panel in a real pseudo-terminal. The npm registry, the browser
// and the clipboard are replaced by fixtures/update-io.mjs; nothing here can
// reach the network, the real clipboard or a real package manager.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createCollectorService, normalizeCollectorConfig } from "../../index.mjs";
import { capture, captureAsync } from "./capture.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const READER = new URL("./capture.mjs", import.meta.url).href;
const PRELOAD = new URL("./fixtures/update-io.mjs", import.meta.url).href;
const RELEASES = "https://github.com/juan294/gh-glance/releases";
const GUIDE = "https://github.com/juan294/gh-glance/blob/main/docs/user-manual.md#install";
const RUNNING = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")).version;
const [MAJOR, MINOR] = RUNNING.split(".").map(Number);
const NEWER = `${MAJOR}.${MINOR + 1}.0`;
const SECRET = "synthetic-secret-value";

// A copy of the entry at the path a package manager would install it to. The
// dependencies resolve through a link, as the checkout's own do.
function installAt(directory, entryLink) {
  mkdirSync(directory, { recursive: true });
  for (const file of ["index.mjs", "package.json"]) cpSync(join(REPO, file), join(directory, file));
  symlinkSync(realpathSync(join(REPO, "node_modules")), join(directory, "node_modules"));
  mkdirSync(dirname(entryLink), { recursive: true });
  symlinkSync(join(directory, "index.mjs"), entryLink);
}

function executable(path) {
  mkdirSync(dirname(path), { recursive: true });
  // Detection must not run a manager, so a call would be visible.
  writeFileSync(path, "#!/bin/sh\necho \"$0 $*\" >> \"$GH_GLANCE_FIXTURE_LOG\"\n");
  chmodSync(path, 0o755);
}

function installation(root, kind) {
  const prefix = join(root, "prefix");
  const link = join(prefix, "bin/gh-glance");
  if (kind === "homebrew") {
    installAt(join(prefix, "Cellar/gh-glance", RUNNING, "libexec/lib/node_modules/gh-glance"), link);
    executable(join(prefix, "bin/brew"));
  } else {
    installAt(join(prefix, "lib/node_modules/gh-glance"), link);
    symlinkSync(process.execPath, join(prefix, "bin/node"));
    if (kind === "npm") executable(join(prefix, "bin/npm"));
  }
  return { entry: link, path: `${join(prefix, "bin")}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin` };
}

// Runs `program` against a live pane, then checks what every run must keep: the
// terminal is restored, the frame fits, nothing unknown was requested and no
// package manager ran.
function scenario(t, options) {
  const { settings, finish } = prepare(t, options);
  return finish(capture(settings));
}

function prepare(t, {
  program, cols = 80, rows = 24, install = "homebrew", policy = "manual", replies = [{ version: NEWER }],
  helper = {}, githubStatus = false, state = {}, env = {}, args = "--repo acme/widget", exitCode = 0, afterExit = /^$/, ...options
}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gh-glance-updates-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const log = join(root, "io.jsonl");
  const io = join(root, "io.json");
  const held = (reply) => ({ ...reply, ...(reply.hold ? { hold: join(root, reply.hold) } : {}) });
  writeFileSync(log, "");
  writeFileSync(io, JSON.stringify({ log, policy, replies: replies.map(held), helper, githubStatus, crash: join(root, "crash") }));
  const now = Date.now();
  const budget = { limit: 5000, used: 0, remaining: 5000, resetMs: now + 3_600_000 };
  writeFileSync(join(root, "state.json"), JSON.stringify({ createdAt: now, core: budget, graphql: budget, events: [], ...state }));
  const driver = join(root, "driver.mjs");
  writeFileSync(driver, `import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseCapture } from ${JSON.stringify(READER)};
const root = ${JSON.stringify(root)};
const dimensions = ${JSON.stringify(options.resize ?? { cols, rows })};
const NEWER = ${JSON.stringify(NEWER)}, RUNNING = ${JSON.stringify(RUNNING)};
const RELEASES = ${JSON.stringify(RELEASES)}, GUIDE = ${JSON.stringify(GUIDE)};
const ESC = String.fromCharCode(27);
const ENTER = "\\r";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const raw = () => readFileSync(process.env.GH_GLANCE_CAPTURE_OUT, "utf8");
const frame = () => parseCapture(raw(), dimensions).finalFrame.lines;
const screen = () => frame().join("\\n");
// The panel body as one line, so an assertion does not depend on wrapping.
const text = () => frame().filter((line) => line.startsWith("│"))
  .map((line) => line.replace(/^│ ?/, "").replace(/ *│$/, "")).join(" ").replace(/\\s+/g, " ");
const send = (bytes) => process.stdout.write(bytes);
const until = async (predicate, ms = 20000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try { if (predicate()) return; } catch {}
    await pause(40);
  }
  throw Error("UI barrier timed out: " + String(predicate) + "\\n" + screen());
};
const io = () => readFileSync(${JSON.stringify(log)}, "utf8").split("\\n").filter(Boolean).map((line) => JSON.parse(line));
const requests = () => io().filter(({ type }) => type === "registry-request");
const helpers = () => io().filter(({ type }) => type === "helper");
const calls = () => readFileSync(process.env.GH_GLANCE_CAPTURE_OUT + ".calls", "utf8").split("\\n").filter(Boolean);
const opened = () => calls().filter((line) => line.startsWith("open "));
const release = (name) => writeFileSync(root + "/" + name, "");
const mark = (name, value) => writeFileSync(root + "/" + name, typeof value === "string" ? value : JSON.stringify(value));
const PASTE = ESC + "[200~", END = ESC + "[201~";
const DOWN = ESC + "[6~", UP = ESC + "[5~";
// Reads every page of the panel, then goes back to the first.
const pages = async () => {
  const read = [];
  for (;;) {
    read.push(text());
    const [, at, of] = /(\\d+)\\/(\\d+)/.exec(frame().find((line) => line.startsWith("╰")) ?? "") ?? [null, 1, 1];
    if (Number(at) >= Number(of)) break;
    const before = screen();
    send(DOWN); await until(() => screen() !== before);
  }
  for (let page = 1; page < read.length; page += 1) { const before = screen(); send(UP); await until(() => screen() !== before); }
  return read;
};
const cursorRow = () => frame().find((line) => /^│ ?>/.test(line)) ?? "";
const ready = async () => {
  await until(() => screen().includes("Watching") && /4 of 4|ci: pin/.test(screen()));
  await pause(100);
};
const panel = () => /^╭─ Updates ─/m.test(screen());
try { ${program}
  mark("complete", "yes");
} catch (error) { mark("driver-error", String(error?.stack ?? error)); }
finally { send("\\u0003"); }
`);
  execFileSync(process.execPath, ["--check", driver]);
  const installed = install ? installation(root, install) : null;
  const settings = {
    cols, rows, signal: "none", settle: 60, configHome: join(root, "config"),
    args: `${args} --refresh 300 --background off`,
    ...options,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1", GH_GLANCE_FIXTURE_STATE: join(root, "state.json"),
      GH_GLANCE_TEST_UPDATE_IO: io, NODE_OPTIONS: `--import=${PRELOAD}`,
      GH_TOKEN: SECRET, NPM_TOKEN: SECRET, DISPLAY: ":0",
      ...(installed ? { GH_GLANCE_CAPTURE_ENTRY: installed.entry, PATH: installed.path } : {}),
      ...env,
    },
    stdin: `mkdir -p '${join(root, "config")}'; node '${driver}'; sleep 1`,
  };
  return { settings, finish };

  function finish(result) {
    const error = join(root, "driver-error");
    assert.equal(existsSync(error), false, existsSync(error) ? readFileSync(error, "utf8") : "");
    assert.equal(readFileSync(join(root, "complete"), "utf8"), "yes");
    const dimensions = options.resize ?? { cols, rows };
    const io_ = readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    assert.deepEqual(io_.filter(({ type }) => type === "unexpected-request"), []);
    assert.equal(result.exitCode, exitCode);
    assert.match(result.afterRestore.visible, afterExit, "unexpected output after the screen was restored");
    if (!env.INK_SCREEN_READER) {
      assert.ok(result.finalFrame.widest <= dimensions.cols - 1);
      assert.ok(result.finalFrame.lines.length <= dimensions.rows - 1);
    }
    // Bracketed paste is on while an ordinary tab is, and off before the shell returns.
    const modes = [...result.raw.matchAll(/\[\?(2004[hl]|1049l)/g)].map(([, mode]) => mode);
    assert.ok(modes.includes("2004h"), "bracketed paste was never enabled");
    assert.equal(modes.slice(0, modes.lastIndexOf("1049l")).at(-1), "2004l", "bracketed paste stayed on");
    assert.equal(result.fixtureCalls.some((line) => /\/(?:brew|npm) /.test(line)), false, "a package manager was executed");
    return { root, result, io: io_, read: (name) => readFileSync(join(root, name), "utf8") };
  }
}

test("U shows the lookup first, then the published version and the matching command", (t) => {
  const { io } = scenario(t, { replies: [{ version: NEWER, hold: "reply" }], program: `
await ready();
send("j"); await until(() => cursorRow() !== "");
const row = cursorRow();
send("U"); await until(panel);
assert.match(text(), /Checking for updates/);
assert.ok(!text().includes(NEWER));
await until(() => requests().length === 1);
assert.deepEqual(opened(), []);
release("reply");
await until(() => text().includes("v" + NEWER));
assert.match(text(), new RegExp("v" + RUNNING.replaceAll(".", "\\\\.")));
assert.match(text(), /Homebrew/);
assert.match(text(), /brew upgrade gh-glance/);
assert.deepEqual(opened(), []);
send(ESC); await until(() => !panel());
assert.equal(cursorRow(), row);
send(ENTER); await until(() => opened().length === 1);
await pause(200);
assert.equal(opened().length, 1);
assert.match(opened()[0], /^open https:\\/\\/github\\.com\\/acme\\/widget\\/actions\\/runs\\//);
` });
  const requests = io.filter(({ type }) => type === "registry-request");
  assert.equal(requests.length, 1);
});

const shown = (io, type) => io.filter((event) => event.type === type);
const helperFile = (event, suffix) => readFileSync(`${event.files}.${suffix}`, "utf8");

test("Copy gives the clipboard only the exact npm command, says so, then returns to the tab", (t) => {
  const { io, read } = scenario(t, { install: "npm", cols: 45, rows: 14, program: `
await ready();
send("U"); await until(() => text().includes("Copy command"));
mark("pages", await pages());
send(ENTER); await until(() => text().includes("Command copied"));
send(ENTER); send(ENTER);
await until(() => !panel());
await pause(300);
assert.deepEqual(opened(), []);
` });
  const words = JSON.parse(read("pages")).join(" ");
  assert.match(words, /probably a global npm install/);
  assert.match(words, /npm update -g gh-glance/);
  assert.match(words, /npm must use this prefix/);
  assert.match(words, /restart your panes and check gh-glance --version/);
  assert.doesNotMatch(words, /brew/);
  const helpers = shown(io, "helper");
  assert.equal(helpers.length, 1);
  assert.deepEqual([helpers[0].command, ...helpers[0].args],
    process.platform === "darwin" ? ["pbcopy"] : ["xclip", "-selection", "clipboard"]);
  assert.equal(helperFile(helpers[0], "stdin"), "npm update -g gh-glance");
  const environment = helperFile(helpers[0], "env");
  assert.match(environment, /^PATH=/m);
  assert.doesNotMatch(environment, new RegExp(`${SECRET}|NODE_OPTIONS|GH_`));
});

test("a 24x10 pane shows every word of the unknown-installer panel and opens only the fixed links", (t) => {
  const { io, read } = scenario(t, { install: null, cols: 24, rows: 10,
    replies: [{ version: NEWER, extra: { homepage: "https://evil.example/", bugs: { url: "https://evil.example/" },
      dist: { tarball: "https://evil.example/x.tgz" }, scripts: { postinstall: "evil" } } }], program: `
await until(() => /2 of 4/.test(screen())); await pause(200);
send("U"); await until(() => text().includes(">Installation guide"));
mark("pages", await pages());
const guide = frame().filter((line) => line.startsWith("│"));
assert.equal(guide.length, 4);
send("L"); await until(() => helpers().length === 1);
await until(() => !text().includes("Opening"));
send("I"); await until(() => helpers().length === 2);
await until(() => !text().includes("Opening"));
assert.ok(panel());
` });
  const words = JSON.parse(read("pages")).join(" ").replaceAll(">Installation guide", " ").replace(/\s+/g, "");
  for (const sentence of ["Update available", `Published: v${NEWER}. You have v${RUNNING}.`, "L Release notes",
    "The installer of this copy could not be confirmed.", "I Installation guide",
    "After upgrading, restart your panes and check gh-glance --version."]) {
    assert.ok(words.includes(sentence.replace(/\s+/g, "")), sentence);
  }
  assert.doesNotMatch(words, /brew|npmupdate|evil/);
  const helpers = shown(io, "helper");
  assert.deepEqual(helpers.map(({ args }) => args.at(-1)), [RELEASES, GUIDE]);
  for (const helper of helpers) {
    assert.doesNotMatch(helperFile(helper, "env"), new RegExp(`${SECRET}|NODE_OPTIONS|GH_`));
  }
});

test("repeated keys, a resize and a late reply cause one lookup and leave the tab as it was", (t) => {
  const { io } = scenario(t, { cols: 80, rows: 24, resize: { cols: 45, rows: 14, afterSeconds: 9 },
    replies: [{ version: NEWER, hold: "reply", ignoreAbort: true }], program: `
await until(() => /ci: pin/.test(raw())); await pause(500);
send("j"); await pause(300);
// The resize arrives nine seconds in; the lookup gives up five seconds after U.
await pause(Math.max(0, 7000 - performance.now()));
send("U"); await until(() => requests().length === 1);
for (const key of ["U", "r", "U", "r", ENTER, "L", "2", "j"]) { send(key); await pause(60); }
await until(() => panel() && /Checking for updates/.test(text()) && frame()[0].length <= 45);
await pause(300);
assert.equal(requests().length, 1);
send(ESC); await until(() => !panel() && cursorRow() !== "");
const before = screen();
release("reply"); await until(() => io().some(({ type }) => type === "registry-released"));
await pause(500);
assert.equal(screen(), before);
assert.deepEqual([helpers(), opened()], [[], []]);
send(ENTER); await until(() => opened().length === 1);
` });
  assert.equal(shown(io, "registry-request").length, 1);
  assert.equal(shown(io, "registry-abort").length, 1);
});

test("a text chunk or a paste never acts as a key, and a paste holds no mouse or focus report", (t) => {
  const { io } = scenario(t, { program: `
await ready();
send("j"); await until(() => cursorRow() !== "");
const tab = screen();
send("U" + ENTER); await pause(300);
send(PASTE + "U" + ENTER + "q" + END); await pause(300);
send(PASTE + "q" + END); await pause(300);
// The same paste with its delimiters cut by pauses longer than Ink's 20 ms.
for (const part of [PASTE.slice(0, 4), PASTE.slice(4) + "U" + ENTER, "2q" + ESC, ESC + "[<0;3;3M" + ESC + "[I", END.slice(0, 3), END.slice(3)]) {
  send(part); await pause(120);
}
assert.equal(screen(), tab);
assert.deepEqual([requests(), opened()], [[], []]);
send("U"); await until(() => text().includes("Copy command"));
const open = screen();
send(PASTE + ENTER + "LIq" + ESC + END); await pause(300);
assert.equal(screen(), open);
assert.deepEqual([helpers(), opened()], [[], []]);
send(ESC); await until(() => !panel());
send(ENTER); await until(() => opened().length === 1);
` });
  assert.equal(shown(io, "registry-request").length, 1);
});

test("every view with its own keys keeps U for itself", (t) => {
  const { io } = scenario(t, { cols: 100, program: `
await ready();
const inert = async (view) => {
  await until(() => view.test(screen())); await pause(200);
  send("U"); await pause(300);
  assert.ok(!panel() && view.test(screen()), String(view) + "\\n" + screen());
  send(ESC); await until(() => !view.test(screen())); await pause(200);
};
send("5"); await until(() => /^╭─ Events/m.test(screen()));
send("U"); await pause(300); assert.ok(!panel()); send("1");
await until(() => /^╭─ Actions/m.test(screen())); await pause(200);
send("w"); await inert(/Esc done/);
send("j"); await until(() => cursorRow() !== "");
send("d"); await inert(/CI evidence/);
send("a"); await inert(/attention/i);
send("2"); await until(() => /^╭─ Issues/m.test(screen())); await pause(500);
send("/"); await until(() => /Focus/.test(screen())); await pause(200);
send("a"); await pause(100); send(ENTER); await until(() => /Edit: \\//.test(screen()));
send("U"); await pause(300); assert.ok(!panel());
send(ESC); await until(() => !/Edit: \\//.test(screen())); await pause(200);
assert.deepEqual(requests(), []);
send("U"); await until(panel);
` });
  assert.equal(shown(io, "registry-request").length, 1);
});

test("repository setup keeps U out, and takes the pane back from an open panel", (t) => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "gh-glance-updates-setup-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", folder]);
  const setup = scenario(t, { args: "", env: { GH_GLANCE_CAPTURE_CWD: folder, GH_REPO: "" }, program: `
await until(() => /No GitHub remote found/.test(screen())); await pause(200);
const before = screen();
send("U"); await pause(300);
assert.equal(screen(), before);
` });
  assert.deepEqual(setup.io, []);
  // The first answer from GitHub says that there is no repository.
  const late = scenario(t, { replies: [{ version: NEWER, hold: "never" }],
    state: { delayByCommand: { actions: 4000 },
      failure: { selector: "actions", remaining: 9, message: "failed to determine base repo: no git remotes found" } },
    program: `
await until(() => /^╭─ Actions/m.test(screen())); await pause(300);
send("U"); await until(() => /Checking for updates/.test(text()));
await until(() => !panel() && /No GitHub remote found/.test(screen()));
` });
  assert.equal(shown(late.io, "registry-abort").length, 1);
});

test("help and the Focus editor keep U and pasted text for themselves", (t) => {
  const { io } = scenario(t, { args: "--repo acme/widget", program: `
await ready();
send("?"); await until(() => /n next/.test(screen()));
send("U"); await pause(300); assert.ok(!panel());
if (/n next/.test(screen())) { send("?"); await until(() => !/n next/.test(screen())); }
send("2"); await until(() => /Issues/.test(frame().find((line) => line.startsWith("╭")) ?? ""));
await pause(500);
send("/"); await until(() => /Focus/.test(screen())); await pause(200);
send("U"); await until(() => /U/.test(screen()) && !panel());
send(PASTE + "pasted" + END); await until(() => /Upasted/.test(screen()));
send(ESC); await until(() => !/Upasted/.test(screen()));
await pause(200);
assert.deepEqual(requests(), []);
send("U"); await until(panel);
` });
  assert.equal(shown(io, "registry-request").length, 1);
});

test("a failed check names a fixed reason, and a failed copy keeps the command and retries", (t) => {
  scenario(t, { replies: [{ status: 503, body: "internal secret detail" }], program: `
await ready();
send("U"); await until(() => text().includes("Update check unavailable"));
assert.match(text(), /npm returned an unexpected response\\. r Retry after \\d\\d:\\d\\d:\\d\\d/);
assert.ok(!text().includes("secret"));
send("r"); send(ENTER); await pause(300);
assert.equal(requests().length, 1);
` });
  const { io } = scenario(t, { helper: [{ missing: true }, { exit: 1 }, {}], program: `
await ready();
send("U"); await until(() => text().includes("Copy command"));
for (let attempt = 1; attempt <= 2; attempt += 1) {
  send(ENTER); await until(() => helpers().length === attempt && text().includes("Could not copy"));
  assert.match(text(), /brew upgrade gh-glance/);
}
send(ENTER); await until(() => text().includes("Command copied"));
` });
  assert.equal(helperFile(shown(io, "helper")[2], "stdin"), "brew upgrade gh-glance");
});

test("turned off, or outside github.com, U explains itself and asks nobody", (t) => {
  const off = scenario(t, { policy: "off", cols: 45, rows: 14, program: `
await until(() => /ci: pin/.test(screen())); await pause(200);
send("U"); await until(() => text().includes("Updates off. Set GH_GLANCE_UPDATES=manual and restart."));
send(ENTER); send("r"); await pause(200);
send(ESC); await until(() => !panel());
` });
  assert.deepEqual(off.io, []);
  const enterprise = scenario(t, { args: "--repo tenant.ghe.com/acme/widget", program: `
await until(() => /Watching|Paused|Actions/.test(screen())); await pause(2500);
send("U"); await until(() => text().includes("Updates require a github.com target."));
` });
  assert.deepEqual(enterprise.io, []);
});

test("a pane connected to a collector may check, on the target it shows", async (t) => {
  const collectorRoot = mkdtempSync("/tmp/ggu-");
  t.after(() => rmSync(collectorRoot, { recursive: true, force: true }));
  const now = Date.now();
  const snapshot = { generation: 1, rows: [], pageInfo: { loadedPages: 1, hasNextPage: false }, lastSuccessAt: now,
    lastChangedAt: now, nextDueAt: now + 60_000, hold: null, meta: { at: now, truncated: false }, securityNotes: [],
    securityBlind: false, capabilities: {} };
  const service = await createCollectorService({
    config: normalizeCollectorConfig({ version: 1, providers: { personal: { type: "gh", host: "github.com" } },
      targets: [{ host: "github.com", repo: "acme/widget", provider: "personal" }] }),
    pathOptions: { env: { XDG_CONFIG_HOME: collectorRoot }, platform: process.platform },
    runtime: { close() {}, subscribe({ onSnapshot }) {
      queueMicrotask(() => onSnapshot(snapshot));
      return { updateDemand() {}, refresh() {}, inspect() {}, close() {} };
    } },
  });
  t.after(() => service.close());
  const { settings, finish } = prepare(t, { configHome: collectorRoot,
    args: "--connect local --repo acme/widget --tab actions", program: `
await until(() => /Shared/.test(screen())); await pause(200);
send("U"); await until(() => text().includes("Copy command"));
send(ESC); await until(() => !panel() && /Shared/.test(screen()));
` });
  const { io, result } = finish(await captureAsync(settings));
  assert.equal(shown(io, "registry-request").length, 1);
  assert.deepEqual(result.fixtureCalls, []);
});

for (const [name, options] of [
  ["ASCII icons without colour", { icons: "ascii", env: { NO_COLOR: "1" } }],
  ["linear reader output", { env: { INK_SCREEN_READER: "true", NO_COLOR: "1" } }],
]) {
  test(`the panel is complete with ${name}`, (t) => {
    const { io, result } = scenario(t, { ...options, program: `
await until(() => /ci: pin/.test(raw())); await pause(800);
send("U"); await until(() => raw().includes("Copy command")); await pause(300);
send(ENTER); await until(() => raw().includes("Command copied"));
` });
    for (const pattern of [/Update available/, /brew upgrade gh-glance/, />\s?Copy command/]) {
      assert.ok(pattern.test(result.raw), String(pattern));
    }
    assert.equal(shown(io, "helper").length, 1);
  });
}

test("a crash turns bracketed paste off before the shell returns", (t) => {
  scenario(t, { exitCode: 1, afterExit: /synthetic crash/, program: `
await ready();
send("U"); await until(() => text().includes("Copy command"));
mark("complete", "yes"); release("crash"); await pause(800);
` });
});

test("a signal turns bracketed paste off and stops the lookup", (t) => {
  const { io } = scenario(t, { exitCode: 143, replies: [{ version: NEWER, hold: "never" }], program: `
await ready();
send("U"); await until(() => requests().length === 1);
mark("complete", "yes"); process.kill(requests()[0].pid, "SIGTERM"); await pause(800);
` });
  assert.equal(shown(io, "registry-abort").length, 1);
});

test("q quits at once during a lookup and stops it", (t) => {
  const { io, read } = scenario(t, { replies: [{ version: NEWER, hold: "never" }], program: `
await ready();
send("U"); await until(() => requests().length === 1);
const { pid } = requests()[0];
const from = performance.now();
send("q"); await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
mark("elapsed", performance.now() - from);
` });
  assert.equal(shown(io, "registry-abort").length, 1);
  assert.ok(Number(read("elapsed")) < 2500, `quit took ${read("elapsed")} ms`);
});
