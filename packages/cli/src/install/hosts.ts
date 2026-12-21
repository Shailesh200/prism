/**
 * Per-host config writers for `prism install` (plan §2.1, §5.10).
 *
 * Every write is atomic (temp file + rename) and recorded as an
 * `InstallFile`, so `prism uninstall` removes exactly what install added:
 * a JSON key, a managed text block, or a whole file/folder Prism created.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  CLAUDE_HOOK_PLAN,
  claudeHookEntries,
  mergeClaudeHooks,
  PRISM_HOOK_FILE,
  stripPrismHooks,
} from "@repo-prism/shared/hook-config";
import { deleteJsoncKey, setJsoncKey } from "./jsonc.js";

/**
 * Every host `prism install` writes for (M-107). The config path each writer
 * uses was checked against the host's own docs; the URL is beside the writer
 * and in plans/milestones/M-107_harnesses.md.
 */
export const INSTALL_HOSTS = [
  "claude",
  "cursor",
  "codex",
  "opencode",
  "gemini",
  "qwen",
  "windsurf",
  "kiro",
  "copilot",
  "vscode",
  "cline",
  "amp",
  "droid",
  "zed",
  "kilo",
  "goose",
  // Tier 3 (docs only): the rule block in the repo's AGENTS.md, no MCP entry.
  "agents-md",
] as const;
export type InstallHost = (typeof INSTALL_HOSTS)[number];
export type InstallScope = "user" | "project";

/** Where each host keeps its user config. Present means the host is installed (plan P19). */
const HOST_MARKERS: Record<InstallHost, readonly string[]> = {
  claude: [".claude", ".claude.json"],
  cursor: [".cursor"],
  codex: [".codex"],
  opencode: [join(".config", "opencode")],
  gemini: [".gemini"],
  qwen: [".qwen"],
  windsurf: [join(".codeium", "windsurf"), join(".config", "devin"), ".devin"],
  kiro: [".kiro"],
  copilot: [".copilot"],
  vscode: [".vscode"],
  cline: [".cline"],
  amp: [join(".config", "amp")],
  droid: [".factory"],
  zed: [join(".config", "zed")],
  kilo: [join(".config", "kilo")],
  goose: [join(".config", "goose")],
  // Never detected: `prism install agents-md` is asked for by name.
  "agents-md": [],
};

/** The coding agents set up on this machine, in INSTALL_HOSTS order. */
export function detectHosts(home: string): InstallHost[] {
  return INSTALL_HOSTS.filter((host) =>
    HOST_MARKERS[host].some((marker) => existsSync(join(home, marker))),
  );
}

export type InstallFile =
  | {
      readonly kind: "json-key" | "jsonc-key";
      readonly path: string;
      readonly key: readonly string[];
    }
  | { readonly kind: "claude-hooks"; readonly path: string }
  /** A Cursor or Codex `hooks.json`: only Prism's entries are removed. */
  | { readonly kind: "hooks-json"; readonly path: string }
  | {
      readonly kind: "block";
      readonly path: string;
      readonly marker: "md" | "toml" | "yaml";
    }
  | { readonly kind: "file"; readonly path: string };

export type InstallTarget = {
  readonly host: InstallHost;
  readonly scope: InstallScope;
  /** User home (the `HOME` the agents read). */
  readonly home: string;
  /** Repository root for `--project`, and for project-only files. */
  readonly root: string;
  readonly node: string;
  /** Absolute path of the `prism-mcp` entry (`dist/bin.js`). */
  readonly bin: string;
  /** Built plugin pack (hooks + skills). */
  readonly pack: string;
};

export type HostResult = {
  readonly files: InstallFile[];
  readonly notes: string[];
};

/** The rule line every host without Claude Code's stop hook relies on (§5.10). */
export const RULE_TEXT = [
  "Before editing, call `prepare_change` with the task.",
  "Before you say a coding task is done, call the Prism `receipt` tool and report its verdict in one line.",
].join("\n");

const MD_BEGIN =
  "<!-- prism:begin (managed by `prism install`; edit outside this block) -->";
const MD_END = "<!-- prism:end -->";
const TOML_BEGIN = "# prism:begin (managed by `prism install`)";
const TOML_END = "# prism:end";

