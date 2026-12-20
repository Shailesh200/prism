# PROGRAM — The AI coding setup (M-101 … M-107)

| Field | Value |
|---|---|
| Status | **Draft — awaiting owner approval** |
| Written | 2026-12-20 |
| Follows | M-087 (its uncommitted work is committed and merged first, step 0) |
| New ADRs | ADR-0069 … ADR-0073 (one per decision below) |

## 0. Why

Prism gives the agent context before it writes. This program makes Prism the whole working setup:
the agent works in a **mode** (Dev codes, QA tests, Architect plans), repeats work through **habits**, is
checked by a **review** that follows the repo's own guidelines and any third-party review skill, and the
whole setup is **shared by a committed file**: everything a user customised, never the index.
It also closes the weak half of agent work: what happens after the agent writes.

### Owner decisions (2026-12-20)

1. Commit and merge the current M-087 work, then one milestone per group from `main`.
2. All harnesses ponytail lists: full install where the host has MCP, docs-only otherwise (§G tiers).
3. Updates: a visible notice plus a one-command upgrade. Auto-upgrade is opt-in.
4. The shared file is `prism.setup.json` at the repo root.
5. Languages: the major frontend, backend and DevOps stacks. Everything else gets the text fallback only.

### Step 0 — before M-101

- Owner approves, then commit the current M-087 working tree (daemon chunked save, 2 s index wait,
  habit limits removed, install upgrade) on `milestone/M-087-focus-reset-plan`, merge to local `main`.
- Known defect carried into M-101: the chunked snapshot save is no longer one transaction (§A1.4).

### Order

M-101 → M-102 → M-103 → M-104 → M-105 → M-106 → M-107. M-106 can start in parallel with M-103 on a
separate branch only if the owner allows two milestones in progress (today the rule is one).

---

## M-101 — Reliability: no false "index busy", habits without limits

### A1. "Index busy" in the prompt hook

**Cause (read from code, not yet profiled).** The prompt hook gives the daemon 850 ms
(`PROMPT_WORK_MS`, `packages/plugin/hooks/prism-hook.mjs:1259`) and every miss prints
"files skipped (index busy)" (`packages/shared/src/prompt-hook.ts:321-352`). Seven different causes
share that one label. On a large repo the daemon misses because parsing, graph rebuilds after each
reindex, `refreshHookSnapshot` and `repoMap` all run on the daemon's single event loop
(`packages/mcp-server/src/daemon.ts:181-238`, `packages/indexer/src/index-job.ts:208-231`).

**Work**

1. **Measure first.** Add a `PRISM_TRACE=1` timing log to `/v1/prompt` and to each daemon job
   (parse, finalize, snapshot save, `refreshHookSnapshot`, `repoMap`, graph prewarm). Record p50/p95
   on a 10k-file repo before and after. This is the acceptance number.
2. **Heavy work off the answering thread.** Run index parse + finalize and `refreshHookSnapshot` /
   `repoMap` in a `node:worker_threads` worker owned by `packages/daemon/src/pool.ts`. The worker
   writes the SQLite cache; the main thread only swaps in the new snapshot when it is done.
   SQLite WAL (`packages/indexer/src/cache/db.ts:268`) already allows reads during the write.
3. **`/v1/prompt` never waits on indexing.** Answer from `lastSnapshot` (`packages/core/src/workspace.ts:1084`)
   and the cached graphs. If no snapshot exists yet, answer `{ status: "indexing" }` at once instead of
   the 2 s `INDEX_ANSWER_MS` wait (that wait stays for MCP tools, which have time).
4. **Save in one transaction again.** `packages/indexer/src/cache/store.ts`: keep the chunked writes inside
   one transaction run in the worker (chunking no longer matters off the main thread), or write the
   `index_meta` row last. Test: kill mid-save → the next open sees the previous complete snapshot.
5. **Keep expensive repo facts across small reindexes.** Key `getDna`'s cache (`workspace.ts:1456`) on a
   hash of manifest files, not `lastIndexedAt`. Serve the previous graphs, marked stale, until the
   prewarm finishes.
6. **An honest hook.** Split `unavailable` into reasons in `prompt-hook.ts`:
   `timeout` → "Prism: index still updating, files skipped" (once per 5 min, not every prompt);
   `no-daemon` / `unreachable` → silent, and start the daemon in the background;
   `409 build mismatch` → silent, ask the daemon to exit, next prompt gets the new one;
   `5xx` → silent, logged to `~/.prism/logs`. Regenerate `prompt-hook.mjs` with `scripts/gen-prompt-hook.ts`.

