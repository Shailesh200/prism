# M-107 — Every harness ponytail lists

| Field | Value |
|---|---|
| Status | **In Review** |
| Branch | `milestone/M-107-harnesses` (from `main` 9e7ada1, main merged again after M-102/M-103/M-105/M-108) |
| Depends on | M-102 Verified (slash-command install) |
| Unlocks | `prism setup apply` per host (M-104) |
| Packages | `packages/cli`, `packages/shared`, `packages/plugin`, `apps/website`, `docs/`, `plans/` |

## 1. Goal

`prism install <host>` wires every agent ponytail lists that has an MCP config file, and the rest get the
prepare/receipt rule through `prism install agents-md` plus a documented snippet (PROGRAM_ai-setup §G).

## 2. In scope

| Item | Detail |
|---|---|
| Hosts | `INSTALL_HOSTS` in `packages/cli/src/install/hosts.ts`: 16 hosts + `agents-md`. Each writer cites the doc below |
| New install-file kinds | `jsonc-key`, `hooks-json`, block marker `yaml` (`packages/shared/src/prism-bin.ts`) |
| JSONC writer | `packages/cli/src/install/jsonc.ts`: comment-preserving set/delete of one key, own parser (no dependency installed) |
| YAML (Goose) | `writeYamlExtension`: entry between `# prism:begin/end` under `extensions:`; refuses flow style or a user-written `prism` key and prints the snippet |
| Cursor | `hooks.json` `sessionStart` (hook answers `additional_context` with `session cursor`), skills in `.agents/skills`, commands (M-102) |
| Codex | Claude-shaped `hooks.json` without the asyncRewake step, skills in `.agents/skills`, `--project` writes `.codex/config.toml` |
| Claude marketplace | root `.claude-plugin/marketplace.json` → `packages/plugin` (committed `plugin.json` without version, `.mcp.json`, `hooks/hooks.json`, written by build-pack, checked by `pack.test.ts`) |
| Pack manifests | `dist/pack`: `.claude-plugin/marketplace.json`, `.codex-plugin/plugin.json`, `gemini-extension.json` |
| CLI surfaces | usage, `HOST_NAMES`, `RECEIPT_HOSTS` (all but Claude), `program.ts` usage client, `start` message, `commands.ts` |
| Docs / site | `docs/start/install.mdx`, new `docs/reference/agents.md` (host table + tier 3 snippets), READMEs, `AGENTS.md`, `apps/website` (`agents.ts`, monogram logos, per-host snippets, benchmarks note) |

### Config paths and the docs they were checked against (2026-12-20/21)

| Host | Tier | Files (user · project) | Doc |
|---|---|---|---|
| Claude Code | ext. | marketplace | code.claude.com/docs/en/plugin-marketplaces, /plugins/marketplace-reference |
| Cursor | ext. | `~/.cursor/hooks.json`, `~/.agents/skills` | docs.grok.com/build/agents-window/hooks, /skills, /rules (cursor.com/docs redirects there); user rules are UI-only, so the rule stays per repo |
| Codex | ext. | `hooks.json`, `.agents/skills`, `.codex/config.toml` | learn.chatgpt.com/docs/hooks, /docs/build-skills, /docs/extend/mcp, /docs/config-file/config-basic; developers.openai.com/codex/plugins/build |
| Gemini CLI | 1 | `~/.gemini/settings.json`, `GEMINI.md` | geminicli.com/docs/tools/mcp-server, /docs/cli/gemini-md, /docs/extensions/reference |
| Qwen Code | 1 | `~/.qwen/settings.json`, `QWEN.md` | qwenlm.github.io/qwen-code-docs/en/users/features/mcp, /configuration/settings |
| Windsurf (Devin Desktop) | 1 | `~/.config/devin/mcp_config.json`, `~/.devin/global_rules.md` · `.devin/…` | docs.devin.ai/desktop/cascade/mcp, /memories, docs.devin.ai/cli/extensibility/mcp/configuration (docs.windsurf.com redirects) |
| Kiro | 1 | `~/.kiro/settings/mcp.json`, `steering/prism.md` | kiro.dev/docs/mcp/configuration, kiro.dev/docs/steering |
| Copilot CLI | 1 | `~/.copilot/mcp-config.json`, `copilot-instructions.md` · `.github/mcp.json` | docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers, /add-custom-instructions |
| Copilot in VS Code | 1 | project only: `.vscode/mcp.json` (`servers`) | code.visualstudio.com/docs/agents/reference/mcp-configuration (no documented user-profile path) |
| Cline | 1 | `~/.cline/data/settings/cline_mcp_settings.json`, `~/.cline/rules` · `.cline/rules` | docs.cline.bot/mcp/configuring-mcp-servers, /customization/cline-rules |
| Amp | 1 | `amp.mcpServers` in `~/.config/amp/settings.json` · `.amp/settings.json` | ampcode.com/docs/customize/mcp, /agents-md |
| Factory Droid | 1 | `~/.factory/mcp.json`, `AGENTS.md` | docs.factory.com/cli/configuration/mcp, /agents-md |
| Zed | 2 | `context_servers` in `~/.config/zed/settings.json`, `~/.config/zed/AGENTS.md` | zed.dev/docs/ai/mcp, /docs/ai/instructions, /docs/configuring-zed |
| Kilo Code | 2 | `mcp` in `~/.config/kilo/kilo.jsonc` | kilo.ai/docs/automate/mcp/using-in-kilo-code, /customize/agents-md |
| Goose | 2 | `extensions` in `~/.config/goose/config.yaml`, `.goosehints` | goose-docs.ai/docs/guides/config-files, /context-engineering/using-goosehints |
| Jules, Junie, Aider, Devin, Kimi, Grok, Hermes, Pi, OpenClaw, Qoder, Antigravity, CodeBuddy | 3 | `prism install agents-md` | docs page `docs/reference/agents.md` (Other agents) |

