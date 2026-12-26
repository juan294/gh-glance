// The Updates panel in a real pseudo-terminal. The npm registry, the browser
// and the clipboard are replaced by fixtures/update-io.mjs; nothing here can
// reach the network, the real clipboard or a real package manager.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  budgetEpoch, createCollectorService, emptyUpdateState, governorPhaseOffset, normalizeCollectorConfig,
} from "../../index.mjs";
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

// A cold pane asks GitHub in a slot that depends on its random ID, up to five
// seconds after its start. The automatic menu waits three. These IDs come early.
// The slot also depends on the reset time, and panes that share a configuration
// directory share the budget, so all of them get the same one.
const RESET_MS = Math.ceil(Date.now() / 1000) * 1000 + 3_600_000;
function earlyIds(epoch) {
  assert.ok(epoch, "without an epoch the slots would be those of another budget");
  const ids = [];
  while (ids.length < 32) {
    const id = randomUUID();
    if (governorPhaseOffset(id, epoch) < 100) ids.push(id);
  }
  return ids;
}

function prepare(t, {
  program, cols = 80, rows = 24, install = "homebrew", policy = "manual", replies = [{ version: NEWER }],
  helper = {}, githubStatus = false, state = {}, env = {}, args = "--repo acme/widget", refresh = 300, exitCode = 0, afterExit = /^$/, ...options
}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gh-glance-updates-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const log = join(root, "io.jsonl");
  const io = join(root, "io.json");
  const held = (reply) => ({ ...reply, ...(reply.hold ? { hold: join(root, reply.hold) } : {}) });
  writeFileSync(log, "");
  const now = Date.now();
  const budget = { limit: 5000, used: 0, remaining: 5000, resetMs: RESET_MS };
  writeFileSync(io, JSON.stringify({ log, policy, replies: replies.map(held), helper, githubStatus,
    crash: join(root, "crash"), ids: earlyIds(budgetEpoch({ ...budget, observedAt: now })) }));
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
    args: `${args} --refresh ${refresh} --background off`,
    ...options,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1", GH_GLANCE_FIXTURE_STATE: join(root, "state.json"),
      GH_GLANCE_FIXTURE_RESET: String(budget.resetMs / 1000),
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
  const { result } = await connectedPane(t, "local", ({ send }) => send(), `
await until(() => /Shared/.test(screen())); await pause(200);
send("U"); await until(() => text().includes("Copy command"));
send(ESC); await until(() => !panel() && /Shared/.test(screen()));
`, { policy: "manual", tab: "actions" });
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

// ---------- The daily check, the notice and the menu ----------

const NOTICE = `U Update available v${RUNNING}`;
const stateFile = (configHome) => join(configHome, "gh-glance/updates/state.json");
const savedState = (configHome) => JSON.parse(readFileSync(stateFile(configHome), "utf8"));

// A configuration directory that several panes can use, with an optional record.
function sharedConfig(t, record = null) {
  const configHome = realpathSync(mkdtempSync(join(tmpdir(), "gh-glance-updates-config-")));
  t.after(() => rmSync(configHome, { recursive: true, force: true }));
  if (record !== null) {
    mkdirSync(dirname(stateFile(configHome)), { recursive: true, mode: 0o700 });
    writeFileSync(stateFile(configHome), typeof record === "string" ? record
      : `${JSON.stringify({ ...emptyUpdateState(), ...record })}\n`, { mode: 0o600 });
  }
  return configHome;
}
const foundToday = (change = {}) => ({ latest: { version: NEWER, checkedAt: Date.now() },
  attempt: { uuid: randomUUID(), start: Date.now(), state: "ok" }, prompted: Date.now(), ...change });
// Statements for a driver: the last line of the frame, a wait for the notice, and
// a wait for a start that can end in the menu, which covers the rows at once.
const FOOTER = `const footer = () => frame().at(-1);
const noticed = () => until(() => footer().endsWith("${NOTICE}"));
const started = () => until(() => panel() || (/ci: pin/.test(screen()) && footer().endsWith("${NOTICE}")));
`;

test("two new panes share one request and one menu, and both keep the notice", async (t) => {
  const configHome = sharedConfig(t);
  const program = `${FOOTER}
await started(); await pause(1000);
mark("menu", panel() ? "yes" : "no");
if (panel()) {
  assert.match(text(), /Update available .*> Copy command\\s+Remind me tomorrow\\s+Skip this version/);
  assert.match(text(), /GH_GLANCE_UPDATES=notify/);
  assert.match(frame().at(-1), /Back: Esc/);
  send(ESC); await until(() => !panel());
}
await noticed();
send("j"); await until(() => cursorRow() !== "");
send(ENTER); await until(() => opened().length === 1);
`;
  const panes = ["acme/widget", "acme/other"].map((repo) =>
    prepare(t, { policy: "prompt", configHome, args: `--repo ${repo}`, program }));
  const results = await Promise.all(panes.map(async ({ settings, finish }) => finish(await captureAsync(settings))));
  assert.equal(results.flatMap(({ io }) => shown(io, "registry-request")).length, 1);
  assert.deepEqual(results.map(({ read }) => read("menu")).sort(), ["no", "yes"]);
  const { latest, skippedVersion, remindAfter } = savedState(configHome);
  assert.equal(latest.version, NEWER);
  assert.equal(skippedVersion, null);
  assert.ok(remindAfter > Date.now(), "Esc postponed the reminder");
});

test("a key that came first keeps the keyboard, and the selected row still opens", (t) => {
  const configHome = sharedConfig(t);
  const { io } = scenario(t, { policy: "prompt", configHome, replies: [{ version: NEWER, hold: "reply" }], program: `${FOOTER}
await until(() => requests().length === 1);
await ready();
const before = footer();
send("j"); await until(() => cursorRow() !== "");
const row = cursorRow();
assert.ok(!footer().includes("U "));
release("reply"); await noticed(); await pause(400);
assert.ok(!panel());
assert.equal(cursorRow(), row);
assert.equal(before.slice(0, 25), footer().slice(0, 25));
send(ENTER); await until(() => opened().length === 1);
` });
  assert.equal(shown(io, "registry-request").length, 1);
  assert.equal(savedState(configHome).prompted, null);
});

test("a late answer, a late tab and lost focus leave only the notice", (t) => {
  const late = scenario(t, { policy: "prompt", replies: [{ version: NEWER, hold: "reply" }], program: `${FOOTER}
await until(() => requests().length === 1); await pause(3300);
release("reply"); await ready(); await noticed(); await pause(300); assert.ok(!panel());
` });
  assert.equal(shown(late.io, "registry-request").length, 1);
  scenario(t, { policy: "prompt", state: { delayByCommand: { actions: 4000 } }, program: `${FOOTER}
await noticed(); assert.ok(!/ci: pin/.test(screen()));
await until(() => /ci: pin/.test(screen())); await pause(500); assert.ok(!panel());
` });
  for (const input of ['send(ESC + "[O"); await pause(100);', 'send(PASTE + "brew upgrade gh-glance\\r" + END); await pause(100);',
    'send("?"); await until(() => screen().includes("? close")); send("?"); await ready();']) {
    scenario(t, { policy: "prompt", replies: [{ version: NEWER, hold: "reply" }], program: `${FOOTER}
await ready(); await until(() => requests().length === 1);
${input}
release("reply"); await noticed(); await pause(300); assert.ok(!panel()); assert.deepEqual(opened(), []);
` });
  }
});

test("a login that changed after the rows arrived keeps the menu closed", (t) => {
  for (const change of [false, true]) {
    scenario(t, { policy: "prompt", replies: [{ version: NEWER, hold: "reply" }], env: { GH_TOKEN: "" }, program: `${FOOTER}
await ready(); await until(() => requests().length === 1);
${change ? 'writeFileSync(process.env.XDG_CONFIG_HOME + "/hosts.yml", "fixture-account: other\\n");' : ""}
release("reply"); await until(() => panel() || /Disconnected/.test(footer())); await pause(400);
assert.equal(panel(), ${!change});
if (panel()) { send(ESC); await until(() => !panel()); }
` });
  }
});

test("a slow repository lookup moves the start of the window, and a key typed meanwhile still counts", (t) => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "gh-glance-updates-slow-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", folder]);
  execFileSync("git", ["-C", folder, "remote", "add", "origin", "https://github.com/acme/widget.git"]);
  const bin = join(folder, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), `#!/bin/sh\ntouch '${folder}/asked'\nsleep 3.5\nexec /usr/bin/git "$@"\n`, { mode: 0o755 });
  for (const early of [false, true]) {
    rmSync(join(folder, "asked"), { force: true });
    const { settings, finish } = prepare(t, { policy: "prompt", args: "", env: { GH_GLANCE_CAPTURE_CWD: folder, GH_REPO: "" }, program: `${FOOTER}
await until(() => existsSync("${folder}/asked"));
${early ? 'await pause(500); send("j");' : ""}
await started(); await pause(400);
assert.equal(panel(), ${!early});
if (panel()) { send(ESC); await until(() => !panel()); }
` });
    settings.env.PATH = `${bin}:${settings.env.PATH}`;
    finish(capture(settings));
  }
});

