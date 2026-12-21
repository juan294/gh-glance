import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { capture, isStatusLine, waitForAwk } from "./capture.mjs";
import { AUTH_RETRY_MS, GOVERNOR_PHASE_WINDOW_MS, resourceReserve, tabRequestCost, pollPolicyInterval } from "../../index.mjs";

const ESC = String.fromCharCode(27);
const strip = (text) =>
  text.replace(new RegExp(`${ESC}\\[[0-9;?]*[A-Za-z]`, "g"), "").replace(/\r/g, "");

function checkingForegroundStates(text) {
  const states = [];
  let brightCyan = false;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === ESC && text[index + 1] === "[") {
      let end = index + 2;
      while (end < text.length && !/[A-Za-z]/.test(text[end])) end += 1;
      if (text[end] === "m") {
        const values = text
          .slice(index + 2, end)
          .split(";")
          .map((value) => Number(value || 0));
        if (values.includes(0) || values.includes(39)) brightCyan = false;
        if (values.includes(96)) brightCyan = true;
      }
      index = end;
      continue;
    }
    if (text.startsWith("Checking", index)) states.push(brightCyan);
  }
  return states;
}

function withCounterCapture(prefix, initial, build) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const counter = join(root, "counter");
  writeFileSync(counter, `${initial}\n`, "utf8");
  try {
    return build(counter);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function quitAfterCached(tab) {
  return 'cache="$XDG_CONFIG_HOME/gh-glance/dashboard-cache.json"; tries=0; ' +
    `while ! grep -q '"${tab}"' "$cache" 2>/dev/null && [ $tries -lt 150 ]; do ` +
    'tries=$((tries + 1)); sleep .1; done; sleep .3; printf q';
}

const recovered = withCounterCapture("gh-glance-recover-", 1, (counter) =>
  capture({
    cols: 80,
    rows: 24,
    settle: 12,
    args: "--tab issues",
    env: {
      GH_GLANCE_FIXTURE_FAIL_FIRST_FILE: counter,
      GH_GLANCE_FIXTURE_FAIL_FIRST_ON: "graphql-data",
      GH_GLANCE_FIXTURE_FAIL_FIRST_MESSAGE: "dial tcp: temporary network failure",
    },
  }),
);

// One phase plus a full six-point lane at the fixture quota, HTTP start
// gaps, and a two-second process/render margin bound each readiness wait.
const securityCalls = tabRequestCost("security").core;
const securityReadyMs = Math.ceil(GOVERNOR_PHASE_WINDOW_MS +
  securityCalls * 3_600_000 / (5000 - resourceReserve(5000)) +
  securityCalls * 250 + 2000);
const recoveredSecurityCache = (cache) => Object.values(cache?.targets ?? {}).some((entry) =>
  Array.isArray(entry.tabs?.security?.data) && entry.securityBlind === false && entry.securityNotes?.length === 0);

// This fixed stdin driver observes completed UI/cache evidence. It emits no
// manual key while the initial failed batch is still running, and never waits
// long enough for the source auth ladder to recover without that key. The key
// is `R`: `r` is now an ordinary conditional check at manual priority, and
// clearing a negative capability backoff is what distinguishes the stronger
// resynchronization from it.
function forceSecurityAfterFailure(waitMs, recovered) {
  const { readFileSync } = require("node:fs");
  const waitCell = new Int32Array(new SharedArrayBuffer(4));
  const waitFor = (predicate) => {
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      try { if (predicate()) return true; } catch { /* evidence not published yet */ }
      Atomics.wait(waitCell, 0, 0, 100);
    }
    return false;
  };
  const failed = waitFor(() => /Dependabot.*not logged/.test(readFileSync(process.env.GH_GLANCE_CAPTURE_OUT, "utf8")));
  if (failed) {
    process.stdout.write("R");
    waitFor(() => recovered(JSON.parse(readFileSync(`${process.env.XDG_CONFIG_HOME}/gh-glance/dashboard-cache.json`, "utf8"))));
    Atomics.wait(waitCell, 0, 0, 300);
  }
  process.stdout.write("q");
}

