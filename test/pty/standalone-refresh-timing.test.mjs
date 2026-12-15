import assert from "node:assert/strict";
import {
  copyFileSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { debuglog } from "node:util";

import { withFileLock, writeGovernorState } from "../../index.mjs";
import { captureAsync } from "./capture.mjs";
import { until } from "./fixtures/hidden-list-panes.mjs";

const runsPath = "repos/acme/widget/actions/runs?exclude_pull_requests=true&per_page=60";
const entry = process.env.GH_GLANCE_CAPTURE_ENTRY ?? fileURLToPath(new URL("../../index.mjs", import.meta.url));
const template = JSON.parse(readFileSync(new URL("./fixtures/issues.json", import.meta.url), "utf8"))[0];
const debug = debuglog("refresh");

// Runs inside the disposable entry. The decision and its first action
// are synchronous. Stop controlling time before the actual start lock.
function probe({ reader, offset }) {
  const events = [];
  process.on("exit", () => writeFileSync(process.env.HOME + "/trace.json", JSON.stringify(events)));
  let due;
  let wakeAt;
  let active;
  let selected = false;
  // An earlier wake can cross the slot inside readIntentDecision or even
  // between the observation and the clock read. Use the first eligible turn.
  function checkTime(at) {
    active.at = at;
    if (!selected && active.origin === reader && at >= due) {
      active.target = true;
      selected = true;
    }
  }
  return {
    events,
    wake(at) {
      wakeAt = at;
      return reader === "resumePending" && !selected && at >= due ? due - 1 : at;
    },
    observe(origin, decision, intentId, original) {
      if (decision.status !== "scheduled") return;
      due ??= decision.notBefore;
      active = { type: "decision", origin, original, wakeAt, due: decision.notBefore,
        intentId, id: decision.reservationId };
      checkTime(Date.now());
      events.push(active);
    },
    sample(real) {
      if (!active || active.sample !== undefined) return real;
      checkTime(real);
      active.sample = active.target && offset !== null ? due + offset : real;
      return active.sample;
    },
    wait() {
      if (active) active.branch = "wait";
      active = null;
    },
    attempt(id, at) {
      if (active) active.branch = "attempt";
      active = null;
      events.push({ type: "attempt", id, at });
    },
  };
}

function observedEntry(root, options) {
  let source = readFileSync(entry, "utf8");
  function replace(anchor, replacement) {
    assert.equal(source.split(anchor).length, 2, "expected exactly one " + anchor);
    source = source.replace(anchor, () => replacement);
  }
  function after(anchor, statement) {
    replace(anchor, anchor + "\n" + statement);
  }
  after("const IS_MAIN = detectMainModule();", "const timing = (" + probe + ")(" + JSON.stringify(options) + ");");
  const register = "const registered = registerIntent(currentScope, request);";
  replace(register, 'if (manual && key === "issues" && Date.now() === nowMs) ' +
    "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);\n" + register);
  after("...sharedLaneEvidence(decision),\n      });",
    'if (manual && key === "issues") timing.observe("requestTab", decision, pending.get(key).intentId, nowMs);');
  after("Object.assign(item, sharedLaneEvidence(decision.value));",
    'if (item.manual && key === "issues") timing.observe("resumePending", decision.value, item.intentId, nowMs);');
  replace("const nowMs = Date.now();\n      await resumePending(nowMs);",
    "const nowMs = timing.wake(Date.now());\n      await resumePending(nowMs);");
  replace("const currentAt = scopeNow(scope);", "const currentAt = timing.sample(scopeNow(scope));");
  after("function setTabWaiting(key, value) {", "if (value) timing.wait();");
  after("function startReservation(scope, reservationId, nowMs) {", "timing.attempt(reservationId, nowMs);");
  after("reservation.startedAt = at;",
    'timing.events.push({ type: "started", id: reservationId, intentId: reservation.intentId, at });');
  after("const request = manualRefreshRequest(refreshIntent(input));",
    'timing.events.push({ type: "key", input, at: Date.now() });');
  after('clearForcedBackoffAfterStart(key, force, "started");',
    'timing.events.push({ type: "commit", id: reservationId, key, manual, force, automaticStatusVisible, ' +
    "admittedAt, inFlight: inFlightStartedAt[key], cadence: admittedCadenceRef.current[key], poll: pollDueAt[key] });");
  after("onSettled?.();", 'timing.events.push({ type: "settled", id: reservationId, poll: pollDueAt[key] });');
  const copy = join(root, "index.mjs");
  writeFileSync(copy, source);
  copyFileSync(join(dirname(entry), "package.json"), join(root, "package.json"));
  symlinkSync(join(dirname(entry), "node_modules"), join(root, "node_modules"), "dir");
  return copy;
}

function quotaFile(root) {
  const directory = join(root, "gh-glance", "coordination-v2");
  const names = readdirSync(directory).filter(name => /^quota-[a-f0-9]{64}\.json$/.test(name));
  assert.equal(names.length, 1);
  return join(directory, names[0]);
}

const read = file => JSON.parse(readFileSync(file, "utf8"));

function holdLane(file) {
  const result = withFileLock(file + ".lock", () => {
    const state = read(file);
    state.budgets.graphql.laneNextAt = Date.now() + 1500;
    return writeGovernorState(file, state);
  });
  assert.equal(result.ok, true, JSON.stringify(result));
}

async function runPane(t, options, interact) {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-timing-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const state = join(root, "fixture.json");
  const source = join(root, "sources.json");
  function publish(issue) {
    writeFileSync(source + ".next", JSON.stringify({
      repositories: { "acme/widget": { sources: { issues: [issue], prs: [] } } },
    }));
    renameSync(source + ".next", source);
  }
  publish(template);
  const now = Date.now();
  const budget = { limit: 10000, used: 0, remaining: 10000, resetMs: now + 600000 };
  // A running job keeps the next automatic check at the five-second CI cadence.
  const actions = options.reader ? {} : {
    delayByCommand: { actions: 1500 },
    apiEntities: { [runsPath]: { etag: '"running"',
      body: readFileSync(new URL("./fixtures/actions-runs-running.json", import.meta.url), "utf8") } },
  };
  writeFileSync(state, JSON.stringify({ createdAt: now, core: budget, graphql: budget, events: [], ...actions }));
  const pane = captureAsync({
    cols: 120, rows: 22, signal: "none", settle: 75, configHome: root,
    args: "--repo acme/widget --background off --tab " + (options.reader ? "issues --refresh 300" : "actions --refresh 5"),
    env: {
      GH_GLANCE_CAPTURE_ENTRY: observedEntry(root, options),
      GH_GLANCE_CAPTURE_LIVE_FLUSH: "1",
      GH_GLANCE_FIXTURE_STATE: state,
      GH_GLANCE_FIXTURE_PANE: "timing",
      GH_GLANCE_ATTENTION_FILE: source,
    },
    stdin: 'printf "%s" "$GH_GLANCE_CAPTURE_OUT" > "$HOME/out"; i=0; ' +
      'while :; do if [ -f "$HOME/key$i" ]; then key=$(cat "$HOME/key$i"); ' +
      'printf "%s" "$key"; [ "$key" = q ] && break; i=$((i+1)); else sleep .05; fi; done',
  });
  let count = 0;
  function send(key) {
    writeFileSync(join(root, "next-key"), key);
    renameSync(join(root, "next-key"), join(root, "key" + count++));
  }
  function visible(title) {
    const out = readFileSync(join(root, "out"), "utf8");
    return readFileSync(out, "utf8").includes(title);
  }
  let result;
  try {
    await interact({ root, send, publish, visible, events: () => read(state).events });
  } finally {
    send("q");
    result = await pane;
  }
  assert.equal(result.exitCode, 0, result.raw.slice(-500));
  assert.ok(result.altEnter >= 1);
  assert.equal(result.altExit, result.altEnter);
  const trace = read(join(root, "trace.json"));
  const events = read(state).events;
  if (debug.enabled) debug("%j", { options, trace, events: events.map(({ argv: _argv, ...event }) => event) });
  return { trace, events, frame: result.finalFrame.lines.join("\n") };
}

function completed(events, starts) {
  return starts.map(start => {
    const end = events.find(event => event.type === "end" && event.sequence === start.sequence);
    assert.equal(start.pane, "timing");
    assert.equal(end?.pane, start.pane);
    assert.ok(!end.failed);
    assert.ok(end.at >= start.at);
    return end;
  });
}

for (const reader of ["requestTab", "resumePending"]) {
  const pending = reader === "resumePending";
  for (const offset of [null, 0, -1]) {
    const name = offset === null ? (pending ? "T2 pending read" : "T1 new request")
      : "T3 " + reader + (offset === 0 ? " at equality" : " before deadline");
    test(name + " starts a due refresh exactly once", async t => {
      const title = "Fresh witness 9102";
      const { trace, events, frame } = await runPane(t, { reader, offset }, async ({ root, send, publish, visible }) => {
        await until(() => visible(template.title), 20000, "missing warm Issues row");
        const file = quotaFile(root);
        await until(() => read(file).budgets.graphql.laneNextAt <= Date.now(), 10000, "lane still held");
        if (pending) holdLane(file);
        publish({ ...template, title, number: 9102, updatedAt: "2026-09-10T00:00:00Z" });
        send("r");
        await until(() => visible(title), 20000, "no new Issues row");
      });
      const decisions = trace.filter(event => event.type === "decision");
      const first = decisions[0];
      const target = decisions.find(d => d.target);
      assert.equal(target?.origin, reader, JSON.stringify(decisions));
      assert.ok(Number.isSafeInteger(target.due) && target.original < target.due && target.at >= target.due,
        JSON.stringify(target));
      assert.equal(first.origin, "requestTab");
      if (pending) {
        assert.ok(first.at < first.due && first.branch === "wait", JSON.stringify(first));
        assert.equal(target.original, Math.min(target.wakeAt, first.due - 1));
      }
      for (const d of decisions) {
        assert.equal(d.id, first.id);
        assert.equal(d.intentId, first.intentId);
        assert.equal(d.due, first.due);
        assert.equal(d.branch, (d === target ? offset === -1 : d.at < d.due) ? "wait" : "attempt",
          d.origin + " made the wrong first decision " + JSON.stringify(d));
      }
      const matching = type => trace.filter(event => event.type === type && event.id === first.id);
      const attempts = matching("attempt");
      const starts = matching("started");
      const commits = matching("commit");
      assert.equal(attempts.length, 1);
      assert.equal(starts.length, 1);
      assert.equal(commits.length, 1);
      if (offset === null) assert.ok(target.sample >= target.due);
      else if (target.sample !== undefined || offset === 0) assert.equal(target.sample, first.due + offset);
      const attempt = attempts[0];
      const start = starts[0];
      const commit = commits[0];
      assert.equal(start.intentId, first.intentId);
      assert.ok(first.due <= attempt.at && attempt.at <= start.at);
      assert.equal(attempt.at, decisions.at(-1).sample ?? decisions.at(-1).original);
      assert.equal(commit.admittedAt, attempt.at);
      assert.equal(commit.manual, true);
      assert.equal(commit.automaticStatusVisible, pending || offset === -1);
      const pages = events.filter(e => e.type === "start" && e.graphqlOperation === "issues.page");
      assert.equal(pages.length, 2);
      const [warm] = completed(events, pages);
      const keys = trace.filter(e => e.type === "key");
      assert.deepEqual(keys.map(e => e.input), ["r"]);
      assert.ok(warm.at <= keys[0].at && keys[0].at <= first.original && start.at <= pages[1].at);
      assert.deepEqual(pages[1].cost, { core: 0, graphql: 2 });
      assert.ok(frame.includes(title) && !frame.includes(template.title), frame);
    });
  }
}

function runs(events) {
  return events.filter(e => e.type === "start" && e.argv.includes(runsPath));
}

test("T4 overlapping r R r replaces the active poll with one forced follow-up", async t => {
  const { trace, events } = await runPane(t, {}, async ({ send, events }) => {
    await until(() => runs(events()).length >= 2, 25000, "automatic Actions check missing");
    send("r");
    await sleep(200);
    send("R");
    await until(() => runs(events()).length >= 3, 10000, "forced check missing");
    send("r");
    await until(() => {
      const all = events();
      const fourth = runs(all)[3];
      return fourth && all.some(e => e.sequence === fourth.sequence && e.type === "end");
    }, 45000, "replacement poll missing");
    await sleep(300);
  });
  const starts = runs(events);
  const ends = completed(events, starts);
  const keys = trace.filter(e => e.type === "key");
  assert.deepEqual(keys.map(e => e.input), ["r", "R", "r"]);
  for (const [i, key] of keys.entries()) {
    const index = i === 2 ? 2 : 1;
    assert.ok(starts[index].at <= key.at && key.at < ends[index].at, JSON.stringify(key));
  }
  assert.deepEqual(starts.map(e => e.argv.some(a => /^If-None-Match:/i.test(a))), [false, true, false, true]);
  assert.deepEqual(ends.map(e => e.status), [200, 304, 200, 304]);
  assert.deepEqual(starts.map(e => e.cost.core), [1, 0, 1, 0]);
  const commits = trace.filter(e => e.type === "commit" && e.key === "actions");
  assert.deepEqual(commits.map(e => [e.manual, e.force]),
    [[false, false], [false, false], [true, true], [false, false]]);
  for (const [i, commit] of commits.entries()) {
    const attempt = trace.find(e => e.type === "attempt" && e.id === commit.id);
    assert.equal(commit.admittedAt, attempt.at);
    assert.equal(commit.inFlight, attempt.at);
    assert.equal(commit.cadence.startedAt, attempt.at);
    assert.equal(commit.cadence.grantedMs, i ? attempt.at - commits[i - 1].admittedAt : null);
    assert.ok(attempt.at <= starts[i].at);
    if (i) assert.ok(ends[i - 1].at <= attempt.at);
  }
  const manual = commits[2];
  const settled = trace.find(e => e.type === "settled" && e.id === manual.id);
  // The previous shared snapshot can cap the local deadline until publication.
  assert.ok(manual.poll > manual.admittedAt && manual.poll <= manual.admittedAt + 5000);
  assert.ok(settled.poll >= ends[2].at + 5000 && commits[3].admittedAt >= settled.poll);
});