test("without any setting the menu opens by itself, also after the pane gained focus", (t) => {
  const configHome = sharedConfig(t);
  const { io } = scenario(t, { policy: null, githubStatus: true, configHome, program: `
await until(() => frame().length > 5);
send(ESC + "[I");
await until(panel);
send(DOWN_KEY); send(DOWN_KEY); await until(() => text().includes("> Skip this version"));
send(ENTER); await until(() => !panel());
`.replaceAll("DOWN_KEY", `ESC + "[B"`) });
  assert.equal(shown(io, "registry-request").length, 1);
  assert.ok(shown(io, "status-request").length > 0);
  assert.equal(savedState(configHome).skippedVersion, NEWER);
  // The next pane of the day asks nobody and stays quiet, but knows the release.
  const next = scenario(t, { policy: null, githubStatus: true, configHome, program: `${FOOTER}
await ready(); await noticed(); await pause(500); assert.ok(!panel());
send("U"); await until(() => /> Copy command\\s+Remind me tomorrow\\s+Skip this version/.test(text()));
assert.ok(!text().includes("GH_GLANCE_UPDATES"));
send(ESC); await until(() => !panel());
` });
  assert.deepEqual(shown(next.io, "registry-request"), []);
  assert.equal(savedState(configHome).skippedVersion, null, "the last answer wins");
});