## 3. Out of scope

- Slash commands for hosts other than Claude Code and Cursor (Gemini TOML, Copilot, Codex formats not verified this round).
- A Copilot CLI / Agent Plugins 1.x root `plugin.json`: its `mcp.json` schema needs `$schema` and `type`, and the pack's `mcp.json` must stay byte-equal to `mcp-install.json`.
- Kilo plugin shim (Kilo's plugin folder is not documented), Kilo global rule, Cline VS Code extension MCP path.
- VS Code one-click install link (URL scheme not found in the current docs); Cursor's link is unchanged.
- Live smoke runs in each tier-1 host (PROGRAM §G3) — not done; only the temp-HOME matrix.

## 4. DoD

- [x] Each in-scope host writes, re-runs as a no-op, and uninstalls to the user's own bytes (`hosts-matrix.test.ts`, 34 host×scope cases)
- [x] JSONC writer tested (`jsonc.test.ts`); Goose refusals tested; Cursor hook output shape tested (`hooks.test.ts`)
- [x] Claude marketplace validated (`claude plugin validate .`) and installed from the repo in a scratch `CLAUDE_CONFIG_DIR` (4 skills, 5 hooks, 1 MCP server)
- [x] `plans/PROGRESS.md` row updated
- [x] `verify:milestone` green (see §5). First run: indexer failed with `better-sqlite3` bindings missing in the worktree (native module not built by `bun install`); copied the main checkout's build, indexer 28/28, full pipeline green on rerun
- [ ] Manual smoke run in each tier-1 host
- [ ] Owner review → commit → merge → Verified → snippet

## 5. Verification

`bun run verify && bun run scripts/check-test-layers.mjs && bun run test:integration && bun run docs:reference && bun run docs:check && bun run docs:build && bun run scripts/check-plan-progress.mjs && bun run scripts/check-publish-exports.mjs && bun run scripts/check-mcp-start.mjs` · `bun run moon run cli:test` (install matrix) · `claude plugin validate .`.

## 6. Risks

| Risk | Mitigation |
|---|---|
| A host moves its config (Windsurf → Devin, Gemini CLI → Antigravity happened this year) | Each writer cites its doc; uninstall works from the recorded paths |
| Cursor also runs Claude Code hooks, so a user with both may get the session block twice | Cursor hook is `sessionStart` only; note for owner review |
| An older CLI reads an install record with the new kinds as invalid | Upgrade the CLI first (`prism upgrade` does) |
| Windows paths (`%APPDATA%`) for Devin, Zed, Goose are untested | Tests run on macOS; Windows matrix not run |
