import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { execFileSync } from "node:child_process";

import {
  acquisitionStorePath,
  dashboardCacheTarget,
  loadAcquisitionStore,
  resourceReserve,
  tabRequestCost,
  COORDINATION_NOTICE_AFTER_MS,
} from "../../index.mjs";
import { capture, captureAsync, isStatusLine, waitForAwk, waitForScreen } from "./capture.mjs";
import { holdCiAdmission } from "./ci-admission.mjs";
import { seedKnownHeldIdentity } from "./fixtures/known-identity.mjs";

// What one Actions fetch reserves. Read from the cost table rather than written
// as a literal, so re-pricing the tab cannot leave this searching for a
// reservation shape that no longer exists.
const ACTIONS_CORE_COST = tabRequestCost("actions").core;

function configRoot(t, prefix) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function captureCount(token) {
  return `awk '{ count += gsub(/${token}/, "&") } END { print count + 0 }' ` +
    '"$GH_GLANCE_CAPTURE_OUT" 2>/dev/null';
}

function quitAfterCached(tab) {
  return 'cache="$XDG_CONFIG_HOME/gh-glance/dashboard-cache.json"; ' +
    waitForAwk('"$cache"', `index($0, "\\"${tab}\\"") { ok=1 }`) +
    "sleep .3; printf q";
}

