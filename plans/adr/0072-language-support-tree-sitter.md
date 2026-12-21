# ADR-0072: Backend language support via tree-sitter WASM grammars and query files

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-21 |
| Decision makers | Owner, Architect |
| Related milestones | M-106 (this), M-109 (text fallback, `confidence`) |
| Supersedes | — |

## Context

Prism parsed only TypeScript/JavaScript (oxc). Python, Go, Java, Kotlin, C#, Rust, Ruby and PHP repos got
no graph, so `blast_radius`, `test_impact` and `prepare_change` could not help there. Prism installs with a
plain `npm -g` on locked-down machines, so a parser that needs a native build per platform is not an option,
and Core analysis must not touch the network (grammars cannot be downloaded at run time).

## Decision

One generic `LanguagePlugin` on `web-tree-sitter` (WASM). Each language is a folder in
`packages/analyzer/languages/<id>/`: the grammar's prebuilt `grammar.wasm` and `LICENSE` (copied from the
grammar's own npm package), `language.json` (extensions, visibility rule) and three queries
(`symbols.scm`, `imports.scm`, `references.scm`). Adding a language is adding a folder. Grammars load on the
first file of that language. Import resolution per language lives in
`packages/intelligence/src/dependency/languages.ts` and feeds the existing dependency graph, so every graph
tool works unchanged. Files no parser owns go to M-109's text fallback, which marks answers
`confidence: "text"`; the tree-sitter languages answer `confidence: "parsed"`.

## Options Considered

### Option A — `web-tree-sitter` + per-language prebuilt `.wasm` (chosen)

- Pros: no native build; one runtime on Node ≥ 24 and Bun; grammars MIT; queries are data.
- Cons: +14 MB of grammars in the package; WASM trees must be freed by hand; grammar bugs are inherited
  (the Kotlin grammar misparses a class header followed by `private constructor(` on the next line).

### Option B — native `tree-sitter` Node bindings

- Pros: faster parse.
- Cons: node-gyp / prebuild per platform and Node ABI; the failure mode `better-sqlite3` already shows.

### Option C — `tree-sitter-wasms` bundle

- Pros: one dependency for every grammar.
- Cons: 52 MB unpacked for languages we do not use; Unlicense; versions lag the grammars.

### Option D — regex extraction per language

- Pros: tiny.
- Cons: that is the M-109 text fallback; not good enough for symbols, visibility and imports.

## Consequences

- Positive: eight backend languages parsed with symbols, visibility, imports and references; their tests map
  through the graph.
- Negative: published tarballs grow ~1.2 MB compressed / ~14 MB unpacked, plus the `web-tree-sitter`
  dependency (5.8 MB unpacked).
- Follow-ups: the knowledge graph (`semantic/build.ts`) still resolves references through TS imports only,
  so unused-export findings are limited to TS/JS; Rust `#[cfg(test)]` inline tests are not mapped as tests.

## Compliance

- [ ] Updates Master Plan if roadmap impacted
- [x] Updates package README(s) if API impacted (no public API change; analyzer exports added)
- [x] Linked from milestone doc

## Notes

Grammar versions: tree-sitter-python 0.25.0, tree-sitter-go 0.25.0, tree-sitter-java 0.23.5,
@tree-sitter-grammars/tree-sitter-kotlin 1.1.0, tree-sitter-c-sharp 0.25.0, tree-sitter-rust 0.24.0,
tree-sitter-ruby 0.23.1, tree-sitter-php 0.24.2 (all MIT). Benchmarks: `docs/benchmarks/languages.md`.