const forcedSecurity = withCounterCapture("gh-glance-security-force-", 1, (counter) => {
  const configHome = dirname(counter);
  const result = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 15,
    args: "--tab security",
    configHome,
    stdin: `node -e '(${forceSecurityAfterFailure.toString()})(${securityReadyMs}, ${recoveredSecurityCache.toString()})'`,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_FAIL_FIRST_FILE: counter,
      GH_GLANCE_FIXTURE_FAIL_FIRST_ON: "dependabot",
      GH_GLANCE_FIXTURE_FAIL_FIRST_MESSAGE:
        "You are not logged into any GitHub hosts. To log in, run: gh auth login",
    },
  });
  let cached;
  try { cached = JSON.parse(readFileSync(join(configHome, "gh-glance", "dashboard-cache.json"), "utf8")); } catch { /* recovery assertion reports an absent cache */ }
  result.securityRecovered = recoveredSecurityCache(cached);
  return result;
});

const cachedConfigHome = mkdtempSync(join(tmpdir(), "gh-glance-cached-pty-"));

const screenReader = capture({
  cols: 80,
  rows: 24,
  settle: 7,
  env: { INK_SCREEN_READER: "true" },
  configHome: cachedConfigHome,
});

const waitForStalledRow =
  "tries=0; cache=\"$XDG_CONFIG_HOME/gh-glance/dashboard-cache.json\"; " +
  "while ! grep -Eq '\"databaseId\"[[:space:]]*:[[:space:]]*101' \"$cache\" " +
  "2>/dev/null && [ $tries -lt 150 ]; do " +
  // The initial two-call Actions reservation advances the full-budget lane by
  // 1.8s. Wait through that slot so this abort test does not depend on a race
  // with an unrelated automatic poll.
  "tries=$((tries + 1)); sleep .1; done; ";
const waitForStalledRender =
  "tries=0; while ! grep -q 'ci: pin' \"$GH_GLANCE_CAPTURE_OUT\" " +
  "2>/dev/null && [ $tries -lt 150 ]; do tries=$((tries + 1)); sleep .1; done; ";
const waitForStalledLane =
  "tries=0; governor_dir=\"$XDG_CONFIG_HOME/gh-glance/coordination-v2\"; " +
  "while ! node -e 'const f=require(\"fs\"),d=process.argv[1],n=f.readdirSync(d).find(" +
  "x=>/^quota-[a-f0-9]{64}\\.json$/.test(x));process.exit(n&&JSON.parse(" +
  "f.readFileSync(d+\"/\"+n)).budgets.core.laneNextAt<=Date.now()?0:1)' " +
  "\"$governor_dir\" 2>/dev/null && [ $tries -lt 100 ]; do " +
  "tries=$((tries + 1)); sleep .05; done; ";
const waitForStalledOpen =
  "tries=0; while ! grep -q '^open ' \"$GH_GLANCE_CAPTURE_OUT.calls\" " +
  "2>/dev/null && [ $tries -lt 100 ]; do tries=$((tries + 1)); sleep .1; done; ";
const stalledRoot = mkdtempSync(join(tmpdir(), "gh-glance-stalled-open-"));
const stalledMarker = join(stalledRoot, "opened-at");
const stalledStages = join(stalledRoot, "stages");
let stalledOpen;
let stalledElapsedMs;
try {
  stalledOpen = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 15,
    args: "--refresh 40",
    stdin: "printf 'start:%s\\n' \"$(date +%s)\" >> \"$GH_GLANCE_STALLED_STAGES\"; " +
      waitForStalledRow + "printf 'row:%s:%s\\n' \"$tries\" \"$(date +%s)\" >> \"$GH_GLANCE_STALLED_STAGES\"; " +
      waitForStalledRender + "printf 'render:%s:%s\\n' \"$tries\" \"$(date +%s)\" >> \"$GH_GLANCE_STALLED_STAGES\"; " +
      waitForStalledLane + "printf 'lane:%s:%s\\n' \"$tries\" \"$(date +%s)\" >> \"$GH_GLANCE_STALLED_STAGES\"; " +
      "printf 'j'; sleep 1; printf '\\r'; " + waitForStalledOpen +
      "printf 'open:%s:%s\\n' \"$tries\" \"$(date +%s)\" >> \"$GH_GLANCE_STALLED_STAGES\"; " +
      "node -e 'require(\"fs\").writeFileSync(process.argv[1],String(Date.now()))' " +
      "\"$GH_GLANCE_OPEN_MARKER\"; printf 'q'; sleep 2",
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_STALL_VIEW: "1",
      GH_GLANCE_OPEN_MARKER: stalledMarker,
      GH_GLANCE_STALLED_STAGES: stalledStages,
    },
  });
  stalledElapsedMs = Date.now() - Number(readFileSync(stalledMarker, "utf8"));
  const stageLines = readFileSync(stalledStages, "utf8").trim().split("\n");
  const stageTries = Object.fromEntries(stageLines.slice(1).map((line) => {
    const [stage, tries] = line.split(":");
    return [stage, Number(tries)];
  }));
  assert.ok(stageTries.row < 150 && stageTries.render < 150 &&
    stageTries.lane < 100 && stageTries.open < 100,
  `stalled opener synchronization failed: ${stageLines.join(", ")}; frame: ${stalledOpen.finalFrame.lines.join(" | ")}`);
} catch (error) {
  try { error.message += `; stages: ${readFileSync(stalledStages, "utf8")}`; } catch { error.message += "; stages: none"; }
  throw error;
} finally {
  rmSync(stalledRoot, { recursive: true, force: true });
}

