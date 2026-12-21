---
title: Agent hosts
description: "What `prism install <host>` writes for each agent, and the manual MCP entry for agents it does not wire."
---

| Host | `prism install` | What it writes (user scope · `--project`) |
|---|---|---|
| Claude Code | `claude` | `~/.claude.json` MCP, `~/.claude/settings.json` hooks, skills · `.mcp.json`, `.claude/` |
| Cursor | `cursor` | `~/.cursor/mcp.json`, `~/.cursor/hooks.json` (`sessionStart`), `~/.agents/skills` · the same under the repo, plus `.cursor/rules/prism.mdc` |
| Codex | `codex` | `~/.codex/config.toml`, `~/.codex/hooks.json`, `~/.codex/AGENTS.md`, `~/.agents/skills` · `.codex/` (trusted projects only), `AGENTS.md` |
| opencode | `opencode` | `~/.config/opencode/opencode.json`, plugin, `AGENTS.md` · `opencode.json`, `.opencode/plugins` |
| Gemini CLI | `gemini` | `~/.gemini/settings.json`, `~/.gemini/GEMINI.md` · `.gemini/settings.json`, `GEMINI.md` |
| Qwen Code | `qwen` | `~/.qwen/settings.json`, `~/.qwen/QWEN.md` · `.qwen/settings.json`, `QWEN.md` |
| Windsurf (Devin Desktop) | `windsurf` | `~/.config/devin/mcp_config.json`, `~/.devin/global_rules.md` · `.devin/mcp_config.json`, `.devin/rules/prism.md` |
| Kiro | `kiro` | `~/.kiro/settings/mcp.json`, `~/.kiro/steering/prism.md` · `.kiro/` |
| GitHub Copilot CLI | `copilot` | `~/.copilot/mcp-config.json`, `~/.copilot/copilot-instructions.md` · `.github/mcp.json`, `.github/copilot-instructions.md` |
| Copilot in VS Code | `vscode` | project only: `.vscode/mcp.json` (`servers`), `.github/copilot-instructions.md` |
| Cline | `cline` | `~/.cline/data/settings/cline_mcp_settings.json` (Cline CLI), `~/.cline/rules/prism.md` · `.cline/rules/prism.md` |
| Amp | `amp` | `amp.mcpServers` in `~/.config/amp/settings.json`, `~/.config/amp/AGENTS.md` · `.amp/settings.json` (approve with `amp mcp approve prism`), `AGENTS.md` |
| Factory Droid | `droid` | `~/.factory/mcp.json`, `~/.factory/AGENTS.md` · `.factory/mcp.json`, `AGENTS.md` |
| Zed | `zed` | the context servers key in `~/.config/zed/settings.json`, `~/.config/zed/AGENTS.md` · `.zed/settings.json`, `AGENTS.md` |
| Kilo Code | `kilo` | `mcp` in `~/.config/kilo/kilo.jsonc` · `kilo.jsonc`, `AGENTS.md` |
| Goose | `goose` | an `extensions` entry in `~/.config/goose/config.yaml`, `~/.config/goose/.goosehints` · `AGENTS.md` |

Zed and Kilo settings are JSONC: Prism edits only its own key and keeps your
comments. Goose's entry goes between `# prism:begin` and `# prism:end`
comments; if your `extensions` is written in a style Prism cannot edit line by
line, it prints the snippet for you to paste instead of rewriting the file.
Codex runs its hooks after you trust them once in `/hooks`.

## Claude Code from the marketplace

With the server on your `PATH` (`npm install -g @prismapp/mcp-server`):

```
/plugin marketplace add Shailesh200/prism
/plugin install prism@prism
```

## Other agents

Jules, Junie, Aider, Devin, Kimi, Grok, Hermes, Pi, OpenClaw, Qoder,
Antigravity and CodeBuddy are not wired by `prism install`. Run
`prism install agents-md` in the repository to add the prepare/receipt rule to
its `AGENTS.md`, then add the server by hand:

| Agent | Where the MCP server goes |
|---|---|
| Jules | Jules reads `AGENTS.md` only; it has no local MCP server |
| Junie | Settings → Tools → Junie → MCP Settings; point its guidelines path at `AGENTS.md` |
| Aider | no MCP; `aider --read AGENTS.md` gives it the rule |
| Devin CLI | `~/.config/devin/mcp_config.json`, same file as `prism install windsurf` |
| Kimi, Grok, Hermes, Pi, OpenClaw, Qoder, Antigravity, CodeBuddy | the host's MCP settings, with the entry below |

The entry, in the `mcpServers` shape most hosts take:

```json
{
  "mcpServers": {
    "prism": {
      "command": "prism-mcp",
      "args": [],
      "env": { "NODE_USE_SYSTEM_CA": "1", "PRISM_EXTRA_TOOLS": "receipt" }
    }
  }
}
```
