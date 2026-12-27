// One pane's update checks in a process of their own, driven line by line over
// standard input. The record, its lock and the process are real; npm, the
// calendar and the dashboard's readiness come from the test.
//
//   sync | open | key <name> | look | exit
//
// Every command is answered with one JSON line that describes the pane.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

import { createUpdateController, createUpdateStore } from "../../index.mjs";

const { log, state, reply, offset = 0, running = "0.23.0", repository = "acme/widget", policy = "prompt" } =
  JSON.parse(process.argv[2]);
const record = (event) => appendFileSync(log, `${JSON.stringify({ pid: process.pid, ...event })}\n`);
const size = { width: 75, height: 18 };
// The process that holds the record's lock now, or null. Any pane may hold it.
const lockHolder = () => {
  try { return JSON.parse(readFileSync(`${state}.lock`, "utf8")).pid; } catch { return null; }
};

const updates = createUpdateController({
  running,
  env: { GH_GLANCE_UPDATES: policy, DISPLAY: ":0" },
  platform: "linux",
  now: () => Date.now() + offset,
  target: () => ({ interactive: true, host: "github.com", repository, setupProblem: false }),
  status: () => ({ ready: true, fault: false }),
  store: createUpdateStore({ path: state }),
  detect: () => ({ kind: "homebrew", command: "brew upgrade gh-glance", prefix: "/opt/homebrew" }),
  runHelper: async () => {},
  async fetchImpl() {
    record({ type: "request", lockHolder: lockHolder() });
    while (!existsSync(reply)) await new Promise((resolve) => { setTimeout(resolve, 5); });
    return Response.json({ name: "gh-glance", version: readFileSync(reply, "utf8") });
  },
});

const keys = { enter: ["", { return: true }], down: ["", { downArrow: true }] };
createInterface({ input: process.stdin }).on("line", (line) => {
  const [command, name] = line.split(" ");
  if (command === "exit") process.exit(0);
  if (command === "sync" || command === "open") updates[command]();
  if (command === "key") updates.handleKey(...(keys[name] ?? [name, {}]));
  const view = updates.view(size);
  updates.paint();
  process.stdout.write(`${JSON.stringify({ open: updates.isOpen(), notice: updates.notice(),
    text: view?.lines.map(({ text }) => text).join("\n") ?? "" })}\n`);
});
process.stdout.write("ready\n");