**Tests.** Unit: each `unavailable` reason maps to its message. Integration: a daemon under a synthetic
5 s CPU job still answers `/v1/prompt` in < 300 ms. Crash-mid-save test (item 4).

**DoD.** On a 10k-file repo, no "busy" line in 50 consecutive prompts while editing; `/v1/prompt` p95
< 300 ms during a reindex.

### A2. Habits without a length limit

Most of it is in the M-087 diff (`packages/shared/src/habits.ts`: `.max()` removed, field escaping).
Left to do:

- Regenerate the bundled hook (`scripts/gen-prompt-hook.ts`) so the bundled schemas match.
- Remove the matching caps on custom lens fields (`packages/shared/src/lenses.ts:86-108`,
  `lens-store.ts:683`) the same way.
- Keep one soft guard: the `habits` tool warns (does not refuse) when a habit's text is over ~4k
  characters, because the whole habit is returned into the agent's context.
- Docs: `docs/guides/habits-and-skills.mdx` says there is no limit and why the soft warning exists.

---

## M-102 — Modes, commands, the `/prism` guide, tips, update notice

### B1. Sticky modes (ADR-0069)

Today the prompt hook picks a lens per prompt from its wording (`classify-prompt.mjs`, `promptLens` in
`packages/shared/src/prompt-hook.ts:131-160`), so the lens flips between prompts — including on
automatic notifications.

- A **mode** is the session's active lens: `dev` (write code), `qa` (write and run tests, find bugs),
  `architect` (plan). Stored per session in `~/.prism/workspaces/<key>/session/<sessionId>.json`.
- Set by `/prism-dev`, `/prism-qa`, `/prism-architect`, or `/prism-mode off`. Once set, the hook keeps
  it for every prompt.
- With no mode set: auto-pick on the first real prompt as today. After that, a prompt that classifies
  differently gets one suggestion line ("Looks like planning — `/prism-architect`"), not a switch.
- Skip classification on prompts that are hook/system notifications (no user text).
- **QA procedure rewrite** (`lens-store.ts:168-199`): today "find bugs, do not redesign". New: write the
  missing test first, run it, then find bugs; still no redesign.
- Each mode's procedure gets the repo guidelines for that mode (§C2).

### B2. Slash commands

Today: `prism-review`, `prism-check`, `prism-graph` in `packages/plugin/commands/`, only shipped via the
plugin pack. `prism install` writes no commands.

| Command | What it runs |
|---|---|
| `/prism` | The guide (§B3). The `prism` skill is already user-invocable as `/prism`; it gets a "when invoked with no task" section |
| `/prism-dev`, `/prism-qa`, `/prism-architect`, `/prism-mode` | Set the mode (§B1). Optional text after it is a one-off guideline (§C2) |
| `/prism-habit [name] [args]` | `habits` tool: run the named habit, or list them |
| `/prism-review [lens…] [extra instructions]` | The review (§C1) with repo add-ons (§C3) |
| `/prism-check` | Existing: guard + receipt |
| `/prism-index` | `workspace_status`, re-index if stale, print counts and freshness |
| `/prism-impact <file or symbol>` | `blast_radius` + `test_impact` |
| `/prism-delete <symbol>` | `safe_delete` |
| `/prism-overview` | `repository_overview` |
| `/prism-graph` | Existing |
| `/prism-guideline <text or path>` | Add a guideline (§C2) |
| `/prism-setup [export or apply]` | §D1 |
| `/prism-handoff` | §D3 |
| `/prism-upgrade` | §B5 |

- `packages/plugin/src/definition.ts`: extend `CommandId` and `commands[]`; add one `.md` per command in
  `packages/plugin/commands/` (same shape as today: `disable-model-invocation: true`, a short prompt
  that defers to the `prism` skill).
- `prism install` copies commands for each host that has them (Claude Code `.claude/commands/`, Cursor
  `.cursor/commands/`, Codex/Gemini/Copilot formats in M-107) in `packages/cli/src/install/hosts.ts`,
  with removal of retired commands the way skills are handled (`hosts.ts:243`).
- `pack.test.ts` and `install.test.ts` cover every command id.