test("a declined status check, manual and off ask nobody and keep no file", (t) => {
  for (const policy of [null, "manual", "off"]) {
    const configHome = sharedConfig(t);
    const { io } = scenario(t, { policy, configHome, program: `
await ready(); await pause(1200);
assert.ok(!panel()); assert.ok(frame().at(-1).endsWith(" ${RUNNING}"));
` });
    assert.deepEqual(io, [], String(policy));
    assert.equal(existsSync(dirname(stateFile(configHome))), false);
  }
});

test("an equal release leaves the footer as it was", (t) => {
  const configHome = sharedConfig(t);
  const { io } = scenario(t, { policy: "prompt", configHome, replies: [{ version: RUNNING }], program: `
await ready(); await until(() => requests().length === 1); await pause(800);
assert.ok(!panel()); assert.ok(frame().at(-1).endsWith(" ${RUNNING}")); assert.ok(!frame().at(-1).includes("U "));
` });
  assert.equal(shown(io, "registry-request").length, 1);
  assert.equal(savedState(configHome).latest.version, RUNNING);
});

test("notify shows the notice, offers only Copy and never changes a saved choice", (t) => {
  const configHome = sharedConfig(t, { skippedVersion: NEWER, remindAfter: 7 });
  const { io } = scenario(t, { policy: "notify", configHome, program: `${FOOTER}
await ready(); await noticed(); await pause(300); assert.ok(!panel());
send("U"); await until(() => text().includes("> Copy command"));
assert.ok(!/Remind|Skip/.test(text()));
send(ENTER); await until(() => text().includes("Command copied")); await until(() => !panel());
send("U"); await until(panel); send(ESC); await until(() => !panel()); await noticed();
` });
  assert.equal(shown(io, "registry-request").length, 1);
  assert.equal(shown(io, "helper").length, 1);
  const { skippedVersion, remindAfter, prompted } = savedState(configHome);
  assert.deepEqual([skippedVersion, remindAfter, prompted], [NEWER, 7, null]);
});

