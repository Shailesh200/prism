/**
 * The agents `prism install` wires, and what it writes for each.
 * Source: packages/cli/src/install/hosts.ts (user scope unless noted).
 */
import {
  PRISM_AMP_JSON_STRING,
  PRISM_CODEX_TOML,
  PRISM_COPILOT_JSON_STRING,
  PRISM_GOOSE_YAML,
  PRISM_MCP_JSON_STRING,
  PRISM_OPENCODE_JSON_STRING,
  PRISM_VSCODE_JSON_STRING,
  PRISM_ZED_JSON_STRING,
} from "./mcp-install";

export type AgentSlug =
  | "claude-code"
  | "cursor"
  | "codex"
  | "opencode"
  | "gemini-cli"
  | "qwen-code"
  | "windsurf"
  | "kiro"
  | "copilot-cli"
  | "vscode"
  | "cline"
  | "amp"
  | "factory-droid"
  | "zed"
  | "kilo-code"
  | "goose";

export type Agent = {
  slug: AgentSlug;
  name: string;
  /** The `prism install <client>` argument. */
  client: string;
  /** One line for the install overview. */
  gets: string;
  lede: string;
  /** Extra lines `prism install` prints after "installed for …". */
  notes?: string[];
  config: {
    lang: "json" | "jsonc" | "toml" | "yaml";
    path: string;
    projectHint?: string;
    /** The entry to paste by hand, in this host's shape. */
    text: string;
  };
  writes: Array<[where: string, what: string]>;
  after: string;
};