### B3. `/prism` guide

New section in `packages/plugin/skills/prism/SKILL.md`: when the user invokes `/prism` with no task,
call `capabilities` and `workspace_status`, then print a short, repo-specific guide:
modes, review, habits (count saved), guidelines found, setup file present or not, three suggestions
based on what this user has not used (from `prism stats`). `capabilities` (`packages/mcp-server/src/tools/`)
gains a `suggestions` field computed from stats so every host gets the same answer.

### B4. Tips

- A tip list in `packages/shared/src/tips.ts` (new): each tip has an id, text, and an optional trigger
  (the tool just used, a file pattern just edited, a feature never used).
- The Stop hook shows at most one tip as a `systemMessage` (UI only, costs no model context), at most
  once every 3 stops, never repeated within a session, rotated across sessions (seen ids kept in the
  session file).
- Relevant first: a tip triggered by what just happened beats a random one.
- Off with `"tips": false` in `~/.prism/config.json` (`user-config.ts`) or `PRISM_TIPS=0`.
- Hosts without a UI-only message channel get no tips (no rules-text fallback; it would cost context).

### B5. Update notice and `prism upgrade`

- Move `packages/mcp-server/src/update-check.ts` to `packages/shared/src/update-check.ts`; drop the
  duplicate `compareVersions` in `packages/daemon/src/client.ts:211-246`.
- The SessionStart hook reads only the cache `~/.prism/update.json` (no network in a hook) and shows
  once per version: "Prism X.Y.Z available — run `/prism-upgrade` (or `prism upgrade`)".
- CLI prints the same line after a command, from the cache, at most once a day.
- `prism upgrade` (`packages/cli/src/commands/install.ts:400-432`): detect the package manager that owns
  the global install (npm, bun, pnpm, volta) and use it; on `EACCES` print the exact command to run
  instead of failing silently; re-link hosts; test the re-resolve path (`install-upgrade.test.ts`).
- **Opt-in auto-upgrade (ADR-0073):** `"autoUpgrade": true` in `~/.prism/config.json`. The CLI (never
  the hook or MCP server) runs the upgrade in the background at most once a day when the cache says a
  newer version exists. `PRIVACY.md` is updated in the same change.

---

## M-103 — Review that matches the repo, plus proof after the change

### C1. Review method v2 (from the ponytail study)

Prism already has the order (correct, safe, load, tested, speed, smaller code), "no concrete case, no
finding", the four-part finding and the Receipt (`packages/shared/src/code-reading.ts`). Add:

1. **Load rule** (missing today): check-then-write races, the same work in every process, memory that
   only grows, a query per item, O(n²) on big input, per-process state that must be shared. Name the
   load assumed (README, deploy config).
2. **Limit probe** in Correct: try just below and just above each limit and check against the rule the
   code follows; flag a fix in one caller while the shared function stays broken.
3. **Read further.** `CodeReadingTarget` (`workspace.ts:1853`) gains `callees` (functions the changed
   code calls) and a data-flow line (input → storage → output). On a changed signature or return
   value, the review calls `blast_radius` itself instead of writing "not measured".
4. **Re-check before reporting.** Re-read the lines; a "dead code" finding requires `safe_delete`.
5. **Shortcuts are decisions.** A `shortcut:` comment that names its limit is not a finding unless the
   load already crosses it.
6. **Smaller code** split into: delete, reuse (cite the path), standard library, not needed, merge,
   split by job. A `Lean: −N lines possible` line before the Receipt.
7. **No taste findings.** No "consider", no vague worries; explain a technical term the first time.
8. **Independent second pass** for High-risk changes: `/prism-review --deep` starts a fresh subagent
   (not a fork) with only the reading pack and a decisions list (earlier findings already ruled on).
   The author sorts each new finding as real / false positive / intended. Stops when a round finds no
   Critical or High. Where the host has no subagents, it is skipped and the Receipt says so.

The same method text moves into the skill's "Reviewing a PR or a diff" section, not only the
`guard_session` description.

### C2. Guidelines (auto and manual)

- **Auto-discovery** (new `packages/intelligence/src/guidelines/`): CONTRIBUTING*, `docs/**/style*`,
  `docs/adr/**`, `.cursor/rules/**`, `.github/copilot-instructions.md`, `.windsurf/rules/**`,
  `.clinerules/**`, CLAUDE.md, AGENTS.md, GEMINI.md, `.editorconfig`, lint/format configs (eslint,
  biome, prettier, ruff, golangci, rubocop, checkstyle, ktlint, .NET analyzers).