test("the notice fits every width, and only stands where U works", (t) => {
  for (const [cols, rows, notice] of [[24, 10, "U new"], [45, 14, "U Update"], [80, 24, NOTICE], [100, 24, NOTICE]]) {
    const { io } = scenario(t, { cols, rows, policy: "prompt", configHome: sharedConfig(t, foundToday()), program: `
const footer = () => frame().at(-1);
const shows = () => until(() => footer().endsWith(" ${notice}"));
await until(() => screen().includes("Watching") && frame()[0].includes("(4)")); await shows();
for (const key of ["r", "q", "?"]) assert.ok(footer().includes(key));
assert.equal(footer().split("U ").length, 2);
send("j"); await pause(300); await shows();
send("5"); await until(() => frame()[0].includes("[5")); assert.ok(!footer().includes("U "));
send("1"); await shows();
send("?"); await until(() => !footer().includes("U ")); send("?"); await shows();
send("U"); await until(panel); assert.ok(!footer().includes("U "));
send(ESC); await until(() => !panel()); await shows();
if (${cols} >= 80) { send("w"); await until(() => /Esc done/.test(footer())); assert.ok(!footer().includes("U ")); send(ESC); await shows(); }
` });
    assert.deepEqual(shown(io, "registry-request"), []);
  }
  scenario(t, { cols: 100, rows: 24, resize: { cols: 45, rows: 14, afterSeconds: 4 }, policy: "prompt",
    configHome: sharedConfig(t, foundToday()), program: `
await until(() => /\\u2502.*ci: pin/.test(screen()) && frame().at(-1).endsWith(" U Update")); await pause(300);
assert.equal(screen().split("U Update").length, 2); assert.ok(!screen().includes("${RUNNING}"));
` });
});

test("a damaged record explains itself, stays as it is and allows a check for this pane", (t) => {
  const configHome = sharedConfig(t, "{\"version\":1,");
  const { io } = scenario(t, { policy: "prompt", configHome, program: `${FOOTER}
await ready(); await pause(500);
assert.deepEqual(requests(), []);
send("U"); await until(() => /damaged.*Close panes and move the update file aside, then restart\\./.test(text()));
assert.match(text().replaceAll(" ", ""), /updates\\/state\\.json/);
send("r"); await until(() => text().includes("> Copy command"));
assert.ok(!/Remind|Skip/.test(text()));
send(ESC); await until(() => !panel()); await noticed();
` });
  assert.equal(shown(io, "registry-request").length, 1);
  assert.equal(readFileSync(stateFile(configHome), "utf8"), "{\"version\":1,");
});

// A pane that reads a collector in this process, directly or through a fake
// `ssh` that runs the real bridge. `serve` plays the collector's data source.
async function connectedPane(t, connection, serve, program, { policy = "prompt", tab = "issues", collectorRoot = null } = {}) {
  if (collectorRoot === null) {
    collectorRoot = mkdtempSync("/tmp/ggu-");
    t.after(() => rmSync(collectorRoot, { recursive: true, force: true }));
  }
  const { settings, finish } = prepare(t, { policy, configHome: collectorRoot,
    args: `--connect ${connection} --repo acme/widget --tab ${tab}`, program });
  if (connection !== "local") {
    const bin = join(collectorRoot, "bin");
    if (!existsSync(bin)) {
      mkdirSync(bin);
      symlinkSync(fileURLToPath(new URL("../fixtures/ssh", import.meta.url)), join(bin, "ssh"));
    }
    settings.env.PATH = `${bin}:${settings.env.PATH}`;
    settings.env.HOME = collectorRoot;
  }
  const start = () => createCollectorService({
    config: normalizeCollectorConfig({ version: 1, providers: { personal: { type: "gh", host: "github.com" } },
      targets: [{ host: "github.com", repo: "acme/widget", provider: "personal" }] }),
    pathOptions: { env: { XDG_CONFIG_HOME: collectorRoot }, platform: process.platform },
    runtime: { close() {}, subscribe({ resource, onSnapshot }) {
      let open = true;
      const send = (rows = [], hold = null) => open && onSnapshot({ generation: 1, rows,
        pageInfo: { loadedPages: 1, hasNextPage: false }, lastSuccessAt: Date.now(), lastChangedAt: Date.now(),
        nextDueAt: Date.now() + 60_000, hold, meta: { at: Date.now(), truncated: false }, securityNotes: [],
        securityBlind: false, capabilities: {} });
      void serve({ resource, send, root: settings.env.GH_GLANCE_FIXTURE_STATE.replace(/\/state\.json$/, ""),
        async restart() { await service.close(); service = await start(); } });
      return { updateDemand() {}, refresh() {}, inspect() {}, close() { open = false; } };
    } },
  });
  let service = await start();
  t.after(() => service.close());
  const captured = await captureAsync(settings);
  await service.close();
  const outcome = finish(captured);
  assert.equal(shown(outcome.io, "registry-request").length, policy === "off" ? 0 : 1, "only the pane asks, once");
  assert.deepEqual(outcome.result.fixtureCalls.filter((line) => !line.startsWith("open ")), []);
  return outcome;
}
const ISSUE = { number: 41, title: "Synthetic issue", author: "ana", label: "bug", updatedAt: "2026-10-20T00:00:00Z",
  url: "https://github.com/acme/widget/issues/41" };

