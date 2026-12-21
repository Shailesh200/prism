/**
 * `prism.setup.json` export, plan and apply (M-104, ADR-0070).
 *
 * Export reads what the user customised (lenses, habits, user config, this
 * repository's own MCP servers and hooks) and writes the shared file. Apply
 * renders the file into each agent host's own files with the installer's
 * writers, and merges lenses and habits into `~/.prism` by id (the user's own
 * item wins). Running apply twice changes nothing.
 *
 * Trust: MCP servers and hooks run code. They are written only after the user
 * approved exactly those parts; the approved hash is kept per repository in
 * `~/.prism/workspaces/<key>/setup-trust.json`. Text parts apply without asking.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  PrismErrorCode,
  err,
  ok,
  prismError,
  type PrismError,
  type Result,
} from "@repo-prism/shared";
import {
  habitSkillMarkdown,
  normaliseHabitName,
  readHabits,
  addHabit,
  type Habit,
} from "@repo-prism/shared/habits";
import {
  addClaudeHooks,
  stripPrismHooks,
} from "@repo-prism/shared/hook-config";
import {
  atomicWrite,
  blockText,
  jsonWithKeyText,
  readTextOrNull,
} from "@repo-prism/shared/host-files";
import {
  addLensDefinitions,
  readLensStore,
} from "@repo-prism/shared/lens-store";
import { workspacePrismDir } from "@repo-prism/shared/prism-home";
import {
  canonicalJson,
  detectHosts,
  ENV_PLACEHOLDER,
  executableCommands,
  executableHash,
  parseSetupText,
  SETUP_FILE,
  SETUP_SCHEMA_URL,
  SetupFileSchema,
  setupProblems,
  sha256,
  type SetupAgent,
  type SetupFile,
  type SetupHook,
  type SetupHost,
  type SetupMcpServer,
  type SetupProblem,
} from "@repo-prism/shared/setup";
import {
  loadUserConfigSync,
  resolveStrength,
  setStrength,
  userConfigPath,
} from "@repo-prism/shared/user-config";

export type SetupOptions = {
  readonly env?: NodeJS.ProcessEnv;
  /** The user's home, where host configs are detected. */
  readonly home?: string;
};

export type SetupFileChange = {
  /** Repository-relative path. */
  readonly path: string;
  readonly host: SetupHost;
  readonly action: "create" | "update" | "same";
  /** True for MCP servers and hooks: written only once approved. */
  readonly executable: boolean;
  /** Changed lines, `- old` / `+ new`; empty when the file is unchanged. */
  readonly diff: readonly string[];
};

export type SetupMerge = {
  readonly added: readonly string[];
  /** The user already has an item with this id; theirs stays. */
  readonly conflicts: readonly string[];
};

export type SetupPlan = {
  readonly file: string;
  /** sha256 of the file's bytes; apply records it. */
  readonly fileHash: string;
  readonly hosts: readonly SetupHost[];
  readonly files: readonly SetupFileChange[];
  readonly lenses: SetupMerge;
  readonly habits: SetupMerge;
  readonly settings: readonly string[];
  /** Parts this release keeps in the file but does not render. */
  readonly notApplied: readonly string[];
  readonly trust: {
    /** The file has MCP servers or hooks. */
    readonly needed: boolean;
    /** The user approved exactly these executable parts before. */
    readonly approved: boolean;
    readonly hash: string | null;
    readonly commands: readonly string[];
  };
};

export type SetupApplyResult = SetupPlan & {
  readonly dryRun: boolean;
  readonly written: readonly string[];
  /** Executable files left unwritten because they were not approved. */
  readonly awaitingApproval: readonly string[];
  /** True when every part was applied and the file hash recorded. */
  readonly complete: boolean;
};

export type SetupStatus = {
  readonly present: boolean;
  readonly file: string;
  readonly valid: boolean;
  readonly problems: readonly SetupProblem[];
  /** The file's current bytes were applied in this checkout. */
  readonly applied: boolean;
  readonly appliedAt: string | null;
  /** Repository files that differ from what the file renders. */
  readonly drift: readonly string[];
  readonly trust: SetupPlan["trust"] | null;
};

