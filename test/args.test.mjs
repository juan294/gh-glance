// Argument parsing and validation.
//
// The argv surface was a strict allowlist that exited 2 on anything it did not
// recognise, and that strictness is the only input validation the CLI has --
// a typo failing loudly beats one being ignored. These tests pin that it
// survived being widened.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  parseArgs,
  validateArgs,
  parseRepoTarget,
  REPO_PATTERN,
  MIN_REFRESH_SECONDS,
  MAX_REFRESH_SECONDS,
  TAB_KEYS,
  remoteHost,
  resolveEffectiveHost,
} from "../index.mjs";

const parse = (argv) => validateArgs(parseArgs(argv), TAB_KEYS);
const ENTRY = fileURLToPath(new URL("../index.mjs", import.meta.url));
// The real shape parseArgs hands validateArgs, so a field added there cannot go
// missing here and leave these tests exercising a stale literal.
const defaults = parseArgs([]);

test("no arguments keeps every default", () => {
  const opts = parse([]);
  assert.equal(opts.repo, null, "null means: let gh infer from the git remote");
  assert.equal(opts.refreshMs, null);
  assert.equal(opts.tabKey, null);
  assert.equal(opts.verbose, false);
  assert.equal(opts.probe, false);
  assert.equal(opts.serve, false);
  assert.equal(opts.config, null);
  assert.equal(opts.connect, null);
  assert.equal(opts.collectorStdio, false);
});

test("collector modes are explicit, exclusive, and strictly valued", () => {
  assert.deepEqual(parse(["--serve", "--config", "/tmp/collector.json"]), {
    ...parse([]), serve: true, config: "/tmp/collector.json",
  });
  assert.equal(parse(["--connect", "local", "--repo", "acme/widget"]).connect, "local");
  assert.equal(parse(["--connect", "ssh:studio", "--repo", "acme/widget"]).connect, "ssh:studio");
  assert.equal(parse(["--collector-stdio"]).collectorStdio, true);
  assert.throws(() => parse(["--serve"]), /--serve requires --config/);
  assert.throws(() => parse(["--config", "/tmp/x"]), /--config requires --serve/);
  assert.throws(() => parse(["--connect", "tcp:public"]), /--connect must be local or ssh/);
  for (const value of ["ssh:", "ssh:-host", "ssh:user@host", "ssh:host;touch", "ssh:host name"]) {
    assert.throws(() => parse(["--connect", value]), /SSH alias/);
  }
  assert.throws(() => parse(["--serve", "--config", "/tmp/x", "--connect", "local"]), /cannot be combined/);
  assert.throws(() => parse(["--collector-stdio", "--repo", "acme/widget"]), /cannot be combined/);
});

test("--connect local without an offline repository target fails before the dashboard", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "gh-glance-local-preflight-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  assert.throws(
    () => execFileSync(process.execPath, [ENTRY, "--connect", "local"], {
      cwd,
      env: { ...process.env, GH_REPO: "" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
    (error) => {
      assert.equal(error.status, 3);
      assert.match(error.stderr, /pass --repo owner\/name/i);
      assert.doesNotMatch(error.stderr, /stdout is not a terminal/i);
      return true;
    },
  );
});

test("--connect ssh without an offline repository target fails before ssh or the dashboard", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "gh-glance-ssh-preflight-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  assert.throws(
    () => execFileSync(process.execPath, [ENTRY, "--connect", "ssh:studio"], {
      cwd,
      env: { ...process.env, GH_REPO: "", PATH: "/usr/bin:/bin" },
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    }),
    (error) => {
      assert.equal(error.status, 3);
      assert.match(error.stderr, /pass --repo owner\/name/i);
      assert.doesNotMatch(error.stderr, /stdout is not a terminal/i);
      return true;
    },
  );
});

test("--probe is an explicit doctor-only opt in", () => {
  assert.equal(parse(["--doctor"]).probe, false);
  assert.equal(parse(["--doctor", "--probe"]).probe, true);
  assert.throws(() => parse(["--probe"]), /--probe requires --doctor/);
  assert.throws(() => parse(["--connect", "local", "--doctor", "--probe"]),
    /collector clients make no GitHub API calls/);
  assert.throws(() => parse(["--connect", "ssh:studio", "--doctor", "--probe"]),
    /collector clients make no GitHub API calls/);
});