- Each guideline file is split into sections and each section is tagged for a mode: testing → QA,
  layering/boundaries/ADRs → Architect, style/naming/errors → Dev, all → review. Keyword-tagged, no model.
- **No double load.** Files the host already loads (CLAUDE.md in Claude Code, AGENTS.md in Codex,
  `.cursor/rules` in Cursor) are pointed to by section ("follow CLAUDE.md § Do not"), never copied.
- **Manual.** `/prism-guideline <text or path>` and `prism guideline add|list|remove`; text after a mode
  or review command is a one-off guideline for that run. Saved ones go to `prism.setup.json`
  (§D1) when present, else to `~/.prism/workspaces/<key>/guidelines.json`.
- Delivered through `lensProcedure()` (`lens-store.ts:378`) and the review brief (`instructionFor`,
  `packages/mcp-server/src/safety/lenses.ts:151`), within a fixed token budget per mode (default 600),
  most specific section first.

### C3. Review add-ons (ADR-0071)

- Schema: `review.addons: [{ skill?: string, instructions?: string, when: "always" | "lens:<id>" | "risk:high" }]`,
  stored in `prism.setup.json` or per lens (`LensDefinitionSchema`, `lenses.ts:85`).
- Prism's built-in method always runs first. Add-ons run after it, never instead of it.
- The review brief ends with: "After Prism's pass, run skill `<name>` on this pack" + the add-on's
  instructions. The agent runs the skill; Prism does not call a model (Core stays local-only).
- If the named skill is not installed, the brief says so and the review continues.
- Example in docs: an `llm-council` add-on on `risk:high`.

### C4. Plan vs finish

- `prepare_change` accepts optional `done` (acceptance points) and records the expected files it
  returned (already in prepare history, `packages/core/src/prepare-history/`).
- `guard_session` lists each acceptance point with the evidence the agent gives, and flags changed
  files outside the plan. An unanswered acceptance point makes the verdict NOT PROVEN.

### C5. Proof for every stack

The Stop hook already runs the checks a change reaches (`packages/checks/src/scoped.ts`,
`resolveVerifyPlan` in `verify.ts:253`), but scoped test runs only exist for vitest, jest and bun;
go, cargo and pytest run whole suites.

- `TestRunnerId` gains `pytest`, `go`, `cargo`, `junit-maven`, `junit-gradle`, `dotnet`, `rspec`,
  `phpunit`, each with its "run these test files/packages" argv.
- Static checks for those stacks when present: `mypy`/`ruff`, `go vet`, `cargo check`, `tsc`, `terraform validate`,
  `hadolint` (only if on PATH, never installed by Prism).
- The Receipt names each check and its pass/fail; a skipped check is shown, never hidden.

### C6. Error to code

- New tool mode `explore_code { trace: "<stack trace or CI log>" }` (no new tool; keeps the tool count):
  parse frames for JS/TS, Python, Go, Java/Kotlin, C#, Ruby, PHP, Rust; map to indexed symbols; return
  the recent commits on those lines (git blame, local), owners, and the blast radius.
- CLI: `prism explain --trace <file|->`.

### C7. Review benchmark

- `benchmarks/review/` (new): 30 seeded diffs from real open-source repos, each with one planted bug
  (un-named caller, off-by-one at a limit, race, dead export, missing test on new branch, secret).
- Each case has a good and a bad reference; a self-test must pass before any model call.
- Score recall and false-positive rate of `/prism-review` with and without C1. Target recorded before
  work starts; reported in `docs/benchmarks/`.

---

## M-104 — Shareable setup, parallel agents, handoff

### D1. `prism.setup.json` (ADR-0070)

**What is in it** (everything a user customised; nothing derived from the code):

