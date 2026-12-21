# ADR-0069: Modes are sticky per session

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-20 |
| Decision makers | Owner, Architect |
| Related milestones | M-102 |
| Supersedes | — |

## Context

The prompt hook picked a lens per prompt from its wording (`promptLens` in
`packages/shared/src/prompt-hook.ts`). A session flipped between Dev, QA and
Architect as the wording changed, including on host notifications that carry
no user text. Users asked for one working mode per session.

## Decision

A **mode** is the session's active lens (`dev`, `qa`, `architect`), stored in
`~/.prism/workspaces/<key>/session/<sessionId>.json`. `/prism-dev`, `/prism-qa`,
`/prism-architect` and `/prism-mode <mode|off>` set it; the prompt hook reads the
command itself (it knows the session id), and `prism mode` / `review_with
action=mode` set it from a terminal or a host without a prompt hook (the last
active session in the workspace, else `default`). Once set, every prompt keeps
it; its procedure goes out once per mode and guideline. With no mode, the
first real prompt auto-picks as before; later prompts that read like another
lens get one suggestion line per lens, never a switch. Host notifications
(`<task-notification>`, `[SYSTEM NOTIFICATION`, empty text) are not classified.

## Options Considered

### Option A — Sticky mode per session (chosen)

- Pros: predictable; the user decides; no flip on notifications.
- Cons: one file per session; a terminal command must guess the session.

### Option B — Keep per-prompt choice, only dampen flips

- Pros: no new state.
- Cons: still flips; the user cannot pin a way of working.

## Consequences

- Positive: QA mode can write and run a test before hunting bugs (new QA procedure).
- Negative: `prism mode` without `--session` targets the session active last.
- Follow-ups: M-103 adds the repo guidelines for each mode to its procedure.

## Compliance

- [x] Linked from milestone doc (M-102)
- [x] Package README updated (`packages/cli/README.md`: `prism mode`, `prism guideline`)