/** Writes only when the content differs, so a second install touches nothing. */
export function atomicWrite(path: string, text: string): void {
  if (existsSync(path) && readFileSync(path, "utf8") === text) return;
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.prism-${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

function readJsonObject(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  const text = readFileSync(path, "utf8");
  if (text.trim() === "") return {};
  const raw = JSON.parse(text) as unknown;
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error(`${path} is not a JSON object`);
  return raw as Record<string, unknown>;
}

export function setJsonKey(
  path: string,
  key: readonly string[],
  value: unknown,
): void {
  const root = readJsonObject(path);
  let cursor: Record<string, unknown> = root;
  for (const part of key.slice(0, -1)) {
    const next = cursor[part];
    if (!next || typeof next !== "object" || Array.isArray(next))
      cursor[part] = {};
    cursor = cursor[part] as Record<string, unknown>;
  }
  const last = key[key.length - 1] as string;
  // Same value already there: leave the user's file (and its formatting) alone.
  if (JSON.stringify(cursor[last]) === JSON.stringify(value)) return;
  cursor[last] = value;
  atomicWrite(path, `${JSON.stringify(root, null, 2)}\n`);
}

/** Writes the object back; deletes the file when nothing is left in it. */
function writeOrDropJson(path: string, root: Record<string, unknown>): void {
  if (Object.keys(root).length === 0) rmSync(path, { force: true });
  else atomicWrite(path, `${JSON.stringify(root, null, 2)}\n`);
}

export function deleteJsonKey(path: string, key: readonly string[]): boolean {
  if (!existsSync(path)) return false;
  const root = readJsonObject(path);
  const chain: Record<string, unknown>[] = [root];
  for (const part of key.slice(0, -1)) {
    const next: unknown = chain[chain.length - 1]?.[part];
    if (!next || typeof next !== "object") return false;
    chain.push(next as Record<string, unknown>);
  }
  const last = key[key.length - 1] as string;
  const parent = chain[chain.length - 1]!;
  if (!(last in parent)) return false;
  delete parent[last];
  // Drop the parents the key left empty (`mcpServers: {}`), deepest first.
  for (let i = chain.length - 1; i > 0; i -= 1) {
    if (Object.keys(chain[i]!).length > 0) break;
    delete chain[i - 1]![key[i - 1] as string];
  }
  writeOrDropJson(path, root);
  return true;
}

function markers(kind: "md" | "toml"): [string, string] {
  return kind === "md" ? [MD_BEGIN, MD_END] : [TOML_BEGIN, TOML_END];
}

export function blockHash(body: string): string {
  return createHash("sha256").update(body.trim()).digest("hex").slice(0, 12);
}

/** Text between the markers, or undefined when the block is absent. */
export function readBlock(
  path: string,
  kind: "md" | "toml",
): string | undefined {
  if (!existsSync(path)) return undefined;
  const [begin, end] = markers(kind);
  const text = readFileSync(path, "utf8");
  const start = text.indexOf(begin);
  const stop = text.indexOf(end);
  if (start < 0 || stop < start) return undefined;
  return text.slice(start + begin.length, stop).trim();
}

export function writeBlock(
  path: string,
  kind: "md" | "toml",
  body: string,
): void {
  const [begin, end] = markers(kind);
  const block = `${begin}\n${body.trim()}\n${end}`;
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  const start = text.indexOf(begin);
  const stop = text.indexOf(end);
  const next =
    start >= 0 && stop > start
      ? `${text.slice(0, start)}${block}${text.slice(stop + end.length)}`
      : `${text}${text === "" || text.endsWith("\n\n") ? "" : text.endsWith("\n") ? "\n" : "\n\n"}${block}\n`;
  atomicWrite(path, next);
}

/** Removes the block; deletes the file when nothing else is left. */
export function removeBlock(path: string, kind: "md" | "toml"): boolean {
  if (!existsSync(path)) return false;
  const [begin, end] = markers(kind);
  const text = readFileSync(path, "utf8");
  const start = text.indexOf(begin);
  const stop = text.indexOf(end);
  if (start < 0 || stop < start) return false;
  const rest = `${text.slice(0, start).replace(/\n+$/, "\n")}${text.slice(stop + end.length).replace(/^\n+/, "")}`;
  if (rest.trim() === "") rmSync(path, { force: true });
  else atomicWrite(path, rest);
  return true;
}

const PRISM_HOOK = PRISM_HOOK_FILE;

export function removeClaudeHooks(path: string): boolean {
  if (!existsSync(path)) return false;
  const settings = readJsonObject(path);
  if (!settings.hooks) return false;
  const hooks = stripPrismHooks(settings.hooks);
  if (Object.keys(hooks).length > 0) settings.hooks = hooks;
  else delete settings.hooks;
  writeOrDropJson(path, settings);
  return true;
}

function quote(path: string): string {
  return `"${path.replace(/"/g, '\\"')}"`;
}

/** `promptHook`: the host's prompt hook shows the Prism line and lens (Claude). */
function mcpEntry(target: InstallTarget, promptHook = false) {
  return {
    command: target.node,
    args: [target.bin],
    env: {
      NODE_USE_SYSTEM_CA: "1",
      PRISM_MCP_BIN: target.bin,
      ...(promptHook ? { PRISM_PROMPT_HOOK: "1" } : {}),
    },
  };
}

/** Skills earlier packs installed, merged into the one `prism` skill. */
const RETIRED_SKILLS = [
  "prism-review-pr",
  "prism-safe-change",
  "prism-onboard",
  "prism-lens",
  "prism-habits",
];

/** True when both folders hold the same files with the same bytes. */
function sameTree(a: string, b: string): boolean {
  if (!existsSync(b)) return false;
  const list = (dir: string) =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(dir.length))
      .sort();
  const files = list(a);
  const other = list(b);
  return (
    files.length === other.length &&
    files.every(
      (file, i) =>
        file === other[i] &&
        readFileSync(join(a, file)).equals(readFileSync(join(b, file))),
    )
  );
}

function copySkills(target: InstallTarget, dest: string): InstallFile[] {
  const source = join(target.pack, "skills");
  if (!existsSync(source)) return [];
  for (const name of RETIRED_SKILLS) {
    rmSync(join(dest, name), { recursive: true, force: true });
  }
  const files: InstallFile[] = [];
  for (const name of readdirSync(source)) {
    const to = join(dest, name);
    files.push({ kind: "file", path: to });
    if (sameTree(join(source, name), to)) continue;
    rmSync(to, { recursive: true, force: true });
    mkdirSync(dirname(to), { recursive: true });
    cpSync(join(source, name), to, { recursive: true });
  }
  return files;
}

/**
 * Commands earlier packs installed and this one does not ship. Each host's
 * commands folder loses them on the next install, like RETIRED_SKILLS.
 */
const RETIRED_COMMANDS: readonly string[] = [];

/**
 * Copy the pack's slash commands (`commands/<id>.md`) into a host's commands
 * folder. Cursor reads plain markdown, so it gets the body without the
 * Claude frontmatter (`$ARGUMENTS` is the text after the command in both).
 */
function copyCommands(
  target: InstallTarget,
  dest: string,
  stripFrontmatter: boolean,
): InstallFile[] {
  const source = join(target.pack, "commands");
  if (!existsSync(source)) return [];
  for (const name of RETIRED_COMMANDS)
    rmSync(join(dest, `${name}.md`), { force: true });
  return readdirSync(source)
    .filter((name) => name.endsWith(".md"))
    .map((name) => {
      const text = readFileSync(join(source, name), "utf8");
      const to = join(dest, name);
      atomicWrite(
        to,
        stripFrontmatter ? text.replace(/^---\n[\s\S]*?\n---\n+/, "") : text,
      );
      return { kind: "file", path: to } as const;
    });
}

function claude(target: InstallTarget): HostResult {
  const base =
    target.scope === "user"
      ? join(target.home, ".claude")
      : join(target.root, ".claude");
  const mcpPath =
    target.scope === "user"
      ? join(target.home, ".claude.json")
      : join(target.root, ".mcp.json");
  setJsonKey(mcpPath, ["mcpServers", "prism"], mcpEntry(target, true));
  const hook = join(target.pack, "hooks", PRISM_HOOK);
  const settingsPath = join(base, "settings.json");
  const settings = readJsonObject(settingsPath);
  // The user's hooks stay; Prism's entries come from the one plan in
  // shared/hook-config, which the session hook also upgrades old installs to.
  const hooks = mergeClaudeHooks(
    settings.hooks,
    `${quote(target.node)} ${quote(hook)}`,
  );
  settings.hooks = hooks;
  atomicWrite(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
  return {
    files: [
      { kind: "json-key", path: mcpPath, key: ["mcpServers", "prism"] },
      { kind: "claude-hooks", path: settingsPath },
      ...copySkills(target, join(base, "skills")),
      ...copyCommands(target, join(base, "commands"), false),
    ],
    notes: [],
  };
}

/** `<home or root>/<rel>`, by scope. */
function scoped(target: InstallTarget, user: string, project: string): string {
  return target.scope === "user"
    ? join(target.home, user)
    : join(target.root, project);
}

const PRISM_HOOK_PATH = (target: Pick<InstallTarget, "pack">) =>
  join(target.pack, "hooks", PRISM_HOOK);

/** A hook entry, flat (Cursor) or grouped (Codex), that runs Prism's hook. */
function isPrismEntry(entry: unknown): boolean {
  const command = (entry as { command?: unknown } | null)?.command;
  return typeof command === "string" && command.includes(PRISM_HOOK);
}

/** The `hooks` object of a hooks.json with every Prism entry taken out. */
function withoutPrismEntries(hooks: unknown): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  if (!hooks || typeof hooks !== "object") return out;
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue;
    const kept = entries.flatMap((entry: unknown) => {
      const inner = (entry as { hooks?: unknown } | null)?.hooks;
      if (!Array.isArray(inner)) return isPrismEntry(entry) ? [] : [entry];
      const rest = inner.filter((hook) => !isPrismEntry(hook));
      return rest.length > 0 ? [{ ...(entry as object), hooks: rest }] : [];
    });
    if (kept.length > 0) out[event] = kept;
  }
  return out;
}