function sharedFixture(t, overrides = {}) {
  const root = configRoot(t, "gh-glance-status-");
  const now = Date.now();
  const statePath = join(root, "fixture.json");
  const state = {
    createdAt: now,
    core: { limit: 5000, used: 0, remaining: 5000, resetMs: now + 3_600_000 },
    graphql: { limit: 5000, used: 0, remaining: 5000, resetMs: now + 3_600_000 },
    events: [],
    ...overrides,
  };
  if (state.core.remaining === 0) seedKnownHeldIdentity(root, state, now);
  writeFileSync(statePath, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  return {
    root,
    statePath,
    read: () => JSON.parse(readFileSync(statePath, "utf8")),
  };
}

function governorPath(root) {
  const directory = join(root, "gh-glance", "coordination-v2");
  const name = readdirSync(directory).find((entry) => /^quota-[a-f0-9]{64}\.json$/.test(entry));
  assert.ok(name, "governor state was not created");
  return join(directory, name);
}

const dataStarts = (state, pane = null) => state.events.filter((event) =>
  event.type === "start" && (pane === null || event.pane === pane) && (
    ["run", "issue", "pr"].includes(event.argv[0]) ||
    (event.graphqlOperation
      // The claimed observer is control-plane work, not data. It shares its
      // command line with every page, so only the parsed operation separates them.
      ? event.graphqlOperation !== "graphql.observer"
      : event.argv[0] === "api" && event.argv[1] !== "rate_limit" && !event.argv.includes("user"))
  ));
const actionsRuns = (state, pane = null) => dataStarts(state, pane)
  .filter((event) => event.argv.some((argument) => argument.includes("/actions/runs?")));

const statusLine = (result) => result.finalFrame.lines.find(isStatusLine);
const translatedCoordinationNotice =
  /(?:Can't coordinate API use — retrying|Coordinating with your other panes)/;

test("footer layout keeps semantic status and essential actions from 80 to 24 columns", (t) => {
  for (const cols of [80, 60, 45, 24]) {
    const box = sharedFixture(t, {
      core: { limit: 5000, used: 4450, remaining: 550, resetMs: Date.now() + 3_600_000 },
    });
    const result = capture({
      cols,
      rows: 20,
      signal: "none",
      settle: 15,
      // At 45 columns and wider the reset time must be on the same screen line.
      stdin: waitForScreen(cols >= 45 ? /Paused.*reset|reset.*Paused/ : /Paused/) +
        "sleep .3; printf q",
      configHome: box.root,
      env: {
        GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
        GH_GLANCE_FIXTURE_STATE: box.statePath,
      },
    });
    const line = statusLine(result);
    assert.match(line ?? "", /^‖ Paused/);
    assert.match(line ?? "", /(?:Refresh: )?r(?:\s|$)/);
    assert.match(line ?? "", /(?:Quit: )?q(?:\s|$)/);
    if (cols >= 45) {
      assert.ok(
        result.liveScreen.statusHistory.some((status) => /^‖ Paused.*reset \d+m/.test(status)),
        result.liveScreen.statusHistory.join(" -> "),
      );
    } else {
      assert.doesNotMatch(result.liveScreen.statusHistory.join("\n"), /reset|\d+m/);
    }
    assert.ok(result.finalFrame.widest <= cols, `${cols}-column frame overflowed`);
    assert.ok(result.liveScreen.maxStatusLines <= 1);
    assert.equal(result.liveScreen.lines.at(-1), "");
  }
});

test("four ample panes explain a shared lane without moving the hint group", async (t) => {
  const box = sharedFixture(t, {
    // A smaller but still ample window makes one three-call Security grant
    // reserve a long enough lane for a separately started observer process to
    // render its provenance deterministically.
    core: { limit: 500, used: 0, remaining: 500, resetMs: Date.now() + 3_600_000 },
  });
  const releasePath = join(box.root, "release-sharing-holders");
  const holders = Array.from({ length: 3 }, (_, index) => captureAsync({
    cols: 80,
    rows: 20,
    signal: "none",
    // The observer can legitimately wait 40 seconds for its shared lane. Keep
    // all three owners live past that horizon on both GNU and BSD script(1).
    settle: 65,
    stdin: `i=0; while [ ! -f "${releasePath}" ] && [ "$i" -lt 1200 ]; do ` +
      "sleep .05; i=$((i + 1)); done; printf q",
    args: "--refresh 40 --tab security --background all",
    configHome: box.root,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_STATE: box.statePath,
      GH_GLANCE_FIXTURE_PANE: `sharing-${index}`,
    },
  }));
  let observer;
  try {
    const deadline = Date.now() + 10_000;
    let leaseCount = 0;
    let holderLaneReady = false;
    while (Date.now() < deadline && !holderLaneReady) {
      try {
        const state = JSON.parse(readFileSync(governorPath(box.root), "utf8"));
        const leaseIds = Object.keys(state.leases);
        leaseCount = leaseIds.length;
        holderLaneReady = leaseCount === 3 && [state.budgets.core, state.budgets.graphql]
          .some((budget) => leaseIds.includes(budget.roundRobinCursor) &&
            budget.laneNextAt > Date.now() + 5_000);
      } catch {
        // The first atomic governor publication is transiently absent.
      }
      if (!holderLaneReady) await new Promise((resolve) => setTimeout(resolve, 40));
    }
    assert.equal(leaseCount, 3, "holder panes did not publish three live leases");
    assert.equal(holderLaneReady, true, "holder panes did not establish a shared pacing lane");
    observer = await captureAsync({
      cols: 80,
      rows: 20,
      signal: "none",
      settle: 45,
      stdin: waitForAwk(
        '"$GH_GLANCE_CAPTURE_OUT"',
        'index($0, "sharing 4") { ok=1 }',
        400,
      ) + "printf q",
      args: "--refresh 40 --tab security --background all",
      configHome: box.root,
      env: {
        GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
        GH_GLANCE_FIXTURE_STATE: box.statePath,
        GH_GLANCE_FIXTURE_PANE: "sharing-observer",
      },
    });
  } finally {
    writeFileSync(releasePath, "release\n", { mode: 0o600 });
    const settled = await Promise.allSettled(holders);
    assert.equal(
      settled.filter((result) => result.status === "rejected").length,
      0,
      settled.map((result) => result.reason?.message).filter(Boolean).join("\n"),
    );
  }
  const statuses = observer.liveScreen.statusHistory;
  const sharing = statuses.find((line) => /^· (?:Watching|Shared) sharing 4/.test(line));
  const baseline = statuses.find((line) => !line.includes("sharing 4") && line.includes("Refresh"));
  assert.ok(sharing, statuses.join(" -> "));
  assert.ok(baseline, statuses.join(" -> "));
  assert.ok(sharing.indexOf("Refresh") >= 0, sharing);
  assert.equal(sharing.indexOf("Refresh"), baseline.indexOf("Refresh"));
});

test("a matching subscriber labels reused acquisition data Shared, not Watching", async (t) => {
  const box = sharedFixture(t);
  const releasePath = join(box.root, "release-acquisition-owner");
  const refreshPath = join(box.root, "refresh-acquisition-owner");
  const acquisitionPath = acquisitionStorePath({ env: { XDG_CONFIG_HOME: box.root } });
  const owner = captureAsync({
    cols: 80,
    rows: 20,
    signal: "none",
    settle: 20,
    stdin: `i=0; while [ ! -f "${refreshPath}" ] && [ "$i" -lt 100 ]; do ` +
      "i=$((i + 1)); sleep .1; done; printf r; " +
      `i=0; while [ ! -f "${releasePath}" ] && [ "$i" -lt 200 ]; do ` +
      "i=$((i + 1)); sleep .1; done; printf q",
    args: "--tab actions",
    configHome: box.root,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_STATE: box.statePath,
      GH_GLANCE_FIXTURE_PANE: "acquisition-owner",
    },
  });
  let follower;
  try {
    const deadline = Date.now() + 10_000;
    let published = false;
    while (Date.now() < deadline) {
      const loaded = loadAcquisitionStore(acquisitionPath);
      published = loaded.ok && Object.values(loaded.value.queries)
        .some((query) => query.query.resource === "actions" && query.snapshot !== null);
      if (published) break;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    assert.equal(published, true, "owner did not publish an Actions acquisition snapshot");
    const fixture = box.read();
    fixture.delayByCommand = { actions: { ms: 5_000, remaining: 1 } };
    writeFileSync(box.statePath, `${JSON.stringify(fixture)}\n`, { mode: 0o600 });
    writeFileSync(refreshPath, "refresh\n", { mode: 0o600 });
    let claimed = false;
    while (Date.now() < deadline) {
      const loaded = loadAcquisitionStore(acquisitionPath);
      claimed = loaded.ok && Object.values(loaded.value.queries)
        .some((query) => query.query.resource === "actions" && query.claim?.started === true);
      if (claimed) break;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    assert.equal(claimed, true, "owner did not start the delayed shared generation");
    follower = await captureAsync({
      cols: 80,
      rows: 20,
      signal: "none",
      settle: 12,
      stdin: waitForAwk(
        '"$GH_GLANCE_CAPTURE_OUT"',
        'index($0, "Shared") { ok=1 }',
      ) + "sleep .3; printf q",
      args: "--tab actions",
      configHome: box.root,
      env: {
        GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
        GH_GLANCE_FIXTURE_STATE: box.statePath,
        GH_GLANCE_FIXTURE_PANE: "acquisition-follower",
      },
    });
  } finally {
    writeFileSync(releasePath, "release\n", { mode: 0o600 });
    await owner;
  }
  const statuses = follower.liveScreen.statusHistory;
  assert.ok(
    statuses.some((line) => /^· Shared(?:\s|$)/.test(line)),
    statuses.join(" -> "),
  );
  assert.doesNotMatch(statuses.join("\n"), /Watching.*(?:stale|Disconnected)/);
});

test("cached rows with no connected identity say Disconnected, never Watching", (t) => {
  const root = configRoot(t, "gh-glance-status-disconnected-");
  capture({
    cols: 80,
    rows: 20,
    signal: "none",
    settle: 15,
    stdin: quitAfterCached("actions"),
    args: "--repo acme/widget",
    configHome: root,
  });
  const cachePath = join(root, "gh-glance", "dashboard-cache.json");
  const document = JSON.parse(readFileSync(cachePath, "utf8"));
  const cached = Object.values(document.targets)[0];
  const localTarget = dashboardCacheTarget({
    repo: "acme/widget",
    host: "github.com",
    account: "unverified",
  });
  document.targets[localTarget] = cached;
  writeFileSync(cachePath, `${JSON.stringify(document)}\n`, { mode: 0o600 });
  rmSync(join(root, "gh-glance", "coordination-v2"), { recursive: true, force: true });

  const disconnected = capture({
    cols: 80,
    rows: 20,
    signal: "none",
    settle: 12,
    stdin: waitForAwk(
      '"$GH_GLANCE_CAPTURE_OUT"',
      'index($0, "Disconnected") { ok=1 }',
    ) + "sleep .3; printf q",
    args: "--repo acme/widget",
    configHome: root,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_FAIL: "credential helper unavailable",
      GH_GLANCE_FIXTURE_FAIL_ON: "auth",
    },
  });
  assert.ok(
    disconnected.liveScreen.statusHistory.some((line) => / Disconnected(?:\s|$)/.test(line)),
    disconnected.liveScreen.statusHistory.join(" -> "),
  );
  assert.doesNotMatch(disconnected.raw, /Watching.*(?:stale|Disconnected)/);
  assert.equal(disconnected.everShown(/Watching.*(?:stale|Disconnected)/), false,
    "the screen showed Watching beside a stale or disconnected state");
  assert.match(disconnected.finalFrame.lines.join("\n"), /ci: pin actions to commit/);
});

test("D6: cached collector disconnect gives an action and source age in normal, narrow, NO_COLOR and reader output", (t) => {
  const root = configRoot(t, "gh-glance-status-collector-recovery-");
  capture({ cols: 80, rows: 20, signal: "none", settle: 15,
    stdin: quitAfterCached("actions"), args: "--repo acme/widget", configHome: root });
  const cachePath = join(root, "gh-glance", "dashboard-cache.json");
  const cache = JSON.parse(readFileSync(cachePath, "utf8"));
  cache.targets[dashboardCacheTarget({ repo: "acme/widget", host: "github.com", account: "unverified" })] =
    Object.values(cache.targets)[0];
  writeFileSync(cachePath, `${JSON.stringify(cache)}\n`, { mode: 0o600 });
  for (const [name, cols, env, action] of [
    ["normal", 80, {}, "Restore the selected collector connection"],
    ["narrow", 24, {}, "Restore connection"],
    ["no-color", 80, { NO_COLOR: "1" }, "Restore the selected collector connection"],
    ["reader", 80, { INK_SCREEN_READER: "true" }, "Restore the selected collector connection"],
  ]) {
    const result = capture({ cols, rows: 20, signal: "none", settle: 14,
      stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', `index($0, "${action}") { ok=1 }`, 200) +
        "sleep .3; printf q",
      args: "--connect local --repo acme/widget", configHome: root,
      env: { ...env, GH_GLANCE_CAPTURE_LIVE_FLUSH: "1" },
    });
    assert.match(result.raw, new RegExp(action), name);
    assert.match(result.raw, /cached (?:\d+s|\d+m|\d+h)/, name);
    if (cols >= 80) assert.match(result.finalFrame.lines.join("\n"), /ci: pin actions to commit/, name);
    else assert.match(result.finalFrame.lines.join("\n"), /too narrow/, name);
    assert.ok(result.finalFrame.widest <= cols, `${name}: frame wider than ${cols}`);
  }
});

test("raw internal budget reasons never render in a PTY frame", (t) => {
  const result = capture({
    cols: 80,
    rows: 20,
    signal: "none",
    settle: 12,
    stdin: waitForAwk(
      '"$GH_GLANCE_CAPTURE_OUT"',
      'index($0, "GitHub checks are paused until the shared API budget allows them") { ok=1 }',
    ) + "sleep .3; printf q",
    args: "--tab actions",
    configHome: configRoot(t, "gh-glance-status-internal-error-"),
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_FAIL: "API budget paused (budget-reset)",
      GH_GLANCE_FIXTURE_FAIL_ON: "actions",
    },
  });
  assert.match(result.raw, /GitHub checks are paused until the shared API budget allows them/);
  assert.doesNotMatch(result.raw, /API budget paused \(budget-reset\)/);
  assert.equal(result.everShown(/API budget paused \(budget-reset\)/), false, 'the screen showed "API budget paused (budget-reset)"');
});

