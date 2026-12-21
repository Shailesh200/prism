# M-106 — Backend languages

| Field | Value |
|---|---|
| Status | **In Review** |
| Branch | `milestone/M-106-languages` (from `main` 9e7ada1, main merged in since) |
| Depends on | M-109 Verified (text fallback, `confidence`, `default-plugins.ts`) |
| Unlocks | — |
| Packages | `packages/analyzer`, `packages/intelligence`, `packages/shared`, `packages/core` (tests), `scripts/publish-npm.mjs`, `docs/benchmarks`, `plans/` |

## 1. Goal

Python, Go, Java, Kotlin, C#, Rust, Ruby and PHP repos get the same graph TS/JS repos get: symbols with
visibility, resolved imports, and tests mapped through the graph, so `blast_radius`, `prepare_change`,
`graph`, `safe_delete` and `test_impact` answer for them (`PROGRAM_ai-setup.md` §M-106: F1, F2 backend rows,
F5 for those languages). ADR-0072.

## 2. In scope

| Item | Detail |
|---|---|
| F1 parser | `packages/analyzer/src/tree-sitter-plugin.ts`: one generic `LanguagePlugin` on `web-tree-sitter` 0.25 (WASM). Each language is `packages/analyzer/languages/<id>/` with `grammar.wasm` + `LICENSE` (from the grammar's npm package, MIT), `language.json` (extensions, visibility rule) and `symbols.scm` / `imports.scm` / `references.scm`. Grammars load on the first file of their language. Registered in `default-plugins.ts` before the DevOps and text fallbacks |
| Visibility | Python `_name` private; Go capitalised; Java/C# `public`/`protected`; Kotlin not `private`/`internal`; Rust `pub`; PHP not `private`/`protected`; Ruby all public. Exports = visible symbols |
| F2 resolution | `packages/intelligence/src/dependency/languages.ts`, wired into `buildDependencyGraph`. Python: package roots (`pyproject.toml`/`setup.*`, `src/`, `lib/`), relative imports, `from pkg import submodule`, conftest.py above each test. Go: `go.mod` module path → package dir, narrowed to files declaring the names used; same-package edges; `_test.go` → its package. Java/Kotlin: package + type → file (source sets need no config), wildcard and static imports, same-package edges. C#: `using` namespace → files, enclosing namespaces, `.csproj` `ProjectReference` visibility. PHP: namespace + class, PSR-4 from `composer.json` (`autoload` and `autoload-dev`), same-namespace edges. Rust: `mod` tree, `crate::`/`self::`/`super::`, brace lists, workspace crates by package name, crate roots from `[lib]`/`[[bin]] path`. Ruby: `require_relative`, `require` under `lib/`/`app/`/`spec/`/`test/`, Zeitwerk constant → file |
| Test paths | `packages/shared/src/test-paths.ts`: `conftest.py`, `*_spec.rb`, `*Test(s).java/kt/cs/php` (capital T), `*.Tests/` / `*.UnitTests/` projects |
| Language support | `SUPPORTED_SOURCE_EXT` covers the eight languages (receipts no longer list them as not analysed; Prepare ranks them). Unused-export findings stay TS/JS-only (the knowledge graph resolves through TS imports only) |
| Cache | `EXTRACTION_VERSION` 5 so cached text-fallback rows are re-parsed |
| Publish | `scripts/publish-npm.mjs` copies every folder in a package's `files` beside `dist` (analyzer: `languages`) |
| F5 proof | One fixture repo per language in `packages/analyzer/fixtures/languages/<lang>/`. `tree-sitter-plugin.test.ts` (symbols, imports, exports per language), `languages.test.ts` (Rust `[[bin]]` roots, JVM external imports), `packages/core/src/languages.integration.test.ts` (edges, `test_impact` for all eight, `blast_radius` + `prepare_change` on Python/Go/Java, setup report `parsed`). Real-repo numbers: `docs/benchmarks/languages.md` |

## 3. Out of scope

- Frontend SFC/CSS, DevOps rows, text fallback, `confidence`, auto-configure (M-109).
- Terraform integration test (M-109 owns DevOps).
- Cross-file reference resolution in the knowledge graph for these languages (follow-up; unused-export findings are TS/JS only until then).
- Rust `#[cfg(test)]` inline test modules as test targets (the file is not a test path).

## 4. DoD

- [x] Each In scope item done and covered by a test or a recorded check
- [x] `verify:milestone` green (run in stages under load, 2026-12-21: unit 1,519 + integration 377 pass; plugin hook and core handoff timing tests failed only under load average ~25 and passed alone and on rerun)
- [x] `plans/PROGRESS.md` row updated
- [x] Owner review → commit → merge → Verified → snippet

## 5. Verification

`bun run verify && bun run scripts/check-test-layers.mjs && bun run test:integration && bun run docs:reference && bun run docs:check && bun run docs:build && bun run scripts/check-plan-progress.mjs && bun run scripts/check-publish-exports.mjs && bun run scripts/check-mcp-start.mjs`.

Package size (tarball built by `stagePackage` + `packTarball`, same tree with and without `languages/`):
`@prismapp/mcp-server` 1,593 KB → 2,769 KB compressed (12.3 → 28.3 MB staged); `@prismapp/cli` 1,897 KB → 3,072 KB
(14.2 → 30.2 MB staged). Plus the `web-tree-sitter` npm dependency, 5.8 MB unpacked. Each tarball holds 32
language files (8 grammars + 24 queries).

## 6. Risks

| Risk | Mitigation |
|---|---|
| A grammar misparses valid code (Kotlin: class header, newline, `private constructor(`) | Extraction keeps everything outside the error node and the file is flagged with a warning diagnostic; recorded in the benchmark page and ADR |
| Same-package/namespace edges by name over-connect | Edges need a declared type/function name the file references; package imports are narrowed to files declaring a used name |
| WASM memory growth on large repos | Each tree is deleted after extraction; one parser per language |
| Other milestones touch `default-plugins.ts`, `language-support.ts`, `test-paths.ts`, `migrations.ts` | Merged with main after M-109; small, additive edits |
