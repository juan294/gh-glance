import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import test from "node:test";

import {
  collectRuntimeCoverage,
  formatRuntimeCoverage,
  mergeRuntimeCoverage,
  summarizeRuntimeCoverage,
} from "./runtime-coverage.mjs";

const INDEX_URL = pathToFileURL("/workspace/index.mjs").href;

test("runtime coverage merges duplicate V8 functions across child processes", () => {
  const reports = [
    {
      result: [
        {
          url: INDEX_URL,
          functions: [
            { functionName: "main", ranges: [{ startOffset: 0, endOffset: 20, count: 1 }] },
            { functionName: "fetchRuns", ranges: [{ startOffset: 20, endOffset: 40, count: 0 }] },
          ],
        },
        {
          url: pathToFileURL("/workspace/test/pty/capture.mjs").href,
          functions: [{ functionName: "capture", ranges: [{ startOffset: 0, endOffset: 10, count: 1 }] }],
        },
      ],
    },
    {
      result: [
        {
          url: INDEX_URL,
          functions: [
            { functionName: "main", ranges: [{ startOffset: 0, endOffset: 20, count: 0 }] },
            { functionName: "fetchRuns", ranges: [{ startOffset: 20, endOffset: 40, count: 2 }] },
            { functionName: "fetchIssues", ranges: [{ startOffset: 40, endOffset: 60, count: 0 }] },
          ],
        },
      ],
    },
  ];

  assert.deepEqual(summarizeRuntimeCoverage(collectRuntimeCoverage(reports, INDEX_URL)), {
    observedFunctions: 2,
    totalFunctions: 3,
    observedPercent: 66.67,
    reportCount: 2,
  });
});

test("runtime coverage markdown clearly separates PTY and unit signals", () => {
  const markdown = formatRuntimeCoverage({
    observedFunctions: 42,
    totalFunctions: 60,
    observedPercent: 70,
    reportCount: 8,
  });

  assert.match(markdown, /PTY child processes observed \*\*42 of 60 functions \(70\.00%\)\*\*/);
  assert.match(markdown, /separate from unit line coverage/i);
  assert.match(markdown, /informational signal/i);
});

const SHARDS = ["one", "two"];
const partial = (selection, functions, fields = {}) => ({
  selection, indexSha256: "a", reportCount: 2, functions, ...fields,
});

test("merged shards report the same result as one run over all their processes", () => {
  const report = (counts) => ({
    result: [{
      url: INDEX_URL,
      functions: Object.entries(counts).map(([functionName, count], index) => ({
        functionName, ranges: [{ startOffset: index * 20, endOffset: index * 20 + 20, count }],
      })),
    }],
  });
  const one = [report({ a: 1, b: 0, c: 0 }), report({ a: 0, b: 0, c: 0 })];
  const two = [report({ a: 0, b: 3, c: 0 }), report({ a: 0, b: 0, c: 0, d: 0 })];
  const shard = (selection, reports) => {
    const { functions, reportCount } = collectRuntimeCoverage(reports, INDEX_URL);
    return JSON.parse(JSON.stringify(partial(selection, [...functions], { reportCount })));
  };

  const merged = summarizeRuntimeCoverage(mergeRuntimeCoverage([shard("one", one), shard("two", two)], SHARDS));
  assert.deepEqual(merged, summarizeRuntimeCoverage(collectRuntimeCoverage([...one, ...two], INDEX_URL)));
  assert.deepEqual(merged, { observedFunctions: 2, totalFunctions: 4, observedPercent: 50, reportCount: 4 });
});

test("a missing, repeated, empty or mismatched shard cannot produce a summary", () => {
  const seen = [["a", true]];
  assert.throws(() => mergeRuntimeCoverage([], SHARDS), /received none/);
  assert.throws(() => mergeRuntimeCoverage([partial("one", seen)], SHARDS), /one partial for each/);
  assert.throws(() => mergeRuntimeCoverage([partial("one", seen), partial("one", seen)], SHARDS), /one partial for each/);
  assert.throws(() => mergeRuntimeCoverage([partial("one", seen), partial("two", [])], SHARDS), /two holds no V8 coverage/);
  assert.throws(
    () => mergeRuntimeCoverage([partial("one", seen), partial("two", seen, { indexSha256: "b" })], SHARDS),
    /different index\.mjs/,
  );
});
