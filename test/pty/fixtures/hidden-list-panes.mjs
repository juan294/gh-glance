import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { captureAsync, parseCapture } from "../capture.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const template = JSON.parse(readFileSync(join(here, "issues.json"), "utf8"))[0];
export const issue = { ...template, number: 9101, title: "Hidden list witness" };
export function hiddenListFixture(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-hidden-"));
  const at = Date.now();
  const budget = { limit: 10_000, used: 0, remaining: 10_000, resetMs: at + 600_000 };
  const path = join(root, "fixture.json");
  const source = join(root, "sources.json");
  const updated = join(root, "updated.json");
  function sources(items) {
    return JSON.stringify({ repositories: { "acme/widget": { sources: { issues: items, prs: [] } },
      "acme/other": { sources: { issues: [template], prs: [] } } } });
  }
  writeFileSync(source, sources([template]));
  writeFileSync(updated, sources([issue, template]));
  writeFileSync(path, JSON.stringify({ createdAt: at, core: budget, graphql: budget, events: [], ...overrides }));
  const gate = join(root, "quit");
  const panes = [];
  const env = { GH_GLANCE_FIXTURE_STATE: path, GH_GLANCE_ATTENTION_FILE: source, GH_CONFIG_DIR: root };
  function start(name, { repo = "acme/widget", tab = "actions", refresh = 2, background = "all", changeAt = 0, live = false, extraEnv = {}, settle = 215 } = {}) {
    const mutate = changeAt ? `sleep ${changeAt}; cp '${updated}' '${source}.next' && mv '${source}.next' '${source}'; ` : "";
    const mode = background === null ? "" : ` --background ${background}`;
    const pane = captureAsync({ cols: 120, rows: 22, signal: "none", settle, configHome: root,
      args: `--repo ${repo} --tab ${tab} --refresh ${refresh}${mode}`,
      stdin: `printf '%s' "$GH_GLANCE_CAPTURE_OUT" > '${join(root, name)}.screen'; ` + mutate +
        `while [ ! -f '${gate}' ]; do sleep .2; done; printf q`,
      env: { ...env, GH_GLANCE_FIXTURE_PANE: name, GH_GLANCE_CAPTURE_LIVE_FLUSH: live ? "1" : "0", ...extraEnv } });
    panes.push(pane);
    return pane;
  }
  async function stop() {
    writeFileSync(gate, "");
    return Promise.all(panes);
  }
  t.after(async () => { try { await stop(); } finally { rmSync(root, { recursive: true, force: true }); } });
  function events(type = "start") {
    return JSON.parse(readFileSync(path, "utf8")).events.filter(event => event.type === type);
  }
  function reads(operation, pane) {
    return events().filter(e => e.graphqlOperation === operation && (!pane || e.pane === pane));
  }
  function doctor() {
    return execFileSync(process.execPath, [join(here, "../../../index.mjs"), "--doctor", "--background", "all", "--repo", "acme/widget"], {
      encoding: "utf8", env: { ...env, PATH: `${here}:${dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: root, XDG_CONFIG_HOME: root, GH_GLANCE_FIXTURE_LOG: "/dev/null" } });
  }
  function document() {
    const directory = join(root, "gh-glance", "coordination-v2");
    const file = readdirSync(directory).find(name => /^list-keys-.*\.json$/.test(name));
    return JSON.parse(readFileSync(join(directory, file), "utf8"));
  }
  function frame(name) {
    const capturePath = readFileSync(join(root, `${name}.screen`), "utf8");
    return parseCapture(readFileSync(capturePath, "utf8"), { cols: 120, rows: 22 }).liveScreen.lines.join("\n");
  }
  return { root, at, start, stop, reads, events, doctor, document, frame };
}

export async function until(read, milliseconds, description) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    try { if (read()) return; } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ERR_INVALID_ARG_TYPE") throw error;
    }
    await sleep(200);
  }
  assert.fail(description);
}

export function assertKeyCadence(box) {
  const reads = box.reads("lists.keys");
  assert.ok(reads.length >= 4, `only ${reads.length} key reads`);
  for (const [i, read] of reads.entries()) {
    assert.equal(read.cost.graphql, 1);
    if (i > 0) {
      const elapsed = read.at - reads[i - 1].at;
      assert.ok(elapsed >= 29_000 && elapsed <= 38_000, `key read spacing ${elapsed}ms`);
    }
  }
  assert.ok(Date.now() - reads.at(-1).at < 38_000, "key polling continued until the last frame");
}