for (const connection of ["local", "ssh:studio"]) {
  test(`a pane connected through ${connection} waits for the snapshot of its own tab`, async (t) => {
    let delivered = 0;
    const { read, result } = await connectedPane(t, connection, async ({ resource, send, root }) => {
      // Another tab proves the connection first. That says nothing about Issues.
      if (resource !== "issues") { send(); return; }
      await wait(1_200);
      delivered = Date.now();
      send([ISSUE]);
      while (!existsSync(join(root, "remove-row"))) await wait(20);
      send([]);
      writeFileSync(join(root, "row-removed"), "");
    }, `
await until(panel); mark("opened", String(Date.now()));
mark("remove-row", "yes"); await until(() => existsSync(root + "/row-removed")); await pause(300);
assert.ok(panel()); send(ESC); await until(() => !panel());
await until(() => /No open issues|0 of 0|\\(0\\)/.test(screen()));
send("j"); send(ENTER); await pause(300);
assert.deepEqual(opened(), [], "a row that is gone cannot be opened"); assert.equal(cursorRow(), "");
`);
    assert.ok(Number(read("opened")) >= delivered, "the menu opened before the tab had an answer");
    assert.equal(result.fixtureCalls.some((line) => line.startsWith("open ")), false);
  });

  test(`a hold or a lost connection through ${connection} ends the chance for the menu`, async (t) => {
    await connectedPane(t, connection, ({ resource, send }) => send([], resource === "issues" ? "app-auth" : null), `${FOOTER}
await until(() => footer().includes("U Update")); await pause(3500); assert.ok(!panel());
`);
    let connections = 0;
    await connectedPane(t, connection, async ({ resource, send, restart }) => {
      // The first snapshot of any tab proves the connection that is then lost.
      if (resource !== "issues") { send(); return; }
      connections += 1;
      if (connections > 1) { send([ISSUE]); return; }
      await wait(300);
      await restart();
    }, `${FOOTER}
await until(() => screen().includes("Synthetic issue")); await until(() => footer().includes("U Update"));
await pause(1500); assert.ok(!panel());
`);
    assert.ok(connections > 1, "the pane connected again");
  });
}

  // Only an SSH connection has rows of its own to start with.
test("rows kept from an earlier SSH connection wait until the same rows arrive", async (t) => {
    const collectorRoot = mkdtempSync("/tmp/ggu-");
    t.after(() => rmSync(collectorRoot, { recursive: true, force: true }));
    await connectedPane(t, "ssh:studio", ({ send }) => send([ISSUE]), `
await until(() => screen().includes("Synthetic issue")); await pause(1500);
`, { policy: "off", collectorRoot });
    let delivered = 0;
    const { read } = await connectedPane(t, "ssh:studio", async ({ resource, send }) => {
      if (resource === "issues") { await wait(1_000); delivered = Date.now(); }
      send([ISSUE]);
    }, `
await until(() => screen().includes("Synthetic issue")); mark("rows", String(Date.now()));
await until(panel); mark("opened", String(Date.now())); send(ESC); await until(() => !panel());
`, { collectorRoot });
    assert.ok(Number(read("rows")) < delivered, "the pane started with the rows of the earlier one");
    assert.ok(Number(read("opened")) >= delivered, "the menu opened before the tab had an answer");
  });

test("rows from an earlier session are not an answer", async (t) => {
  const configHome = sharedConfig(t);
  scenario(t, { policy: "off", configHome, refresh: 2, program: "await ready();" });
  await wait(3_000);
  scenario(t, { policy: "prompt", configHome, refresh: 2, state: { delayByCommand: { actions: 4_000 } }, program: `${FOOTER}
await until(() => /ci: pin/.test(screen()));
await noticed(); await pause(4500); assert.ok(!panel());
` });
});

test("the same rows as before are an answer when GitHub sent them now", async (t) => {
  const configHome = sharedConfig(t);
  scenario(t, { policy: "off", configHome, refresh: 2, program: "await ready();" });
  await wait(3_000);
  scenario(t, { policy: "prompt", configHome, refresh: 2, program: `
await until(panel); assert.ok(calls().some((line) => /actions\\/runs\\?.*If-None-Match/.test(line)), "GitHub confirmed the rows");
send(ESC); await until(() => !panel()); assert.match(screen(), /ci: pin/);
` });
});