export type SetupExportResult = {
  readonly path: string;
  readonly setup: SetupFile;
  /** Items left out, by field, and why (a secret or an absolute path). */
  readonly skipped: readonly SetupProblem[];
};

function invalid(message: string): PrismError {
  return prismError(PrismErrorCode.VALIDATION, message);
}

function problemsMessage(problems: readonly SetupProblem[]): string {
  return `${SETUP_FILE} was refused: ${problems
    .map((p) => `${p.field}: ${p.reason}`)
    .join("; ")}`;
}

function trustPath(root: string, env: NodeJS.ProcessEnv): string {
  return join(workspacePrismDir(root, env), "setup-trust.json");
}

/** Per checkout: which file bytes were last applied. Read by the session hook. */
export function setupStatePath(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return join(workspacePrismDir(root, env), "setup-state.json");
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null; // missing or unreadable: nothing approved, nothing applied
  }
}

type Loaded = {
  readonly text: string;
  readonly setup: SetupFile;
};

function loadSetup(root: string): Result<Loaded, PrismError> {
  const path = join(root, SETUP_FILE);
  const text = readTextOrNull(path);
  if (text === null)
    return err(
      prismError(
        PrismErrorCode.NOT_FOUND,
        `No ${SETUP_FILE} in ${root}. Run \`prism setup export\` to write one.`,
      ),
    );
  const parsed = parseSetupText(text);
  if (!parsed.ok) return err(invalid(problemsMessage(parsed.problems)));
  return ok({ text, setup: parsed.setup });
}

// ---------------------------------------------------------------- rendering

const yaml = (value: string) => JSON.stringify(value);

function agentBody(agent: SetupAgent): string {
  const mode = agent.mode
    ? `Work in Prism's ${agent.mode} mode (\`/prism-${agent.mode}\`).\n\n`
    : "";
  return `${mode}${agent.prompt.trim()}\n`;
}

/** A Claude Code subagent file. */
export function claudeAgentMarkdown(agent: SetupAgent): string {
  return [
    "---",
    `name: ${agent.name}`,
    `description: ${yaml(agent.description)}`,
    ...(agent.tools?.length ? [`tools: ${agent.tools.join(", ")}`] : []),
    ...(agent.model ? [`model: ${agent.model}`] : []),
    "---",
    "",
    agentBody(agent),
  ].join("\n");
}

function cursorRule(agent: SetupAgent): string {
  return [
    "---",
    `description: ${yaml(`${agent.name}: ${agent.description}`)}`,
    "alwaysApply: false",
    "---",
    "",
    agentBody(agent),
  ].join("\n");
}

function agentsBlock(agents: readonly SetupAgent[]): string {
  return [
    "## Agents from prism.setup.json",
    ...agents.flatMap((agent) => [
      "",
      `### ${agent.name}`,
      "",
      agent.description,
      "",
      agentBody(agent).trim(),
    ]),
  ].join("\n");
}

function envNames(server: SetupMcpServer): [string, string][] {
  return Object.entries(server.env ?? {}).map(([key, value]) => [
    key,
    ENV_PLACEHOLDER.exec(value)![1]!,
  ]);
}

function claudeServer(server: SetupMcpServer) {
  return {
    command: server.command,
    ...(server.args ? { args: server.args } : {}),
    ...(server.env ? { env: server.env } : {}),
  };
}

function cursorServer(server: SetupMcpServer) {
  const env = envNames(server);
  return {
    command: server.command,
    ...(server.args ? { args: server.args } : {}),
    ...(env.length > 0
      ? {
          env: Object.fromEntries(
            env.map(([key, name]) => [key, `\${env:${name}}`]),
          ),
        }
      : {}),
  };
}

function opencodeServer(server: SetupMcpServer) {
  const env = envNames(server);
  return {
    type: "local",
    command: [server.command, ...(server.args ?? [])],
    enabled: true,
    ...(env.length > 0
      ? {
          environment: Object.fromEntries(
            env.map(([key, name]) => [key, `{env:${name}}`]),
          ),
        }
      : {}),
  };
}