/** Writes `hooks` (Prism's entries after the user's) into a hooks.json. */
function writeHooksJson(
  path: string,
  ours: Record<string, unknown[]>,
  extra: Record<string, unknown> = {},
): InstallFile {
  const config = { ...extra, ...readJsonObject(path) };
  const hooks = withoutPrismEntries(config.hooks);
  for (const [event, entries] of Object.entries(ours))
    hooks[event] = [...(hooks[event] ?? []), ...entries];
  config.hooks = hooks;
  atomicWrite(path, `${JSON.stringify(config, null, 2)}\n`);
  return { kind: "hooks-json", path };
}

/** Takes Prism's entries out of a hooks.json; deletes a file left empty. */
export function removeHooksJson(path: string): boolean {
  if (!existsSync(path)) return false;
  const config = readJsonObject(path);
  const hooks = withoutPrismEntries(config.hooks);
  if (JSON.stringify(hooks) === JSON.stringify(config.hooks ?? {}))
    return false;
  if (Object.keys(hooks).length > 0) config.hooks = hooks;
  else delete config.hooks;
  if (Object.keys(config).every((key) => key === "version"))
    rmSync(path, { force: true });
  else atomicWrite(path, `${JSON.stringify(config, null, 2)}\n`);
  return true;
}

/**
 * Cursor: MCP (`mcp.json`), skills (`.agents/skills`), a `sessionStart` hook
 * (`hooks.json`, docs.grok.com/build/agents-window/hooks, which cursor.com/docs
 * redirects to) and, per repo, the always-on rule. User rules live only in
 * Cursor's settings UI, so the rule stays per repo.
 */
