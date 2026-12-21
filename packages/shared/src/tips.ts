/**
 * Tips (M-102 §B4) and the features a user has not tried yet (§B3).
 *
 * The stop hook shows at most one tip as a UI-only `systemMessage` (it costs
 * no model context): on every third stop, never the same one twice in a
 * session, the least-shown first across sessions, and one triggered by what
 * just happened before any other. Off with `"tips": false` in
 * `~/.prism/config.json` or `PRISM_TIPS=0`.
 *
 * What a user has used comes from `~/.prism/events.jsonl`, the file
 * `prism stats` reads: MCP tool calls log `tool.<name>`, a mode `mode.set`,
 * a guideline `guideline.add`. Nothing leaves the machine.
 *
 * Import from `@repo-prism/shared/tips`; this file uses `node:fs`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { prismHomeDir } from "./prism-home.js";
import {
  readSessionFile,
  sessionFiles,
  writeSessionFile,
} from "./session-file.js";

/** A feature and the event names that mean the user has used it. */
export type Feature = {
  readonly id: string;
  readonly events: readonly string[];
  /** One line for the `/prism` guide when it was never used. */
  readonly suggestion: string;
};

export const FEATURES: readonly Feature[] = [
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

export type TipTrigger =
  | { readonly tool: string }
  | { readonly file: RegExp }
  | { readonly never: string };

export type Tip = {
  readonly id: string;
  readonly text: string;
  readonly trigger?: TipTrigger;
};

export const TIPS: readonly Tip[] = [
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

/** How often a tip may show: on every Nth stop of a session. */
export const TIP_EVERY_STOPS = 3;

/** Raw text of the event log (current generation only: recent use is enough). */
function eventsText(env: NodeJS.ProcessEnv): string {
  try {
    return readFileSync(join(prismHomeDir(env), "events.jsonl"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

/** Feature ids the event log shows in use. */
export function usedFeatures(text: string): Set<string> {
  return new Set(
    FEATURES.filter((feature) =>
      feature.events.some((name) => text.includes(`"event":"${name}"`)),
    ).map((feature) => feature.id),
  );
}

/** Up to `limit` suggestions for features this user has not used yet. */
export function featureSuggestions(
  env: NodeJS.ProcessEnv = process.env,
  limit = 3,
): string[] {
  const used = usedFeatures(eventsText(env));
  return FEATURES.filter((feature) => !used.has(feature.id))
    .slice(0, limit)
    .map((feature) => feature.suggestion);
}

/** Tool names the event log shows called in this workspace in the last `windowMs`. */
export function recentTools(
  text: string,
  root: string,
  now: number,
  windowMs = 15 * 60_000,
): Set<string> {
  const tools = new Set<string>();
  // Only the tail: the rest is older than the window anyway.
  for (const line of text.slice(-65_536).split("\n")) {
    if (!line.includes('"event":"tool.')) continue;
    try {
      const row = JSON.parse(line) as {
        event: string;
        ts: string;
        workspace?: string;
      };
      if (row.workspace && row.workspace !== root) continue;
      if (now - Date.parse(row.ts) <= windowMs)
        tools.add(row.event.slice("tool.".length));
    } catch {
      continue; // the cut first line of the tail, or a torn last one
    }
  }
  return tools;
}

export type TipContext = {
  readonly tools: ReadonlySet<string>;
  readonly files: readonly string[];
  readonly used: ReadonlySet<string>;
  /** Shown in this session: never again. */
  readonly seen: ReadonlySet<string>;
  /** Times each tip was shown across sessions: the least-shown goes first. */
  readonly shown: ReadonlyMap<string, number>;
};

/**
 * The tip to show, or undefined. Triggered by the tool just used or a file
 * just edited first, then a feature never used, then a plain tip. A tip
 * whose trigger does not hold is not shown.
 */
export function pickTip(
  context: TipContext,
  tips: readonly Tip[] = TIPS,
): Tip | undefined {
  const tier = (tip: Tip): number => {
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

/** `PRISM_TIPS=0` or `"tips": false` in `~/.prism/config.json`. */
export function tipsOff(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.PRISM_TIPS === "0" || env.PRISM_TIPS === "off") return true;
  try {
    const config = JSON.parse(
      readFileSync(join(prismHomeDir(env), "config.json"), "utf8"),
    ) as { tips?: unknown } | null;
    return config?.tips === false;
  } catch {
    return false; // no config, or one `prism doctor` reports: tips stay on
  }
}

/**
 * Count this stop and return the tip line for it, or null. Called by the
 * stop hook; `files` are the paths the change touched, when known.
 */
export function stopTip(options: {
  readonly root: string;
  readonly sessionId: string;
  readonly files?: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly now?: number;
}): string | null {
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
  const shown = new Map<string, number>();
  // Rotation across sessions: the last 50 sessions' shown tips.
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