function codexToml(servers: Record<string, SetupMcpServer>): string {
  return Object.entries(servers)
    .map(([name, server]) => {
      const names = envNames(server).map(([, n]) => n);
      return [
        `[mcp_servers.${JSON.stringify(name)}]`,
        `command = ${JSON.stringify(server.command)}`,
        ...(server.args
          ? [`args = [${server.args.map((a) => JSON.stringify(a)).join(", ")}]`]
          : []),
        // Codex passes these through from the user's own environment.
        ...(names.length > 0
          ? [`env_vars = [${names.map((n) => JSON.stringify(n)).join(", ")}]`]
          : []),
      ].join("\n");
    })
    .join("\n\n");
}

type Edit = {
  readonly path: string;
  readonly host: SetupHost;
  readonly executable: boolean;
  readonly next: (before: string | null) => string;
};

function hostEdits(host: SetupHost, setup: SetupFile): Edit[] {
  const agents = setup.agents ?? [];
  const servers = setup.mcpServers ?? {};
  const named = Object.entries(servers);
  const hooks: SetupHook[] = setup.hooks ?? [];
  const edits: Edit[] = [];
  const text = (path: string, body: string): Edit => ({
    path,
    host,
    executable: false,
    next: () => body,
  });
  const json = (
    path: string,
    key: string,
    render: (server: SetupMcpServer) => unknown,
  ): Edit => ({
    path,
    host,
    executable: true,
    next: (before) =>
      named.reduce<string>(
        (current, [name, server], i) =>
          jsonWithKeyText(
            i === 0 ? before : current,
            [key, name],
            render(server),
            path,
          ),
        before ?? "",
      ),
  });
  const agentsMd = (): Edit => ({
    path: "AGENTS.md",
    host,
    executable: false,
    next: (before) => blockText(before, "md", agentsBlock(agents), "setup"),
  });
  switch (host) {
    case "claude":
      for (const agent of agents)
        edits.push(
          text(`.claude/agents/${agent.name}.md`, claudeAgentMarkdown(agent)),
        );
      for (const habit of setup.habits ?? []) {
        const slug = habitSkillMarkdown(habit).split("\n")[1]!.slice(6);
        edits.push(
          text(`.claude/skills/${slug}/SKILL.md`, habitSkillMarkdown(habit)),
        );
      }
      if (named.length > 0)
        edits.push(json(".mcp.json", "mcpServers", claudeServer));
      if (hooks.length > 0)
        edits.push({
          path: ".claude/settings.json",
          host,
          executable: true,
          next: (before) =>
            jsonWithKeyText(
              before,
              ["hooks"],
              addClaudeHooks(
                before?.trim()
                  ? (JSON.parse(before) as { hooks?: unknown }).hooks
                  : undefined,
                hooks,
              ),
              ".claude/settings.json",
            ),
        });
      break;
    case "cursor":
      for (const agent of agents)
        edits.push(
          text(`.cursor/rules/prism-${agent.name}.mdc`, cursorRule(agent)),
        );
      if (named.length > 0)
        edits.push(json(".cursor/mcp.json", "mcpServers", cursorServer));
      break;
    case "codex":
      if (agents.length > 0) edits.push(agentsMd());
      if (named.length > 0)
        edits.push({
          path: ".codex/config.toml",
          host,
          executable: true,
          next: (before) =>
            blockText(before, "toml", codexToml(servers), "setup"),
        });
      break;
    case "opencode":
      if (agents.length > 0) edits.push(agentsMd());
      if (named.length > 0)
        edits.push(json("opencode.json", "mcp", opencodeServer));
      break;
  }
  return edits;
}

/** Changed lines only. shortcut: a set difference, not a unified diff; enough to review a dry run. */
function lineDiff(before: string | null, after: string): string[] {
  const old = (before ?? "").split("\n");
  const next = after.split("\n");
  const oldSet = new Set(old);
  const nextSet = new Set(next);
  return [
    ...old.filter((line) => !nextSet.has(line)).map((line) => `- ${line}`),
    ...next.filter((line) => !oldSet.has(line)).map((line) => `+ ${line}`),
  ];
}

type Rendered = {
  readonly change: SetupFileChange;
  readonly absolute: string;
  readonly after: string;
};

