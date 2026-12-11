import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { assertKeyCadence, hiddenListFixture, until } from "./fixtures/hidden-list-panes.mjs";

for (const [id, description, peers, background = "all"] of [
  ["HL-01", "one pane refreshes changed hidden Issues", []],
  ["HL-02", "two repositories share key reads and only the changed list fetches", ["acme/other"]],
  ["HL-03", "two panes share one changed row acquisition and display its count", ["acme/widget"]],
  ["HL-09", "the default pane refreshes changed hidden Issues", [], null],
]) {
  test(`${id} ${description}`, async (t) => {
    const alternateEpochs = peers.includes("acme/other");
    const box = hiddenListFixture(t, alternateEpochs ? { resetSequence: [
      { offsetMs: 75_000, graphql: { resetOffsetMs: 580_000 } },
      { offsetMs: 150_000, graphql: { resetOffsetMs: 600_000 } },
    ] } : {});
    box.start("widget", { changeAt: 35, background });
    for (const repo of peers) box.start("peer", { repo });
    await until(() => box.reads("lists.keys").length, 15_000, "no initial shared key read");
    const distinct = new Set(["acme/widget", ...peers]).size;
    await until(() => box.reads("issues.page").length >= distinct &&
      box.reads("pulls.page").length >= distinct, 40_000, "opening list fills");
    for (const repo of new Set(["acme/widget", ...peers])) {
      assert.ok(box.reads("lists.keys")[0].repositories.includes(repo), `missing opening target ${repo}`);
    }
    const widget = () => box.reads("issues.page").filter(e => distinct === 1 || e.pane === "widget");
    await until(() => widget().length >= 2, 148_000, "changed hidden list did not fetch");
    const elapsed = widget()[1].at - widget()[0].at;
    assert.ok(elapsed >= 119_000 && elapsed <= 150_000, `row refresh after ${elapsed}ms`);
    if (alternateEpochs) {
      // GitHub can alternate future reset timestamps while both windows have
      // ample quota. Wait past the timed freshness hint of each quiet list.
      await until(() => box.reads("graphql.observer").some(e => e.at - box.at >= 175_000),
        78_000, "third periodic budget observation");
      await sleep(5000);
    }
    await sleep(1200);
    const screens = await box.stop();
    assertKeyCadence(box);
    assert.equal(box.reads("issues.page").length, distinct + 1);
    assert.equal(box.reads("pulls.page").length, distinct);
    for (const event of box.reads("lists.keys")) assert.deepEqual(event.repositories, [...new Set(["acme/widget", ...peers])].sort());
    for (const [i, screen] of screens.entries()) {
      assert.equal(screen.exitCode, 0);
      assert.match(screen.finalFrame.lines.join("\n"), i === 1 && distinct === 2 ? /Issues \(1\)/ : /Issues \(2\)/);
    }
  });
}

test("HL-06 a selected list responds before its 60 second floor", async (t) => {
  const box = hiddenListFixture(t);
  box.start("widget", { tab: "issues", refresh: 60, changeAt: 10 });
  await until(() => box.reads("issues.page").length >= 2, 55_000, "selected Issues did not refresh before its floor");
  await sleep(800);
  const [screen] = await box.stop();
  assert.ok(box.reads("issues.page")[1].at <= box.at + 55_000);
  assert.match(screen.finalFrame.lines.join("\n"), /Hidden list witness/);
});