function cursor(target: InstallTarget): HostResult {
  const mcpPath = scoped(
    target,
    join(".cursor", "mcp.json"),
    join(".cursor", "mcp.json"),
  );
  setJsonKey(mcpPath, ["mcpServers", "prism"], mcpEntry(target));
  const files: InstallFile[] = [
    { kind: "json-key", path: mcpPath, key: ["mcpServers", "prism"] },
    writeHooksJson(
      scoped(
        target,
        join(".cursor", "hooks.json"),
        join(".cursor", "hooks.json"),
      ),
      {
        sessionStart: [
          {
            command: `${quote(target.node)} ${quote(PRISM_HOOK_PATH(target))} session cursor`,
            timeout: 5,
          },
        ],
      },
      { version: 1 },
    ),
    ...copySkills(
      target,
      scoped(target, join(".agents", "skills"), join(".agents", "skills")),
    ),
    ...copyCommands(
      target,
      scoped(target, join(".cursor", "commands"), join(".cursor", "commands")),
      true,
    ),
  ];
  const notes: string[] = [];
  if (target.scope === "project") {
    const rule = join(target.root, ".cursor", "rules", "prism.mdc");
    atomicWrite(rule, cursorRule());
    files.push({ kind: "file", path: rule });
  } else {
    notes.push(
      "Cursor: the Prism MCP server, session hook and skill are on for every repo. The prepare/receipt rule is per repo: run `prism install cursor --project` in each repo that should have it.",
    );
  }
  return { files, notes };
}

export function cursorRule(): string {
  return `---\ndescription: Prism prepare and receipt\nalwaysApply: true\n---\n${MD_BEGIN}\n${RULE_TEXT}\n${MD_END}\n`;
}

/** Codex runs Claude-shaped hooks, but has no background (asyncRewake) step. */
function codexHookEntries(target: InstallTarget) {
  const plan = CLAUDE_HOOK_PLAN.map((group) => ({
    ...group,
    steps: group.steps.filter((step) => !step.asyncRewake),
  }));
  return claudeHookEntries(
    `${quote(target.node)} ${quote(PRISM_HOOK_PATH(target))}`,
    plan,
  );
}

/**
 * Codex (learn.chatgpt.com/docs/extend/mcp, /docs/hooks, /docs/build-skills):
 * `[mcp_servers.prism]` in `config.toml`, Claude-shaped `hooks.json`, skills in
 * `.agents/skills`, rules in AGENTS.md. Project `.codex/` loads only in
 * trusted projects, and hooks run once trusted in `/hooks`.
 */
function codex(target: InstallTarget): HostResult {
  const config = scoped(
    target,
    join(".codex", "config.toml"),
    join(".codex", "config.toml"),
  );
  const toml = [
    "[mcp_servers.prism]",
    `command = ${JSON.stringify(target.node)}`,
    `args = [${JSON.stringify(target.bin)}]`,
    "",
    "[mcp_servers.prism.env]",
    'NODE_USE_SYSTEM_CA = "1"',
    `PRISM_MCP_BIN = ${JSON.stringify(target.bin)}`,
  ].join("\n");
  writeBlock(config, "toml", toml);
  const agents = scoped(target, join(".codex", "AGENTS.md"), "AGENTS.md");
  writeBlock(agents, "md", RULE_TEXT);
  return {
    files: [
      { kind: "block", path: config, marker: "toml" },
      { kind: "block", path: agents, marker: "md" },
      writeHooksJson(
        scoped(
          target,
          join(".codex", "hooks.json"),
          join(".codex", "hooks.json"),
        ),
        codexHookEntries(target),
      ),
      ...copySkills(
        target,
        scoped(target, join(".agents", "skills"), join(".agents", "skills")),
      ),
    ],
    notes: [
      `Codex: open \`/hooks\` once and trust Prism's hooks${target.scope === "project" ? "; project .codex/ loads only in a trusted project" : ""}.`,
    ],
  };
}