function renderFiles(
  root: string,
  setup: SetupFile,
  hosts: readonly SetupHost[],
): Rendered[] {
  const byPath = new Map<
    string,
    {
      host: SetupHost;
      executable: boolean;
      before: string | null;
      after: string;
    }
  >();
  for (const host of hosts) {
    for (const edit of hostEdits(host, setup)) {
      const seen = byPath.get(edit.path);
      const before = seen ? seen.before : readTextOrNull(join(root, edit.path));
      const after = edit.next(seen ? seen.after : before);
      byPath.set(edit.path, {
        host: seen?.host ?? host,
        executable: (seen?.executable ?? false) || edit.executable,
        before,
        after,
      });
    }
  }
  return [...byPath].map(([path, file]) => ({
    absolute: join(root, path),
    after: file.after,
    change: {
      path,
      host: file.host,
      executable: file.executable,
      action:
        file.before === null
          ? "create"
          : file.before === file.after
            ? "same"
            : "update",
      diff: file.before === file.after ? [] : lineDiff(file.before, file.after),
    },
  }));
}

function resolveHosts(
  setup: SetupFile,
  requested: readonly SetupHost[] | undefined,
  home: string,
): SetupHost[] {
  if (requested && requested.length > 0) return [...requested];
  if (setup.hosts && setup.hosts.length > 0) return [...setup.hosts];
  const found = detectHosts(home);
  return found.length > 0 ? found : ["claude"];
}

async function mergeHabits(
  habits: readonly Habit[],
  env: NodeJS.ProcessEnv,
  dryRun: boolean,
): Promise<Result<SetupMerge, PrismError>> {
  const mine = await readHabits(env);
  if (!mine.ok) return mine;
  const added: string[] = [];
  const conflicts: string[] = [];
  for (const habit of habits) {
    const key = normaliseHabitName(habit.name);
    const own = mine.value.habits.find(
      (h) => normaliseHabitName(h.name) === key,
    );
    if (own) {
      if (canonicalJson(own) !== canonicalJson(habit))
        conflicts.push(habit.name);
      continue;
    }
    if (!dryRun) {
      const saved = await addHabit(habit, env);
      if (!saved.ok) return saved;
    }
    added.push(habit.name);
  }
  return ok({ added, conflicts });
}

function settingsChanges(
  root: string,
  setup: SetupFile,
  env: NodeJS.ProcessEnv,
): { lines: string[]; apply: () => Result<void, PrismError> } {
  const lines: string[] = [];
  const steps: (() => Result<unknown, PrismError>)[] = [];
  const wanted = setup.settings;
  if (wanted?.strength) {
    const current = resolveStrength(root, env);
    if (!current.ok || current.value.strength !== wanted.strength) {
      lines.push(`strength ${wanted.strength} for this repository`);
      steps.push(() =>
        setStrength(wanted.strength!, { scope: "repo", root }, env),
      );
    }
  }
  if (wanted?.extraTools?.length) {
    const user = loadUserConfigSync(env);
    const have = user.ok ? (user.value.extraTools ?? []) : [];
    const missing = wanted.extraTools.filter((t) => !have.includes(t));
    if (missing.length > 0) {
      lines.push(`extraTools += ${missing.join(", ")} in ~/.prism/config.json`);
      steps.push(() => {
        if (!user.ok) return user;
        const path = userConfigPath(env);
        atomicWrite(
          path,
          jsonWithKeyText(
            readTextOrNull(path),
            ["extraTools"],
            [...have, ...missing],
          ),
        );
        return ok(undefined);
      });
    }
  }
  if (wanted?.tips !== undefined) {
    // A personal choice already made wins over the team file.
    const user = loadUserConfigSync(env);
    if (user.ok && user.value.tips === undefined) {
      lines.push(`tips ${wanted.tips ? "on" : "off"} in ~/.prism/config.json`);
      steps.push(() => {
        const path = userConfigPath(env);
        atomicWrite(
          path,
          jsonWithKeyText(readTextOrNull(path), ["tips"], wanted.tips),
        );
        return ok(undefined);
      });
    }
  }
  return {
    lines,
    apply: () => {
      for (const step of steps) {
        const done = step();
        if (!done.ok) return done;
      }
      return ok(undefined);
    },
  };
}

