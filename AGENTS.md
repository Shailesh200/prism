# AGENTS.md — Working on Prism

This repository is **Prism**: local context and change checks for coding agents (formerly working name RepoPulse).

## Source of truth

1. [`plans/00_MASTER_DEVELOPMENT_PLAN.md`](./plans/00_MASTER_DEVELOPMENT_PLAN.md)
2. Active milestone doc under `plans/milestones/`
3. [`plans/PROGRESS.md`](./plans/PROGRESS.md)

If code and plan disagree, **stop and reconcile the plan** before continuing.

## Hard Rules (mandatory)

- Never implement product code before the Master Plan is approved **and M-000 (architecture docs) is Verified**.
- **Never create git commits until the owner explicitly approves** (e.g. “approve”, “commit”, “approve M-XXX”). Keep changes uncommitted until then.
- One active milestone at a time.
- One milestone = one Git branch.
- Never develop on main.
- Never stack milestone branches.
- Never merge without owner approval.
- Never push unless owner explicitly asks.
- Every milestone must pass the complete verification suite.
- Every merge to main must leave the repository buildable.
- Every milestone must update the Master Plan progress.
- After a milestone is committed and merged to `main`, **always share a short snippet** with the owner of what changed (bullets: APIs, packages, ADRs/plan notes). Keep it brief.

## Architecture rules

- All user-facing surfaces consume **`@repo-prism/core`** for **analysis**.
- Prism holds no third-party credentials. Connectors belong to the agent window; Prism discovers what is there and composes with it (ADR-0049). Do not add an OAuth flow to Prism.
- Do not reimplement analysis inside extensions or MCP tools.
- Prefer smaller milestones; do not expand scope without owner approval.
- New architectural choices require an ADR in `plans/adr/`.
- Privacy default: no network calls for core analysis.
- Agent hosts: `prism install` writers live in `packages/cli/src/install/hosts.ts` (`INSTALL_HOSTS`). Each writer cites the host doc its config path was checked against; a new host gets a writer, an entry in `hosts-matrix.test.ts`, `docs/start/install.mdx` and `apps/website/lib/agents.ts`. Hosts with no MCP file are docs-only (`prism install agents-md`).

## Branch convention

```text
milestone/M-XXX-short-name
```

## Verification

```bash
bun run verify:milestone
```

## What Prism is / is not

- **Is:** repository intelligence, maps, graphs, impact analysis, MCP tools for agents
- **Is not:** an AI coding assistant / LLM product

## When unsure

1. Read the active milestone DoD
2. Check architecture docs: `plans/architecture/` (after M-000)
3. Check Open Questions: `plans/OPEN_QUESTIONS.md`
4. Ask the owner before inventing scope