test("D6: a provider rate limit keeps its request-limit cause and action", (t) => {
  const root = configRoot(t, "gh-glance-status-provider-limit-");
  capture({ cols: 80, rows: 20, signal: "none", settle: 15,
    stdin: quitAfterCached("actions"), configHome: root });
  const result = capture({ cols: 80, rows: 20, signal: "none", settle: 20,
    // A self-resolving limit is a wait: it is badged instead of drawn above
    // the table, and contextual help still states its cause and action.
    stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Events (") { ok=1 }', 180) +
      "printf '?'; " + waitForAwk('"$GH_GLANCE_CAPTURE_OUT"',
      'index($0, "Retry automatically after the shared hold") { ok=1 }', 180) + "sleep .2; printf q",
    configHome: root,
    env: { GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_FAIL: "HTTP 403: API rate limit exceeded",
      GH_GLANCE_FIXTURE_FAIL_ON: "actions" },
  });
  assert.match(result.raw, /GitHub request limit/);
  assert.match(result.raw, /Retry automatically after the shared hold/);
  assert.doesNotMatch(result.raw, /Local coordination unavailable/);
  assert.equal(result.everShown(/Local coordination unavailable/), false, 'the screen showed "Local coordination unavailable"');
});

test("Setup and NO_COLOR footers keep explicit semantic labels", (t) => {
  const setup = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 8,
    stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Setup") { ok=1 }') + "printf q",
    configHome: configRoot(t, "gh-glance-status-setup-"),
    env: {
      GH_GLANCE_FIXTURE_FAIL: "failed to determine base repo: no git remotes found",
      GH_GLANCE_FIXTURE_FAIL_ON: "run,graphql-data,api-data",
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
    },
  });
  assert.match(statusLine(setup) ?? "", /^· Setup/);
  assert.match(setup.finalFrame.lines.join("\n"), /No GitHub remote found/);

  const noColor = capture({
    cols: 45,
    rows: 20,
    signal: "none",
    settle: 15,
    stdin: quitAfterCached("actions"),
    configHome: configRoot(t, "gh-glance-status-no-color-"),
    env: { NO_COLOR: "1" },
  });
  assert.match(statusLine(noColor) ?? "", /^· Watching/);
  assert.match(statusLine(noColor) ?? "", /(?:Refresh: )?r(?:\s|$)/);
  assert.match(statusLine(noColor) ?? "", /(?:Quit: )?q(?:\s|$)/);
});

test("A folder with no remote enters setup before any coordination", (t) => {
  // A fresh checkout with no remote, no --repo and no GH_REPO. There is no host
  // to verify an identity against, so no gh call can be made -- and before this
  // the dashboard reported that as a coordination failure and waited for a
  // budget forever. The onboarding prompt must come up without one.
  const folder = configRoot(t, "gh-glance-status-no-target-");
  execFileSync("git", ["init", "-q", folder]);
  const result = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 8,
    stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Setup") { ok=1 }') + "printf q",
    configHome: configRoot(t, "gh-glance-status-no-target-config-"),
    env: { GH_GLANCE_CAPTURE_CWD: folder, GH_GLANCE_CAPTURE_LIVE_FLUSH: "1" },
  });
  assert.match(statusLine(result) ?? "", /^· Setup/);
  const frame = result.finalFrame.lines.join("\n");
  assert.match(frame, /No GitHub remote found/);
  assert.doesNotMatch(frame, /Can't coordinate API use|waiting for API budget/);
});

function multiRemoteFolder(t, prefix, { resolved = null } = {}) {
  const folder = configRoot(t, prefix);
  execFileSync("git", ["init", "-q", folder]);
  execFileSync("git", ["-C", folder, "remote", "add", "origin", "https://github.com/acme/widget.git"]);
  execFileSync("git", ["-C", folder, "remote", "add", "upstream", "https://github.com/other/fork.git"]);
  if (resolved) execFileSync("git", ["-C", folder, "config", `remote.${resolved}.gh-resolved`, "base"]);
  return folder;
}

test("Remotes naming several repositories ask for a choice instead of failing", (t) => {
  // A fork checkout with origin and upstream and no `gh repo set-default`
  // choice used to paint a connection or coordination failure forever, with
  // "Repository unresolved" as the only clue.
  const folder = multiRemoteFolder(t, "gh-glance-status-ambiguous-");
  const result = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 8,
    stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "gh repo set-default") { ok=1 }') + "printf q",
    configHome: configRoot(t, "gh-glance-status-ambiguous-config-"),
    env: { GH_GLANCE_CAPTURE_CWD: folder, GH_GLANCE_CAPTURE_LIVE_FLUSH: "1" },
  });
  assert.match(statusLine(result) ?? "", /^· Setup/);
  const frame = result.finalFrame.lines.join("\n");
  assert.match(frame, /Remotes name several GitHub repositories/);
  assert.match(frame, /Remotes: acme\/widget, other\/fork/);
  assert.match(frame, /gh repo set-default/);
  assert.doesNotMatch(frame, /Create remote|GitHub connection failed|Local coordination unavailable/);
  // Setup is not a fetch failure, so no tab is marked failed.
  assert.doesNotMatch(frame.split("\n")[0], /Actions x/);
});

test("The gh repo set-default choice selects the repository", (t) => {
  const folder = multiRemoteFolder(t, "gh-glance-status-gh-default-", { resolved: "origin" });
  const result = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 15,
    stdin: quitAfterCached("actions"),
    configHome: configRoot(t, "gh-glance-status-gh-default-config-"),
    env: { GH_GLANCE_CAPTURE_CWD: folder },
  });
  assert.match(statusLine(result) ?? "", /^· Watching/);
  const frame = result.finalFrame.lines.join("\n");
  assert.match(frame, /acme\/widget/);
  assert.doesNotMatch(frame, /Repository unresolved|several GitHub repositories/);
});

test("ASCII profile keeps the same status label and a width-one marker", (t) => {
  const result = capture({
    cols: 45,
    rows: 20,
    signal: "none",
    settle: 15,
    stdin: quitAfterCached("actions"),
    icons: "ascii",
    configHome: configRoot(t, "gh-glance-status-ascii-"),
  });
  assert.match(statusLine(result) ?? "", /^\. Watching/);
  const frame = result.finalFrame.lines.join("\n");
  assert.match(frame, /^│ {2}[+x-] {2}\S/m);
  assert.doesNotMatch(frame, /[\uE000-\uF8FF]/);
  assert.equal(result.finalFrame.widest <= 45, true);
});

