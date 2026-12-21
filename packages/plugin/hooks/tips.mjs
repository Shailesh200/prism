/**
 * Dependency-free copy of `@repo-prism/shared/tips` for the stop hook's
 * tip line. Generated from packages/shared/src/tips.ts by
 * `bun run gen:prompt-hook` (packages/plugin); `tips.contract.test.ts`
 * holds the two to the same answers. Do not edit by hand: regenerate.
 */
// ../shared/src/tips.ts
import { readFileSync as readFileSync2 } from "node:fs";
import { join as join3 } from "node:path";

// ../shared/src/prism-home.ts
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
function prismHomeDir(env = process.env) {
  const override = env.PRISM_HOME?.trim();
  if (override) return override;
  if (useLocalPrismStore(env))
    return join(tmpdir(), `prism-test-home-${process.pid}`);
  return join(homedir(), ".prism");
}
function useLocalPrismStore(env = process.env) {
  if (env.VITEST === "true" && !env.PRISM_HOME?.trim()) return true;
  if (env.BUN_TEST === "1" && !env.PRISM_HOME?.trim()) return true;
  return false;
}
function canonicalRoot(workspaceRoot) {
  try {
    return realpathSync.native(workspaceRoot);
  } catch {
    return resolve(workspaceRoot);
  }
}
function workspaceKey(workspaceRoot) {
  return createHash("sha256")
    .update(canonicalRoot(workspaceRoot))
    .digest("hex")
    .slice(0, 24);
}
function legacyRepoPrismDir(workspaceRoot) {
  return join(resolve(workspaceRoot), ".prism");
}
function workspacePrismDir(workspaceRoot, env = process.env) {
  if (useLocalPrismStore(env)) return legacyRepoPrismDir(workspaceRoot);
  return join(prismHomeDir(env), "workspaces", workspaceKey(workspaceRoot));
}
var PENDING_JOB_FILES = new Set(["jobs.json", "jobs.json.migrated"]);
var PENDING_DISPATCH_DIRS = new Set(["worktrees"]);

// ../shared/src/session-file.ts
import { createHash as createHash2 } from "node:crypto";
import {
  mkdirSync as mkdirSync2,
  readdirSync as readdirSync2,
  readFileSync,
  renameSync as renameSync2,
  statSync as statSync2,
  writeFileSync,
} from "node:fs";
import { dirname, join as join2 } from "node:path";

// ../shared/src/events.ts
var EVENTS_MAX_BYTES = 5 * 1024 * 1024;