```jsonc
{
  "$schema": "https://www.prismhq.in/schema/setup-1.json",
  "version": 1,
  "modes":      { "default": "dev" },
  "lenses":     [ /* custom lens definitions, no facts or history */ ],
  "habits":     [ /* habit definitions */ ],
  "guidelines": [ { "text": "…", "modes": ["qa"] }, { "path": "docs/style.md" } ],
  "review":     { "lenses": ["architect", "qa"], "addons": [ { "skill": "llm-council", "when": "risk:high" } ] },
  "agents":     [ { "name": "reviewer", "description": "…", "model": "sonnet", "tools": ["Read", "Grep", "mcp__prism__*"], "mode": "qa", "prompt": "…" } ],
  "mcpServers": { "linear": { "command": "npx", "args": ["…"], "env": { "LINEAR_KEY": "${LINEAR_KEY}" } } },
  "hooks":      [ { "event": "Stop", "command": "…" } ],
  "settings":   { "strength": "…", "extraTools": [], "tips": true },
  "hosts":      ["claude", "cursor", "codex"]
}
```

**Never in it:** the index, memories, review history, receipts, stats, lens facts, finding mutes,
absolute paths, literal secrets.

- Schema: `packages/shared/src/setup.ts` (zod, `.strict()`, literal `version`), JSON Schema generated next
  to `packages/shared/src/generated/` and published with the website.
- Core: `prism.setupExport()` / `prism.setupPlan()` / `prism.setupApply()` in `packages/core`; the CLI and
  MCP only call Core.
- `prism setup export [--out]`: read lenses (`lens-store.ts`), habits (`habits.ts`), user config, the
  user's own non-Prism MCP and hook entries from detected hosts. Every string goes through the habit
  secret check (`habits.ts:87-141`); literal env values become `${NAME}`; absolute paths are refused
  with a message naming the field.
- `prism setup apply [--dry-run] [--host x] [--yes]`: render into each host's own files with the
  installer's writers (`hosts.ts`: `setJsonKey`, marker blocks, files):
  - Claude Code: `.claude/agents/<name>.md`, `.claude/skills/<habit>/SKILL.md`, `.claude/commands/`,
    `.mcp.json`, `.claude/settings.json` hooks (merge via `hook-config.ts`, keeps non-Prism hooks).
  - Cursor: `.cursor/rules/prism-*.mdc`, `.cursor/mcp.json`, `.cursor/hooks.json`.
  - Codex: `AGENTS.md` block, `.codex/config.toml` block.
  - Others per M-107.
  - Lenses and habits merge into `~/.prism` by id; a user item with the same id wins and the conflict
    is printed.
  - Second apply changes nothing (marker blocks are hashed). `--dry-run` prints the diff.
- **Trust.** `mcpServers` and `hooks` run code. `apply` lists each command and needs `--yes` or an
  interactive yes; the approved content hash is stored in `~/.prism/workspaces/<key>/setup-trust.json`.
  A changed file asks again for the executable parts; text parts (lenses, habits, guidelines) apply
  without asking.
- `prism doctor` reports drift between the file and what is applied.
- SessionStart: if `prism.setup.json` exists and is not applied (or changed), one line:
  "This repo has a Prism setup — run `/prism-setup apply`".
- **Cloud and remote agents** need nothing extra: they clone the repo, read the files `apply` wrote
  (commit them), or run `prism setup apply --yes` in their setup script. Documented with Claude Code
  on the web, GitHub Actions and the Agent SDK (`settingSources: ["project"]`).
- `.prism/` stays gitignored; the shared file is at the root on purpose.
- The leftover wording that says repo-local `.prism/config.json` (`prism-home.ts:113,135`) is fixed
  in this milestone so there is one meaning of "repo config".

### D2. Parallel agents

- The daemon keeps a claims table per repo: `{ sessionId, worktree, files[], since }`, filled from
  `prepare_change` (expected files) and from edits seen by the PostToolUse hook; expires after 30 min
  without activity.
- `prepare_change` adds a warning when another live session claims a file in the pack.
- `guard_session` flags files changed here that another session also changed (likely conflict).
- Worktrees of the same repo share one daemon entry (keyed by the git common dir).
- Loopback only; no new network.

### D3. Handoff notes