/** opencode loads local plugins from its plugins folder (opencode.ai/docs/plugins). */
export function opencodeShim(
  target: Pick<InstallTarget, "node" | "pack">,
): string {
  const hook = join(target.pack, "hooks", PRISM_HOOK);
  return `// Managed by \`prism install opencode\`. Runs the Prism hook for opencode events.
import { spawnSync } from "node:child_process";

const NODE = ${JSON.stringify(target.node)};
const HOOK = ${JSON.stringify(hook)};
const EDIT_TOOLS = new Set(["edit", "write", "patch", "multiedit"]);

function run(event, payload) {
  const result = spawnSync(NODE, [HOOK, event], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: 8000,
  });
  if (result.status !== 0 || !result.stdout.trim()) return {};
  try {
    return JSON.parse(result.stdout);
  } catch {
    return { text: result.stdout.trim() };
  }
}

export const Prism = async ({ directory, client }) => {
  const base = (sessionID) => ({ session_id: sessionID ?? "opencode", cwd: directory });
  return {
    "tool.execute.before": async (input, output) => {
      if (!EDIT_TOOLS.has(input.tool)) return;
      const file = output.args?.filePath ?? output.args?.file_path;
      if (typeof file !== "string") return;
      const out = run("before-edit", { ...base(input.sessionID), hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: file } });
      const decision = out.hookSpecificOutput;
      if (decision?.permissionDecision === "deny") throw new Error(decision.permissionDecisionReason ?? "Prism: edit blocked");
    },
    "tool.execute.after": async (input, output) => {
      if (!EDIT_TOOLS.has(input.tool)) return;
      const file = output?.metadata?.filepath ?? output?.args?.filePath;
      if (typeof file !== "string") return;
      run("after-edit", { ...base(input.sessionID), hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: file } });
    },
    event: async ({ event }) => {
      const sessionID = event.properties?.sessionID ?? event.properties?.info?.id;
      if (event.type === "session.created") run("session", { ...base(sessionID), hook_event_name: "SessionStart", host: "opencode" });
      if (event.type === "session.idle") {
        const out = run("stop", { ...base(sessionID), hook_event_name: "Stop" });
        const text = out.systemMessage ?? out.reason ?? out.text;
        if (text) await client.app.log({ body: { service: "prism", level: "info", message: String(text) } });
      }
    },
  };
};
`;
}

function opencode(target: InstallTarget): HostResult {
  const configDir = join(target.home, ".config", "opencode");
  const configPath =
    target.scope === "user"
      ? join(configDir, "opencode.json")
      : join(target.root, "opencode.json");
  setJsonKey(configPath, ["mcp", "prism"], {
    type: "local",
    command: [target.node, target.bin],
    enabled: true,
    environment: { NODE_USE_SYSTEM_CA: "1", PRISM_MCP_BIN: target.bin },
  });
  const pluginPath =
    target.scope === "user"
      ? join(configDir, "plugins", "prism.js")
      : join(target.root, ".opencode", "plugins", "prism.js");
  atomicWrite(pluginPath, opencodeShim(target));
  const agents =
    target.scope === "user"
      ? join(configDir, "AGENTS.md")
      : join(target.root, "AGENTS.md");
  writeBlock(agents, "md", RULE_TEXT);
  return {
    files: [
      { kind: "json-key", path: configPath, key: ["mcp", "prism"] },
      { kind: "file", path: pluginPath },
      { kind: "block", path: agents, marker: "md" },
    ],
    notes: [],
  };
}

/** Sets an MCP entry in a JSON (or JSONC) file and records it. */
function mcpKey(
  path: string,
  key: readonly string[],
  value: unknown,
  jsonc = false,
): InstallFile {
  if (jsonc) setJsoncKey(path, key, value, atomicWrite);
  else setJsonKey(path, key, value);
  return { kind: jsonc ? "jsonc-key" : "json-key", path, key: [...key] };
}

/** The rule text as a managed block in a shared markdown file. */
function ruleBlock(path: string): InstallFile {
  writeBlock(path, "md", RULE_TEXT);
  return { kind: "block", path, marker: "md" };
}

/** The rule text as a whole file Prism owns, with the host's frontmatter. */
function ruleFile(path: string, frontmatter = ""): InstallFile {
  const head = frontmatter ? `---\n${frontmatter}\n---\n` : "";
  atomicWrite(path, `${head}${MD_BEGIN}\n${RULE_TEXT}\n${MD_END}\n`);
  return { kind: "file", path };
}

/** `%APPDATA%\<windows>` on Windows, else `~/.config/<unix>`. */
function appConfigDir(target: InstallTarget, unix: string, windows: string) {
  return process.platform === "win32"
    ? join(
        process.env.APPDATA ?? join(target.home, "AppData", "Roaming"),
        windows,
      )
    : join(target.home, ".config", unix);
}

/** The usual stdio entry plus a host's extra fields (`type`, `tools`). */
function stdio(target: InstallTarget, extra: Record<string, unknown> = {}) {
  return { ...extra, ...mcpEntry(target) };
}

const inRoot = (target: InstallTarget, ...parts: string[]) =>
  join(target.root, ...parts);
const inHome = (target: InstallTarget, ...parts: string[]) =>
  join(target.home, ...parts);
const isUser = (target: InstallTarget) => target.scope === "user";

