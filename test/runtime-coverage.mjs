// PTY child-process function coverage of index.mjs.
//
//   node test/runtime-coverage.mjs                            full suite, one summary
//   node test/runtime-coverage.mjs shard <selection> <file>   one PTY shard, partial result
//   node test/runtime-coverage.mjs merge <directory>          every shard's partial, one summary

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { PTY_SHARDS } from "../scripts/test-select.mjs";

function functionKey(fn) {
  const range = fn.ranges?.[0];
  return range == null
    ? null
    : `${fn.functionName}\0${range.startOffset}\0${range.endOffset}`;
}

export function collectRuntimeCoverage(reports, indexUrl) {
  const functions = new Map();
  let reportCount = 0;

  for (const report of reports) {
    const scripts = report.result?.filter(({ url }) => url === indexUrl) ?? [];
    if (scripts.length > 0) reportCount += 1;

    for (const script of scripts) {
      for (const fn of script.functions ?? []) {
        const key = functionKey(fn);
        if (key == null) continue;
        const observed = fn.ranges.some(({ count }) => count > 0);
        functions.set(key, (functions.get(key) ?? false) || observed);
      }
    }
  }

  return { functions, reportCount };
}

// A function counts as observed when any shard observed it, which is the same
// rule that joins the child processes of one run. The shards must therefore be
// complete, and must come from the same index.mjs.
export function mergeRuntimeCoverage(partials, shards = PTY_SHARDS) {
  const names = partials.map(({ selection }) => selection).sort();
  if (JSON.stringify(names) !== JSON.stringify([...shards].sort())) {
    throw new Error(`expected one partial for each of ${shards.join(", ")}; received ${names.join(", ") || "none"}`);
  }
  if (new Set(partials.map(({ indexSha256 }) => indexSha256)).size !== 1) {
    throw new Error("the partial results come from different index.mjs contents");
  }
  const functions = new Map();
  let reportCount = 0;
  for (const partial of partials) {
    if (!(partial.functions?.length > 0)) throw new Error(`${partial.selection} holds no V8 coverage for index.mjs`);
    reportCount += partial.reportCount;
    for (const [key, observed] of partial.functions) {
      functions.set(key, (functions.get(key) ?? false) || observed);
    }
  }
  return { functions, reportCount };
}

export function summarizeRuntimeCoverage({ functions, reportCount }) {
  const totalFunctions = functions.size;
  const observedFunctions = [...functions.values()].filter(Boolean).length;
  return {
    observedFunctions,
    totalFunctions,
    observedPercent: totalFunctions === 0
      ? 0
      : Number(((observedFunctions / totalFunctions) * 100).toFixed(2)),
    reportCount,
  };
}

export function formatRuntimeCoverage({
  observedFunctions,
  totalFunctions,
  observedPercent,
  reportCount,
}) {
  return [
    "### PTY runtime coverage",
    "",
    `PTY child processes observed **${observedFunctions} of ${totalFunctions} functions (${observedPercent.toFixed(2)}%)** in \`index.mjs\` across ${reportCount} V8 coverage reports.`,
    "",
    "This informational signal is separate from unit line coverage. It has no threshold and does not change the release gates.",
    "",
  ].join("\n");
}

function* readReports(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".json")) {
      yield JSON.parse(readFileSync(join(directory, entry.name), "utf8"));
    }
  }
}

function measure(selection) {
  const coverageDirectory = mkdtempSync(join(tmpdir(), "gh-glance-runtime-coverage-"));
  try {
    const result = spawnSync(
      process.execPath,
      ["scripts/test-select.mjs", "run", selection],
      {
        env: { ...process.env, NODE_V8_COVERAGE: coverageDirectory },
        stdio: "inherit",
      },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) return { status: result.status ?? 1 };

    const coverage = collectRuntimeCoverage(
      readReports(coverageDirectory),
      pathToFileURL(resolve("index.mjs")).href,
    );
    if (coverage.functions.size === 0) {
      throw new Error("PTY tests produced no V8 coverage for index.mjs");
    }
    return { status: 0, coverage };
  } finally {
    rmSync(coverageDirectory, { recursive: true, force: true });
  }
}

function publish(coverage) {
  const markdown = formatRuntimeCoverage(summarizeRuntimeCoverage(coverage));
  process.stdout.write(markdown);
  if (process.env.RUNTIME_COVERAGE_SUMMARY) {
    writeFileSync(process.env.RUNTIME_COVERAGE_SUMMARY, markdown);
  }
}

function run([command, ...args]) {
  if (command === undefined) {
    const { status, coverage } = measure("pty");
    if (status === 0) publish(coverage);
    return status;
  }
  if (command === "shard" && args.length === 2 && PTY_SHARDS.includes(args[0])) {
    const [selection, output] = args;
    const { status, coverage } = measure(selection);
    if (status !== 0) return status;
    writeFileSync(output, `${JSON.stringify({
      selection,
      indexSha256: createHash("sha256").update(readFileSync("index.mjs")).digest("hex"),
      reportCount: coverage.reportCount,
      functions: [...coverage.functions],
    })}\n`);
    return 0;
  }
  if (command === "merge" && args.length === 1) {
    publish(mergeRuntimeCoverage([...readReports(args[0])]));
    return 0;
  }
  throw new Error(`usage: runtime-coverage.mjs [shard <${PTY_SHARDS.join("|")}> <file> | merge <directory>]`);
}

const isMain = process.argv[1] != null
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error(`runtime coverage failed: ${error.message}`);
    process.exitCode = 1;
  }
}