test("the Actions spinner parks behind Help and outside the viewport, then resumes", (t) => {
  const path = "repos/acme/widget/actions/runs?exclude_pull_requests=true&per_page=60";
  const body = readFileSync(new URL("./fixtures/actions-runs-running.json", import.meta.url), "utf8");
  const box = sharedFixture(t, { apiEntities: { [path]: { sequence: [{ etag: '"running"', body }] } } });
  const ticks = join(box.root, "ticks");
  const samples = join(box.root, "samples");
  writeFileSync(ticks, "");
  // Ignore input transitions. Compare ticker counts at both ends of each settled view.
  const sample = (seconds) => 'before=$(wc -c < "$GH_GLANCE_TEST_SPINNER_TICKS"); ' +
    `sleep ${seconds}; after=$(wc -c < "$GH_GLANCE_TEST_SPINNER_TICKS"); ` +
    'echo $((after - before)) >> "$GH_GLANCE_TEST_SAMPLES"; ';
  const result = capture({
    cols: 110, rows: 10, signal: "none", settle: 28, animation: true, configHome: box.root,
    args: "--repo acme/widget --refresh 120 --background off",
    stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "deploy the staging bundle") { ok=1 }') +
      sample(1) + "printf '?'; sleep .6; " + sample(3) +
      "printf '?'; sleep .6; " + sample(1) + "printf j; sleep .2; printf j; sleep .2; printf j; sleep .6; " +
      sample(3) + "printf k; sleep .2; printf k; sleep .6; " + sample(1) + "printf q",
    env: { GH_GLANCE_CAPTURE_LIVE_FLUSH: "1", GH_GLANCE_FIXTURE_STATE: box.statePath,
      GH_GLANCE_TEST_SPINNER_TICKS: ticks, GH_GLANCE_TEST_SAMPLES: samples,
      NODE_OPTIONS: `--import=${new URL("./fixtures/spinner-ticks.mjs", import.meta.url).href}` },
  });
  assert.equal(result.exitCode, 0);
  assert.equal(actionsRuns(box.read()).length, 1);
  const [visible, help, returned, offscreen, scrolledBack] =
    readFileSync(samples, "utf8").trim().split("\n").map(Number);
  assert.ok(visible > 0 && returned > 0 && scrolledBack > 0, JSON.stringify({ visible, returned, scrolledBack }));
  assert.equal(help, 0, "Help covers every Actions row");
  assert.equal(offscreen, 0, "only queued or completed rows fit in the scrolled viewport");
});

test("delayed admitted startup animates Checking and settles to Watching", (t) => {
  const box = sharedFixture(t, { delayByCommand: { actions: 1_200 } });
  const output = '"$GH_GLANCE_CAPTURE_OUT"';
  const result = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 20,
    stdin: waitForAwk(output,
      'index($0, "Checking") { checking=1 } checking && index($0, "Watching") { ok=1 }',
      200) + "sleep .2; printf q",
    animation: true,
    configHome: box.root,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_STATE: box.statePath,
    },
  });
  const checking = result.liveScreen.statusHistory.filter((line) => / Checking(?:\s|$)/.test(line));
  assert.ok(new Set(checking.map((line) => [...line][0])).size > 1, checking.join(" -> "));
  assert.match(statusLine(result) ?? "", /^· Watching/);
  assert.equal(result.liveScreen.maxStatusLines, 1);
});

test("a future adapted check stays still, shows next, and then settles", (t) => {
  const now = Date.now();
  const box = sharedFixture(t, {
    core: { limit: 5000, used: 3900, remaining: 1100, resetMs: now + 120_000 },
    delayByCommand: { actions: 1_200 },
  });
  capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 15,
    stdin: quitAfterCached("actions"),
    args: "--refresh 40",
    configHome: box.root,
    env: { GH_GLANCE_FIXTURE_STATE: box.statePath, GH_GLANCE_FIXTURE_PANE: "warm" },
  });
  // The startup phase can already be due when the warm pane registers.
  holdCiAdmission(box.root);
  const adapted = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 12,
    stdin: "sleep 9; printf q",
    args: "--refresh 40",
    animation: true,
    configHome: box.root,
    env: { GH_GLANCE_FIXTURE_STATE: box.statePath, GH_GLANCE_FIXTURE_PANE: "adapted" },
  });
  const statuses = adapted.liveScreen.statusHistory;
  const scheduledAt = statuses.findIndex((line) => /^· Watching next (?:<1m|\d+m)/.test(line));
  const checkingAt = statuses.findIndex((line) => / Checking(?:\s|$)/.test(line));
  const watchingAt = statuses.findIndex(
    (line, index) => index > checkingAt && /^· Watching/.test(line),
  );
  const checkingMarkers = statuses
    .filter((line) => / Checking(?:\s|$)/.test(line))
    .map((line) => [...line][0]);
  assert.ok(scheduledAt >= 0, statuses.join(" -> "));
  assert.ok(checkingAt > scheduledAt, statuses.join(" -> "));
  assert.equal(new Set(checkingMarkers).size, 1, "adapted automatic Checking animated");
  assert.ok(watchingAt > checkingAt, statuses.join(" -> "));
  assert.equal(actionsRuns(box.read(), "adapted").length, 1);
  assert.equal(adapted.hasFullKeyHints, true);
});

test("a long future grant uses a coarse minute interval without moving full hints", (t) => {
  const now = Date.now();
  const box = sharedFixture(t, {
    core: { limit: 5000, used: 3950, remaining: 1050, resetMs: now + 3_600_000 },
  });
  capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 15,
    stdin: quitAfterCached("actions"),
    args: "--refresh 40",
    configHome: box.root,
    env: { GH_GLANCE_FIXTURE_STATE: box.statePath, GH_GLANCE_FIXTURE_PANE: "long-warm" },
  });
  const held = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 15,
    stdin: waitForAwk(
      '"$GH_GLANCE_CAPTURE_OUT"',
      '/^· Watching next [0-9]+m/ { ok=1 }',
      200,
    ) + "sleep .3; printf q",
    args: "--refresh 40",
    configHome: box.root,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_STATE: box.statePath,
      GH_GLANCE_FIXTURE_PANE: "long-held",
    },
  });
  assert.ok(
    held.liveScreen.statusHistory.some((line) => /^· Watching next \d+m/.test(line)),
    held.liveScreen.statusHistory.join(" -> "),
  );
  assert.equal(held.hasFullKeyHints, true);
});

test("manual refresh waits without motion and animates only after admission", async (t) => {
  const now = Date.now();
  const box = sharedFixture(t, {
    // The keypress is released from the persisted scheduled reservation below,
    // with enough lead time for the terminal status to render before the lane
    // can start on either GNU or BSD script(1). The spendable capacity is what
    // sets that lead: ten Actions fetches across the hundred-second window pace
    // one about every ten seconds. Derived from the cost, because halving the
    // price of a fetch would otherwise halve the window this test observes in.
    core: {
      limit: 5000,
      used: 5000 - (resourceReserve(5000) + 10 * ACTIONS_CORE_COST),
      remaining: resourceReserve(5000) + 10 * ACTIONS_CORE_COST,
      resetMs: now + 100_000,
    },
    delayByCommand: { actions: 3_000 },
  });
  capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 15,
    stdin: quitAfterCached("actions"),
    args: "--refresh 40",
    configHome: box.root,
    env: { GH_GLANCE_FIXTURE_STATE: box.statePath, GH_GLANCE_FIXTURE_PANE: "warm" },
  });
  const manualReady = join(box.root, "manual-refresh-ready");
  const manualCapture = captureAsync({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 30,
    stdin:
      `i=0; while [ ! -f "${manualReady}" ] && [ $i -lt 300 ]; do ` +
      "i=$((i + 1)); sleep .1; done; sleep .3; printf r; " +
      waitForAwk(
        '"$GH_GLANCE_CAPTURE_OUT"',
        'index($0, "⣾ Checking") { first=1 } ' +
          '/⣽ Checking|⣻ Checking|⢿ Checking|⡿ Checking|⣟ Checking|⣯ Checking|⣷ Checking/ ' +
          '{ moved=1 } first && moved { ok=1 }',
        200,
      ) +
      `watching=$(${captureCount("Watching")}); ` +
      "i=0; current=$watching; while [ \"$current\" -le \"$watching\" ] && [ $i -lt 200 ]; " +
      `do i=$((i + 1)); sleep .1; current=$(${captureCount("Watching")}); ` +
      "done; sleep .3; printf q",
    args: "--refresh 40",
    animation: true,
    configHome: box.root,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_STATE: box.statePath,
      GH_GLANCE_FIXTURE_PANE: "manual",
    },
  });
  const deadline = Date.now() + 15_000;
  const keypressLeadMs = 1_500;
  let scheduled = false;
  let largestLeadMs = Number.NEGATIVE_INFINITY;
  while (Date.now() < deadline && !scheduled) {
    try {
      const state = JSON.parse(readFileSync(governorPath(box.root), "utf8"));
      const observedAt = Date.now();
      const held = Object.values(state.reservations ?? {}).filter((reservation) =>
        reservation.status === "scheduled" && reservation.costs?.core === ACTIONS_CORE_COST);
      largestLeadMs = Math.max(
        largestLeadMs,
        ...held.map((reservation) => reservation.notBefore - observedAt),
      );
      scheduled = held.some((reservation) => reservation.notBefore > observedAt + keypressLeadMs);
    } catch {
      // The new process has not published its first atomic governor update yet.
    }
    if (!scheduled) await new Promise((resolve) => setTimeout(resolve, 40));
  }
  writeFileSync(manualReady, "ready\n", { mode: 0o600 });
  const manual = await manualCapture;
  assert.equal(
    scheduled,
    true,
    `manual keypress fixture never reached a held automatic lane; largest lead ${largestLeadMs}ms`,
  );
  const statuses = manual.liveScreen.statusHistory;
  const scheduledAt = statuses.findIndex((line) => /^· Watching next/.test(line));
  const checking = statuses
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => / Checking(?:\s|$)/.test(line));
  assert.ok(scheduledAt >= 0, statuses.join(" -> "));
  assert.ok(checking[0]?.index > scheduledAt, statuses.join(" -> "));
  assert.ok(
    new Set(checking.map(({ line }) => [...line][0])).size > 1,
    `manual Checking did not animate: ${statuses.join(" -> ")}`,
  );
  assert.equal(actionsRuns(box.read(), "manual").length, 1);
});