test("a live resize across each limit of the notice keeps the status and the keys", (t) => {
  // The first width that shows each text, one column for the frame included.
  const limits = [[45, "U Update"], [50, "U Update available"], [NOTICE.length + 53, NOTICE]];
  for (const [from, to, notice] of limits.flatMap(([cols, wide], index) => [[cols - 1, cols, wide],
    [cols, cols - 1, index ? limits[index - 1][1] : "U Update available"]])) {
    const { settings, finish } = prepare(t, { cols: from, rows: 24, resize: { cols: to, rows: 24, afterSeconds: 5 }, policy: "prompt",
      configHome: sharedConfig(t, foundToday()), program: `
const footer = () => frame().at(-1);
await until(() => /ci: pin/.test(screen()));
await until(() => footer().length === ${to - 1} && footer().endsWith(" ${notice}")); await pause(300);
assert.equal(footer().split("U ").length, 2); for (const key of ["r", "q", "?"]) assert.ok(footer().includes(key));
` });
    finish(capture(settings));
  }
});

test("a pane without a usable repository, or with an empty quota, opens no menu", (t) => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "gh-glance-updates-setup-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", folder]);
  const configHome = sharedConfig(t);
  const setup = scenario(t, { policy: "prompt", configHome, args: "", env: { GH_GLANCE_CAPTURE_CWD: folder, GH_REPO: "" }, program: `
await until(() => /No GitHub remote found/.test(screen())); await pause(3200); assert.ok(!panel());
assert.ok(!frame().at(-1).includes("U "));
` });
  assert.deepEqual(setup.io, []);
  assert.equal(existsSync(dirname(stateFile(configHome))), false);
  const empty = { limit: 5000, used: 5000, remaining: 0, resetMs: Math.ceil(Date.now() / 1000) * 1000 + 3_600_000 };
  scenario(t, { policy: "prompt", state: { core: empty }, program: `
await until(() => /Paused/.test(frame().at(-1)) && /U (Update|new)/.test(frame().at(-1))); await pause(3200); assert.ok(!panel());
` });
});

for (const [name, options] of [
  ["ASCII icons without colour", { icons: "ascii", env: { NO_COLOR: "1" } }],
  ["linear reader output", { env: { INK_SCREEN_READER: "true", NO_COLOR: "1" } }],
]) {
  test(`the menu and the notice are complete with ${name}`, (t) => {
    const { result } = scenario(t, { ...options, policy: "prompt", program: `
await until(() => raw().includes("Remind me tomorrow")); await pause(300);
send(ESC); await until(() => /U Update available v/.test(raw().replaceAll(/\\u001b\\[[0-9;]*m/g, ""))); await pause(200);
` });
    for (const pattern of [/Update available/, />\s?Copy command/, /Skip this version/, /GH_GLANCE_UPDATES=notify/]) {
      assert.ok(pattern.test(result.raw), String(pattern));
    }
  });
}

test("a check adds no GitHub request, comes after the first frame and leaves other files alone", (t) => {
  const widths = `${JSON.stringify({ version: 1, tabs: { actions: { workflow: 14 } } })}\n`;
  const runs = ["off", "prompt"].map((policy) => {
    const configHome = sharedConfig(t);
    mkdirSync(join(configHome, "gh-glance"), { recursive: true, mode: 0o700 });
    writeFileSync(join(configHome, "gh-glance/preferences.json"), widths, { mode: 0o600 });
    const { io, result } = scenario(t, { policy, configHome, program: policy === "off" ? "await ready(); await pause(1200);" : `
await until(panel); send("j"); send("j"); await until(() => text().includes("> Skip this version"));
send(ENTER); await until(() => !panel()); await pause(300);
` });
    assert.equal(readFileSync(join(configHome, "gh-glance/preferences.json"), "utf8"), widths);
    return { io, calls: result.fixtureCalls.toSorted(), files: readdirSync(join(configHome, "gh-glance")).toSorted() };
  });
  assert.deepEqual(runs[1].calls, runs[0].calls);
  assert.deepEqual(runs[1].files.filter((name) => !runs[0].files.includes(name)), ["updates"]);
  const [{ written }] = shown(runs[1].io, "registry-request");
  assert.ok(written > 500, `only ${written} bytes were on the screen when the check started`);
});
