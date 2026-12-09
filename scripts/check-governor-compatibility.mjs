#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { populatedGovernorV7 } from "../test/fixtures/populated-governor-v7.mjs";
import { createGovernorScope, emptyGovernorState, writeGovernorState, withoutJevCredential } from "../index.mjs";

const checkout = fileURLToPath(new URL("..", import.meta.url));
const sha256 = value => createHash("sha256").update(value).digest("hex");
const baselines = [
  { ref: "0319c9c58d211867ec35776357259b02b235909f", version: 7, refusal: "corrupt" },
  { ref: "cf9a388c085a39a5063420ac47802652d30d8b74", version: 8, refusal: "version-mismatch" },
];

function checkReader({ ref, version, refusal }) {
  const directory = mkdtempSync(join(tmpdir(), "glance-old-reader-"));
  try {
    const env = withoutJevCredential({ PATH: process.env.PATH, HOME: directory, GH_CONFIG_DIR: directory,
      GH_TOKEN: "synthetic-old-reader", XDG_CONFIG_HOME: directory, NODE_ENV: "production" });
    const blob = file => execFileSync("git", ["show", `${ref}:${file}`], { cwd: checkout, env, maxBuffer: 8 * 1024 * 1024 });
    const source = blob("index.mjs"), manifest = blob("package.json");
    writeFileSync(join(directory, "index.mjs"), source);
    writeFileSync(join(directory, "package.json"), manifest);
    symlinkSync(join(checkout, "node_modules"), join(directory, "node_modules"), "dir");
    const oldReaders = [];
    for (const fixture of ["empty", "populated"]) {
      let now = Date.now();
      const authIdentity = "synthetic-old-reader-" + fixture;
      const scope = createGovernorScope({ effectiveHost: "github.com", authIdentity, env, now: () => now }).value;
      const populated = fixture === "populated" ? populatedGovernorV7(scope, now, { includeLiveLease: true }) : null;
      if (populated) now = populated.at;
      const state = { ...(populated?.state ?? emptyGovernorState()), version };
      assert.equal(writeGovernorState(scope.path, state).ok, true);
      const input = `import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import * as old from ${JSON.stringify(pathToFileURL(join(directory, "index.mjs")).href)};
assert.equal(process.env.TYPESAFE_API_KEY, undefined);
assert.equal(old.GOVERNOR_STATE_VERSION, ${version});
const now = ${now};
const scope = old.createGovernorScope({ effectiveHost: "github.com", authIdentity: ${JSON.stringify(authIdentity)}, env: process.env, now: () => now }).value;
assert.equal(scope.path, ${JSON.stringify(scope.path)});
const current = JSON.parse(readFileSync(scope.path, "utf8"));
assert.ok(old.normalizeGovernorState(current, now, { prune: false }));
assert.equal(old.readGovernorState(scope.path, now, { persistMigration: false }).ok, true);
const raw = JSON.stringify({ ...current, version: ${version+1} });
writeFileSync(scope.path, raw);
assert.equal(old.normalizeGovernorState(JSON.parse(raw), now), null);
assert.equal(old.readGovernorState(scope.path, now, { persistMigration: false }).reason, ${JSON.stringify(refusal)});
const id = ${JSON.stringify(randomUUID())};
const mutation = old.registerLease(scope, { id, expiresAt: now+90000, floorMs: 5000, activeTab: "actions",
  phaseSeed: { seed: id, registeredAt: now }, demand: { core: 1, graphql: 0 } }, now);
assert.equal(mutation.reason, ${JSON.stringify(refusal)});
assert.equal(readFileSync(scope.path, "utf8"), raw);`;
      const result = spawnSync(process.execPath, ["--input-type=module", "-"], { env, input, encoding: "utf8", timeout: 30000 });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(scope.path, "utf8"), JSON.stringify({ ...state, version: version + 1 }));
      oldReaders.push({ fixture, protocol: version, refused: version + 1, unchanged: true });
    }
    return { baseline: ref, baselineSourceSha256: sha256(source), baselinePackageSha256: sha256(manifest), oldReaders };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

try {
  const checked = baselines.map(checkReader);
  console.log(JSON.stringify({ runtime: process.version, baselines: checked, offline: true,
    candidateSourceSha256: sha256(readFileSync(new URL("../index.mjs", import.meta.url))) }));
} catch (error) {
  process.stderr.write(`Governor compatibility check failed: ${error.message}\n`);
  process.exitCode = 1;
}