- The Stop hook (and `/prism-handoff`) writes `~/.prism/workspaces/<key>/handoff/<sessionId>.md`: what
  changed, the last verdict and what is unproven, decisions made (from the session's review records),
  next steps if the agent listed any. Built from data Prism already has; no model call.
- The next SessionStart in the same repo shows the latest handoff in one line with a path to read.
- Before the host compacts the conversation (PreCompact hook where the host has it), the same note is
  written so the summary can point to it.
- `prism handoff --share` writes it to a path the user picks (for a teammate); never committed by default.

---

## M-105 — Learning, setup benchmark, fewer tools

### E1. Learning from outcomes

- On SessionStart and `prism index`, scan new git history (local) for reverts and fix commits that touch
  lines a previous Receipt called SHIP (receipts are stored with file + line ranges).
- Record a miss against the file and the lens; files with misses get a "past miss" reason in
  `prepare_change` and raise review risk.
- `prism review-comments import <file>` (optional): import exported PR review comments (JSON from
  `gh api`, run by the user) and turn repeated ones into lens facts. Prism makes no network call itself.

### E2. Setup benchmark

- `prism bench setup`: run a small suite of seeded tasks in a throwaway copy of the repo with the
  current setup and with a baseline, reusing the M-098 A/B harness and the C7 review cases.
- Output: a before/after table saved under `~/.prism/workspaces/<key>/bench/`. It costs model tokens, so it
  always asks first and prints the estimate.

### E3. Fewer tools by default

- From `prism stats`, suggest turning off tools unused for 30 days in this repo
  (`extraTools[]` / a new `disabledTools[]` in user config, `packages/mcp-server/src/tool-registry.ts`).
- Never turns tools off by itself; suggestions show in `/prism` and `prism doctor`.

---

## M-106 — Major frontend, backend and DevOps languages (ADR-0072)

Today only TypeScript/JavaScript are parsed (`packages/analyzer/src/typescript-plugin.ts`, `oxc-parser`).
Stack detection already recognises most stacks (`packages/intelligence/src/stack/packs.ts`,
`package-roots.ts`), so this milestone is about parsing and resolving.

### F1. Parser

- One generic plugin on `web-tree-sitter` (WASM; no native build, so `npm -g` works on locked-down
  machines) implementing the existing `LanguagePlugin` SPI (`packages/analyzer/src/types.ts`).
- Per language: a grammar `.wasm` plus a query file (`symbols.scm`, `imports.scm`, `references.scm`).
  Adding a language is data, not code.
- Grammars load lazily, only for languages present in the repo.
- Size budget: record the package size before/after; grammars ship in the published package.

### F2. Languages and what "supported" means

| Group | Languages / files | Symbols | Imports resolved by | Tests mapped by |
|---|---|---|---|---|
| Frontend | TS/JS (done), Vue / Svelte / Astro (script block → existing oxc plugin), CSS/SCSS/Less (`@import`, `@use`) | yes | existing TS resolver | existing |
| Backend | Python | yes | package roots + `src/` layout + relative imports | `test_*.py`, `*_test.py`, conftest |
| | Go | yes | `go.mod` module path + package dirs | `*_test.go` same package |
| | Java, Kotlin | yes | package → directory, Maven/Gradle source sets | `src/test/**`, `*Test` |
| | C# | yes | `.csproj` ProjectReference + namespace → files | `*.Tests` projects |
| | Rust | yes | `mod` tree + workspace crates | `#[cfg(test)]`, `tests/` |
| | Ruby | yes | `require_relative`, Zeitwerk naming | `spec/**`, `test/**` |
| | PHP | yes | PSR-4 from `composer.json` | `tests/**`, `*Test.php` |
| DevOps | Dockerfile, docker-compose | stages, services | `COPY`/`ADD` paths, `build.context` | — |
| | Terraform / HCL | resources, modules, variables, outputs | `module.source`, `var.`/`module.` refs | — |
| | Kubernetes YAML, Helm, Kustomize | resource kind/name | `values.yaml` keys, `resources:` lists | — |
| | GitHub Actions, GitLab CI | jobs, steps | scripts and actions referenced, `paths:` filters | — |
| | Shell | functions | `source`/`.` paths | — |

DevOps edges go through the existing soft-impact layer (`packages/intelligence/src/dependency/soft-impact-parsers.ts`),
so "what breaks if I change `scripts/deploy.sh`" names the workflow that runs it.

### F3. Fallback for every other language

- A text plugin: symbols from definition-like lines, imports from import-like lines, plus git co-change.
- Every answer carries a `confidence: "parsed" | "text"` field; `coverageLimitations` says which files
  were text-only.

### F4. Auto-configure

- `prism start` and `/prism` report detected languages, package managers, test runners and checks, and
  what each will use (C5).
- No user config needed; `prism.setup.json` can override a runner command.

### F5. Proof

- One fixture repo per language under `packages/analyzer/fixtures/` with a known caller/test graph;
  tests assert symbols, edges and the test mapping.
- `prepare_change` / `blast_radius` / `test_impact` integration tests on a Python, Go, Java and
  Terraform fixture.
- Index time and memory on one real repo per language recorded in `docs/benchmarks/`.

---

## M-107 — Every harness ponytail lists

### G1. Tiers

| Tier | Hosts | What Prism installs |
|---|---|---|
| Existing, extended | Claude Code, Cursor, Codex, opencode | Claude: `marketplace.json` so `/plugin marketplace add` works. Cursor: hooks (`.cursor/hooks.json`), commands, skills, user-scope rule. Codex: hooks, skills, `.codex-plugin`, project `.codex/config.toml` |
| 1 — MCP + rules (+ hooks where the host has them) | Gemini CLI, Qwen Code, Windsurf, Kiro, Copilot CLI, Copilot in VS Code, Cline, Amp, Factory Droid | MCP entry in the host's config, rules/steering file, commands/skills where supported |
| 2 — needs a new writer | Zed (JSONC), Kilo (JSONC, reuses the opencode shim), Goose (YAML) | Same as tier 1 after a JSONC writer (comment-preserving) and a YAML writer |
| 3 — docs only | Jules, Junie, Aider, Devin, Kimi, Grok, Hermes, Pi, OpenClaw, Qoder, Antigravity, CodeBuddy | `AGENTS.md` block via `prism install agents-md`, and a docs page with the manual MCP snippet |

Every config path is checked against the host's current docs before its writer is written; the
check is noted in the PR.

### G2. Places each host touches

1. `packages/cli/src/install/hosts.ts`: `INSTALL_HOSTS`, `HOST_MARKERS`, a writer, the install switch,
   uninstall file kinds.
2. `packages/cli/src/commands/install.ts`: usage, labels, `RECEIPT_HOSTS`; `doctor.ts`, `start.ts`.
3. Tests: `install.test.ts`, `hook-health.test.ts`, `install-command.test.ts`, `install-upgrade.test.ts`, `start.test.ts`.
4. `packages/plugin/src/definition.ts` + `scripts/build-pack.ts`: manifests (`.codex-plugin`,
   `.github/plugin`, `gemini-extension.json`, `marketplace.json`); `pack.test.ts`.
5. `packages/cli/README.md`, `packages/mcp-server/README.md`, `AGENTS.md`, `docs/start/install.mdx`.
6. Website: `apps/website/lib/agents.ts` (`AgentSlug`, `AGENTS` — feeds `/install`, `/install/[agent]`,
   `llms.txt`), `components/ui/agent-logo.tsx`, `lib/mcp-install.ts`, the hand-written lists in
   `app/benchmarks/page.tsx` and `content/posts/2-0-0.mdx`.
7. `prism setup apply` (D1) learns each host's file layout at the same time.

### G3. Proof

An install matrix test per host in a temp `$HOME` (write, re-run is a no-op, uninstall leaves nothing).
A manual smoke run in each tier-1 host, recorded in the milestone doc.

---

## ADRs to write

| ADR | Decision |
|---|---|
| 0069 | Modes are sticky per session; auto-pick only suggests after the first prompt |
| 0070 | `prism.setup.json`: contents, what is never exported, trust and precedence |
| 0071 | Review add-ons layer on top of the built-in method, never replace it; the agent runs them |
| 0072 | Language support through tree-sitter WASM queries with a text fallback and a confidence field |
| 0073 | Auto-upgrade is opt-in and CLI-only; PRIVACY.md change |

## Risks

| Risk | Mitigation |
|---|---|
| Worker-thread index changes break the daemon on some platforms | Behind `PRISM_INDEX_WORKER=0` escape hatch for one release; the install matrix runs on macOS, Linux, Windows |
| Grammar WASM files grow the npm package | Size recorded per grammar; lazy load; drop a grammar that is not worth its size |
| Import resolution in new languages is wrong and makes blast radius look precise when it is not | `confidence` field on every answer; fixture repos per language |
| `prism.setup.json` becomes a way to run code from a cloned repo | Executable parts need a confirmation tied to the content hash |
| Tips feel like nagging | Rate limits, relevance first, one setting to turn off |
| Host config paths change | Each writer cites the doc checked; `prism doctor` reports unknown layouts instead of writing |
| Scope is large | One milestone at a time, each with its own DoD and owner review |