const insertedAbove = withCounterCapture("gh-glance-run-sequence-", 0, (counter) => {
  const waitForFirstList =
    "tries=0; while ! grep -q 'docs: update the readme' \"$GH_GLANCE_CAPTURE_OUT\" " +
    "2>/dev/null && [ $tries -lt 200 ]; do tries=$((tries + 1)); sleep .1; done; ";
  const waitForExpandedList =
    "tries=0; while ! grep -q 'new run one' \"$GH_GLANCE_CAPTURE_OUT\" " +
    "2>/dev/null && [ $tries -lt 200 ]; do tries=$((tries + 1)); sleep .1; done; ";
  return capture({
    cols: 80,
    rows: 12,
    signal: "none",
    settle: 30,
    args: "--refresh 40",
    stdin:
      waitForFirstList + "printf 'j'; sleep .2; printf 'j'; sleep .2; printf 'j'; " +
      "sleep .2; printf 'j'; sleep 1; printf 'r'; " + waitForExpandedList +
      "printf '\\r'; sleep 1; printf 'q'; sleep 2",
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_RUN_SEQUENCE_FILE: counter,
    },
  });
});

const noColorFailure = capture({
  cols: 80,
  rows: 24,
  settle: 7,
  args: "--tab issues",
  env: {
    NO_COLOR: "1",
    GH_GLANCE_FIXTURE_FAIL: "dial tcp: fixture unavailable",
    GH_GLANCE_FIXTURE_FAIL_ON: "graphql-data",
  },
});

const narrowAuthFailure = capture({
  cols: 45,
  rows: 20,
  settle: 7,
  args: "--tab issues",
  env: {
    GH_GLANCE_FIXTURE_FAIL:
      "You are not logged into any GitHub hosts. To log in, run: gh auth login",
    GH_GLANCE_FIXTURE_FAIL_ON: "graphql-data",
  },
});

const actionsReadyMs = Math.ceil(GOVERNOR_PHASE_WINDOW_MS +
  tabRequestCost("actions").core * 3_600_000 / (5000 - resourceReserve(5000)) +
  tabRequestCost("actions").core * 250 + 2000);
const automaticPollWaitMs = 2 * actionsReadyMs + pollPolicyInterval({
  tab: "actions", floorMs: 5000, demand: "active", unchangedCount: 2, inProgressCI: false,
});
// The first automatic poll revalidates the warm rows. The second returns a
// distinct row, so its settled frame cannot be mistaken for the first poll's.
const automaticPollDriver = join(cachedConfigHome, "automatic-poll.mjs");
writeFileSync(automaticPollDriver, `
import { readFileSync } from 'node:fs';
import { isStatusLine, parseCapture } from ${JSON.stringify(new URL('./capture.mjs', import.meta.url).href)};
const deadline = Date.now() + ${automaticPollWaitMs};
try {
  while (Date.now() < deadline) {
    try {
      const raw = readFileSync(process.env.GH_GLANCE_CAPTURE_OUT, 'utf8');
      const { liveScreen } = parseCapture(raw, { cols: 80, rows: 24 });
      if (liveScreen.lines.some(line => line.includes('new run one')) &&
        liveScreen.lines.some(line => isStatusLine(line) && / Watching(?:\\s|$)/.test(line))) break;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
} finally { process.stdout.write('q'); }
`);
const automaticPoll = capture({
  cols: 80,
  rows: 24,
  signal: "none",
  animation: true,
  settle: Math.ceil(automaticPollWaitMs / 1000) + 5,
  args: "--background off",
  stdin: `node '${automaticPollDriver}'`,
  env: {
    GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
    GH_GLANCE_FIXTURE_RUN_SEQUENCE_FILE: join(cachedConfigHome, "automatic-poll-sequence"),
  },
  configHome: cachedConfigHome,
});
rmSync(cachedConfigHome, { recursive: true, force: true });