test("unknown arguments are still rejected", () => {
  // This is the property that must survive widening the parser.
  for (const bad of [["--bogus"], ["-x"], ["extra"], ["--repo", "a/b", "--nope"]]) {
    assert.throws(() => parse(bad), /unknown argument/, JSON.stringify(bad));
  }
});

test("--repo accepts both spellings and both forms", () => {
  for (const argv of [
    ["--repo", "juan294/gh-glance"],
    ["-R", "juan294/gh-glance"],
    ["--repo=juan294/gh-glance"],
  ]) {
    assert.equal(parse(argv).repo, "juan294/gh-glance", JSON.stringify(argv));
  }
});

test("--repo rejects anything that is not owner/name", () => {
  // This value reaches a subprocess argument AND is interpolated into a `gh api`
  // request path. execFile with an array means there is no shell to inject into,
  // but an unvalidated value in the path would be a request-forgery primitive
  // against arbitrary endpoints -- so the pattern is the boundary.
  const hostile = [
    "not-a-repo",
    "owner/name/extra",
    "../../etc/passwd",
    "owner/name?foo=bar",
    "owner/name#frag",
    "owner /name",
    "/absolute",
    "owner/",
    "/name",
    "",
    "a/b/../../c",
    "owner/name%2F..",
  ];
  for (const value of hostile) {
    assert.throws(() => parse(["--repo", value]), /must look like owner\/name/, JSON.stringify(value));
  }
});

test("--repo accepts the host-qualified form gh itself accepts", () => {
  // `gh --repo` documents [HOST/]OWNER/REPO. Accepting the same shape is what
  // lets a data-residency tenant (<slug>.ghe.com) be watched from outside a
  // clone -- and the host has to travel separately from the slug, because the
  // slug is interpolated into a `gh api` path and the host never is.
  assert.deepEqual(parseRepoTarget("tenant.ghe.com/acme/widget"), {
    host: "tenant.ghe.com",
    slug: "acme/widget",
  });
  assert.deepEqual(parseRepoTarget("acme/widget"), { host: null, slug: "acme/widget" });
  assert.deepEqual(parseRepoTarget("github.com/cli/cli"), { host: "github.com", slug: "cli/cli" });

  const opts = parse(["--repo", "tenant.ghe.com/acme/widget"]);
  assert.equal(opts.repo, "acme/widget", "the api path gets the bare slug");
  assert.equal(opts.host, "tenant.ghe.com");
  assert.equal(parse(["--repo", "acme/widget"]).host, null);
  assert.equal(parse([]).host, null);
});

test("effective host resolution keeps explicit --repo authoritative", () => {
  assert.equal(resolveEffectiveHost({
    runtimeRepo: "acme/widget",
    repoExplicit: true,
    ghHost: "enterprise.example.com",
    ghRepo: "other.example.com/other/repo",
  }), "github.com");
  assert.equal(resolveEffectiveHost({
    runtimeHost: "tenant.ghe.com",
    runtimeRepo: "acme/widget",
    repoExplicit: true,
    ghHost: "github.com",
  }), "tenant.ghe.com");
});

test("environment and local remote hosts resolve only when unambiguous", () => {
  assert.equal(resolveEffectiveHost({ ghHost: "Tenant.GHE.com" }), "tenant.ghe.com");
  assert.equal(resolveEffectiveHost({
    ghHost: "not a host",
    ghRepo: "tenant.ghe.com/acme/widget",
    remoteUrls: ["git@github.com:acme/widget.git"],
  }), null);
  assert.equal(resolveEffectiveHost({
    ghHost: "",
    remoteUrls: ["git@github.com:acme/widget.git"],
  }), null);
  assert.equal(resolveEffectiveHost({ ghRepo: "tenant.ghe.com/acme/widget" }), "tenant.ghe.com");
  assert.equal(resolveEffectiveHost({ ghRepo: "acme/widget" }), "github.com");
  assert.equal(resolveEffectiveHost({ remoteUrls: [
    "git@github.com:acme/widget.git",
    "https://github.com/acme/other.git",
  ] }), "github.com");
  assert.equal(resolveEffectiveHost({ remoteUrls: [
    "git@github.com:acme/widget.git",
    "ssh://git@tenant.ghe.com/acme/widget.git",
  ] }), null);
  assert.equal(resolveEffectiveHost({ remoteUrls: [] }), null);
  assert.equal(remoteHost("git@tenant.ghe.com:acme/widget.git"), "tenant.ghe.com");
});