test("a held core tab stays Paused while a selected GraphQL tab progresses", (t) => {
  const box = sharedFixture(t, {
    core: { limit: 5000, used: 5000, remaining: 0, resetMs: Date.now() + 3_600_000 },
  });
  const result = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 20,
    args: "--refresh 40 --tab actions",
    stdin:
      waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Paused") { ok=1 }') +
      "printf 2; " +
      "i=0; cache=\"$XDG_CONFIG_HOME/gh-glance/dashboard-cache.json\"; " +
      waitForAwk('"$cache"', 'index($0, "\\"issues\\"") { ok=1 }') +
      "sleep .3; " +
      `seen=$(${captureCount("\\[1:Actions")}); ` +
      "printf 1; i=0; current=$seen; while [ \"$current\" -le \"$seen\" ] && [ $i -lt 150 ]; " +
      `do i=$((i + 1)); sleep .1; current=$(${captureCount("\\[1:Actions")}); ` +
      "done; sleep .3; printf q",
    configHome: box.root,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_STATE: box.statePath,
      GH_GLANCE_FIXTURE_PANE: "switch",
    },
  });
  const statuses = result.liveScreen.statusHistory;
  const firstPaused = statuses.findIndex((line) => /^‖ Paused/.test(line));
  const independent = statuses.findIndex(
    (line, index) => index > firstPaused && / (?:Checking|Watching)(?:\s|$)/.test(line),
  );
  const finalPaused = statuses.findLastIndex((line) => /^‖ Paused/.test(line));
  assert.ok(firstPaused >= 0, statuses.join(" -> "));
  assert.ok(independent > firstPaused, statuses.join(" -> "));
  assert.ok(finalPaused > independent, statuses.join(" -> "));
  assert.equal(actionsRuns(box.read(), "switch").length, 0);
  // Semantic, not argv-shaped: an observer and a page share one command line,
  // so only the parsed operation proves the Issues tab actually progressed.
  assert.ok(dataStarts(box.read(), "switch").some((event) => event.graphqlOperation === "issues.page"));
});

test("corrupt, live-locked, and blocked storage pause with no data calls", (t) => {
  const warmFixture = () => {
    const box = sharedFixture(t);
    capture({
      cols: 80,
      rows: 24,
      signal: "none",
      settle: 15,
      stdin: quitAfterCached("actions"),
      configHome: box.root,
      env: { GH_GLANCE_FIXTURE_STATE: box.statePath, GH_GLANCE_FIXTURE_PANE: "warm" },
    });
    return box;
  };
  const box = warmFixture();
  const path = governorPath(box.root);
  const healthy = readFileSync(path, "utf8");
  const before = dataStarts(box.read()).length;

  writeFileSync(path, "{corrupt\n", { mode: 0o600 });
  const corrupt = capture({
    cols: 80,
    rows: 24,
    settle: 7,
    configHome: box.root,
    env: { GH_GLANCE_FIXTURE_STATE: box.statePath, GH_GLANCE_FIXTURE_PANE: "corrupt" },
  });
  writeFileSync(path, healthy, { mode: 0o600 });
  assert.match(statusLine(corrupt) ?? "", /^‖ Paused/);
  assert.match(corrupt.finalFrame.lines.join("\n"), /Local coordination is corrupt/);
  assert.match(corrupt.finalFrame.lines.join("\n"),
    /Run gh-glance --doctor; preserve the reported state file/);

  // A retained corruption cause survives contention until successful recovery.
  // Use independent healthy state to test a live lock's own recovery message.
  const lockBox = warmFixture();
  const lockPath = `${governorPath(lockBox.root)}.lock`;
  const beforeLocked = dataStarts(lockBox.read()).length;
  writeFileSync(lockPath, `${JSON.stringify({ pid: process.pid, nonce: "live-test-owner" })}\n`, {
    mode: 0o600,
  });
  const locked = capture({
    cols: 80,
    rows: 24,
    settle: 7,
    configHome: lockBox.root,
    env: { GH_GLANCE_FIXTURE_STATE: lockBox.statePath, GH_GLANCE_FIXTURE_PANE: "locked" },
  });
  rmSync(lockPath, { force: true });
  assert.match(statusLine(locked) ?? "", /^‖ Paused/);
  // A live lock is a wait: the badge counts it and the table keeps its rows.
  assert.doesNotMatch(locked.finalFrame.lines.join("\n"), translatedCoordinationNotice);
  assert.match(locked.finalFrame.lines[0], /5:Events \(\d+\)/);

  const blocked = sharedFixture(t);
  writeFileSync(join(blocked.root, "gh-glance"), "not a directory\n", { mode: 0o600 });
  const unwritable = capture({
    cols: 80,
    rows: 24,
    settle: 7,
    configHome: blocked.root,
    env: { GH_GLANCE_FIXTURE_STATE: blocked.statePath, GH_GLANCE_FIXTURE_PANE: "blocked" },
  });
  assert.match(statusLine(unwritable) ?? "", /^‖ Paused/);
  assert.match(unwritable.finalFrame.lines.join("\n"), /Local coordination cannot be written/);
  assert.match(unwritable.finalFrame.lines.join("\n"), /Run gh-glance --doctor; check storage permissions/);
  assert.equal(dataStarts(box.read()).length, before);
  assert.equal(dataStarts(lockBox.read()).length, beforeLocked);
  assert.equal(dataStarts(blocked.read()).length, 0);
});