/** Gemini CLI (geminicli.com/docs/tools/mcp-server, /docs/cli/gemini-md). */
function gemini(target: InstallTarget): HostResult {
  return {
    files: [
      mcpKey(
        isUser(target)
          ? inHome(target, ".gemini", "settings.json")
          : inRoot(target, ".gemini", "settings.json"),
        ["mcpServers", "prism"],
        stdio(target),
      ),
      ruleBlock(
        isUser(target)
          ? inHome(target, ".gemini", "GEMINI.md")
          : inRoot(target, "GEMINI.md"),
      ),
    ],
    notes: [],
  };
}

/** Qwen Code (qwenlm.github.io/qwen-code-docs: features/mcp, configuration/settings). */
function qwen(target: InstallTarget): HostResult {
  return {
    files: [
      mcpKey(
        isUser(target)
          ? inHome(target, ".qwen", "settings.json")
          : inRoot(target, ".qwen", "settings.json"),
        ["mcpServers", "prism"],
        stdio(target),
      ),
      ruleBlock(
        isUser(target)
          ? inHome(target, ".qwen", "QWEN.md")
          : inRoot(target, "QWEN.md"),
      ),
    ],
    notes: [],
  };
}

/**
 * Windsurf, now Devin Desktop (docs.windsurf.com redirects to
 * docs.devin.ai/desktop/cascade/mcp and /memories; file format from
 * docs.devin.ai/cli/extensibility/mcp/configuration).
 */
function windsurf(target: InstallTarget): HostResult {
  return {
    files: [
      mcpKey(
        isUser(target)
          ? join(appConfigDir(target, "devin", "devin"), "mcp_config.json")
          : inRoot(target, ".devin", "mcp_config.json"),
        ["mcpServers", "prism"],
        stdio(target),
      ),
      isUser(target)
        ? ruleBlock(inHome(target, ".devin", "global_rules.md"))
        : ruleFile(
            inRoot(target, ".devin", "rules", "prism.md"),
            "trigger: always_on",
          ),
    ],
    notes: [],
  };
}

/** Kiro (kiro.dev/docs/mcp/configuration, kiro.dev/docs/steering). */
function kiro(target: InstallTarget): HostResult {
  const base = isUser(target)
    ? inHome(target, ".kiro")
    : inRoot(target, ".kiro");
  return {
    files: [
      mcpKey(
        join(base, "settings", "mcp.json"),
        ["mcpServers", "prism"],
        stdio(target),
      ),
      ruleFile(join(base, "steering", "prism.md"), "inclusion: always"),
    ],
    notes: [],
  };
}

/**
 * GitHub Copilot CLI (docs.github.com/en/copilot/how-tos/copilot-cli/
 * customize-copilot/add-mcp-servers and /add-custom-instructions). The
 * project file is `.github/mcp.json`: `.mcp.json` is Claude Code's.
 */
function copilot(target: InstallTarget): HostResult {
  return {
    files: [
      mcpKey(
        isUser(target)
          ? inHome(target, ".copilot", "mcp-config.json")
          : inRoot(target, ".github", "mcp.json"),
        ["mcpServers", "prism"],
        stdio(target, { type: "local", tools: ["*"] }),
      ),
      ruleBlock(
        isUser(target)
          ? inHome(target, ".copilot", "copilot-instructions.md")
          : inRoot(target, ".github", "copilot-instructions.md"),
      ),
    ],
    notes: [],
  };
}

/**
 * Copilot in VS Code (code.visualstudio.com/docs/agents/reference/mcp-configuration):
 * `.vscode/mcp.json` takes `servers`. The user profile's mcp.json has no
 * documented path, so only the project install writes.
 */
function vscode(target: InstallTarget): HostResult {
  if (isUser(target))
    return {
      files: [],
      notes: [
        "VS Code: Copilot reads MCP servers per workspace. Run `prism install vscode --project` in each repo.",
      ],
    };
  return {
    files: [
      mcpKey(
        inRoot(target, ".vscode", "mcp.json"),
        ["servers", "prism"],
        stdio(target, { type: "stdio" }),
      ),
      ruleBlock(inRoot(target, ".github", "copilot-instructions.md")),
    ],
    notes: [],
  };
}

/**
 * Cline (docs.cline.bot/mcp/configuring-mcp-servers, /customization/cline-rules).
 * Only the CLI's MCP file has a documented path; Cline has no project MCP file.
 */
function cline(target: InstallTarget): HostResult {
  if (!isUser(target))
    return {
      files: [ruleFile(inRoot(target, ".cline", "rules", "prism.md"))],
      notes: [
        "Cline has no per-project MCP file: run `prism install cline` once for the MCP server.",
      ],
    };
  return {
    files: [
      mcpKey(
        inHome(target, ".cline", "data", "settings", "cline_mcp_settings.json"),
        ["mcpServers", "prism"],
        stdio(target),
      ),
      ruleFile(inHome(target, ".cline", "rules", "prism.md")),
    ],
    notes: [
      "Cline in VS Code: add the same server in the Cline panel (MCP Servers, Configure); this install wrote the Cline CLI's file.",
    ],
  };
}

