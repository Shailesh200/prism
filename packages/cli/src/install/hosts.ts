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
  rmdirSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  mergeClaudeHooks,
  PRISM_HOOK_FILE,
  stripPrismHooks,
} from "@repo-prism/shared/hook-config";
import {
  atomicWrite,
  blockMarkers,
  deleteJsonKey,
  readJsonObject,
  removeBlock,
  setJsonKey,
  writeBlock,
  writeOrDropJson,
} from "@repo-prism/shared/host-files";
import { HOST_MARKERS, SETUP_HOSTS } from "@repo-prism/shared/setup";

export {
  atomicWrite,
  blockHash,
  deleteJsonKey,
  readBlock,
  removeBlock,
  setJsonKey,
  writeBlock,
} from "@repo-prism/shared/host-files";

export const INSTALL_HOSTS = SETUP_HOSTS;
export type InstallHost = (typeof INSTALL_HOSTS)[number];
export type InstallScope = "user" | "project";

export { detectHosts } from "@repo-prism/shared/setup";

export type InstallFile =
  | {
      readonly kind: "json-key";
      readonly path: string;
      readonly key: readonly string[];
    }
  | { readonly kind: "claude-hooks"; readonly path: string }
  | {
      readonly kind: "block";
      readonly path: string;
      readonly marker: "md" | "toml";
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

/** The rule line Cursor and Codex rely on (§5.10). */
export const RULE_TEXT = [
  "Before editing, call `prepare_change` with the task.",
  "Before you say a coding task is done, call the Prism `receipt` tool and report its verdict in one line.",
].join("\n");

const [MD_BEGIN, MD_END] = blockMarkers("md");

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

function cursor(target: InstallTarget): HostResult {
  const mcpPath =
    target.scope === "user"
      ? join(target.home, ".cursor", "mcp.json")
      : join(target.root, ".cursor", "mcp.json");
  setJsonKey(mcpPath, ["mcpServers", "prism"], mcpEntry(target));
  const files: InstallFile[] = [
    { kind: "json-key", path: mcpPath, key: ["mcpServers", "prism"] },
    ...copyCommands(
      target,
      target.scope === "user"
        ? join(target.home, ".cursor", "commands")
        : join(target.root, ".cursor", "commands"),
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
      "Cursor: the Prism MCP server is on for every repo. The prepare/receipt rule is per repo: run `prism install cursor --project` in each repo that should have it.",
    );
  }
  return { files, notes };
}

export function cursorRule(): string {
  return `---\ndescription: Prism prepare and receipt\nalwaysApply: true\n---\n${MD_BEGIN}\n${RULE_TEXT}\n${MD_END}\n`;
}

function codex(target: InstallTarget): HostResult {
  const config = join(target.home, ".codex", "config.toml");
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
  const agents =
    target.scope === "user"
      ? join(target.home, ".codex", "AGENTS.md")
      : join(target.root, "AGENTS.md");
  writeBlock(agents, "md", RULE_TEXT);
  return {
    files: [
      { kind: "block", path: config, marker: "toml" },
      { kind: "block", path: agents, marker: "md" },
    ],
    notes: [],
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
    case "claude-hooks":
      return removeClaudeHooks(file.path);
    case "block":
      return removeBlock(file.path, file.marker);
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