const shortHelp = capture({
  cols: 45,
  rows: 13,
  signal: "none",
  settle: 12,
  stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "ci: pin actions") { ok=1 }', 200) +
    "printf '?'; " + waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "n/p ?close") { ok=1 }') + "printf q",
});

test("Checking colour state tolerates combined and split SGR sequences", () => {
  assert.deepEqual(
    checkingForegroundStates(
      `${ESC}[96m⣾ Checking${ESC}[39m${ESC}[2m${ESC}[39m⣾ Checking${ESC}[0m`,
    ),
    [true, false],
  );
});

test("a timer-driven list failure recovers in the same process", () => {
  const issueCalls = recovered.fixtureCalls.filter((call) => call.startsWith("graphql issues.page"));
  assert.ok(issueCalls.length >= 2, `expected a retry, saw ${issueCalls.length} issue calls`);
  assert.match(recovered.finalFrame.lines.join("\n"), /#41 SIGTERM/);
  assert.doesNotMatch(recovered.finalFrame.lines.join("\n"), /temporary network failure/i);
});

test("empty list output stays silent and retries on the next tick", () => {
  const result = withCounterCapture("gh-glance-empty-list-", 1, (counter) =>
    capture({
      cols: 80,
      rows: 24,
      settle: 10,
      args: "--tab issues --refresh 2",
      env: {
        GH_GLANCE_FIXTURE_EMPTY_FIRST_FILE: counter,
        GH_GLANCE_FIXTURE_EMPTY_FIRST_ON: "graphql-data",
      },
    }),
  );
  const issueCalls = result.fixtureCalls.filter((call) => call.startsWith("graphql issues.page"));
  assert.ok(issueCalls.length >= 2, `expected an immediate retry, saw ${issueCalls.length} issue calls`);
  assert.match(result.finalFrame.lines.join("\n"), /#41 SIGTERM/);
  assert.doesNotMatch(result.raw, /JSON input/);
  assert.equal(result.everShown(/JSON input/), false, 'the screen showed "JSON input"');
});

test("empty Security source output preserves rows and retries without an internal note", () => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-empty-security-"));
  const counter = join(root, "empty-counter");
  writeFileSync(counter, "1\n", "utf8");
  try {
    capture({
      cols: 80,
      rows: 24,
      signal: "none",
      settle: 15,
      args: "--tab security",
      stdin: quitAfterCached("security"),
      configHome: root,
      env: { GH_GLANCE_FIXTURE_SECURITY_ALERTS: "1" },
    });
    const result = capture({
      cols: 80,
      rows: 24,
      settle: 20,
      args: "--tab security --refresh 2",
      configHome: root,
      env: {
        GH_GLANCE_FIXTURE_EMPTY_FIRST_FILE: counter,
        GH_GLANCE_FIXTURE_EMPTY_FIRST_ON: "dependabot",
        GH_GLANCE_FIXTURE_SECURITY_ALERTS: "1",
      },
    });
    const dependabotCalls = result.fixtureCalls.filter(
      (call) => call.startsWith("api ") && call.includes("dependabot"),
    );
    assert.ok(
      dependabotCalls.length >= 2,
      `expected an immediate Security retry, saw ${dependabotCalls.length} Dependabot calls`,
    );
    assert.match(result.raw, /cached dependency alert/);
    assert.match(result.finalFrame.lines.join("\n"), /cached dependency alert/);
    assert.doesNotMatch(result.raw, /JSON input/);
    assert.equal(result.everShown(/JSON input/), false, 'the screen showed "JSON input"');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("R bypasses a source auth backoff that r deliberately leaves in place", () => {
  assert.ok(2 * securityReadyMs + 300 < AUTH_RETRY_MS[0], "readiness cannot outlast the auth backoff");
  assert.match(strip(forcedSecurity.raw), /Dependabot.*not logged/, "manual input must follow the rendered initial auth failure");
  assert.equal(forcedSecurity.securityRecovered, true, "forced refresh did not publish a complete successful Security snapshot");
  const dependabotCalls = forcedSecurity.fixtureCalls.filter(
    (call) => call.startsWith("api ") && call.includes("dependabot"),
  );
  assert.ok(
    dependabotCalls.length >= 2,
    `expected one failed and one forced-success call, saw ${dependabotCalls.length}`,
  );
  assert.equal(forcedSecurity.exitCode, 0);
  assert.doesNotMatch(forcedSecurity.finalFrame.lines.join("\n"), /not logged|auth login/i);
});

test("Ink screen-reader rendering has a linear content smoke test", () => {
  const plain = strip(screenReader.raw);
  assert.ok(screenReader.fixtureCalls.some((call) => call.includes("/actions/runs?")));
  assert.match(plain, /success ci: pin actions to commit SHAs/);
  assert.equal(screenReader.exitCode, 143);
});

test("quitting aborts an in-flight open child instead of waiting for it", () => {
  assert.equal(stalledOpen.exitCode, 0);
  // Opening a row spends no request now, so the child being aborted is the
  // platform opener rather than `gh run view --web`. The contract under test is
  // unchanged: quitting must not wait for it.
  assert.equal(
    stalledOpen.fixtureCalls.filter((call) => call.startsWith("open ")).length,
    1,
  );
  assert.ok(stalledElapsedMs < 15_000, `open child kept the app alive for ${stalledElapsedMs} ms`);
});

test("selection stays visible and opens the same item after rows insert above it", () => {
  const frame = insertedAbove.finalFrame.lines.join("\n");
  assert.match(frame, />.*test: terminal lifecycle/);
  // The opener is handed the row's own URL, so the run id in it is the proof
  // that selection still points at the same item after rows inserted above it.
  assert.ok(
    insertedAbove.fixtureCalls.some((call) => call.startsWith("open ") && call.includes("/104")),
    insertedAbove.fixtureCalls.join("\n"),
  );
});

test("NO_COLOR retains an ASCII failure marker in the tab bar", () => {
  assert.match(strip(noColorFailure.raw), /2:Issues x/);
});

test("a narrow auth failure starts with the recovery action", () => {
  assert.match(narrowAuthFailure.finalFrame.lines.join("\n"), /Run gh auth status/);
});

test("a cache-hydrated adapted check is static and settles before routine polls", () => {
  assert.equal(automaticPoll.exitCode, 0);
  const runCalls = automaticPoll.fixtureCalls.filter((call) => call.includes("/actions/runs?"));
  assert.ok(runCalls.length >= 2, `expected automatic polls, saw ${runCalls.length}`);
  const firstFrameEnd = automaticPoll.raw.indexOf(`${ESC}[?2026l`);
  assert.ok(firstFrameEnd >= 0, "expected a complete synchronized dashboard frame");
  assert.match(strip(automaticPoll.raw.slice(0, firstFrameEnd)), /docs: update the readme/,
    "expected cached Actions rows in the initial dashboard frame");

  // A floor-rate poll can run silently. Any visible adapted checks on this
  // hydrated dashboard must use a static glyph, even with animation enabled.
  const checking = automaticPoll.liveScreen.statusHistory.filter((line) => / Checking(?:\s|$)/.test(line));
  assert.ok(new Set(checking.map((line) => [...line][0])).size <= 1, checking.join(" -> "));
  const final = automaticPoll.finalFrame.lines;
  assert.match(final.join("\n"), /new run one/, "expected the second automatic poll to render");
  assert.match(final.find(isStatusLine) ?? "", / Watching(?:\s|$)/, "expected a settled footer after the second poll");
});

test("short contextual help keeps source context and explicit paging and exit", () => {
  const frame = shortHelp.finalFrame.lines.join("\n");
  assert.match(frame, /quit/i);
  assert.match(frame, /[Rr]efresh/);
  assert.match(frame, /Checked/);
  assert.match(frame, /n\/p \?close/);
  assert.match(frame, /q\/Esc\/\^C quit/);
});
