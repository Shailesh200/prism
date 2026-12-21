# Scripts

| Script | Purpose |
|---|---|
| `verify-milestone.sh` | Runs `bun run verify:milestone` |
| `check-publish-exports.mjs` | Named `@repo-prism/*` imports in dist must exist on the dependency; `--against-npm` refuses publishing a consumer against a skipped npm dependency that lacks those names |
| `check-mcp-start.mjs` | Loads compiled `dispatch-hub` + `mcp-server` and completes an MCP `initialize` over stdio |
| `publish-npm.mjs` | Publishes `@prismapp/cli` and `@prismapp/mcp-server`, with the other libraries packed inside |
| `release-paths.mjs` | Says whether a push changed package code (npm publish) or the website and docs (site deploy). READMEs do neither |
| `check-plan-progress.mjs` | Validates `plans/PROGRESS.md` Hard Rules |
| `bench/run.mjs` | Index/operation wall-time benchmarks (M-035) |
| `bench/review/review-bench.mjs` | Review benchmark (M-103): 12 seeded diffs, one planted bug each. `--selftest` (in `verify:milestone`) checks the case set with no model; `--prompt <id>` prints a case for an agent; `--score <dir>` scores saved transcripts (`<id>.md`) for recall and false-positive rate |
| `bench/agent-orientation.ts` | Agent orientation savings with/without Prism (M-063) |

See [`../plans/VERIFICATION.md`](../plans/VERIFICATION.md).