// ../shared/src/session-file.ts
function sessionDir(root, env) {
  return join2(workspacePrismDir(root, env), "session");
}
function fileName(sessionId) {
  return /^[A-Za-z0-9_-]{1,100}$/.test(sessionId)
    ? sessionId
    : createHash2("sha256").update(sessionId).digest("hex").slice(0, 24);
}
function sessionFilePath(root, sessionId, env = process.env) {
  return join2(sessionDir(root, env), `${fileName(sessionId)}.json`);
}
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return;
    if (error instanceof SyntaxError) return;
    throw error;
  }
}
function readSessionFile(root, sessionId, env = process.env) {
  const raw = readJson(sessionFilePath(root, sessionId, env));
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}
function atomicWriteJson(path, value) {
  mkdirSync2(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(
    tmp,
    `${JSON.stringify(value)}
`,
  );
  renameSync2(tmp, path);
}
function writeSessionFile(root, sessionId, patch, env = process.env) {
  const next = JSON.parse(
    JSON.stringify({ ...readSessionFile(root, sessionId, env), ...patch }),
  );
  atomicWriteJson(sessionFilePath(root, sessionId, env), next);
  return next;
}
function sessionFiles(root, env = process.env) {
  const dir = sessionDir(root, env);
  let names;
  try {
    names = readdirSync2(dir);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return names
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const path = join2(dir, name);
      return { id: name.slice(0, -5), path, mtimeMs: statSync2(path).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

// ../shared/src/tips.ts
var FEATURES = [
  {
    id: "modes",
    events: ["mode.set"],
    suggestion:
      "Keep the session in one mode: `/prism-dev`, `/prism-qa` (test first, then bugs) or `/prism-architect`.",
  },
  {
    id: "review",
    events: ["tool.review_with", "tool.guard_session"],
    suggestion: "Review the current change with `/prism-review`.",
  },
  {
    id: "habits",
    events: ["tool.habits"],
    suggestion:
      "Save a task you repeat as a habit and run it with `/prism-habit <name>`.",
  },
  {
    id: "impact",
    events: ["tool.blast_radius", "tool.test_impact"],
    suggestion:
      "See what a file or symbol reaches, and the tests to run, with `/prism-impact <file or symbol>`.",
  },
  {
    id: "guidelines",
    events: ["guideline.add"],
    suggestion:
      "Add a rule this repo follows with `/prism-guideline <text or path>`.",
  },
  {
    id: "safe_delete",
    events: ["tool.safe_delete"],
    suggestion:
      "Remove code with proof nothing uses it: `/prism-delete <symbol>`.",
  },
  {
    id: "overview",
    events: ["tool.repository_overview"],
    suggestion: "Get the map of this repository with `/prism-overview`.",
  },
];
var TIPS = [
  {
    id: "test-edited",
    text: "`/prism-qa` keeps this session in QA mode: write the missing test first, run it, then hunt bugs.",
    trigger: {
      file: /(\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)(__tests__|tests?)\/)/,
    },
  },
  {
    id: "doc-edited",
    text: "A rule this repo follows? Save it with `/prism-guideline <text or path>` and reviews will check it.",
    trigger: { file: /\.mdx?$/ },
  },
  {
    id: "impact-pair",
    text: "`/prism-impact <file>` runs blast radius and test impact together.",
    trigger: { tool: "blast_radius" },
  },
  ...FEATURES.map((feature) => ({
    id: `try-${feature.id}`,
    text: feature.suggestion,
    trigger: { never: feature.id },
  })),
  {
    id: "handoff",
    text: "Ending for today? `/prism-handoff` leaves a note the next session starts from.",
  },
  {
    id: "strength",
    text: "Prism too chatty? `prism strength lite` keeps only the session rules and the stop receipt.",
  },
  {
    id: "tips-off",
    text: 'Turn tips off with `"tips": false` in ~/.prism/config.json, or PRISM_TIPS=0.',
  },
];
var TIP_EVERY_STOPS = 3;
function eventsText(env) {
  try {
    return readFileSync2(join3(prismHomeDir(env), "events.jsonl"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
}
function usedFeatures(text) {
  return new Set(
    FEATURES.filter((feature) =>
      feature.events.some((name) => text.includes(`"event":"${name}"`)),
    ).map((feature) => feature.id),
  );
}
function featureSuggestions(env = process.env, limit = 3) {
  const used = usedFeatures(eventsText(env));
  return FEATURES.filter((feature) => !used.has(feature.id))
    .slice(0, limit)
    .map((feature) => feature.suggestion);
}
function recentTools(text, root, now, windowMs = 15 * 60000) {
  const tools = new Set();
  for (const line of text.slice(-65536).split(`
`)) {
    if (!line.includes('"event":"tool.')) continue;
    try {
      const row = JSON.parse(line);
      if (row.workspace && row.workspace !== root) continue;
      if (now - Date.parse(row.ts) <= windowMs)
        tools.add(row.event.slice("tool.".length));
    } catch {
      continue;
    }
  }
  return tools;
}
function pickTip(context, tips = TIPS) {
  const tier = (tip) => {
    const trigger = tip.trigger;
    if (!trigger) return 2;
    if ("tool" in trigger) return context.tools.has(trigger.tool) ? 0 : -1;
    if ("file" in trigger)
      return context.files.some((file) => trigger.file.test(file)) ? 0 : -1;
    return context.used.has(trigger.never) ? -1 : 1;
  };
  return tips
    .filter((tip) => !context.seen.has(tip.id))
    .map((tip, index) => ({ tip, index, tier: tier(tip) }))
    .filter((row) => row.tier >= 0)
    .sort(
      (a, b) =>
        a.tier - b.tier ||
        (context.shown.get(a.tip.id) ?? 0) -
          (context.shown.get(b.tip.id) ?? 0) ||
        a.index - b.index,
    )[0]?.tip;
}
function tipsOff(env = process.env) {
  if (env.PRISM_TIPS === "0" || env.PRISM_TIPS === "off") return true;
  try {
    const config = JSON.parse(
      readFileSync2(join3(prismHomeDir(env), "config.json"), "utf8"),
    );
    return config?.tips === false;
  } catch {
    return false;
  }
}
function stopTip(options) {
  const env = options.env ?? process.env;
  if (tipsOff(env)) return null;
  const { root, sessionId } = options;
  const state = readSessionFile(root, sessionId, env);
  const stops = (state.stops ?? 0) + 1;
  if (stops % TIP_EVERY_STOPS !== 0) {
    writeSessionFile(root, sessionId, { stops }, env);
    return null;
  }
  const seen = new Set(state.tipsSeen ?? []);
  const shown = new Map();
  for (const file of sessionFiles(root, env).slice(0, 50)) {
    for (const id of readSessionFile(root, file.id, env).tipsSeen ?? [])
      shown.set(id, (shown.get(id) ?? 0) + 1);
  }
  const text = eventsText(env);
  const tip = pickTip({
    tools: recentTools(text, root, options.now ?? Date.now()),
    files: options.files ?? [],
    used: usedFeatures(text),
    seen,
    shown,
  });
  writeSessionFile(
    root,
    sessionId,
    { stops, ...(tip ? { tipsSeen: [...seen, tip.id] } : {}) },
    env,
  );
  return tip ? `Prism tip · ${tip.text}` : null;
}
export {
  usedFeatures,
  tipsOff,
  stopTip,
  recentTools,
  pickTip,
  featureSuggestions,
  TIP_EVERY_STOPS,
  TIPS,
  FEATURES,
};