test("stale cached rows retain an acquisition cause through budget observation and clear after recovery", (t) => {
  for (const cols of [80, 24]) {
    const box = sharedFixture(t);
    capture({
      cols: 80,
      rows: 24,
      signal: "none",
      settle: 15,
      stdin: quitAfterCached("actions"),
      configHome: box.root,
      env: { GH_GLANCE_FIXTURE_STATE: box.statePath },
    });
    const cachePath = join(box.root, "gh-glance", "dashboard-cache.json");
    const document = JSON.parse(readFileSync(cachePath, "utf8"));
    const old = Date.now() - 101 * 3_600_000;
    for (const entry of Object.values(document.targets)) {
      entry.updatedAt = old;
      for (const cachedTab of Object.values(entry.tabs)) {
        cachedTab.lastOk = old;
        cachedTab.meta.at = old;
      }
    }
    writeFileSync(cachePath, `${JSON.stringify(document)}\n`, { mode: 0o600 });
    const lockPath = `${acquisitionStorePath({ env: { XDG_CONFIG_HOME: box.root } })}.lock`;
    writeFileSync(lockPath, `${JSON.stringify({ pid: process.pid, nonce: "live-acquisition-owner" })}\n`, {
      mode: 0o600,
    });
    const journalPath = `${governorPath(box.root)}.recovery.json`;
    const blockedStartedAt = Date.now();
    const blocked = capture({
      cols,
      rows: 24,
      signal: "none",
      settle: 25,
      // The busy store is a wait, listed in Notifications; at 80 columns the
      // view is opened to read it, at 24 the badge is enough.
      // At 24 columns a bootstrap badge is still drawn when the busy cause reaches
      // the journal. It clears, and the cause's own badge follows its debounce, so
      // a badge counts only after an earlier one cleared.
      stdin: (cols === 80
        ? waitForAwk('"$GH_GLANCE_CAPTURE_OUT"',
          'index($0, "lock busy") { busy=1 } index($0, "Events (") { badge=1 } busy && badge { ok=1 }', 120)
        : waitForAwk('"$GH_GLANCE_RECOVERY_JOURNAL"', 'index($0, "acquisition-busy") { ok=1 }', 120) +
          waitForScreen([/\[1\(.*5\(/, /\[1\((?!.*5\()/, /\[1\(.*5\(/], 120)) +
        (cols === 80 ? "printf 5; " + waitForAwk('"$GH_GLANCE_CAPTURE_OUT"',
          'index($0, "Acquisition store is busy") { ok=1 }', 120) : "") + "sleep .4; printf q",
      configHome: box.root,
      env: {
        GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
        GH_GLANCE_RECOVERY_JOURNAL: journalPath,
        GH_GLANCE_FIXTURE_STATE: box.statePath,
      },
    });
    rmSync(lockPath, { force: true });
    const journal = JSON.parse(readFileSync(journalPath, "utf8"));
    assert.ok(journal.entries.some((entry) => entry.code === "acquisition-busy" && entry.at >= blockedStartedAt));
    const blockedStatuses = blocked.liveScreen.statusHistory;
    // Ink emits only changed cells: a later, more specific cause can replace
    // its row without rewriting the action that remains visible beside it.
    if (cols === 80) {
      assert.match(blocked.finalFrame.lines.join("\n"), /(?:Core|Actions): Acquisition store is busy/);
    } else {
      assert.match(blocked.finalFrame.lines[0], /5\(\d+\)/);
      assert.doesNotMatch(blocked.finalFrame.lines.join("\n"), /Store lock/);
    }
    assert.doesNotMatch(blocked.raw, /Stale stale/);
    assert.equal(blocked.everShown(/Stale stale/), false, 'the screen showed "Stale stale"');
    const staleLine = blocked.finalFrame.lines.find((line) => /^\? Stale/.test(line));
    assert.ok(staleLine || blockedStatuses.some((line) => /^\? Stale/.test(line)),
      blocked.finalFrame.lines.join("\n"));
    if (cols === 80) {
      assert.ok(blockedStatuses.some((line) => /Stale.*101h\d+m lock busy/.test(line)),
        blockedStatuses.join(" -> "));
    }
    const line = staleLine ?? blockedStatuses.find((entry) => /^\? Stale/.test(entry)) ?? "";
    assert.match(line, /(?:Refresh: )?r(?:\s|$)/);
    assert.match(line, /(?:Quit: )?q(?:\s|$)/);
    assert.ok(blocked.finalFrame.widest <= cols);
    assert.ok(blocked.liveScreen.maxStatusLines <= 1);
    assert.equal(blocked.liveScreen.lines.at(-1), "");
    if (cols === 80) {
      const recovered = capture({
        cols,
        rows: 24,
        signal: "none",
        settle: 20,
        stdin: waitForAwk(
          '"$GH_GLANCE_CAPTURE_OUT"',
          'index($0, "Watching") { ok=1 }',
          150,
        ) + "sleep .4; printf q",
        configHome: box.root,
        env: {
          GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
          GH_GLANCE_FIXTURE_STATE: box.statePath,
        },
      });
      assert.match(statusLine(recovered) ?? "", /^· Watching/);
      assert.doesNotMatch(recovered.finalFrame.lines.join("\n"), /lock busy|Acquisition store is busy/);
      assert.ok(actionsRuns(box.read()).length > 0);
    }
  }
});

test("a sub-threshold coordination blip stays silent", (t) => {
  const root = configRoot(t, "gh-glance-status-notice-blip-");
  const timingPath = join(root, "blip-timing.json");
  const driverPath = join(root, "blip-driver.mjs");
  writeFileSync(driverPath, `
import { readFileSync, readdirSync, writeFileSync, unlinkSync, existsSync } from "node:fs";
import { parseCapture } from ${JSON.stringify(new URL("./capture.mjs", import.meta.url).href)};
const root=${JSON.stringify(root)};
const timing={};
const screen=()=>parseCapture(readFileSync(process.env.GH_GLANCE_CAPTURE_OUT,"utf8"),{cols:80,rows:12}).finalFrame.lines;
const watching=()=>screen().some(line=>/^· Watching/.test(line)&&!/probing|next/.test(line));
const until=async predicate=>{const deadline=performance.now()+15000;while(performance.now()<deadline){
 try{if(predicate())return;}catch{} await new Promise(resolve=>setTimeout(resolve,10));
}throw Error("blip checkpoint timed out: "+predicate);};
let lockPath=null;
let lastJournal=null;
let ledgerPath;
try {
 const directory=root+"/gh-glance/coordination-v2";
 const journal=()=>existsSync(ledgerPath+".recovery.json")
  ? JSON.parse(readFileSync(ledgerPath+".recovery.json","utf8")) : {current:{core:null,graphql:null},entries:[]};
 const clear=()=>Object.values(journal().current).every(cause=>cause===null);
 // A cached Watching/probing frame can precede bootstrap and an ongoing fault.
 // This fresh session must finish its first source check before fault injection.
 await until(()=>{
  const cache=JSON.parse(readFileSync(root+"/gh-glance/dashboard-cache.json","utf8"));
  if(!Object.values(cache.targets).some(entry=>entry.tabs.actions?.lastOk)||!watching())return false;
  ledgerPath=directory+"/"+readdirSync(directory).find(name=>/^quota-[a-f0-9]{64}\\.json$/.test(name));
  const ledger=JSON.parse(readFileSync(ledgerPath,"utf8"));
  return clear()&&Object.values(ledger.reservations).every(item=>!["started","scheduled"].includes(item.status))&&
   Object.values(ledger.controlReceipts).every(item=>item===null);
 });
 const baselineOutput=readFileSync(process.env.GH_GLANCE_CAPTURE_OUT,"utf8");
 timing.outputStart=baselineOutput.length;
 timing.statusStart=parseCapture(baselineOutput,{cols:80,rows:12}).liveScreen.statusHistory.length;
 await until(()=>{
  timing.startedAt=Date.now(); timing.startedMono=performance.now();
  writeFileSync(ledgerPath+".lock",JSON.stringify({pid:process.pid,nonce:"notice-blip-owner"}),{flag:"wx",mode:0o600});
  lockPath=ledgerPath+".lock"; return true;
 });
 // Let an ordinary control wake encounter the lock; manual refresh adds queue cleanup.
 await until(()=>{lastJournal=journal();return lastJournal.entries.some(entry=>
  entry.resource==="core"&&entry.code!=="clear"&&entry.at>=timing.startedAt);});
 timing.causeAt=lastJournal.entries.find(entry=>entry.resource==="core"&&entry.code!=="clear"&&entry.at>=timing.startedAt).firstAt;
 timing.observedMono=performance.now();
 unlinkSync(lockPath); lockPath=null; timing.releasedMono=performance.now();
 await until(()=>clear()&&watching());
 timing.clearedAt=journal().entries.findLast(entry=>entry.resource==="core"&&entry.code==="clear").at;
 timing.recoveredMono=performance.now();
} catch(error) { timing.error=String(error)+"; ledgerPath="+ledgerPath+"; journal="+JSON.stringify(lastJournal); }
finally {
 if(lockPath)unlinkSync(lockPath);
 writeFileSync(${JSON.stringify(timingPath)},JSON.stringify(timing));
 process.stdout.write("q");
}
`);
  execFileSync(process.execPath, ["--check", driverPath]);
  const result = capture({
    cols: 80, rows: 12, signal: "none", settle: 25,
    args: "--repo acme/widget --refresh 5 --background off",
    stdin: `node '${driverPath}'`, configHome: root,
    env: { GH_GLANCE_CAPTURE_LIVE_FLUSH: "1" },
  });
  const timing = JSON.parse(readFileSync(timingPath, "utf8"));
  assert.equal(timing.error, undefined, timing.error);
  const { startedAt, startedMono, causeAt, observedMono, releasedMono, clearedAt, recoveredMono, outputStart, statusStart } = timing;
  t.diagnostic(`blip observed cause→cleared Watching ${recoveredMono - observedMono}ms; journal cause→clear ${clearedAt - causeAt}ms`);
  const faultOutput = result.raw.slice(outputStart);
  // Replay the whole terminal stream before slicing history: cursor deltas need
  // the baseline screen state even though the asserted fault starts later.
  const statuses = result.liveScreen.statusHistory.slice(statusStart);
  const pausedIndex = statuses.findLastIndex((line) => /^‖ Paused/.test(line));
  assert.ok(pausedIndex >= 0, "fixture must expose the temporary hold");
  assert.ok(statuses.slice(pausedIndex + 1).some((line) => /^· Watching/.test(line)),
    "the temporary hold must recover to Watching");
  assert.ok(Object.values(timing).every(Number.isFinite));
  assert.ok(startedAt <= causeAt && causeAt <= clearedAt);
  assert.ok(startedMono <= observedMono && observedMono <= releasedMono && releasedMono <= recoveredMono);
  assert.equal(result.exitCode, 0);
  if (recoveredMono - observedMono >= COORDINATION_NOTICE_AFTER_MS ||
      clearedAt - causeAt >= COORDINATION_NOTICE_AFTER_MS) {
    t.skip(`[UNAVAILABLE] The measured fault exceeded the ${COORDINATION_NOTICE_AFTER_MS}ms subthreshold precondition`);
    return;
  }
  assert.doesNotMatch(
    // Startup is outside this injected fault: its completion is checked above.
    faultOutput,
    /Confirming your GitHub login|Holding until|Coordinating with your other panes|Can't coordinate/,
  );
});

test("a sustained coordination notice can appear and clear without overflowing the frame", (t) => {
  const root = configRoot(t, "gh-glance-status-notice-transition-");
  capture({
    cols: 80,
    rows: 12,
    signal: "none",
    settle: 15,
    stdin: quitAfterCached("actions"),
    configHome: root,
  });
  const noticeLock = `${governorPath(root)}.lock`;
  const noticeTimer = join(root, "notice-monotonic-ms");
  const result = capture({
    cols: 80,
    rows: 12,
    signal: "none",
    settle: 25,
    stdin:
      waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Watching") { ok=1 }') +
      'printf \'{"pid":%s,"nonce":"notice-transition-owner"}\\n\' "$$" > "$GH_GLANCE_NOTICE_LOCK"; ' +
      waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Paused") { ok=1 }', 200) +
      'perl -MTime::HiRes=clock_gettime,CLOCK_MONOTONIC -e \'print int(1000*clock_gettime(CLOCK_MONOTONIC)), qq(\\n)\' > "$GH_GLANCE_NOTICE_TIMER"; ' +
      // The sustained wait is recorded and badged, never drawn above the table.
      waitForAwk(
        '"$GH_GLANCE_CAPTURE_OUT"',
        'index($0, "Events (") { ok=1 }',
        200,
      ) +
      'perl -MTime::HiRes=clock_gettime,CLOCK_MONOTONIC -e \'print int(1000*clock_gettime(CLOCK_MONOTONIC)), qq(\\n)\' >> "$GH_GLANCE_NOTICE_TIMER"; ' +
      `watching=$(${captureCount("Watching")}); ` +
      'rm -f "$GH_GLANCE_NOTICE_LOCK"; ' +
      'i=0; current=$watching; while [ "$current" -le "$watching" ] && [ $i -lt 200 ]; ' +
      `do i=$((i + 1)); sleep .1; current=$(${captureCount("Watching")}); ` +
      'done; sleep 6; printf q',
    configHome: root,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_NOTICE_LOCK: noticeLock,
      GH_GLANCE_NOTICE_TIMER: noticeTimer,
    },
  });

  assert.match(result.raw, /5:Events \(\d+\)/);
  assert.doesNotMatch(result.raw, /Coordinating with your other panes/);
  assert.equal(result.everShown(/Coordinating with your other panes/), false, "the screen showed the coordination notice");
  const [recognizedAt, renderedAt] = readFileSync(noticeTimer, "utf8").trim().split("\n").map(Number);
  t.diagnostic(`notification badge latency ${renderedAt - recognizedAt}ms from visible Paused`);
  assert.ok(renderedAt - recognizedAt <= 2_000,
    `badge appeared ${renderedAt - recognizedAt}ms after the sustained Paused fault`);
  assert.doesNotMatch(result.raw, /Acquisition store is busy; checking the shared lock/);
  assert.equal(result.everShown(/Acquisition store is busy; checking the shared lock/), false,
    "the screen showed the shared-lock check text");
  assert.doesNotMatch(result.finalFrame.lines.join("\n"), /Coordinating with your other panes/);
  assert.ok(result.liveScreen.statusHistory.some((line) => /^‖ Paused/.test(line)));
  assert.match(statusLine(result) ?? "", /^· Watching/);
  assert.ok(result.fullClears <= 2, `${result.fullClears} full clears during notice transition`);
  assert.equal(result.liveScreen.maxStatusLines, 1);
  assert.equal(result.finalFrame.lines.length, 11);
});

test("a non-budget failure settles on Failed and stops status motion", (t) => {
  const result = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 30,
    stdin: waitForAwk(
      '"$GH_GLANCE_CAPTURE_OUT"',
      'index($0, "Failed") { ok=1 }',
      250,
    ) + "sleep .3; printf q",
    args: "--tab issues",
    animation: true,
    configHome: configRoot(t, "gh-glance-status-failed-"),
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_FAIL: "dial tcp: fixture unavailable",
      GH_GLANCE_FIXTURE_FAIL_ON: "graphql-data",
    },
  });
  const statuses = result.liveScreen.statusHistory;
  const failedAt = statuses.findLastIndex((line) => / Failed(?:\s|$)/.test(line));
  assert.ok(failedAt >= 0, statuses.join(" -> "));
  assert.equal(statuses.slice(failedAt + 1).some((line) => / Checking(?:\s|$)/.test(line)), false);
  // Motion stopping is the property here, and the line above is what asserts
  // it. The final line is whichever motionless state the pane was showing when
  // the quit key landed -- Failed itself, or the settled retry state that
  // replaces it once the next poll is scheduled. Requiring Failed specifically
  // made this a race between the fixed 300ms settle and that countdown, which a
  // two-core runner loses; neither marker animates, so neither is status motion.
  assert.match(statusLine(result) ?? "", /^(?:! Failed|· Watching)/);
});

test("incomplete Security observation preserves known rows and shows Limited", (t) => {
  const root = configRoot(t, "gh-glance-status-limited-");
  const warm = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 15,
    args: "--tab security",
    stdin: quitAfterCached("security"),
    configHome: root,
    env: { GH_GLANCE_FIXTURE_SECURITY_ALERTS: "1" },
  });
  assert.match(warm.finalFrame.lines.join("\n"), /cached dependency alert/);

  const blind = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 30,
    stdin: waitForAwk(
      '"$GH_GLANCE_CAPTURE_OUT"',
      'index($0, "Limited") { ok=1 }',
      250,
    ) + "sleep .3; printf q",
    args: "--tab security",
    configHome: root,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_FAIL: "You are not logged into any GitHub hosts",
      GH_GLANCE_FIXTURE_FAIL_ON: "api-data",
    },
  });
  const screen = blind.finalFrame.lines.join("\n");
  assert.match(screen, /cached dependency alert/);
  assert.match(screen, /Security \(\?\)/);
  assert.match(screen, /1 of \?/);
  assert.match(statusLine(blind) ?? "", /^\? Limited/);
});