function notApplied(setup: SetupFile): string[] {
  return [...(setup.modes?.default ? ["modes.default"] : [])];
}

async function plan(
  root: string,
  loaded: Loaded,
  options: SetupOptions & { readonly hosts?: readonly SetupHost[] },
  dryRun: boolean,
): Promise<
  Result<
    {
      plan: SetupPlan;
      rendered: Rendered[];
      applySettings: () => Result<void, PrismError>;
    },
    PrismError
  >
> {
  const env = options.env ?? process.env;
  const { setup, text } = loaded;
  const hosts = resolveHosts(setup, options.hosts, options.home ?? homedir());
  const rendered = renderFiles(root, setup, hosts);
  const lenses = await addLensDefinitions(setup.lenses ?? [], env, {
    dryRun,
  });
  const habits = await mergeHabits(setup.habits ?? [], env, dryRun);
  if (!habits.ok) return habits;
  const settings = settingsChanges(root, setup, env);
  const hash = executableHash(setup);
  const approved =
    hash !== null && readJson(trustPath(root, env))?.approved === hash;
  return ok({
    rendered,
    applySettings: settings.apply,
    plan: {
      file: join(root, SETUP_FILE),
      fileHash: sha256(text),
      hosts,
      files: rendered.map((r) => r.change),
      lenses,
      habits: habits.value,
      settings: settings.lines,
      notApplied: notApplied(setup),
      trust: {
        needed: hash !== null,
        approved,
        hash,
        commands: executableCommands(setup),
      },
    },
  });
}

/** What `apply` would change, without writing anything. */
export async function setupPlan(
  root: string,
  options: SetupOptions & { readonly hosts?: readonly SetupHost[] } = {},
): Promise<Result<SetupPlan, PrismError>> {
  const loaded = loadSetup(root);
  if (!loaded.ok) return loaded;
  const planned = await plan(root, loaded.value, options, true);
  return planned.ok ? ok(planned.value.plan) : planned;
}

/**
 * Render the file into each host's files. Executable files (MCP servers,
 * hooks) are written only when `approve` is true or the user approved these
 * exact parts before; text parts are always written.
 */
export async function setupApply(
  root: string,
  options: SetupOptions & {
    readonly hosts?: readonly SetupHost[];
    readonly approve?: boolean;
    readonly dryRun?: boolean;
  } = {},
): Promise<Result<SetupApplyResult, PrismError>> {
  const env = options.env ?? process.env;
  const dryRun = options.dryRun === true;
  const loaded = loadSetup(root);
  if (!loaded.ok) return loaded;
  const planned = await plan(root, loaded.value, options, dryRun);
  if (!planned.ok) return planned;
  const { plan: p, rendered } = planned.value;
  const trusted =
    !p.trust.needed || p.trust.approved || options.approve === true;
  const written: string[] = [];
  const awaiting: string[] = [];
  if (!dryRun) {
    if (p.trust.needed && options.approve === true && !p.trust.approved) {
      atomicWrite(
        trustPath(root, env),
        `${JSON.stringify({ approved: p.trust.hash, at: new Date().toISOString() }, null, 2)}\n`,
      );
    }
    for (const file of rendered) {
      if (file.change.action === "same") continue;
      if (file.change.executable && !trusted) {
        awaiting.push(file.change.path);
        continue;
      }
      atomicWrite(file.absolute, file.after);
      written.push(file.change.path);
    }
    const settings = planned.value.applySettings();
    if (!settings.ok) return settings;
    if (trusted) {
      atomicWrite(
        setupStatePath(root, env),
        `${JSON.stringify({ fileHash: p.fileHash, appliedAt: new Date().toISOString(), hosts: p.hosts }, null, 2)}\n`,
      );
    }
  } else if (!trusted) {
    awaiting.push(
      ...p.files
        .filter((f) => f.executable && f.action !== "same")
        .map((f) => f.path),
    );
  }
  return ok({
    ...p,
    trust: {
      ...p.trust,
      approved: p.trust.approved || (!dryRun && trusted && p.trust.needed),
    },
    dryRun,
    written,
    awaitingApproval: awaiting,
    complete: !dryRun && trusted,
  });
}

