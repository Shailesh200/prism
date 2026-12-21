/**
 * Repo guidelines for one mode (M-103 C2): auto-discovered sections, the
 * owner's manual ones, and lint configs, cut to a token budget, most
 * specific first. Keyword-tagged; no model. Files the host already loads are
 * pointed to by section, never copied (no double load).
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  GUIDELINE_BUDGET_TOKENS,
  GuidelineItemSchema,
  ReviewAddonSchema,
  type GuidelineItem,
  type GuidelineMode,
  type ReviewAddon,
} from "@repo-prism/shared";
import { workspacePrismDir } from "@repo-prism/shared/prism-home";
import { estimateTokens } from "@repo-prism/shared/tokens";
import {
  discoverGuidelineFiles,
  readGuidelineText,
  splitSections,
} from "./discover.js";

export type GuidelineHost =
  | "claude-code"
  | "codex"
  | "opencode"
  | "cursor"
  | "gemini"
  | "copilot"
  | "windsurf"
  | "cline";

/** The host this process runs under, from the env it set. */
export function detectGuidelineHost(
  env: NodeJS.ProcessEnv = process.env,
): GuidelineHost | undefined {
  if (env.CLAUDECODE === "1") return "claude-code";
  if (env.OPENCODE !== undefined) return "opencode";
  if (Object.keys(env).some((key) => key.startsWith("CODEX_"))) return "codex";
  if (env.CURSOR_TRACE_ID !== undefined || env.CURSOR_AGENT !== undefined)
    return "cursor";
  if (env.GEMINI_CLI !== undefined) return "gemini";
  return undefined;
}

/** True when `host` already puts this file in the agent's context. */
export function hostLoads(
  host: GuidelineHost | undefined,
  path: string,
): boolean {
  const name = path.split("/").pop() ?? path;
  switch (host) {
    case "claude-code":
      return name === "CLAUDE.md";
    case "codex":
    case "opencode":
      return name === "AGENTS.md";
    case "cursor":
      return path.startsWith(".cursor/rules/");
    case "gemini":
      return name === "GEMINI.md";
    case "copilot":
      return path === ".github/copilot-instructions.md";
    case "windsurf":
      return path.startsWith(".windsurf/rules/");
    case "cline":
      return path.startsWith(".clinerules");
    default:
      return false;
  }
}

const TAGS: readonly (readonly [Exclude<GuidelineMode, "review">, RegExp])[] = [
  [
    "qa",
    /\b(tests?|testing|coverage|specs?|fixtures?|qa|regression|verif(y|ication))\b/gi,
  ],
  [
    "architect",
    /\b(layer(s|ing)?|boundar(y|ies)|architecture|adrs?|decisions?|dependenc(y|ies)|modules?|packages?|design)\b/gi,
  ],
  [
    "dev",
    /\b(style|naming|names?|format(ting)?|lint(ing)?|errors?|exceptions?|logging|comments?|conventions?)\b/gi,
  ],
];

/** Modes a section serves. Heading words decide; else two body hits. */
export function tagSection(heading: string, body: string): GuidelineMode[] {
  const modes: GuidelineMode[] = [];
  for (const [mode, pattern] of TAGS) {
    const inHeading = (heading.match(pattern) ?? []).length > 0;
    if (inHeading || (body.match(pattern) ?? []).length >= 2) modes.push(mode);
  }
  return modes;
}

export type GuidelineEntry = {
  readonly line: string;
  /** Modes it was tagged for by keyword (review takes every entry). */
  readonly modes: readonly GuidelineMode[];
  readonly origin: "manual" | "auto" | "config";
  readonly source: string;
};

export type GuidelineDigest = {
  readonly mode: GuidelineMode;
  readonly lines: string[];
  /** Entries that matched the mode but did not fit the budget. */
  readonly dropped: number;
  readonly budgetTokens: number;
};

const SECTION_CHARS = 280;

function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > SECTION_CHARS
    ? `${flat.slice(0, SECTION_CHARS - 1)}…`
    : flat;
}