test("linear screen-reader polling omits adapted Checking but retains manual Checking", (t) => {
  const now = Date.now();
  const box = sharedFixture(t, {
    core: { limit: 5000, used: 3900, remaining: 1100, resetMs: now + 120_000 },
    delayByCommand: { actions: 1_200 },
  });
  capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 15,
    stdin: quitAfterCached("actions"),
    configHome: box.root,
    env: { GH_GLANCE_FIXTURE_STATE: box.statePath, GH_GLANCE_FIXTURE_PANE: "reader-warm" },
  });
  holdCiAdmission(box.root);
  const reader = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 20,
    stdin:
      waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Watching next") { ok=1 }') +
      `watching=$(${captureCount("Watching")}); ` +
      "i=0; current=$watching; while [ \"$current\" -le \"$watching\" ] && [ $i -lt 200 ]; " +
      `do i=$((i + 1)); sleep .1; current=$(${captureCount("Watching")}); ` +
      "done; " +
      `${captureCount("Checking")} > "$XDG_CONFIG_HOME/checking-before-r"; ` +
      "printf r; " +
      waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Checking") { ok=1 }', 200) +
      "sleep .3; printf q",
    configHome: box.root,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_STATE: box.statePath,
      GH_GLANCE_FIXTURE_PANE: "reader",
      INK_SCREEN_READER: "true",
    },
  });
  assert.ok(reader.fixtureCalls.filter((call) => call.includes("/actions/runs?")).length >= 1);
  assert.doesNotMatch(reader.raw, /\bWaiting\b/);
  assert.match(reader.raw, /Watching next (?:<1m|\d+m)/);
  assert.match(reader.raw, /Watching/);
  assert.equal(readFileSync(join(box.root, "checking-before-r"), "utf8").trim(), "0",
    "the screen reader announced an automatic check");
  assert.ok(reader.raw.indexOf("Checking") > reader.raw.indexOf("Watching"));
});

