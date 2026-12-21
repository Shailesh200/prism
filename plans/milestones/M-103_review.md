# M-103 — Review that matches the repo

| Field | Value |
|---|---|
| Status | **In Review** |
| Branch | `milestone/M-103-review` (from `main` at `9e7ada1`) |
| Depends on | M-087 Verified |
| Unlocks | M-104 (`prism.setup.json` schema keeps the `guidelines` / `review` item shapes defined here) |
| Packages | `packages/shared`, `packages/intelligence`, `packages/core`, `packages/mcp-server`, `packages/cli`, `packages/plugin`, `scripts/bench/review`, `docs/`, `plans/` |

## 1. Goal

A Prism review follows a stricter method (load, limits, reading further, no taste findings, an
independent second pass), follows the repo's own written rules, and can end with the repo's own
add-ons, run by the agent. Program `PROGRAM_ai-setup.md` §M-103 items C1, C2, C3, C7.

## 2. In scope

| Item | Detail |
|---|---|
| C1 Review method v2 | `packages/shared/src/code-reading.ts`: rules for load, limit probe, follow the data, `blast_radius` on a changed signature, re-check / `safe_delete` for dead code, `shortcut:` comments are decisions, smaller-code kinds, no taste findings, `Lean: −N lines possible`. `CODE_READING_SECOND_PASS` (fresh subagent, decisions list, stop at a round with no Critical/High, skip and say so without subagents) is added when `deep` is asked or the band is high. `CodeReadingTarget` gains `callees` (`path#name` from the import graph, value imports only) and `dataFlow`. `guard_session` / `prism review` take `deep`. The skill's review section is generated from `reviewMethodMarkdown()` (`bun run gen:skill-review` in packages/plugin); `skill-review.test.ts` fails on drift. `/prism-review --deep` documented in the command |
| C2 Guidelines | `packages/intelligence/src/guidelines/`: discovery (CONTRIBUTING*, CLAUDE/AGENTS/GEMINI.md, `.cursor/rules`, `.windsurf/rules`, `.clinerules`, copilot instructions, `docs/**/style*`, ADR dirs, eslint/biome/prettier/ruff/golangci/rubocop/checkstyle/ktlint/.NET/oxlint/editorconfig configs as "enforced by <tool>"), section split, keyword mode tags, host pointers (no double load), manual `guidelines.json`, `prism.setup.json` `guidelines` key (zod, per key), 600-token per-mode budget, most specific first. Core: `workspace.guidelines()`, `repoGuidelines()`, manual add/remove exports. Delivered through `lensProcedure(lens, guidelines)` (review_with brief, prepare_change lens steps) and `reading.guidelines`. CLI `prism guideline add|list|remove` |
| C3 Review add-ons | `ReviewAddonSchema` (`packages/shared/src/repo-guidance.ts`), read from `prism.setup.json` `review.addons` and `LensDefinitionSchema.addons`; `prism lens add --addon-skill/--addon-instructions/--addon-when`. Core selects by `always` / `risk:high` / `lens:<id>` and ends the brief (`reading.addons`) with "After Prism's pass, run skill …"; a missing Claude Code skill is named. ADR-0071. Docs: `docs/guides/review-a-pr.mdx` (`llm-council` on `risk:high`) |
| C7 Review benchmark | `scripts/bench/review/` (benchmarks live in `scripts/bench`): 12 seeded cases, one planted bug each, good and bad reference. `--selftest` in `verify:milestone`; `--prompt <id>` and `--score <dir>` for the opt-in model run |

## 3. Out of scope

- C4 plan vs finish, C5 proof per stack, C6 — M-108.
- Wiring guidelines into the bundled prompt hook path (`promptLens` in `prompt-hook.ts`): M-102 B1
  owns per-mode procedures in the hook. `lensProcedure` already takes the guidelines.
- Writing guidelines into `prism.setup.json` (M-104 owns that file); `prism guideline` writes `guidelines.json` only.

## 4. DoD

- [x] Each In scope item done and covered by a test or a recorded check
- [x] `verify:milestone` green
- [x] `plans/PROGRESS.md` row updated
- [x] Owner review → commit → merge → Verified → snippet

## 5. Verification

`bun run verify:milestone` · `node scripts/bench/review/review-bench.mjs --selftest`.

Self-test result (recorded 2026-12-21): `review-bench selftest: 12 cases ok; good refs recall 1.00 fp 0.00; bad refs recall 0.00 fp 1.00`.

Model run (opt-in, not in CI): for each case `node scripts/bench/review/review-bench.mjs --prompt <id>`,
give it to the agent, save the reply as `<dir>/<id>.md`, then `--score <dir>` for recall and
false-positive rate. Not run in this milestone.

## 6. Risks

| Risk | Mitigation |
|---|---|
| Host detection from env misses a host (daemon path has no host env) | Unknown host gets the text, never loses a guideline; pointers only when sure |
| Keyword tags misfile a section | Review mode takes every section; budget keeps it small |
| Skill-installed check gives false "not installed" for plugin skills | `plugin:name` and non-Claude hosts answer "unknown", so the brief says nothing |
| Benchmark references are synthetic | Self-test only proves the scorer and case set; the model run is the real number |