function docEntries(
  root: string,
  path: string,
  host: GuidelineHost | undefined,
  origin: GuidelineEntry["origin"],
  forced?: readonly GuidelineMode[],
  adr?: boolean,
): GuidelineEntry[] {
  const sections = splitSections(readGuidelineText(root, path));
  if (adr) {
    // One entry per decision: its title and what was decided.
    const title = sections.find((s) => s.heading)?.heading ?? path;
    const decision =
      sections.find((s) => /^decision/i.test(s.heading))?.body ??
      sections.find((s) => s.body)?.body ??
      "";
    return [
      {
        line: `${path} § ${title}: ${oneLine(decision)}`,
        modes: forced ?? ["architect"],
        origin,
        source: path,
      },
    ];
  }
  const pointer = hostLoads(host, path);
  return sections
    .filter((s) => s.body.trim())
    .map((s) => ({
      line: pointer
        ? `follow ${path}${s.heading ? ` § ${s.heading}` : ""}`
        : `${path}${s.heading ? ` § ${s.heading}` : ""}: ${oneLine(s.body)}`,
      modes: forced ?? tagSection(s.heading, s.body),
      origin,
      source: path,
    }));
}

export type RepoGuidance = {
  readonly guidelines: GuidelineItem[];
  readonly addons: ReviewAddon[];
  /** Keys present but invalid; read as empty. */
  readonly problems: string[];
};

/**
 * The `guidelines` and `review` keys of a repo-root `prism.setup.json`.
 * Each key is validated on its own, so a bad one does not hide the other;
 * every other key belongs to M-104 and is ignored here.
 */
export function readSetupGuidance(root: string): RepoGuidance {
  const empty: RepoGuidance = { guidelines: [], addons: [], problems: [] };
  const path = join(root, "prism.setup.json");
  if (!existsSync(path)) return empty;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return {
      ...empty,
      problems: [
        `prism.setup.json is not JSON: ${error instanceof Error ? error.message : String(error)}`,
      ],
    };
  }
  if (typeof raw !== "object" || raw === null) return empty;
  const record = raw as Record<string, unknown>;
  const problems: string[] = [];
  let guidelines: GuidelineItem[] = [];
  if (record.guidelines !== undefined) {
    const parsed = GuidelineItemSchema.array().safeParse(record.guidelines);
    if (parsed.success) guidelines = parsed.data;
    else
      problems.push(
        `prism.setup.json guidelines: ${parsed.error.issues[0]?.message}`,
      );
  }
  let addons: ReviewAddon[] = [];
  const review = record.review as Record<string, unknown> | undefined;
  if (review !== undefined && review.addons !== undefined) {
    const parsed = ReviewAddonSchema.array().safeParse(review.addons);
    if (parsed.success) addons = parsed.data;
    else
      problems.push(
        `prism.setup.json review.addons: ${parsed.error.issues[0]?.message}`,
      );
  }
  return { guidelines, addons, problems };
}

/** `~/.prism/workspaces/<key>/guidelines.json`. */
export function manualGuidelinesPath(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return join(workspacePrismDir(root, env), "guidelines.json");
}

/** Saved manual guidelines. A broken file reads as none, never throws. */
export function readManualGuidelines(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): GuidelineItem[] {
  const path = manualGuidelinesPath(root, env);
  if (!existsSync(path)) return [];
  try {
    const parsed = GuidelineItemSchema.array().safeParse(
      JSON.parse(readFileSync(path, "utf8")),
    );
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function writeManualGuidelines(
  root: string,
  items: readonly GuidelineItem[],
  env: NodeJS.ProcessEnv,
): void {
  const path = manualGuidelinesPath(root, env);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(items, null, 2)}\n`);
  renameSync(tmp, path);
}

export function addManualGuideline(
  root: string,
  item: GuidelineItem,
  env: NodeJS.ProcessEnv = process.env,
): GuidelineItem[] {
  const parsed = GuidelineItemSchema.parse(item);
  const next = [...readManualGuidelines(root, env), parsed];
  writeManualGuidelines(root, next, env);
  return next;
}

/** Remove by 1-based position, as `prism guideline list` numbers them. */
export function removeManualGuideline(
  root: string,
  position: number,
  env: NodeJS.ProcessEnv = process.env,
): GuidelineItem[] {
  const items = readManualGuidelines(root, env);
  if (!Number.isInteger(position) || position < 1 || position > items.length) {
    throw new Error(
      `No saved guideline ${position}. There are ${items.length}; see \`prism guideline list\`.`,
    );
  }
  const next = items.filter((_, i) => i !== position - 1);
  writeManualGuidelines(root, next, env);
  return next;
}