/** Is the file applied here, and does anything differ from what it renders? */
export async function setupStatus(
  root: string,
  options: SetupOptions = {},
): Promise<SetupStatus> {
  const env = options.env ?? process.env;
  const file = join(root, SETUP_FILE);
  const text = readTextOrNull(file);
  const state = readJson(setupStatePath(root, env));
  const base = {
    file,
    appliedAt: typeof state?.appliedAt === "string" ? state.appliedAt : null,
  };
  if (text === null)
    return {
      ...base,
      present: false,
      valid: false,
      problems: [],
      applied: false,
      drift: [],
      trust: null,
    };
  const parsed = parseSetupText(text);
  if (!parsed.ok)
    return {
      ...base,
      present: true,
      valid: false,
      problems: parsed.problems,
      applied: false,
      drift: [],
      trust: null,
    };
  const planned = await plan(
    root,
    { text, setup: parsed.setup },
    options,
    true,
  );
  if (!planned.ok)
    return {
      ...base,
      present: true,
      valid: false,
      problems: [{ field: "(root)", reason: planned.error.message }],
      applied: false,
      drift: [],
      trust: null,
    };
  return {
    ...base,
    present: true,
    valid: true,
    problems: [],
    applied: state?.fileHash === sha256(text),
    drift: planned.value.plan.files
      .filter((f) => f.action !== "same")
      .map((f) => f.path),
    trust: planned.value.plan.trust,
  };
}

// ------------------------------------------------------------------ export

