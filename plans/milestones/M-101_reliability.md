# M-101 — Reliability: no false "index busy", habits without limits

| Field | Value |
|---|---|
| Status | **In Review** |
| Branch | `milestone/M-101-reliability` (from `main` 9e7ada1, `main` merged in after M-102/M-103/M-105/M-108) |
| Depends on | M-087 Verified |
| Unlocks | M-102 … M-107 (program `PROGRAM_ai-setup.md`) |
| Packages | `shared`, `indexer`, `intelligence`, `core`, `daemon`, `mcp-server`, `plugin`, `docs`, `scripts/bench` |

## 1. Goal

The prompt hook stops telling the user "index busy" for reasons that are not a busy index, the daemon keeps
answering while it reindexes a large repo, the index cache can no longer be left half-written, habits have no
length limit, and a docs-only change is never NO-SHIP because of an unrelated repo-wide check (program §A1–A3).

## 2. In scope

| Item | Detail |
|---|---|
| A1.1 Measure | `PRISM_TRACE=1` prints `prism-trace: <step> <ms>` for `/v1/prompt`, every daemon route and tool call, `index.parse`, `index.save`, `daemon.index`, `daemon.reindex`, `daemon.prewarm`, `daemon.hook_snapshot`, `daemon.repo_map` (`trace`/`traced` in `@repo-prism/shared/events`). Bench: `scripts/bench/prompt-during-reindex.mjs` (numbers below). |
| A1.2 Off the answering thread | Hook snapshot and repo map run on a `node:worker_threads` worker (`mcp-server/src/daemon-worker.ts`) over the saved snapshot (`openCachedRepository` in core); `PRISM_INDEX_WORKER=0` keeps them in-thread. Parsing yields every 20 ms (`index-job.ts` `mapPool`). Two O(n²) paths found by profiling fixed: PageRank's dangling-node loop (`intelligence/map/build.ts`) and `lineAtOffset` rescanning the file per symbol (`shared/source-slice.ts`). |
| A1.3 Never wait | `/v1/prompt` answers `{status: "indexing"}` at once when the workspace has no index (`DaemonTool.whenIndexing`); MCP tools keep the 2 s wait. Prompts use the last snapshot whose graphs are built (`prepareChange({allowStale})`, marked `indexStale`). |
| A1.4 Atomic save | `saveSnapshot` writes in one transaction again, `index_meta` last. Payload serialisation (the slow part) runs before it in yielding chunks; the transaction never spans a yield, since a second connection in the same process waiting on the lock would block the holder (the concurrency integration test caught this). Tests: failure mid-save and a connection closed mid-save both leave the previous complete snapshot. |
| A1.5 Manifest key | `getDna`/frameworks cache keys on a hash of manifest files (`manifestKey`), not `lastIndexedAt`. Previous graphs served stale until prewarm (A1.3). |
| A1.6 Honest hook | `unavailableCause()` splits `unavailable`: `timeout` / indexing / late answer → "index still updating, files skipped", once per 5 min per workspace; `no-daemon` / `unreachable` → silent, daemon started in the background; `build-mismatch` → silent, an older daemon is asked to exit (only by a newer client); `5xx` → silent, `prompt.server_error` event. Bundles regenerated. |
| A2 Habits | Overrule notes on lenses lose their 500-char cap (the other lens field caps went in M-087); the `habits` tool adds a `warning` over 4000 characters; guide says there is no limit and why the warning exists. |
| A3 Receipt blame | A change made only of docs/media (`isDocOrAssetPath`) runs no code checks. A check that also fails on the baseline is `caused` only when its output names a new failing file or more failures; output that cannot be compared (absolute paths of the baseline copy, unparsed runners) was falling through to `caused` — now `already-failing`. |

## 3. Out of scope

- Moving Prepare's graph build (prewarm) off the main thread: its result is the main thread's in-memory graph cache. It is the main remaining cause of slow prompts (below).
- Caps on lens *review records* (`LensReviewRecordSchema` subject/reasoning/override note): machine-written records, not lens fields.

## 4. DoD

- [x] A1.1 trace + bench, numbers recorded
- [x] A1.2 worker + `PRISM_INDEX_WORKER=0`; integration test: a 3 s job on the worker, the daemon thread's timer gap stays under 300 ms (`daemon-worker.integration.test.ts`); parse-yield test (`index-job.test.ts`)
- [x] A1.3 `/v1/prompt` answers "indexing" in < 300 ms during a held first index (`daemon.test.ts`)
- [x] A1.4 crash/failure-mid-save tests (`store.test.ts`)
- [x] A1.5 manifest-keyed frameworks cache
- [x] A1.6 each reason's mapping unit-tested (`shared/src/prompt-hook.test.ts`), bundles regenerated
- [x] A2 lens note cap removed, habits warning + test, docs
- [x] A3 docs-only and baseline-also-fails tests (`receipt.integration.test.ts`)
- [ ] DoD from the program: `/v1/prompt` p95 < 300 ms during a reindex on 10k files — **not met** (see §5)
- [x] `plans/PROGRESS.md` row (In Review)

## 5. Verification

Bench: `bun run build && PRISM_TRACE=1 node scripts/bench/prompt-during-reindex.mjs` (generated 11,811-file fixture,
edits every 1.5 s for 20 s, then 25 s quiet; probe every 150 ms; Node 24.18.1; machine shared with other agents,
load average 15–21).

| `/v1/prompt` | Before (9e7ada1) | After |
|---|---|---|
| Samples answered in 45 s | 3 | 38 |
| While editing p50 / p95 | 845 / 1018 ms (2 samples) | 559 / 744 ms |
| After edits p50 / p95 / max | 74 594 ms (1 sample: blocked by repo map) | 608 / 7724 / 7724 ms |
| All p50 / p95 / max | 1018 / 74 594 / 74 594 ms | 566 / 4249 / 7724 ms |

Traces before: `repo_map` 58.9 s and hook snapshot 10 s on the daemon thread; after: both on the worker. Remaining
slow answers coincide with `daemon.prewarm` (0.4–6.7 s of graph building on the daemon thread after each quiet
period) and Prepare itself (~0.5 s at 10k files under this load). Next step: build Prepare's graphs incrementally
or answer `/v1/prompt` from the worker.

`verify:milestone` (split pipeline, Node 24.18.1): `verify` green — unit tests 1404 passed (shared 420, intelligence 209,
cli 184, mcp-server 145, core 109, impact 65, plugin 56, website 55, checks 44, indexer 31, daemon 31, analyzer 23,
test-support 18, graph-engine 9, navigation 5); `check-test-layers` ok; integration 337 passed (cli 145, core 99,
mcp-server 80, indexer 8, shared 4, analyzer 1; cli rerun alone after another agent's `pkill -f vitest` killed it
mid-run, exit 143); `docs:reference`, `docs:check` (41 pages), `docs:build`, `check-plan-progress`,
`check-publish-exports`, `check-mcp-start` ok.

## 6. Risks

| Risk | Mitigation |
|---|---|
| The worker's snapshot (from SQLite) can trail the in-memory one by a reindex | Snapshot and map are rewritten on the next quiet period; both are hints, not answers |
| The transaction itself is synchronous (~tens of ms for an edit, longer for a first index) | Only prepared inserts run in it; serialisation is outside and yields |
| `already-failing` on an uncomparable baseline could hide a real new failure | Only when the baseline fails too and no new failing file can be parsed; parsed new files still read `caused` |
