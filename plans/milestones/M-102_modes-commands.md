# M-102 — Modes, commands, the `/prism` guide, tips, update notice

| Field | Value |
|---|---|
| Status | **In Review** |
| Branch | `milestone/M-102-modes-commands` (from `main` `9e7ada1`) |
| Depends on | M-087 Verified |
| Unlocks | M-103 (guidelines per mode, review add-ons), M-104 (`prism setup`, `prism handoff`) |
| Packages | `packages/shared`, `packages/plugin`, `packages/cli`, `packages/mcp-server`, `packages/daemon`, `PRIVACY.md`, `plans/` |

## 1. Goal

The agent works in a mode the user picks and that stays for the session; every Prism action has a
slash command that `prism install` puts in Claude Code and Cursor; `/prism` prints a repo-specific guide;
tips and the update notice reach the user without costing model context; `prism upgrade` works with the
package manager that owns the install. Program `PROGRAM_ai-setup.md` §B1–§B5.

## 2. In scope

| Item | Detail |
|---|---|
| B1 Sticky modes (ADR-0069) | `packages/shared/src/session-file.ts` (session file `~/.prism/workspaces/<key>/session/<id>.json`, mode, guideline, `guidelines.json`); `sessionLens` in `prompt-hook.ts`: mode kept every prompt, auto-pick on the first prompt then one suggestion line per lens; notifications skipped; mode commands read by the prompt hook. `prism mode`, `review_with action=mode`. QA procedure rewritten (test first, run it, then bugs); old QA hash added so unedited seeded lenses update. |
| B2 Slash commands | 13 new `packages/plugin/commands/*.md` (dev, qa, architect, mode, habit, index, impact, delete, overview, guideline, setup, handoff, upgrade); `prism-review` takes lenses + instructions. `CommandId`/`commands[]` extended. `prism install` writes them to `.claude/commands/` and `.cursor/commands/` (user or project), with `RETIRED_COMMANDS` removal. `prism guideline` and `review_with action=guideline` write `guidelines.json` as `[{text?, path?, modes?}]`. |
| B3 `/prism` guide | New section in `skills/prism/SKILL.md`; `capabilities` returns `suggestions` (features never used, from `events.jsonl`); MCP tool calls now log `tool.<name>` locally. |
| B4 Tips | `packages/shared/src/tips.ts`; bundled to `hooks/tips.mjs`; the Stop hook appends at most one tip to its user line every third stop, never repeated in a session, least-shown first across sessions, triggered tips first; Claude Code only; off with `"tips": false` or `PRISM_TIPS=0`. |
| B5 Update notice + upgrade (ADR-0073) | `update-check.ts` moved to shared (tests kept), daemon's duplicate `compareVersions` deleted. Session hook: cache-only notice once per version (`hooks/update-check.mjs`). CLI: same line once a day, cache-only. `prism upgrade`: npm/bun/pnpm/Volta from the CLI's real path, EACCES prints the exact command, re-resolve tested. `"autoUpgrade": true`: CLI starts a detached upgrade at most once a day. `PRIVACY.md` updated. |

## 3. Out of scope

- Guidelines inside each mode's procedure and review add-ons (M-103).
- `prism setup export|apply` and `prism handoff` themselves (M-104); their commands only point at them.
- Codex / Gemini / Copilot command formats (M-107).

## 4. DoD

- [x] Each In scope item done and covered by a test or a recorded check
- [x] `verify:milestone` green
- [x] `plans/PROGRESS.md` row updated
- [x] Owner review → commit → merge → Verified → snippet

## 5. Verification

`bun run verify:milestone`. New tests: `shared/src/session-file.test.ts`, `tips.test.ts`,
`tips.contract.test.ts`, `prompt-hook.mode.test.ts`, `update-check.test.ts` (notice/auto-upgrade marks),
`plugin/src/hooks.test.ts` (tip every third stop, none for Cursor or with `PRISM_TIPS=0`; session-start
notice once per version; mode command through the plugin hook; notification ignored), `pack.test.ts`
(every command id), `cli/src/install/install.test.ts` (commands for Claude and Cursor, both scopes,
uninstall), `cli/src/commands/install-upgrade.test.ts` (package manager, EACCES, re-resolve),
`cli/src/after-command.test.ts` (CLI notice once a day; auto-upgrade opt-in once a day).

## 6. Risks

| Risk | Mitigation |
|---|---|
| Claude Code may pass the expanded command text, not `/prism-qa`, to the prompt hook | Both forms parsed (`<command-name>` tags too); the command file also calls `review_with action=mode` |
| `prism mode` from a terminal sets the wrong session when two run in one repo | `--session <id>`; default is the session active last |
| Tips feel like nagging | Every third stop, one tip, never repeated, one switch off |
| Planning prompts classify as `other` and are skipped before a suggestion can show | Known: suggestion only reaches prompts the classifier passes; M-103 may widen it |
