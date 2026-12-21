# M-105 — Learning, setup benchmark, fewer tools

| Field | Value |
|---|---|
| Status | **In Review** |
| Branch | `milestone/M-105-learning` (from `main` at `9e7ada1`) |
| Depends on | M-087 Verified |
| Unlocks | M-106, M-107 |
| Packages | `packages/shared`, `packages/core`, `packages/mcp-server`, `packages/cli`, `packages/plugin/hooks` (regenerated), `docs/reference`, `plans/` |

## 1. Goal

Prism learns from what happened after it said SHIP, can measure whether the user's AI setup pays off,
and suggests turning off tools a repository never uses. Program section: `PROGRAM_ai-setup.md` § M-105.

## 2. In scope

| Item | Detail |
|---|---|
| E1 receipt ranges | `ChangeReceipt.touched.ranges` (new-side line ranges vs HEAD, from `git diff -U0`) and `head`, written by the structural receipt (`mcp-server/src/safety/receipt.ts`, `core/src/git/outcomes.ts#readDiffRanges`). Untracked files count whole. |
| E1 outcome scan | `scanOutcomes` (core): commits since `learnedThrough` (≤200, last 31 days, async git) whose subject/body is a revert or fix (`fix:`, `hotfix`, `bug`, `Revert "…"`, `This reverts commit`) and whose old-side hunks overlap a SHIP receipt's ranges from the 30 days before. The first commit on the receipt's HEAD is skipped as the landing commit. Misses (`commit`, `kind`, `path`, `lenses`, `receiptId`) go to `misses[]` in the per-repo lens store. Runs after `/v1/session` (daemon, not awaited) and in `prism index`. |
| E1 use of misses | `prepare_change` pack files get `past miss: <sha> reverted/fixed a change Prism passed` in `why`; `reviewChanges` (guard_session review, `prism review`) adds 20 risk (capped at 100) to such files. |
| E1 review comments | `prism review-comments import <file>`: `gh api …/pulls/{n}/comments` JSON (one array or `--paginate` pages); comments with Jaccard word overlap ≥ 0.5 seen ≥ 2 times become `learned` facts on qa / architect / dev (`addLearnedFacts`). No network. |
| E2 setup benchmark | `prism bench setup`: three seeded read-only questions (one names the repo's most imported file) × baseline (`--strict-mcp-config`, `PRISM_HOOKS=0`, `PRISM_AUTOPREPARE=0`, `PRISM_DAEMON=0`) and current setup, `claude -p --output-format json --permission-mode plan` in a `git clone --local` copy (plus uncommitted `.claude`, `.mcp.json`, `CLAUDE.md`, `AGENTS.md`). Prints estimate (230k tokens / $0.25 per session, 2.x medians); needs `--yes` or an interactive "y"; `--dry-run` prints the plan only. Result JSON in `~/.prism/workspaces/<key>/bench/<timestamp>.json`, before/after table printed. The M-098 harness (`scripts/bench/agent-ab.ts`) is a dev script bound to public task repos and isolated homes and is not shipped with the CLI, so this is the minimal runner; the C7 review cases are not reused. |
| E3 usage + suggestions | Every MCP tool call writes `tool.<name>` to `events.jsonl` with the workspace (also visible in `prism stats`). `unusedTools()` lists default tools not called in this repo for 30 days, only once usage has been recorded there for 30 days, never protected tools. Shown in `prism doctor` (Tools line) and as `unusedTools` in the `capabilities` tool (`present`). |
| E3 disabledTools | `disabledTools: string[]` in `~/.prism/config.json`; `withoutDisabled` in `tool-registry.ts` drops them at registration. Protected (`PROTECTED_TOOL_NAMES`): `prepare_change`, `blast_radius`, `guard_session`, `test_impact`, `graph`, `repository_overview`, `receipt`, `capabilities` — named by hooks, MCP instructions, or needed to see suggestions. `prism tools list|disable|enable`. Nothing is turned off automatically. |

## 3. Out of scope

- Grading benchmark answers for correctness (only tokens, cost, time, turns are compared).
- Matching moved lines across unrelated commits (line numbers are compared as recorded).
- `/prism` slash-command display of unused tools (doctor and `capabilities` carry it).

## 4. DoD

- [x] E1: ranges on receipts, scan with temp git repos (fix, revert, landing commit, 30-day window, dedupe), prepare reason and review risk (`core/src/git/outcomes*.test.ts`)
- [x] E1: review-comments grouping, paging, import (`cli/src/commands/m105.test.ts`)
- [x] E2: plan, estimate, baseline argv/env, host JSON parsing, table, `--dry-run` with no model, refusal without `--yes` (`m105.test.ts`, `bench.integration.test.ts`)
- [x] E3: `unusedTools`, `setDisabledTools`, `withoutDisabled`, `prism tools`, doctor line (`shared/src/learning.test.ts`, `tool-registry.test.ts`, `m105.test.ts`)
- [ ] `verify:milestone` green (see §5)
- [x] `plans/PROGRESS.md` row updated
- [ ] Owner review → commit → merge → Verified → snippet

## 5. Verification

`bun run verify:milestone` — results recorded in the final report of this branch.
A real `prism bench setup --yes` run (costs model tokens) was not executed.

## 6. Risks

| Risk | Mitigation |
|---|---|
| A fix commit that only lands the agent's own change counts as a miss | First commit on the receipt's HEAD is skipped; `shortcut:` comment says to compare blobs if it misfires |
| Line numbers drift between receipt and fix | Overlap is approximate; misses only add a reason and +20 risk, never block |
| events.jsonl grows by one line per tool call | Already rotated at 5 MB × 3 generations |
| Baseline still loads Prism skills from a user plugin | Hooks, auto-prepare and MCP are off; documented in the command header |