test("a host-qualified --repo still rejects everything the two-part form rejects", () => {
  for (const value of [
    "evil.com/owner/name/extra",
    "evil.com/owner/",
    "evil.com//name",
    "evil.com/../etc",
    "-bad.host/o/r",
    "bad-.host/o/r",
    "host..com/o/r",
    ".host.com/o/r",
    "host.com./o/r",
    "nodot/owner/name",
    "localhost/o/r",
  ]) {
    assert.throws(() => parseRepoTarget(value), /must look like owner\/name/, JSON.stringify(value));
  }
});

test("a three-part value whose first part is not a hostname is still a typo, not a host", () => {
  // The case the mandatory dot exists for: without it this would silently mean
  // "the repo name/extra on the host named owner".
  assert.throws(() => parseRepoTarget("owner/name/extra"), /must look like owner\/name/);
});

test("the repo pattern allows the names GitHub actually allows", () => {
  for (const good of [
    "juan294/gh-glance",
    "cli/cli",
    "a/b",
    "Org-Name/repo.name",
    "user123/repo_name",
    "o/repo-with.many_parts",
  ]) {
    assert.ok(REPO_PATTERN.test(good), good);
  }
});

test("--refresh takes whole seconds inside a stated range", () => {
  assert.equal(parse(["--refresh", "15"]).refreshMs, 15000);
  assert.equal(parse(["--refresh=30"]).refreshMs, 30000);
  assert.equal(parse(["--refresh", String(MIN_REFRESH_SECONDS)]).refreshMs, MIN_REFRESH_SECONDS * 1000);
  assert.equal(parse(["--refresh", String(MAX_REFRESH_SECONDS)]).refreshMs, MAX_REFRESH_SECONDS * 1000);
});

test("--refresh rejects values that would silently not be honoured", () => {
  // Below the floor a fetch cannot finish before the next tick, so the in-flight
  // guard absorbs every other one and the requested interval stops being real.
  // Refusing beats accepting a number that does not mean what it says.
  for (const bad of ["1", "0", "-5", "abc", "2.5", "", "Infinity", "1e9"]) {
    assert.throws(() => parse(["--refresh", bad]), /--refresh/, JSON.stringify(bad));
  }
});

test("refreshSource renames the bounds messages without duplicating them", () => {
  // Same validator, same bounds; all that changes is which surface is named.
  assert.throws(
    () => validateArgs({ ...defaults, refresh: "1", refreshSource: "GH_GLANCE_REFRESH" }, TAB_KEYS),
    new RegExp(
      `GH_GLANCE_REFRESH must be between ${MIN_REFRESH_SECONDS} and ${MAX_REFRESH_SECONDS} seconds, got: 1`,
    ),
  );
  assert.throws(
    () =>
      validateArgs({ ...defaults, refresh: "abc", refreshSource: "GH_GLANCE_REFRESH" }, TAB_KEYS),
    /GH_GLANCE_REFRESH must be a whole number of seconds/,
  );
});

test("without a source the messages still name the flag", () => {
  assert.throws(() => parse(["--refresh", "1"]), /--refresh must be between/);
  assert.throws(() => parse(["--refresh", "abc"]), /--refresh must be a whole number/);
});

test("--tab accepts exactly the four tab keys", () => {
  for (const key of TAB_KEYS) {
    assert.equal(parse(["--tab", key]).tabKey, key);
  }
  assert.throws(() => parse(["--tab", "Actions"]), /--tab must be one of/, "case sensitive");
  assert.throws(() => parse(["--tab", "nope"]), /--tab must be one of/);
});

test("--background accepts all, off and on-demand without overriding the runtime default", () => {
  // null rather than "all" so the entry block can tell "the user asked for the
  // default" from "the user said nothing", the same way --refresh does.
  assert.equal(parse([]).background, null);
  assert.equal(parse(["--background", "all"]).background, "all");
  assert.equal(parse(["--background", "on-demand"]).background, "on-demand");
  assert.equal(parse(["--background=off"]).background, "off");
  assert.throws(() => parse(["--background", "none"]), /--background must be one of all, off/);
  assert.throws(() => parse(["--background", "Off"]), /--background must be one of/, "case sensitive");
});

