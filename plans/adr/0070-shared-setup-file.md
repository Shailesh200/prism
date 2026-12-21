# ADR-0070: `prism.setup.json` is the one shared setup file

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-21 |
| Decision makers | Owner, Architect |
| Related milestones | M-104 |
| Supersedes | — |

## Context

Everything a user customises in Prism (lenses, habits, strength, extra tools)
lived under `~/.prism`, and their agents' MCP servers, hooks and subagents
lived in each host's own files. A team could not share one setup, and cloud
agents (Claude Code on the web, GitHub Actions, the Agent SDK) start from a
clone with none of it. `.prism/` inside the repository is gitignored and, after
ADR-0054, no longer where per-repo state lives.

## Decision

One committed file at the repository root, `prism.setup.json`, version 1,
validated by a strict zod schema in `packages/shared/src/setup.ts` and
published as JSON Schema at `https://www.prismhq.in/schema/setup-1.json`.
`prism setup export` writes it; `prism setup apply` renders it into each
host's own files through Core (`setupExport`, `setupPlan`, `setupApply`,
`setupStatus`).

**Contents:** `modes.default`, custom `lenses` (definitions only), `habits`,
`guidelines` and `review` (M-103 schemas, ADR-0071), `agents`, `mcpServers`
(env values are `${NAME}` placeholders), Claude Code `hooks`, `settings`
(`strength`, `extraTools`, `tips`), `hosts`.

**Never exported:** the index, memories, review history, receipts, stats, lens
facts, finding mutes (lens overrules), absolute paths, literal secrets. The
schema is strict, so those keys cannot appear; every string goes through the
habit secret check and a machine-path check, on export and on apply, and the
refusal names the field.

**Trust:** `mcpServers` and `hooks` run code. Apply lists each command and
writes those files only with `--yes` or an interactive yes. The approved hash
covers exactly those two keys (canonical JSON) and is stored per repository in
`~/.prism/workspaces/<key>/setup-trust.json`. A change to them asks again; a
change to text parts does not. A dry run never stores approval. Hooks never
apply anything; the session hook only prints one line when the file is new or
changed since the last apply (`setup-state.json` holds the applied file hash).

**Precedence:** an item the user already has wins. Lenses and habits merge into
`~/.prism` by id; a different item with the same id is kept and reported as a
conflict. `settings.tips` is written only when the user has not set it;
`settings.strength` is the repository config (below), `extraTools` are added,
never removed. Host files keep every entry that is not the setup's: other MCP
servers, other hooks, text outside the `prism-setup` marker block.

**Repository config wording:** the per-repository config is
`~/.prism/workspaces/<key>/config.json` everywhere (indexing, strength, the
hook). A `.prism/config.json` inside the repository is no longer read.

## Options Considered

### Option A — commit `.prism/` (rejected)

- Pros: no new file.
- Cons: mixes per-machine state (index, receipts, memories) with shared intent; ADR-0054 moved it out of the repository.

### Option B — one root file rendered into host files (chosen)

- Pros: reviewable in a pull request; cloud agents read the rendered host files; one schema.
- Cons: two copies (the file and the rendered files) can drift; `prism doctor` reports it.

## Consequences

- Positive: a team and its cloud agents share one setup; executable parts are approved explicitly.
- Negative: removing an item from the file does not remove what an earlier apply wrote (apply only adds or updates).
- Follow-ups: more hosts per M-107; removal of items dropped from the file.

## Compliance

- [ ] Updates Master Plan if roadmap impacted
- [x] Linked from milestone doc