export const AGENTS: Agent[] = [
  {
    slug: "claude-code",
    name: "Claude Code",
    client: "claude",
    gets: "MCP server, five hooks and the prism skill.",
    lede: "This agent gets the MCP server, five hooks and the prism skill. You get a file list before edits and a receipt after.",
    config: {
      lang: "json",
      path: "~/.claude.json",
      projectHint: "For one repo only, use .mcp.json in the repo root.",
      text: PRISM_MCP_JSON_STRING,
    },
    writes: [
      ["~/.claude.json", "The Prism MCP server"],
      [
        "~/.claude/settings.json",
        "Five hooks: session start, prompt, before and after an edit, stop",
      ],
      ["~/.claude/skills", "The prism skill"],
    ],
    after: "When the agent stops, the verdict appears in the chat.",
  },
  {
    slug: "cursor",
    name: "Cursor",
    client: "cursor",
    gets: "MCP server, plus a rule file per repo.",
    lede: "This agent gets the MCP server. In each repo, add --project to write a rule that asks the agent for the file list before editing and the verdict before it says it is done.",
    notes: [
      "Rules are per repository: in each one, run",
      "`prism install cursor --project` to add the prepare/receipt rule.",
    ],
    config: {
      lang: "json",
      path: "~/.cursor/mcp.json",
      text: PRISM_MCP_JSON_STRING,
    },
    writes: [
      ["~/.cursor/mcp.json", "The Prism MCP server"],
      ["~/.cursor/hooks.json", "A sessionStart hook with the repo map"],
      ["~/.agents/skills", "The prism skill"],
      [
        ".cursor/rules/prism.mdc",
        "With --project: the rule to call prepare first and receipt at the end",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask for a habit or a review by name, and your agent asks Prism.",
  },
  {
    slug: "codex",
    name: "Codex",
    client: "codex",
    gets: "MCP server and a rule in AGENTS.md.",
    lede: "This agent gets the MCP server and a short rule in AGENTS.md. Prism only edits the lines between its own markers.",
    notes: ["Codex: open `/hooks` once and trust Prism's hooks."],
    config: {
      lang: "toml",
      path: "~/.codex/config.toml",
      projectHint:
        "For one repo only, use .codex/config.toml (trusted projects).",
      text: PRISM_CODEX_TOML,
    },
    writes: [
      ["~/.codex/config.toml", "The Prism MCP server, between Prism’s markers"],
      ["~/.codex/hooks.json", "Hooks: session start, prompt, edits, stop"],
      ["~/.agents/skills", "The prism skill"],
      [
        "~/.codex/AGENTS.md",
        "A short rule between Prism’s markers (the repo’s AGENTS.md with --project)",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
  {
    slug: "opencode",
    name: "opencode",
    client: "opencode",
    gets: "MCP server, a plugin and a rule in AGENTS.md.",
    lede: "This agent gets the MCP server, a plugin with Prism’s hooks (session start, before and after an edit, and stop) and a short rule in AGENTS.md.",
    config: {
      lang: "json",
      path: "~/.config/opencode/opencode.json",
      projectHint: "For one repo only, use opencode.json in the repo root.",
      text: PRISM_OPENCODE_JSON_STRING,
    },
    writes: [
      ["~/.config/opencode/opencode.json", "The Prism MCP server"],
      [
        "~/.config/opencode/plugins/prism.js",
        "A plugin that runs Prism’s hooks (with --project: .opencode/plugins/prism.js)",
      ],
      [
        "~/.config/opencode/AGENTS.md",
        "A short rule between Prism’s markers (the repo’s AGENTS.md with --project)",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after:
      "When the session goes idle, the plugin writes the verdict to the agent log; prism receipts shows it too.",
  },
  {
    slug: "gemini-cli",
    name: "Gemini CLI",
    client: "gemini",
    gets: "MCP server and a rule in GEMINI.md.",
    lede: "This agent gets the MCP server and a short rule in GEMINI.md, between Prism’s markers.",
    config: {
      lang: "json",
      path: "~/.gemini/settings.json",
      projectHint: "For one repo only, use .gemini/settings.json.",
      text: PRISM_MCP_JSON_STRING,
    },
    writes: [
      ["~/.gemini/settings.json", "The Prism MCP server"],
      [
        "~/.gemini/GEMINI.md",
        "A short rule between Prism’s markers (the repo’s GEMINI.md with --project)",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
  {
    slug: "qwen-code",
    name: "Qwen Code",
    client: "qwen",
    gets: "MCP server and a rule in QWEN.md.",
    lede: "This agent gets the MCP server and a short rule in QWEN.md, between Prism’s markers.",
    config: {
      lang: "json",
      path: "~/.qwen/settings.json",
      projectHint: "For one repo only, use .qwen/settings.json.",
      text: PRISM_MCP_JSON_STRING,
    },
    writes: [
      ["~/.qwen/settings.json", "The Prism MCP server"],
      [
        "~/.qwen/QWEN.md",
        "A short rule between Prism’s markers (the repo’s QWEN.md with --project)",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
  {
    slug: "windsurf",
    name: "Windsurf",
    client: "windsurf",
    gets: "MCP server and an always-on rule.",
    lede: "Windsurf is now Devin Desktop. This agent gets the MCP server and a short always-on rule.",
    config: {
      lang: "json",
      path: "~/.config/devin/mcp_config.json",
      projectHint: "For one repo only, use .devin/mcp_config.json.",
      text: PRISM_MCP_JSON_STRING,
    },
    writes: [
      ["~/.config/devin/mcp_config.json", "The Prism MCP server"],
      [
        "~/.devin/global_rules.md",
        "A short rule between Prism’s markers (.devin/rules/prism.md with --project)",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
  {
    slug: "kiro",
    name: "Kiro",
    client: "kiro",
    gets: "MCP server and a steering file.",
    lede: "This agent gets the MCP server and an always-included steering file with the prepare/receipt rule.",
    config: {
      lang: "json",
      path: "~/.kiro/settings/mcp.json",
      projectHint: "For one repo only, use .kiro/settings/mcp.json.",
      text: PRISM_MCP_JSON_STRING,
    },
    writes: [
      ["~/.kiro/settings/mcp.json", "The Prism MCP server"],
      [
        "~/.kiro/steering/prism.md",
        "The rule, always included (.kiro/steering with --project)",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
  {
    slug: "copilot-cli",
    name: "GitHub Copilot CLI",
    client: "copilot",
    gets: "MCP server and custom instructions.",
    lede: "This agent gets the MCP server and a short rule in its custom instructions, between Prism’s markers.",
    config: {
      lang: "json",
      path: "~/.copilot/mcp-config.json",
      projectHint: "For one repo only, use .github/mcp.json.",
      text: PRISM_COPILOT_JSON_STRING,
    },
    writes: [
      ["~/.copilot/mcp-config.json", "The Prism MCP server"],
      [
        "~/.copilot/copilot-instructions.md",
        "A short rule between Prism’s markers (.github/copilot-instructions.md with --project)",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
  {
    slug: "vscode",
    name: "Copilot in VS Code",
    client: "vscode --project",
    gets: "MCP server and repo instructions, per repo.",
    lede: "Copilot in VS Code reads MCP servers per workspace. In each repo this writes the MCP server and a short rule in the repo’s Copilot instructions.",
    config: {
      lang: "json",
      path: ".vscode/mcp.json",
      text: PRISM_VSCODE_JSON_STRING,
    },
    writes: [
      [".vscode/mcp.json", "The Prism MCP server, under servers"],
      [
        ".github/copilot-instructions.md",
        "A short rule between Prism’s markers",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
  {
    slug: "cline",
    name: "Cline",
    client: "cline",
    gets: "MCP server and a global rule.",
    lede: "This agent gets the MCP server, in the Cline CLI’s settings file, and a global rule file.",
    config: {
      lang: "json",
      path: "~/.cline/data/settings/cline_mcp_settings.json",
      projectHint:
        "In VS Code, open MCP Servers, then Configure, in the Cline panel.",
      text: PRISM_MCP_JSON_STRING,
    },
    writes: [
      [
        "~/.cline/data/settings/cline_mcp_settings.json",
        "The Prism MCP server",
      ],
      [
        "~/.cline/rules/prism.md",
        "The prepare/receipt rule (.cline/rules with --project)",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
  {
    slug: "amp",
    name: "Amp",
    client: "amp",
    gets: "MCP server and a rule in AGENTS.md.",
    lede: "This agent gets the MCP server and a short rule in AGENTS.md, between Prism’s markers.",
    config: {
      lang: "json",
      path: "~/.config/amp/settings.json",
      projectHint:
        "For one repo only, use .amp/settings.json, then amp mcp approve prism.",
      text: PRISM_AMP_JSON_STRING,
    },
    writes: [
      [
        "~/.config/amp/settings.json",
        "The Prism MCP server, under amp.mcpServers",
      ],
      [
        "~/.config/amp/AGENTS.md",
        "A short rule between Prism’s markers (the repo’s AGENTS.md with --project)",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
  {
    slug: "factory-droid",
    name: "Factory Droid",
    client: "droid",
    gets: "MCP server and a rule in AGENTS.md.",
    lede: "This agent gets the MCP server and a short rule in AGENTS.md, between Prism’s markers.",
    config: {
      lang: "json",
      path: "~/.factory/mcp.json",
      projectHint: "For one repo only, use .factory/mcp.json.",
      text: PRISM_MCP_JSON_STRING,
    },
    writes: [
      ["~/.factory/mcp.json", "The Prism MCP server"],
      [
        "~/.factory/AGENTS.md",
        "A short rule between Prism’s markers (the repo’s AGENTS.md with --project)",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
  {
    slug: "zed",
    name: "Zed",
    client: "zed",
    gets: "MCP server and a rule in AGENTS.md.",
    lede: "This agent gets the MCP server and a short rule in AGENTS.md. Prism edits only its own key in your settings and keeps your comments.",
    config: {
      lang: "jsonc",
      path: "~/.config/zed/settings.json",
      projectHint: "For one repo only, use .zed/settings.json.",
      text: PRISM_ZED_JSON_STRING,
    },
    writes: [
      [
        "~/.config/zed/settings.json",
        "The Prism MCP server, under context_servers",
      ],
      [
        "~/.config/zed/AGENTS.md",
        "A short rule between Prism’s markers (the repo’s AGENTS.md with --project)",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
  {
    slug: "kilo-code",
    name: "Kilo Code",
    client: "kilo",
    gets: "MCP server, plus a rule per repo.",
    lede: "This agent gets the MCP server. Prism edits only its own key in kilo.jsonc and keeps your comments. In each repo, add --project for the rule in AGENTS.md.",
    notes: [
      "Rules are per repository: in each one, run",
      "`prism install kilo --project` to add the prepare/receipt rule.",
    ],
    config: {
      lang: "jsonc",
      path: "~/.config/kilo/kilo.jsonc",
      projectHint: "For one repo only, use kilo.jsonc in the repo root.",
      text: PRISM_OPENCODE_JSON_STRING,
    },
    writes: [
      ["~/.config/kilo/kilo.jsonc", "The Prism MCP server, under mcp"],
      ["AGENTS.md", "With --project: a short rule between prism’s markers"],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
  {
    slug: "goose",
    name: "Goose",
    client: "goose",
    gets: "An extension and a rule in .goosehints.",
    lede: "This agent gets Prism as an extension, between Prism’s marker comments in config.yaml, and a short rule in .goosehints.",
    config: {
      lang: "yaml",
      path: "~/.config/goose/config.yaml",
      text: PRISM_GOOSE_YAML,
    },
    writes: [
      [
        "~/.config/goose/config.yaml",
        "The Prism extension, between Prism’s markers",
      ],
      [
        "~/.config/goose/.goosehints",
        "A short rule between Prism’s markers (the repo’s AGENTS.md with --project)",
      ],
      ["~/.prism/config.json", "Turns on the receipt tool"],
    ],
    after: "Ask “what breaks if I change this?” and your agent asks Prism.",
  },
];

export const agentBySlug = (slug: string) =>
  AGENTS.find((a) => a.slug === slug);