test("linear screen-reader output retains startup, holds, failures, limits, stale rows, and errors", (t) => {
  const setup = capture({
    cols: 80,
    rows: 24,
    settle: 8,
    configHome: configRoot(t, "gh-glance-reader-setup-"),
    env: {
      INK_SCREEN_READER: "true",
      GH_GLANCE_FIXTURE_FAIL: "failed to determine base repo: no git remotes found",
      GH_GLANCE_FIXTURE_FAIL_ON: "run,graphql-data,api-data",
    },
  });
  assert.match(setup.raw, /Setup/);
  assert.match(setup.raw, /No GitHub remote found/);

  const startupBox = sharedFixture(t, { delayByCommand: { actions: 1_200 } });
  const startup = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 30,
    stdin: waitForAwk(
      '"$GH_GLANCE_CAPTURE_OUT"',
      'index($0, "Checking") { checking=1 } checking && index($0, "Watching") { ok=1 }',
      250,
    ) + "sleep .3; printf q",
    configHome: startupBox.root,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      INK_SCREEN_READER: "true",
      GH_GLANCE_FIXTURE_STATE: startupBox.statePath,
      GH_GLANCE_FIXTURE_PANE: "reader-startup",
    },
  });
  assert.match(startup.raw, /Checking/);
  assert.match(startup.raw, /Watching/);

  const heldBox = sharedFixture(t, {
    core: { limit: 5000, used: 5000, remaining: 0, resetMs: Date.now() + 3_600_000 },
  });
  const paused = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 30,
    // Wait for the reset hold itself. A transient "Paused coordination" can
    // render first, and quitting on it left the assertions below unmet.
    stdin: waitForAwk(
      '"$GH_GLANCE_CAPTURE_OUT"',
      '/reset [0-9]+m/ { ok=1 }',
      250,
    ) + "sleep .3; printf q",
    configHome: heldBox.root,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      INK_SCREEN_READER: "true",
      GH_GLANCE_FIXTURE_STATE: heldBox.statePath,
      GH_GLANCE_FIXTURE_PANE: "reader-paused",
    },
  });
  assert.match(paused.raw, /Paused/);
  assert.match(paused.raw, /reset \d+m/);

  const failed = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 30,
    stdin: waitForAwk(
      '"$GH_GLANCE_CAPTURE_OUT"',
      'index($0, "Failed") { ok=1 }',
      250,
    ) + "sleep .3; printf q",
    args: "--tab issues",
    configHome: configRoot(t, "gh-glance-reader-failed-"),
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      INK_SCREEN_READER: "true",
      GH_GLANCE_FIXTURE_FAIL: "dial tcp: fixture unavailable",
      GH_GLANCE_FIXTURE_FAIL_ON: "graphql-data",
    },
  });
  assert.match(failed.raw, /Failed/);
  assert.match(failed.raw, /fixture unavailable/);

  const limitedRoot = configRoot(t, "gh-glance-reader-limited-");
  capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 15,
    args: "--tab security",
    stdin: quitAfterCached("security"),
    configHome: limitedRoot,
    env: { GH_GLANCE_FIXTURE_SECURITY_ALERTS: "1" },
  });
  const limited = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 30,
    stdin: waitForAwk(
      '"$GH_GLANCE_CAPTURE_OUT"',
      'index($0, "Limited") { ok=1 }',
      250,
    ) + "sleep .3; printf q",
    args: "--tab security",
    configHome: limitedRoot,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      INK_SCREEN_READER: "true",
      GH_GLANCE_FIXTURE_FAIL: "You are not logged into any GitHub hosts",
      GH_GLANCE_FIXTURE_FAIL_ON: "api-data",
    },
  });
  assert.match(limited.raw, /Limited/);
  assert.match(limited.raw, /cached dependency alert/);

  const staleRoot = configRoot(t, "gh-glance-reader-stale-");
  capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 15,
    stdin: quitAfterCached("actions"),
    configHome: staleRoot,
  });
  const cachePath = join(staleRoot, "gh-glance", "dashboard-cache.json");
  const document = JSON.parse(readFileSync(cachePath, "utf8"));
  const old = Date.now() - 120_000;
  for (const entry of Object.values(document.targets)) {
    entry.updatedAt = old;
    for (const cachedTab of Object.values(entry.tabs)) {
      cachedTab.lastOk = old;
      cachedTab.meta.at = old;
    }
  }
  writeFileSync(cachePath, `${JSON.stringify(document)}\n`, { mode: 0o600 });
  const staleError = capture({
    cols: 80,
    rows: 24,
    signal: "none",
    settle: 30,
    // The limit is a wait; its text is read from the Notifications view.
    stdin: waitForAwk('"$GH_GLANCE_CAPTURE_OUT"', 'index($0, "Stale 2m") { ok=1 }', 250) +
      "sleep 1; printf 5; " + waitForAwk('"$GH_GLANCE_CAPTURE_OUT"',
      'index($0, "GitHub rate limit reached -- backing off") { ok=1 }', 250) + "sleep .3; printf q",
    configHome: staleRoot,
    env: {
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      INK_SCREEN_READER: "true",
      GH_GLANCE_FIXTURE_FAIL: "HTTP 403: API rate limit exceeded",
      GH_GLANCE_FIXTURE_FAIL_ON: "actions",
    },
  });
  assert.match(staleError.raw, /ci: pin actions to commit/);
  assert.match(staleError.raw, /GitHub rate limit reached -- backing off/);
  assert.match(staleError.raw, /Paused/);
  assert.match(staleError.raw, /Stale 2m\d+s/);
});