/** Amp (ampcode.com/docs/customize/mcp, /docs/customize/agents-md). */
function amp(target: InstallTarget): HostResult {
  return {
    files: [
      mcpKey(
        isUser(target)
          ? inHome(target, ".config", "amp", "settings.json")
          : inRoot(target, ".amp", "settings.json"),
        ["amp.mcpServers", "prism"],
        stdio(target),
      ),
      ruleBlock(
        isUser(target)
          ? inHome(target, ".config", "amp", "AGENTS.md")
          : inRoot(target, "AGENTS.md"),
      ),
    ],
    notes: isUser(target)
      ? []
      : [
          "Amp: approve the workspace server once with `amp mcp approve prism`.",
        ],
  };
}

/** Factory Droid (docs.factory.com/cli/configuration/mcp, /agents-md). */
function droid(target: InstallTarget): HostResult {
  return {
    files: [
      mcpKey(
        isUser(target)
          ? inHome(target, ".factory", "mcp.json")
          : inRoot(target, ".factory", "mcp.json"),
        ["mcpServers", "prism"],
        stdio(target, { type: "stdio" }),
      ),
      ruleBlock(
        isUser(target)
          ? inHome(target, ".factory", "AGENTS.md")
          : inRoot(target, "AGENTS.md"),
      ),
    ],
    notes: [],
  };
}

/** Zed (zed.dev/docs/ai/mcp `context_servers`, zed.dev/docs/ai/instructions). Settings are JSONC. */
function zed(target: InstallTarget): HostResult {
  const user = appConfigDir(target, "zed", "Zed");
  return {
    files: [
      mcpKey(
        isUser(target)
          ? join(user, "settings.json")
          : inRoot(target, ".zed", "settings.json"),
        ["context_servers", "prism"],
        stdio(target),
        true,
      ),
      ruleBlock(
        isUser(target) ? join(user, "AGENTS.md") : inRoot(target, "AGENTS.md"),
      ),
    ],
    notes: [],
  };
}

/** The first of `names` in `dir` that exists, else the first. */
function existing(dir: string, names: readonly string[]): string {
  return join(
    dir,
    names.find((name) => existsSync(join(dir, name))) ?? names[0]!,
  );
}

/**
 * Kilo (kilo.ai/docs/automate/mcp/using-in-kilo-code, /docs/customize/agents-md):
 * the opencode-style `mcp` entry in kilo.jsonc. Kilo documents no global
 * AGENTS.md, so the rule goes in the repo's.
 */
function kilo(target: InstallTarget): HostResult {
  const names = ["kilo.jsonc", "kilo.json"];
  const config = isUser(target)
    ? existing(inHome(target, ".config", "kilo"), names)
    : existing(target.root, names);
  return {
    files: [
      mcpKey(
        config,
        ["mcp", "prism"],
        {
          type: "local",
          command: [target.node, target.bin],
          enabled: true,
          environment: { NODE_USE_SYSTEM_CA: "1", PRISM_MCP_BIN: target.bin },
        },
        true,
      ),
      ...(isUser(target) ? [] : [ruleBlock(inRoot(target, "AGENTS.md"))]),
    ],
    notes: isUser(target)
      ? [
          "Kilo: the prepare/receipt rule is per repo: run `prism install kilo --project` in each repo that should have it.",
        ]
      : [],
  };
}

/**
 * Goose (goose-docs.ai/docs/guides/config-files, /context-engineering/using-goosehints):
 * a stdio extension in config.yaml, written as a marked block so the user's
 * YAML and comments stay as they are. Goose has no project config file.
 */
function goose(target: InstallTarget): HostResult {
  const config =
    process.platform === "win32"
      ? join(
          appConfigDir(target, "goose", join("Block", "goose", "config")),
          "config.yaml",
        )
      : inHome(target, ".config", "goose", "config.yaml");
  const files: InstallFile[] = [];
  if (isUser(target)) {
    writeYamlExtension(config, gooseExtension(target));
    files.push({ kind: "block", path: config, marker: "yaml" });
  }
  files.push(
    ruleBlock(
      isUser(target)
        ? inHome(target, ".config", "goose", ".goosehints")
        : inRoot(target, "AGENTS.md"),
    ),
  );
  return {
    files,
    notes: isUser(target)
      ? []
      : [
          "Goose has no per-project MCP file: run `prism install goose` once for the extension.",
        ],
  };
}

/** The `prism:` extension, indented by `pad`. Strings as JSON, which YAML reads. */
export function gooseExtension(
  target: Pick<InstallTarget, "node" | "bin">,
  pad = "  ",
): string {
  return [
    "prism:",
    "  name: prism",
    "  type: stdio",
    `  cmd: ${JSON.stringify(target.node)}`,
    `  args: [${JSON.stringify(target.bin)}]`,
    "  envs:",
    '    NODE_USE_SYSTEM_CA: "1"',
    `    PRISM_MCP_BIN: ${JSON.stringify(target.bin)}`,
    "  enabled: true",
    "  timeout: 300",
  ]
    .map((line) => `${pad}${line}`)
    .join("\n");
}

/**
 * Puts the extension under `extensions:` between `# prism:` marker comments.
 * Refuses, with the snippet to paste, a layout it cannot edit line by line
 * (flow style, or a `prism` extension the user wrote).
 */
