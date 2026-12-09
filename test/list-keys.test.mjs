import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import * as app from "../index.mjs";
import { graphqlResponseFor, readGraphqlDocument } from "./pty/fixtures/graphql-response.mjs";

const names = (count) => Array.from({ length: count }, (_, i) => `owner/repo-${i}`);
const rows = (count) => Array.from({ length: count }, (_, i) => ({ number: i + 1, updatedAt: "2026-12-09T01:00:00Z" }));
const connection = (count) => ({ totalCount: count, nodes: rows(count) });

test("LK-01 the bounded key document queries both ordered lists in all 32 slots", () => {
  const { query, points } = app.GRAPHQL_QUERIES.keys;
  assert.equal(app.LIST_KEYS_SLOTS, 32);
  assert.equal(app.ACQUISITION_MAX_LIVE_TARGETS, app.LIST_KEYS_SLOTS);
  assert.equal(points, 2);
  assert.equal(query.match(/\$\w+:\w+!/g).length, 97);
  const fields = "(first:$k,states:OPEN,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{number updatedAt}}";
  for (let i = 0; i < 32; i++) {
    assert.ok(query.includes(`r${i}:repository(owner:$o${i},name:$n${i}) @include(if:$u${i}){issues${fields} pullRequests${fields}}`));
  }
  assert.match(query, /rateLimit\{cost limit used remaining resetAt\}/);
  assert.ok(Buffer.byteLength(query) < 12000);
});

test("LK-02 every key slot supplies typed variables, including unused slots", () => {
  for (const count of [0, 1, 13, 32]) {
    const { slots, variables } = app.listKeyVariables(names(count));
    assert.deepEqual(slots, names(count));
    const input = JSON.parse(app.graphqlInput("keys", variables));
    assert.equal(input.variables.k, 10);
    for (let i = 0; i < 32; i++) {
      assert.equal(input.variables[`o${i}`], i < count ? "owner" : "-");
      assert.equal(input.variables[`n${i}`], i < count ? `repo-${i}` : "-");
      assert.equal(input.variables[`u${i}`], i < count);
    }
  }
  for (const invalid of [names(33), ["noslash"], ["Owner/repo"], ["o/n", "o/n"]]) {
    assert.throws(() => app.listKeyVariables(invalid));
  }
});

test("LK-03 a partial response isolates missing or malformed repositories", () => {
  const repo = { issues: connection(12), pullRequests: connection(0) };
  const full = app.parseListKeys({ status: 200, data: { r0: repo } }, names(1));
  assert.equal(full.usable, true);
  assert.deepEqual(full.repositories[names(1)[0]], {
    state: "ok", issues: { total: 12, pairs: rows(10) }, prs: { total: 0, pairs: [] },
  });
  const result = app.parseListKeys({ status: 200, failure: new Error("gh exited 1"),
    data: { r0: repo, r1: null, r2: repo, r3: { ...repo, issues: { totalCount: 0.1, nodes: [] } },
      r4: { ...repo, issues: { totalCount: 1, nodes: [{ number: 1 }] } } } }, names(5));
  assert.equal(result.usable, true);
  assert.deepEqual(Object.values(result.repositories).map(r => r.state),
    ["ok", "unavailable", "ok", "unavailable", "unavailable"]);
  for (const page of [{ status: 502, data: { r0: repo } }, { status: 200, data: null }]) {
    assert.deepEqual(app.parseListKeys(page, names(1)), { usable: false, repositories: {} });
  }
});

test("LK-04 verdict compares newer keys by number and distinguishes an empty list from no rows", () => {
  const pairs = rows(2), entry = { total: 2, pairs };
  const held = { rows: pairs, total: 2, lastSuccessAt: 1 };
  const cases = [
    [entry, { rows: null }, "changed"], [entry, { total: 4, lastSuccessAt: 2 }, "same"],
    [entry, { total: 3 }, "changed"], [entry, { total: null }, "changed"],
    [entry, { rows: pairs.slice(1) }, "changed"],
    [entry, { rows: [pairs[1], { ...pairs[0], updatedAt: "older" }] }, "changed"],
    [{ total: 50, pairs: rows(10) }, { total: 50, rows: rows(50) }, "same"],
    [entry, { rows: [...pairs].reverse() }, "same"], [null, {}, "unknown"],
    [{ total: 0, pairs: [] }, { total: 0, rows: [] }, "same"],
  ];
  for (const [key, overrides, expected] of cases) {
    assert.equal(app.listKeysVerdict({ entry: key, observedAt: 2, held: { ...held, ...overrides } }), expected);
  }
});

test("LK-05 list keys and row mappers agree on the same fixture data and detect an edit and a closure", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-key-agreement-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "fixture.json");
  const previous = process.env.GH_GLANCE_ATTENTION_FILE;
  process.env.GH_GLANCE_ATTENTION_FILE = file;
  t.after(() => {
    if (previous === undefined) delete process.env.GH_GLANCE_ATTENTION_FILE;
    else process.env.GH_GLANCE_ATTENTION_FILE = previous;
  });
  const sources = { issues: rows(3), prs: rows(2) };
  const save = () => writeFileSync(file, JSON.stringify({ repositories: { "owner/repo": { sources } } }));
  const data = (kind, variables) => JSON.parse(graphqlResponseFor(readGraphqlDocument(app.graphqlInput(kind, variables))).body).data;
  const { slots, variables } = app.listKeyVariables(["owner/repo"]);
  const keys = () => app.parseListKeys({ status: 200, data: data("keys", variables) }, slots).repositories["owner/repo"];
  save();
  const original = {};
  const verdict = (kind) => app.listKeysVerdict({ entry: keys()[kind], held: original[kind], observedAt: 2 });
  for (const [kind, field, map] of [["issues", "issues", app.ISSUE_ROW], ["prs", "pullRequests", app.PR_ROW]]) {
    const page = data(kind, { owner: "owner", name: "repo", after: null, first: 50 }).repository[field];
    original[kind] = { total: page.totalCount, rows: page.nodes.map(map), lastSuccessAt: 1 };
    assert.deepEqual(original[kind].rows.map(r => r.number), sources[kind].map(r => r.number));
    assert.equal(verdict(kind), "same");
  }
  sources.issues[0].updatedAt = "2026-12-09T02:00:00Z";
  sources.prs.pop();
  save();
  assert.equal(verdict("issues"), "changed");
  assert.equal(verdict("prs"), "changed");
});