test("the runtime uses all by default and honors explicit on-demand", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gh-glance-background-args-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = fileURLToPath(new URL("./pty/fixtures/", import.meta.url));
  for (const [args, mode] of [[[], "all"], [["--background", "on-demand"], "on-demand"]]) {
    const report = execFileSync(process.execPath, [ENTRY, "--doctor", "--repo", "acme/widget", ...args], {
      encoding: "utf8", env: { HOME: root, GH_CONFIG_DIR: root, XDG_CONFIG_HOME: root,
        PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, GH_GLANCE_FIXTURE_LOG: "/dev/null" },
    });
    assert.match(report, new RegExp(`^projected demand.*background ${mode},`, "m"));
  }
});

test("a flag missing its value is an error, not a silent default", () => {
  for (const bad of [["--repo"], ["--refresh"], ["--tab"], ["-R"], ["--background"]]) {
    assert.throws(() => parse(bad), /needs a value/, JSON.stringify(bad));
  }
});

test("--help and --version survive validation", () => {
  // They were dropped by an earlier version of validateArgs, which made
  // `--help` fall through to the non-TTY guard and print the wrong message.
  assert.equal(parse(["--help"]).help, true);
  assert.equal(parse(["-h"]).help, true);
  assert.equal(parse(["--version"]).showVersion, true);
});

test("--help describes refresh as a shared-governor floor", () => {
  const help = execFileSync(process.execPath, [ENTRY, "--help"], { encoding: "utf8" });
  assert.match(help, /Set a 15-second active-tab poll floor/);
  assert.match(help, /Safe shared grants may run later/);
  assert.match(help, /Minimum timed poll interval/);
  assert.match(help, /a shared change check can refresh\s+selected Issues or Pull requests sooner/i);
  assert.match(help, /preserves a hard reserve/);
  assert.match(help, /manual refresh do not bypass that safety check/);
  assert.match(help, /A qualified GH_REPO also\n\s+supplies the host/);
  assert.match(help, /Stop motion; semantic status words remain/);
  assert.match(help, /^[ \t]*r[ \t]+Refresh the current tab when a safe grant is available$/m);
  // The two manual intentions are separate keys, and --help is the one place
  // that has to say so: `r` is a conditional check, `R` throws the cache away.
  assert.match(help, /^[ \t]*R[ \t]+Resynchronize the current tab, ignoring cached validators and backoff$/m);
  assert.match(help, /--background <mode>\s+all or off or on-demand \(default all\)/);
  assert.match(help, /all refreshes every data tab/);
  assert.match(help, /By default every data tab refreshes/);
  assert.match(help, /never requests data\n\s+for a tab you are not looking at/);
  assert.match(help, /when the terminal reports focus,\n\s+returning to the pane checks the selected tab if its\n\s+data is at least 15s old/);
  assert.match(help, /set -g focus-events on/);
  assert.match(help, /--doctor --probe\s+Run bounded, admitted GitHub capability probes/);
  assert.match(help, /a quiet tab slows to 30s \(60s for Security\),\n\s+and running Actions are checked every 5s/);
  assert.match(help, /GH_GLANCE_ICONS=unicode\s+Unicode status glyphs and text row substitutes/);
  assert.match(help, /GH_GLANCE_ICONS=ascii\s+ASCII-only status and row icons/);
  assert.doesNotMatch(help, /other three refresh every|does not route `gh api`|Freeze the spinner/);
});

test("-v is rejected rather than silently meaning --version", () => {
  // It used to be an alias for --version, in a CLI that also has --verbose -- so
  // `gh-glance -v 2>log`, which is what you type when you want the log, printed a
  // version string and exited 0. The allowlist exists so a typo fails loudly, and
  // this was the one flag that failed quietly.
  assert.throws(() => parse(["-v"]), /unknown argument: -v/);
});

test("flags combine", () => {
  const opts = parse(["--repo", "cli/cli", "--refresh", "20", "--tab", "prs", "--verbose"]);
  assert.equal(opts.repo, "cli/cli");
  assert.equal(opts.refreshMs, 20000);
  assert.equal(opts.tabKey, "prs");
  assert.equal(opts.verbose, true);
});