export function writeYamlExtension(path: string, body: string): void {
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  const lines = text.split("\n");
  const begin = lines.findIndex((line) => line.trim() === TOML_BEGIN);
  const end = lines.findIndex((line) => line.trim() === TOML_END);
  const refuse = (why: string): never => {
    throw new Error(
      `${path}: ${why}. Add this under \`extensions:\` yourself:\n${body.replace(/^ {2}/gm, "")}`,
    );
  };
  const block = (pad: string) => [
    `${pad}${TOML_BEGIN}`,
    ...body.split("\n").map((line) => line.replace(/^ {2}/, pad)),
    `${pad}${TOML_END}`,
  ];
  if (begin >= 0 && end > begin) {
    const pad = /^\s*/.exec(lines[begin]!)![0];
    lines.splice(begin, end - begin + 1, ...block(pad));
  } else {
    const at = lines.findIndex((line) => /^extensions\s*:/.test(line));
    if (at < 0) {
      while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
      lines.push("extensions:", ...block("  "), "");
    } else {
      if (!/^extensions\s*:\s*(#.*)?$/.test(lines[at]!))
        refuse("`extensions` is not a block mapping");
      let pad = "";
      for (const line of lines.slice(at + 1)) {
        if (line.trim() === "" || line.trim().startsWith("#")) continue;
        if (!/^\s/.test(line)) break;
        const indent = /^\s*/.exec(line)![0];
        pad ||= indent; // the first entry sets the map's indent
        if (indent === pad && /^\s*prism\s*:/.test(line))
          refuse("it already has a `prism` extension Prism did not write");
      }
      pad ||= "  ";
      lines.splice(at + 1, 0, ...block(pad));
    }
  }
  const next = lines.join("\n");
  atomicWrite(path, next.endsWith("\n") ? next : `${next}\n`);
}

/** Removes the marked extension; deletes a file left with nothing else. */
export function removeYamlBlock(path: string): boolean {
  if (!existsSync(path)) return false;
  const lines = readFileSync(path, "utf8").split("\n");
  const begin = lines.findIndex((line) => line.trim() === TOML_BEGIN);
  const end = lines.findIndex((line) => line.trim() === TOML_END);
  if (begin < 0 || end < begin) return false;
  lines.splice(begin, end - begin + 1);
  const next = lines.join("\n");
  if (/^\s*(extensions\s*:\s*)?$/.test(next)) rmSync(path, { force: true });
  else atomicWrite(path, next);
  return true;
}

export function installHost(target: InstallTarget): HostResult {
  switch (target.host) {
    case "claude":
      return claude(target);
    case "cursor":
      return cursor(target);
    case "codex":
      return codex(target);
    case "opencode":
      return opencode(target);
    case "gemini":
      return gemini(target);
    case "qwen":
      return qwen(target);
    case "windsurf":
      return windsurf(target);
    case "kiro":
      return kiro(target);
    case "copilot":
      return copilot(target);
    case "vscode":
      return vscode(target);
    case "cline":
      return cline(target);
    case "amp":
      return amp(target);
    case "droid":
      return droid(target);
    case "zed":
      return zed(target);
    case "kilo":
      return kilo(target);
    case "goose":
      return goose(target);
    case "agents-md":
      return {
        files: [ruleBlock(inRoot(target, "AGENTS.md"))],
        notes: [
          "AGENTS.md: the prepare/receipt rule is in this repo. Add the Prism MCP server to your agent by hand: https://www.prismhq.in/docs/start/install lists the snippet per host.",
        ],
      };
  }
}

/** Removes one recorded install file. Returns true when something changed. */
export function removeInstallFile(file: InstallFile): boolean {
  const changed = removeOne(file);
  if (changed && !existsSync(file.path)) pruneEmptyParents(file.path);
  return changed;
}

function removeOne(file: InstallFile): boolean {
  switch (file.kind) {
    case "json-key":
      return deleteJsonKey(file.path, file.key);
    case "jsonc-key":
      return deleteJsoncKey(file.path, file.key, atomicWrite);
    case "claude-hooks":
      return removeClaudeHooks(file.path);
    case "hooks-json":
      return removeHooksJson(file.path);
    case "block":
      return file.marker === "yaml"
        ? removeYamlBlock(file.path)
        : removeBlock(file.path, file.marker);
    case "file": {
      if (!existsSync(file.path)) return false;
      rmSync(file.path, { recursive: true, force: true });
      return true;
    }
  }
}

/**
 * Removes the folders an install left empty above `path` (`.cursor/rules`),
 * stopping at the first folder with anything in it. The home folder and each
 * host's own folder stay: they were there before Prism.
 */
function pruneEmptyParents(path: string): void {
  const home = homedir();
  const keep = new Set([
    home,
    ...Object.values(HOST_MARKERS).flatMap((paths) =>
      paths.map((marker) => join(home, marker)),
    ),
  ]);
  for (let dir = dirname(path); !keep.has(dir); dir = dirname(dir)) {
    if (dir === dirname(dir) || readdirSync(dir).length > 0) return;
    rmdirSync(dir);
  }
}
