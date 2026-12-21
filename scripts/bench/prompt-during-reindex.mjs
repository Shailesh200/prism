/**
 * `/v1/prompt` latency while the daemon reindexes (M-101 A1.1).
 *
 * Starts the daemon in this process on a generated fixture, waits for the
 * first index and its after-index work, then edits files every
 * `--edit-every-ms` for `--edit-seconds` while a probe asks `/v1/prompt`
 * every `--probe-ms`. A quiet tail follows (`--quiet-seconds`), long enough
 * for the debounced prewarm, hook snapshot and repo map to run, still probed.
 * Prints p50/p95/max per phase. `PRISM_TRACE=1` adds the daemon's own
 * per-job timings on stderr.
 *
 *   bun run build && node scripts/bench/prompt-during-reindex.mjs [--scale medium]
 *
 * Not part of `verify:milestone`: the medium fixture takes a minute to index.
 */

import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fixturePath, generate, SCALES } from "./generate-fixture.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

const scale = arg("scale", "medium");
const editEveryMs = Number(arg("edit-every-ms", "1500"));
const editSeconds = Number(arg("edit-seconds", "20"));
const quietSeconds = Number(arg("quiet-seconds", "25"));
const probeMs = Number(arg("probe-ms", "150"));
if (!SCALES[scale]) throw new Error(`unknown scale "${scale}"`);

const load = (rel) =>
  import(pathToFileURL(join(repoRoot, "packages", rel)).href);

function quantile(values, q) {
  const sorted = [...values].toSorted((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
}

async function sourceFiles(root) {
  const out = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.name.endsWith(".ts")) out.push(path);
    }
  };
  await walk(root);
  return out.toSorted();
}

const home = await mkdtemp(join(tmpdir(), "prism-prompt-bench-"));
const env = { ...process.env, PRISM_HOME: home, PRISM_DAEMON: "1" };
process.env.PRISM_HOME = home;

await generate(scale, { quiet: true });
const root = fixturePath(scale);
const files = await sourceFiles(root);

const { startDaemon } = await load("daemon/dist/server.js");
const { daemonOnIndexed, daemonRoutes, daemonTools } = await load(
  "mcp-server/dist/daemon.js",
);
const { daemonBuildId } = await load("mcp-server/dist/daemon-attach.js");

const onIndexed = await daemonOnIndexed();
let firstDone;
const firstIndexed = new Promise((resolve) => (firstDone = resolve));
const started = await startDaemon({
  buildId: daemonBuildId(),
  tools: daemonTools(),
  routes: await daemonRoutes(),
  onIndexed: async (workspace) => {
    await onIndexed(workspace);
    firstDone();
  },
  env,
  timers: false,
  log: () => undefined,
});
if (started.kind !== "started") throw new Error("daemon did not start");

async function ask(prompt) {
  const t = performance.now();
  const res = await fetch(`http://127.0.0.1:${started.port}/v1/prompt`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${started.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ root, prompt }),
  });
  const body = await res.json();
  return { ms: performance.now() - t, ok: body.ok === true, body };
}

const coldStart = performance.now();
started.pool.warm(root);
await firstIndexed;
const coldMs = performance.now() - coldStart;
await ask("fix the export in packages/pkg-0/src/a.ts");

const samples = { editing: [], quiet: [] };
let phase = "editing";
let probing = true;
const probe = (async () => {
  let i = 0;
  while (probing) {
    const rel = files[(i * 104729) % files.length].slice(root.length + 1);
    const answer = await ask(`fix the bug in ${rel}`);
    if (!answer.ok) console.error(JSON.stringify(answer.body).slice(0, 200));
    samples[phase].push(answer.ms);
    i += 1;
    await new Promise((resolve) => setTimeout(resolve, probeMs));
  }
})();

const originals = new Map();
const editUntil = performance.now() + editSeconds * 1000;
for (let i = 0; performance.now() < editUntil; i += 1) {
  const file = files[(i * 7919) % files.length];
  if (!originals.has(file)) originals.set(file, await readFile(file, "utf8"));
  await writeFile(
    file,
    `${originals.get(file)}\nexport function benchEdit${i}(): number {\n  return ${i};\n}\n`,
  );
  await new Promise((resolve) => setTimeout(resolve, editEveryMs));
}
phase = "quiet";
await new Promise((resolve) => setTimeout(resolve, quietSeconds * 1000));
probing = false;
await probe;

for (const [file, text] of originals) await writeFile(file, text);
await started.close();
await rm(home, { recursive: true, force: true });

const summary = (values) => ({
  p50: Math.round(quantile(values, 0.5)),
  p95: Math.round(quantile(values, 0.95)),
  max: Math.round(Math.max(...values)),
  samples: values.length,
});
console.log(
  JSON.stringify(
    {
      scale,
      files: files.length,
      node: process.version,
      coldIndexMs: Math.round(coldMs),
      promptWhileEditing: summary(samples.editing),
      promptAfterEdits: summary(samples.quiet),
      promptAll: summary([...samples.editing, ...samples.quiet]),
    },
    null,
    2,
  ),
);