function manualEntries(
  root: string,
  items: readonly GuidelineItem[],
  host: GuidelineHost | undefined,
  source: string,
): GuidelineEntry[] {
  return items.flatMap((item) => {
    const modes = item.modes ?? [];
    const entries: GuidelineEntry[] = [];
    if (item.text) {
      entries.push({ line: item.text, modes, origin: "manual", source });
    }
    if (item.path) {
      const read = docEntries(root, item.path, host, "manual", modes);
      entries.push(
        ...(read.length > 0
          ? read
          : [
              {
                line: `follow ${item.path}`,
                modes,
                origin: "manual" as const,
                source,
              },
            ]),
      );
    }
    return entries;
  });
}

/** Every guideline entry for the repository, before mode and budget. */
export function guidelineEntries(
  root: string,
  options: {
    readonly host?: GuidelineHost | undefined;
    readonly env?: NodeJS.ProcessEnv;
  } = {},
): GuidelineEntry[] {
  const host = options.host;
  const env = options.env ?? process.env;
  const setup = readSetupGuidance(root);
  const entries: GuidelineEntry[] = [
    ...manualEntries(
      root,
      readManualGuidelines(root, env),
      host,
      "guidelines.json",
    ),
    ...manualEntries(root, setup.guidelines, host, "prism.setup.json"),
  ];
  for (const source of discoverGuidelineFiles(root)) {
    if (source.kind === "config") {
      entries.push({
        line: `${source.path}: enforced by ${source.tool}; run it, do not restate its rules`,
        modes: ["dev"],
        origin: "config",
        source: source.path,
      });
    } else {
      entries.push(
        ...docEntries(root, source.path, host, "auto", undefined, source.adr),
      );
    }
  }
  return entries;
}

/**
 * Lower is more specific: the owner's words for this mode, then theirs for
 * every mode, then sections tagged with fewer modes, then config, then
 * sections a review only takes because it takes everything.
 */
function rank(entry: GuidelineEntry, mode: GuidelineMode): number {
  if (entry.origin === "manual") return entry.modes.includes(mode) ? 0 : 1;
  if (entry.origin === "config") return 8;
  return entry.modes.length === 0 ? 9 : 1 + entry.modes.length;
}

function applies(entry: GuidelineEntry, mode: GuidelineMode): boolean {
  if (mode === "review") return true;
  if (entry.origin === "manual" && entry.modes.length === 0) return true;
  return entry.modes.includes(mode);
}

/** The guideline lines one mode gets, within `budgetTokens`. */
export function guidelinesForMode(
  entries: readonly GuidelineEntry[],
  mode: GuidelineMode,
  budgetTokens: number = GUIDELINE_BUDGET_TOKENS,
): GuidelineDigest {
  const matching = entries
    .map((entry, order) => ({ entry, order }))
    .filter(({ entry }) => applies(entry, mode))
    .sort(
      (a, b) => rank(a.entry, mode) - rank(b.entry, mode) || a.order - b.order,
    );
  const lines: string[] = [];
  const seen = new Set<string>();
  let used = 0;
  let dropped = 0;
  for (const { entry } of matching) {
    if (seen.has(entry.line)) continue;
    seen.add(entry.line);
    const cost = estimateTokens(entry.line) + 1;
    if (used + cost > budgetTokens) {
      dropped += 1;
      continue;
    }
    used += cost;
    lines.push(entry.line);
  }
  return { mode, lines, dropped, budgetTokens };
}

/**
 * Whether the host has a skill installed. Claude Code keeps them in
 * `.claude/skills/<name>` (repo) or `~/.claude/skills/<name>`. A plugin skill
 * (`plugin:name`) or another host cannot be checked: undefined.
 */
export function skillInstalled(
  root: string,
  skill: string,
  options: {
    readonly host?: GuidelineHost | undefined;
    readonly env?: NodeJS.ProcessEnv;
  } = {},
): boolean | undefined {
  if (skill.includes(":") || skill.includes("/")) return undefined;
  const home = options.env?.HOME ?? homedir();
  if (
    existsSync(join(root, ".claude", "skills", skill)) ||
    existsSync(join(home, ".claude", "skills", skill))
  ) {
    return true;
  }
  return options.host === "claude-code" ? false : undefined;
}