function placeholderEnv(env: unknown): Record<string, string> | undefined {
  if (!env || typeof env !== "object") return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env as Record<string, unknown>)) {
    const named =
      typeof value === "string"
        ? (/^\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value) ??
          /^\{env:([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value))
        : null;
    // A literal value never leaves the machine: it becomes `${KEY}`.
    out[key] = `\${${named?.[1] ?? key}}`;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function isPrismServer(name: string, entry: Record<string, unknown>): boolean {
  return (
    name === "prism" ||
    /prism-mcp|@repo-prism|prism-hook/.test(JSON.stringify(entry))
  );
}

/** This repository's own MCP servers, from each host's project file. */
function readProjectServers(root: string): Record<string, SetupMcpServer> {
  const out: Record<string, SetupMcpServer> = {};
  const add = (name: string, server: SetupMcpServer) => {
    if (!(name in out)) out[name] = server;
  };
  const read = (path: string): Record<string, unknown> => {
    const parsed = readJson(join(root, path));
    return parsed ?? {};
  };
  for (const path of [".mcp.json", ".cursor/mcp.json"]) {
    const servers = read(path).mcpServers;
    if (!servers || typeof servers !== "object") continue;
    for (const [name, raw] of Object.entries(servers)) {
      const entry = raw as Record<string, unknown>;
      if (typeof entry?.command !== "string" || isPrismServer(name, entry))
        continue;
      const env = placeholderEnv(entry.env);
      add(name, {
        command: entry.command,
        ...(Array.isArray(entry.args) ? { args: entry.args.map(String) } : {}),
        ...(env ? { env } : {}),
      });
    }
  }
  const opencode = read("opencode.json").mcp;
  if (opencode && typeof opencode === "object") {
    for (const [name, raw] of Object.entries(opencode)) {
      const entry = raw as Record<string, unknown>;
      const command = Array.isArray(entry?.command)
        ? entry.command.map(String)
        : [];
      if (command.length === 0 || isPrismServer(name, entry)) continue;
      const env = placeholderEnv(entry.environment);
      add(name, {
        command: command[0]!,
        ...(command.length > 1 ? { args: command.slice(1) } : {}),
        ...(env ? { env } : {}),
      });
    }
  }
  return out;
}

/** This repository's own Claude Code hooks, Prism's left out. */
function readProjectHooks(root: string): SetupHook[] {
  const settings = readJson(join(root, ".claude", "settings.json"));
  const out: SetupHook[] = [];
  for (const [event, entries] of Object.entries(
    stripPrismHooks(settings?.hooks),
  )) {
    for (const entry of entries) {
      for (const hook of entry.hooks) {
        if (hook.type !== "command" || typeof hook.command !== "string")
          continue;
        out.push({
          event,
          command: hook.command,
          ...(entry.matcher ? { matcher: entry.matcher } : {}),
        });
      }
    }
  }
  return out;
}

/** Keep only items that hold no secret and no absolute path; list the rest. */
function shareable<T>(
  items: readonly T[],
  field: string,
  label: (item: T, i: number) => string,
  skipped: SetupProblem[],
  checked: (item: T) => unknown = (item) => item,
): T[] {
  return items.filter((item, i) => {
    const problems = setupProblems(checked(item), `${field}.${label(item, i)}`);
    skipped.push(...problems);
    return problems.length === 0;
  });
}

/**
 * Write `prism.setup.json` (or `out`) from what the user customised. Parts
 * nothing on this machine produces (agents, guidelines, review, modes, hosts)
 * are kept from the existing file.
 */
export async function setupExport(
  root: string,
  options: SetupOptions & {
    readonly out?: string;
    readonly dryRun?: boolean;
  } = {},
): Promise<Result<SetupExportResult, PrismError>> {
  const env = options.env ?? process.env;
  const skipped: SetupProblem[] = [];
  const existingText = readTextOrNull(join(root, SETUP_FILE));
  let kept: Partial<SetupFile> = {};
  if (existingText !== null) {
    const parsed = parseSetupText(existingText);
    if (!parsed.ok) return err(invalid(problemsMessage(parsed.problems)));
    const { agents, guidelines, review, modes, hosts } = parsed.setup;
    kept = { agents, guidelines, review, modes, hosts };
  }
  const store = await readLensStore(root, env);
  const lenses = shareable(
    store.lenses
      .filter((lens) => !lens.seededDefault)
      .map(
        ({ overrules: _o, updatedAt: _u, seededDefault: _s, ...lens }) => lens,
      ),
    "lenses",
    (lens) => lens.id,
    skipped,
  );
  const habitsRead = await readHabits(env);
  if (!habitsRead.ok) return habitsRead;
  const habits = shareable(
    habitsRead.value.habits,
    "habits",
    (h) => h.name,
    skipped,
  );
  const servers = Object.fromEntries(
    shareable(
      Object.entries(readProjectServers(root)),
      "mcpServers",
      ([name]) => name,
      skipped,
      ([name, server]) => ({ name, ...server }),
    ),
  );
  const hooks = shareable(
    readProjectHooks(root),
    "hooks",
    (_h, i) => String(i),
    skipped,
  );
  const user = loadUserConfigSync(env);
  const strength = resolveStrength(root, env);
  const settings = {
    ...(strength.ok && strength.value.source !== "default"
      ? { strength: strength.value.strength }
      : {}),
    ...(user.ok && user.value.extraTools?.length
      ? { extraTools: user.value.extraTools }
      : {}),
  };
  const candidate = {
    $schema: SETUP_SCHEMA_URL,
    version: 1 as const,
    ...(kept.modes ? { modes: kept.modes } : {}),
    ...(lenses.length > 0 ? { lenses } : {}),
    ...(habits.length > 0 ? { habits } : {}),
    ...(kept.guidelines !== undefined ? { guidelines: kept.guidelines } : {}),
    ...(kept.review !== undefined ? { review: kept.review } : {}),
    ...(kept.agents?.length ? { agents: kept.agents } : {}),
    ...(Object.keys(servers).length > 0 ? { mcpServers: servers } : {}),
    ...(hooks.length > 0 ? { hooks } : {}),
    ...(Object.keys(settings).length > 0 ? { settings } : {}),
    ...(kept.hosts?.length ? { hosts: kept.hosts } : {}),
  };
  // The same checks apply reads with, so an exported file always applies.
  const checked = SetupFileSchema.safeParse(candidate);
  if (!checked.success)
    return err(
      invalid(
        problemsMessage(
          checked.error.issues.map((i) => ({
            field: i.path.join("."),
            reason: i.message,
          })),
        ),
      ),
    );
  const left = setupProblems(checked.data);
  if (left.length > 0) return err(invalid(problemsMessage(left)));
  const path = options.out ?? join(root, SETUP_FILE);
  if (!options.dryRun)
    atomicWrite(path, `${JSON.stringify(candidate, null, 2)}\n`);
  return ok({ path, setup: checked.data, skipped });
}
