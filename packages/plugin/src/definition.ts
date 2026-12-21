/**
 * What the Prism plugin pack contains (ADR-0050).
 *
 * One definition, two manifests. Cursor and Claude Code disagree about shape —
 * Cursor takes directory strings, Claude takes arrays of file paths — and a
 * pack maintained as two hand-written JSON files drifts within a release. The
 * drift is silent: the pack still installs, it just quietly lacks whichever
 * file someone forgot to add to the second list.
 */

/**
 * One skill. Every skill's description is listed to the model on every call,
 * so five overlapping skills cost ~1.9k chars of fixed overhead per turn.
 */
export type SkillId = "prism";

export type CommandId =
  | "prism-review"
  | "prism-check"
  | "prism-graph"
  | "prism-dev"
  | "prism-qa"
  | "prism-architect"
  | "prism-mode"
  | "prism-habit"
  | "prism-index"
  | "prism-impact"
  | "prism-delete"
  | "prism-overview"
  | "prism-guideline"
  | "prism-setup"
  | "prism-handoff"
  | "prism-upgrade";

export type PluginDefinition = {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly author: { readonly name: string; readonly url: string };
  readonly homepage: string;
  readonly repository: string;
  readonly license: string;
  readonly keywords: readonly string[];
  readonly skills: readonly SkillId[];
  readonly commands: readonly CommandId[];
};

/**
 * The pack's version tracks `@repo-prism/mcp-server`, not this package.
 *
 * A user installing the pack is installing a way to talk to that server, and
 * two version numbers for one thing is a support question nobody wants to
 * answer. The build reads it rather than this file restating it.
 */
export function pluginDefinition(version: string): PluginDefinition {
  return {
    name: "prism",
    version,
    description:
      "Local software intelligence that catches what your coding agent missed. Composed with the connectors your editor already has.",
    author: { name: "Prism", url: "https://www.prismhq.in" },
    homepage: "https://www.prismhq.in",
    repository: "https://github.com/Shailesh200/prism",
    license: "MIT",
    keywords: [
      "prism",
      "code-intelligence",
      "impact-analysis",
      "blast-radius",
      "dependency-graph",
      "code-review",
      "mcp",
    ],
    skills: ["prism"],
    commands: [
      "prism-review",
      "prism-check",
      "prism-graph",
      "prism-dev",
      "prism-qa",
      "prism-architect",
      "prism-mode",
      "prism-habit",
      "prism-index",
      "prism-impact",
      "prism-delete",
      "prism-overview",
      "prism-guideline",
      "prism-setup",
      "prism-handoff",
      "prism-upgrade",
    ],
  };
}

/** Cursor reads directory strings and resolves the tree itself. */
export function cursorManifest(def: PluginDefinition): Record<string, unknown> {
  return {
    name: def.name,
    displayName: "Prism",
    version: def.version,
    description: def.description,
    author: def.author,
    homepage: def.homepage,
    repository: def.repository,
    license: def.license,
    keywords: [...def.keywords],
    category: "productivity",
    skills: "./skills/",
    commands: "./commands/",
    mcpServers: "./mcp.json",
  };
}

/** Claude reads explicit file lists, so every entry has to be enumerated. */
export function claudeManifest(def: PluginDefinition): Record<string, unknown> {
  return {
    name: def.name,
    version: def.version,
    description: def.description,
    author: def.author,
    homepage: def.homepage,
    repository: def.repository,
    license: def.license,
    keywords: [...def.keywords],
    commands: def.commands.map((id) => `./commands/${id}.md`),
  };
}

/**
 * The Claude Code plugin committed at `packages/plugin` for
 * `/plugin marketplace add Shailesh200/prism` (code.claude.com/docs/en/plugin-marketplaces).
 * No `version`, so Claude Code versions it by commit, and no file lists:
 * `commands/`, `skills/`, `hooks/hooks.json` and `.mcp.json` are found by
 * their default paths.
 */
export function claudeRepoManifest(
  def: PluginDefinition,
): Record<string, unknown> {
  const {
    version: _version,
    commands: _commands,
    ...rest
  } = claudeManifest(def);
  return rest;
}

/** A Claude Code marketplace listing the one plugin at `source`. */
export function claudeMarketplace(
  def: PluginDefinition,
  source: string,
): Record<string, unknown> {
  return {
    $schema: "https://anthropic.com/claude-code/marketplace.schema.json",
    name: def.name,
    description: def.description,
    owner: def.author,
    plugins: [
      {
        name: def.name,
        description: def.description,
        source,
        category: "productivity",
        homepage: def.homepage,
      },
    ],
  };
}

