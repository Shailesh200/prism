# M-108 — Proof after the change

| Field | Value |
|---|---|
| Status | **In Review** |
| Branch | `milestone/M-108-proof` (from `main` `9e7ada1`) |
| Depends on | M-087 Verified |
| Unlocks | M-103 C1/C2/C3/C7 (review) can rely on the plan check and stack proof |
| Packages | `packages/checks`, `packages/core`, `packages/shared`, `packages/mcp-server`, `packages/cli`, `docs/reference`, `plans/` |

## 1. Goal

After a change, the agent and the owner see proof that fits the repo: the acceptance points the
agent set are each answered with evidence, every stack's tests run scoped to the change (not only
vitest/jest/bun), and an error pasted from a log points straight at the code and the commits that
touched it. Serves `PROGRAM_ai-setup.md` M-103 items C4, C5, C6 (moved into their own milestone).

## 2. In scope

| Item | Detail |
|---|---|
| C4 Plan vs finish | `prepare_change` takes `done: string[]`; stored with the prepare history (`core/src/prepare-history`, `LastPrepareSummary.done`). `guard_session` takes `evidence: string[]` (same order) and returns `plan` (`PlanCheckSchema`, shared): each point evidenced/missing, `outsidePack` (changed non-test files the pack did not name), `verdict` `met`/`not_proven`, `proof` naming the cheapest proof. The run used is the newest with `done` since the session start. Tool descriptions updated (Receipt is NOT PROVEN when `plan.verdict` is not_proven). |
| C5 Scoped proof for every stack | `packages/checks/src/stacks.ts` `resolveStackChecks()`: project found from manifests (pyproject/pytest.ini/setup.cfg/tox.ini/conftest.py, go.mod, Cargo.toml `[package]`, pom.xml, build.gradle(.kts), .sln/.csproj, Gemfile+spec/, composer.json+phpunit.xml). Test runners `pytest`, `go`, `cargo`, `junit-maven` (`./mvnw` first), `junit-gradle` (`./gradlew` first), `dotnet`, `rspec`, `phpunit` added to `TestRunnerId`, each scoped to convention-mapped tests or packages/crates, falling back to the project suite. Static checks when on PATH: `ruff`/`mypy` (when configured), `go vet`, `cargo check`, `terraform validate` (initialised dirs with changed `.tf`), `hadolint` (changed Dockerfiles). The receipt runs them (`runStackChecks` in `mcp-server/src/safety/receipt.ts`), re-runs failures in the baseline copy, counts a file proven when its project's test step passed, and shows a new `skipped` check status with its reason (rendered as `Skipped` in text and markdown; `absent` is now shown too). |
| C6 Error to code | `core/src/trace.ts`: frame parser for V8 (JS/TS), Python, Go, Java/Kotlin, C#, Ruby, PHP, Rust, CI-log timestamps stripped; path match by root or longest suffix over indexed + `git ls-files`; enclosing indexed symbol by line; `git log -L` commits (local, first 10 in-repo frames); blast radius of the innermost in-repo frame. `PrismWorkspace.traceToCode(text)`, DTO `TraceToCodeSchema` (shared). `explore_code {trace}` (no new tool) and `prism explain --trace <file|->`. |

## 3. Out of scope

- C1/C2/C3/C7 of M-103 (review method, guidelines, add-ons, benchmark): another milestone.
- Graph-based test mapping for non-TS languages: needs M-106 parsers. `shortcut:` comment in `stacks.ts`.
- Owners per frame (program text mentions owners): not done; commits carry the author.
- The hand-written stop-hook renderer (`prism-hook.mjs` `renderReceiptLite`) shows only the headline; skipped rows appear in the full receipt.

## 4. DoD

- [x] C4: `prepare-last.test.ts` (persist, evidence, session pick), `tools/guard.test.ts`
- [x] C5: `checks/src/stacks.test.ts` (12 fixture cases, injected PATH and runner, no toolchain), `safety/receipt-stacks.test.ts` (proven / failed / skipped shown / structural waits)
- [x] C6: `core/src/trace.test.ts` (each language + CI log + outside-the-repo), `trace.integration.test.ts` (real index + git), CLI `explain --trace` integration case
- [x] `docs:reference` regenerated
- [ ] `verify:milestone` green (see §5)
- [x] `plans/PROGRESS.md` row added
- [ ] Owner review → merge → Verified → snippet

## 5. Verification

`bun run verify:milestone`. Manual: `pbpaste | prism explain --trace -` in a repo; `prism explain --trace ci.log --json`.

## 6. Risks

| Risk | Mitigation |
|---|---|
| Convention test mapping misses tests or names a wrong one | Falls back to the whole project suite when no test file is found; mapping is file-name only until M-106 |
| A stack suite is slow and eats the receipt's 95 s | Same per-step and total deadline as the JS checks; a cut check reads `timeout` |
| `terraform validate` needs providers | Only runs where `.terraform/` exists; otherwise skipped with "run terraform init" |
| Basename-only trace paths match the wrong file | Longest suffix wins; frames keep the trace's own file text |
