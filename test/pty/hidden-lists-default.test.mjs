import assert from "node:assert/strict";
import { test } from "node:test";
import { hiddenListFixture, until } from "./fixtures/hidden-list-panes.mjs";

const securityPath = event => event.argv.find(arg => /\/(dependabot|code-scanning|secret-scanning)\/alerts\?/.test(arg));
const conditional = event => event.argv.some(arg => /^If-None-Match:/i.test(arg));

test("HL-10 the default staggers hidden fills and validates each Security source after five minutes", async (t) => {
  const box = hiddenListFixture(t);
  box.start("widget", { background: null, settle: 375 });
  const scans = (type = "start") => box.events(type).filter(securityPath);
  await until(() => scans("end").length >= 3, 45_000, "opening Security sweep");
  const opening = [box.reads("issues.page")[0], box.reads("pulls.page")[0], scans()[0]];
  const observer = box.reads("graphql.observer")[0];
  assert.ok(observer && opening.every(Boolean), "the opening list fills must precede Security");
  for (const [i, event] of opening.entries()) {
    // At a two-second floor each opening slot is eight seconds. Account for
    // bootstrap publication, admission and the real gh fixture process.
    const delta = event.at - observer.at;
    const slot = (i + 1) * 8000;
    assert.ok(delta >= slot - 500 && delta <= slot + 7000, `opening slot ${i + 1} after ${delta}ms`);
    if (i > 0) assert.ok(event.at - opening[i - 1].at >= 4000, "hidden fills ran together");
  }
  await until(() => scans("end").length >= 6, 325_000, "conditional Security sweep");
  const [screen] = await box.stop();
  assert.equal(screen.exitCode, 0);
  assert.match(screen.finalFrame.lines.join("\n"), /Security \(0\)/);
  assert.equal(box.reads("issues.page").length, 1);
  assert.equal(box.reads("pulls.page").length, 1);
  const starts = scans();
  const ends = new Map(scans("end").map(event => [event.sequence, event]));
  const paths = [...new Set(starts.map(securityPath))].sort();
  assert.deepEqual(paths.map(path => path.match(/\/([^/]+)\/alerts\?/)[1]), ["code-scanning", "dependabot", "secret-scanning"]);
  assert.equal(starts.length, 6);
  for (const path of paths) {
    const [openingRead, followup] = starts.filter(event => securityPath(event) === path);
    assert.ok(openingRead && followup, path);
    assert.equal(conditional(openingRead), false);
    assert.equal(ends.get(openingRead.sequence).status, 200);
    assert.equal(conditional(followup), true);
    assert.equal(ends.get(followup.sequence).status, 304);
    assert.equal(followup.cost.core, 0);
    const interval = followup.at - openingRead.at;
    assert.ok(interval >= 299_000 && interval <= 315_000, `${path} refreshed after ${interval}ms`);
  }
});
