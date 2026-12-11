import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createAcquisitionEngine } from "../../index.mjs";
import { hiddenListFixture, until } from "./fixtures/hidden-list-panes.mjs";

function assertHealthyTabs(frame) {
  assert.match(frame, /2:Issues/);
  assert.match(frame, /3:(?:Pull requests|PRs)/i);
  assert.doesNotMatch(frame, /(?:Issues|Pull requests|PRs|Security) (?:x\b|\([^)]*x\))|Failed to fetch/i);
}

test("HL-04 key failures keep timed hidden refresh and recover without a key press", async (t) => {
  const box = hiddenListFixture(t, { failure: { selector: "graphql-keys", remaining: 3 } });
  box.start("widget", { live: true });
  await until(() => box.document().outcome === "failed" && box.document().claim === null, 15_000, "initial key failure");
  assert.match(box.doctor(), /shared list keys\s+failed .*timed refresh in use/);
  await until(() => box.frame("widget").includes("Move:"), 10_000, "first successful Actions display");
  assertHealthyTabs(box.frame("widget"));
  await until(() => box.reads("issues.page").length === 2, 145_000, "timed fallback did not run");
  assertHealthyTabs(box.frame("widget"));
  const [first, second] = box.reads("issues.page");
  assert.ok(second.at - first.at >= 119_000 && second.at - first.at <= 132_000);
  await until(() => box.document().outcome === "ok", 80_000, "failed key reads did not recover");
  assert.match(box.doctor(), /shared list keys\s+ok, read \d+s ago/);
  const [screen] = await box.stop();
  assert.equal(screen.exitCode, 0);
  assertHealthyTabs(screen.finalFrame.lines.join("\n"));
  const history = screen.liveScreen.statusHistory;
  const firstRows = history.findIndex(line => line.includes("Move:"));
  assert.notEqual(firstRows, -1);
  assert.doesNotMatch(history.slice(firstRows).join("\n"), /Paused|Failed to fetch/i);
  const keys = box.reads("lists.keys");
  assert.equal(keys.length, 4);
  for (let i = 1; i < keys.length; i++) {
    const interval = keys[i].at - keys[i - 1].at;
    assert.ok(interval >= 59_000 && interval <= 69_000, `retry after ${interval}ms`);
  }
});

test("HL-05 reserve stops keys and hidden rows, then the pane resumes after reset", async (t) => {
  const reset = Date.now() + 30_000;
  const box = hiddenListFixture(t, { graphql: { limit: 10_000, used: 9_990, remaining: 10, resetMs: reset },
    resetSequence: [{ offsetMs: 30_000, graphql: { limit: 10_000, used: 0, remaining: 10_000, resetOffsetMs: 600_000 } }] });
  // Use the fixture's checked-in lists, which contain three issues and two PRs.
  box.start("widget", { live: true, extraEnv: { GH_GLANCE_ATTENTION_FILE: "" } });
  await until(() => box.document().outcome === "deferred", 18_000, "no admission deferral");
  await sleep(12_000);
  assert.ok(Date.now() < reset);
  assertHealthyTabs(box.frame("widget"));
  await until(() => box.reads("lists.keys").length, 65_000, "no key recovery");
  await until(() => {
    const frame = box.frame("widget");
    return /2:Issues \(3\)/.test(frame) && /3:(?:Pull requests|PRs) \(2\)/i.test(frame);
  }, 45_000, "hidden Issues and Pull requests did not display their rows after reset");
  for (const operation of ["lists.keys", "issues.page", "pulls.page"]) {
    const reads = box.reads(operation);
    assert.ok(reads.length > 0, `missing ${operation} request after reset`);
    assert.ok(reads.every(e => e.at >= reset), `${operation} started before reset`);
  }
  const [screen] = await box.stop();
  assert.equal(screen.exitCode, 0);
  assertHealthyTabs(screen.finalFrame.lines.join("\n"));
});

test("HL-07 selected tab keeps a slot and hidden tabs fill after capacity is released", async (t) => {
  const box = hiddenListFixture(t);
  const engine = createAcquisitionEngine({ pathOptions: { env: { XDG_CONFIG_HOME: box.root } } });
  try {
    const query = { host: "github.com", repositoryId: "R_SEED", repository: "acme/widget",
      accessKey: "a".repeat(64), targetKey: "seed", resource: "actions", queryVersion: 2,
      filters: {}, pageSize: 60, cursorGeneration: "first" };
    for (let i = 0; i < 96; i++) assert.equal(engine.subscribe(query, { active: true, floorMs: 5000 }).ok, true);
    box.start("widget", { live: true });
    await until(() => box.events().some(e => e.argv.some(a => a.includes("/actions/runs?"))), 15_000, "selected Actions did not load");
    await sleep(25_000);
    assert.equal(box.reads("issues.page").length, 0);
    assert.equal(box.reads("pulls.page").length, 0);
    assert.ok(!box.events().some(e => e.argv.some(a => a.includes("/alerts?"))));
    assertHealthyTabs(box.frame("widget"));
    engine.close();
    await until(() => box.reads("issues.page").length && box.reads("pulls.page").length &&
      box.events().some(e => e.argv.some(a => a.includes("/alerts?"))), 40_000, "hidden tabs did not fill after release");
    const [screen] = await box.stop();
    assert.equal(screen.exitCode, 0);
    assertHealthyTabs(screen.finalFrame.lines.join("\n"));
    assert.doesNotMatch(screen.liveScreen.statusHistory.join("\n"), /coordination paused|background-capacity/i);
  } finally { engine.close(); }
});

test("HL-08 explicit off and on-demand panes leave shared keys unused for a minute", async (t) => {
  const box = hiddenListFixture(t);
  for (const background of ["off", "on-demand"]) box.start(background, { background });
  await sleep(60_000);
  const screens = await box.stop();
  assert.ok(screens.every(screen => screen.exitCode === 0));
  assert.ok(box.events().some(e => e.argv.some(a => a.includes("/actions/runs?"))));
  assert.deepEqual(box.reads("lists.keys"), []);
});


test("changing access cancels an outstanding list key read before its reply", async (t) => {
  const box = hiddenListFixture(t, { delayByCommand: { "graphql-keys": { ms: 22_000, remaining: 1 } } });
  const accountFile = join(box.root, "fixture-account.json");
  function select(id) {
    writeFileSync(accountFile, JSON.stringify({ token: `fixture-access-${id}`, user: { id, login: `fixture-${id}` } }));
    writeFileSync(join(box.root, "hosts.yml"), `fixture-account: ${id}\n`);
  }
  select(1);
  box.start("widget", { extraEnv: { GH_GLANCE_FIXTURE_ACCOUNT_FILE: accountFile } });
  await until(() => box.reads("lists.keys").length === 1, 15_000, "no delayed key request");
  const original = box.reads("lists.keys")[0];
  select(2);
  await until(() => {
    try { process.kill(original.pid, 0); return false; }
    catch (error) { return error.code === "ESRCH"; }
  }, 12_000, "old key transport survived the access switch");
  await until(() => box.reads("lists.keys").length === 2, 30_000, "new access did not read its own keys");
  const allEvents = JSON.parse(readFileSync(join(box.root, "fixture.json"), "utf8")).events;
  assert.ok(!allEvents.some(event => event.type === "end" && event.sequence === original.sequence));
  const [screen] = await box.stop();
  assert.equal(screen.exitCode, 0);
});
