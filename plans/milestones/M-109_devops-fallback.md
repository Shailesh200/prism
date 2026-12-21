# M-109 — DevOps and frontend files, text fallback, auto-configure

| Field | Value |
|---|---|
| Status | **In Review** |
| Branch | `milestone/M-109-devops-fallback` (from `main` `9e7ada1`, main merged in) |
| Depends on | M-087 Verified; reuses M-108 `resolveStackChecks` |
| Unlocks | M-106 (tree-sitter languages register ahead of the text fallback) |
| Packages | `packages/analyzer`, `packages/intelligence`, `packages/core`, `packages/shared`, `packages/mcp-server`, `packages/cli`, `plans/` |

## 1. Goal

Prism answers about the files around the TypeScript: single-file components, stylesheets, Dockerfiles, compose, Terraform, Kubernetes, Helm, CI workflows and shell, and every other source language at an honest `text` confidence. `prism start` and `capabilities` say what was detected and what will be used. Program `PROGRAM_ai-setup.md` §M-106 F2 (frontend + DevOps rows), F3, F4.

## 2. In scope

| Item | Detail |
|---|---|
| SFC plugin | `analyzer/src/sfc-plugin.ts`: `.vue` / `.svelte` / `.astro` script blocks and Astro frontmatter masked in place (offsets kept) and parsed by Oxc (`parseOxcSource`); template tags naming an imported binding are references; a default export is added |
| Stylesheets | `intelligence/src/dependency/soft-impact-devops.ts`: `@import` / `@use` / `@forward`, extensionless, `_partial`, `_index`, `~pkg` → workspace package. A TS `import "./x.css"` was **not** an edge before; `assetImportEdges` now adds one for any relative import of a non-parsed file |
| DevOps symbols | `analyzer/src/devops-plugin.ts` (fallback, detect by path): Dockerfile stages, compose services, Terraform resources/data/modules/variables/outputs/locals, workflow and GitLab jobs, Helm values keys, Kubernetes `Kind/name` |
| DevOps edges | Soft edges: compose build/env_file/bind mounts/extends/configs; Terraform `module.source`, `var.`/`module.`/`local.`/resource refs within a module dir; Kustomize resources/components/patches/generators; Helm `.Values.x` → `values.yaml`; `uses: ./action`, GitLab `include: local`; CI `run:` bare script names. Dockerfile COPY/ADD and `paths:` filters were already there |
| Text fallback | `analyzer/src/text-plugin.ts`: definition-like and import-like lines; path imports (`from .x`, `require_relative`, `#include "x"`, `source`) become `./` specifiers the shared resolver follows. Shell is read here |
| Registry | `LanguagePlugin.fallback`: claims no extensions, consulted by `detect()` after every extension owner, in order (`createDefaultPlugins`: typescript, sfc, noop, devops, text). Cache rows are re-analysed when the owning plugin changes |
| `confidence` | `withParseConfidence` stamps `blast_radius`, `prepare_change` and `graph` with `confidence: "parsed" \| "text"` and a `coverageLimitations` line naming text-only files. The plan §4.6 language refusal (`languageGate`) is removed |
| Auto-configure | `workspace.getSetupReport()`: languages with file count and confidence, package manager, test runners, frameworks, checks (`resolveVerifyPlan` + M-108 `resolveStackChecks`) and missing checks. Shown by `prism start` / bare `prism` and returned as `capabilities.setup` |

## 3. Out of scope

- Python, Go, Java, Kotlin, C#, Rust, Ruby, PHP parsing (M-106; its plugins win over the text fallback by extension).
- The receipt's "not analysed" language list (receipts still say NOT PROVEN for non-TS changes).
- `prism.setup.json` runner overrides; benchmarks per language.

## 4. DoD

- [x] Each In scope item done and covered by a test (`m109-plugins.test.ts`, `soft-impact-devops.test.ts`, `devops-fallback.integration.test.ts`, `start.test.ts`, `language-support.test.ts`)
- [x] Integration: a script run by a workflow names the workflow in `blast_radius`; a Terraform module names its caller
- [x] `verify:milestone` green (see §5)
- [x] `plans/PROGRESS.md` row updated
- [ ] Owner review → commit → merge → Verified → snippet

## 5. Verification

`bun run verify && bun run scripts/check-test-layers.mjs && bun run test:integration && bun run docs:reference && bun run docs:check && bun run docs:build && bun run scripts/check-plan-progress.mjs && bun run scripts/check-publish-exports.mjs && bun run scripts/check-mcp-start.mjs`. Fixture: `packages/intelligence/fixtures/m109-devops`.

Run 2026-12-21: format, build, lint, typecheck green; unit tests 1,449 passed (analyzer 32, shared 410, intelligence 215, core 109, cli 229, mcp-server 143, plugin 59, indexer 28, impact 65, daemon 31, checks 44, website 56, test-support 18, graph-engine 9, navigation 5); integration analyzer 1, shared 4, indexer 8, core 107, mcp-server 75, cli 145. The chained `test:integration` run was SIGTERMed (exit 143, no failing test) while other worktrees ran suites; core, mcp-server and cli were rerun alone and passed. `plugin` hooks timing test ("daemon busy … inside 1 s") failed once under load and passed alone. docs:reference/check/build, plan-progress, publish-exports, mcp-start ok.

## 6. Risks

| Risk | Mitigation |
|---|---|
| More files are now `analyzed` (YAML in CI/k8s paths, `.tf`, Dockerfiles, other languages) | Only path-matched DevOps files and known source extensions; lockfiles and plain YAML stay unsupported |
| Text answers read as precise | `confidence: "text"` and a `coverageLimitations` line on every answer that touches them |
| HCL and YAML symbols are line-based | `shortcut:` comments; the soft edges use the `yaml` parser (new dependency of `intelligence`, already in the tree) |