/** Codex's plugin manifest (developers.openai.com/codex/plugins/build). */
export function codexManifest(def: PluginDefinition): Record<string, unknown> {
  return {
    name: def.name,
    version: def.version,
    description: def.description,
    author: def.author,
    homepage: def.homepage,
    repository: def.repository,
    license: def.license,
    keywords: [...def.keywords],
    skills: "./skills/",
    interface: {
      displayName: "Prism",
      shortDescription: "Context before the edit, a receipt after it",
      developerName: def.author.name,
      category: "Coding",
      websiteURL: def.homepage,
    },
  };
}

/**
 * Gemini CLI extension manifest (geminicli.com/docs/extensions/reference);
 * Qwen Code installs the same format.
 */
export function geminiExtension(
  def: PluginDefinition,
): Record<string, unknown> {
  return {
    name: def.name,
    version: def.version,
    description: def.description,
    mcpServers: (mcpConfig() as { mcpServers: unknown }).mcpServers,
  };
}

/**
 * How a host launches the Prism MCP server.
 *
 * Deliberately byte-identical to `packages/mcp-server/mcp-install.json`, which
 * is what the website and the extensions hand out. Two spellings of the same
 * launch line is a support burden: someone installs the pack, hits a problem,
 * and the documented fix does not match what they have. A test asserts they
 * stay equal.
 */
/** Claude Code lifecycle hooks (ADR-0058, ADR-0065). One script, six events. */
export function claudeHooks(): Record<string, unknown> {
  const command = (name: string, timeout: number) => ({
    type: "command",
    command: "node",
    args: ["${CLAUDE_PLUGIN_ROOT}/hooks/prism-hook.mjs", name],
    timeout,
  });
  return {
    description:
      "Prism hands the agent a Prepare pack for change requests, warns before risky edits, and prints a change receipt when the agent stops.",
    hooks: {
      SessionStart: [{ hooks: [command("session", 5)] }],
      UserPromptSubmit: [{ hooks: [command("prompt", 8)] }],
      PreToolUse: [
        {
          matcher: "Write|Edit|NotebookEdit",
          hooks: [command("before-edit", 5)],
        },
      ],
      PostToolUse: [
        {
          matcher: "Write|Edit|NotebookEdit",
          hooks: [command("after-edit", 5)],
        },
      ],
      // Same plan as `prism install` (shared/hook-config CLAUDE_HOOK_PLAN;
      // the cli contract test holds them together).
      Stop: [
        {
          hooks: [
            command("stop", 8),
            { ...command("stop-wait", 120), asyncRewake: true },
          ],
        },
      ],
      // The handoff note before the host compacts (M-104).
      PreCompact: [{ hooks: [command("handoff", 10)] }],
    },
  };
}

export function mcpConfig(): Record<string, unknown> {
  return {
    mcpServers: {
      prism: {
        command: "prism-mcp",
        args: [],
        env: {
          NODE_USE_SYSTEM_CA: "1",
        },
      },
    },
  };
}

/**
 * Dev pack (ADR-0061). Points at this checkout's build. The public pack stays
 * on `mcpConfig()` so the published install line does not change.
 */
export function devMcpConfig(target: {
  readonly node: string;
  readonly mcpBin: string;
}): Record<string, unknown> {
  return {
    mcpServers: {
      prism: {
        command: target.node,
        args: ["--enable-source-maps", target.mcpBin],
        env: {
          NODE_USE_SYSTEM_CA: "1",
          PRISM_SKIP_SELF_UPDATE: "1",
          PRISM_MCP_BIN: target.mcpBin,
        },
      },
    },
  };
}

/** Same six events, with the workspace build baked into the command. */
export function devClaudeHooks(target: {
  readonly node: string;
  readonly mcpBin: string;
}): Record<string, unknown> {
  const command = (name: string, timeout: number) => ({
    type: "command",
    command: target.node,
    args: ["${CLAUDE_PLUGIN_ROOT}/hooks/prism-hook.mjs", name],
    timeout,
    env: {
      PRISM_MCP_BIN: target.mcpBin,
      PRISM_SKIP_SELF_UPDATE: "1",
    },
  });
  return {
    description:
      "Prism hands the agent a Prepare pack for change requests, warns before risky edits, and prints a change receipt when the agent stops. Dev pack: this checkout.",
    hooks: {
      SessionStart: [{ hooks: [command("session", 5)] }],
      UserPromptSubmit: [{ hooks: [command("prompt", 8)] }],
      PreToolUse: [
        {
          matcher: "Write|Edit|NotebookEdit",
          hooks: [command("before-edit", 5)],
        },
      ],
      PostToolUse: [
        {
          matcher: "Write|Edit|NotebookEdit",
          hooks: [command("after-edit", 5)],
        },
      ],
      // Same plan as `prism install` (shared/hook-config CLAUDE_HOOK_PLAN;
      // the cli contract test holds them together).
      Stop: [
        {
          hooks: [
            command("stop", 8),
            { ...command("stop-wait", 120), asyncRewake: true },
          ],
        },
      ],
      // The handoff note before the host compacts (M-104).
      PreCompact: [{ hooks: [command("handoff", 10)] }],
    },
  };
}
