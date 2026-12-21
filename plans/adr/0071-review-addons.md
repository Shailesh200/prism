# ADR-0071: Review add-ons layer on top of the built-in method

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-20 |
| Decision makers | Owner, Architect |
| Related milestones | M-103 |
| Supersedes | — |

## Context

Teams want their own review steps (a council of models, a security skill, a
changelog check) alongside Prism's review. If an add-on could replace Prism's
method, a review would no longer mean the same thing from one repo to the next,
and Core would be tempted to call a model to run it, which breaks the
local-only rule (AGENTS.md).

## Decision

A review add-on (`{ skill?, instructions?, when: always | risk:high | lens:<id> }`,
from `prism.setup.json` `review.addons` or a custom lens's `addons`) only ever
runs after Prism's built-in pass. Core selects the add-ons and appends lines to
the review brief (`reading.addons`); the agent runs them. Prism never calls a
model and never runs the skill. A skill Prism can see is missing is named in the
brief and the review goes on.

## Options Considered

### Option A — Add-ons replace or reorder the method

- Pros: full control for the repo.
- Cons: a "SHIP" stops meaning the same thing; the proven notes and Receipt
  rules could be skipped.

### Option B — Add-ons run after the method, by the agent (chosen)

- Pros: the method and Receipt stay fixed; Core stays local; any host with
  skills can run them.
- Cons: Prism cannot prove an add-on actually ran.

### Option C — Core runs the add-on

- Pros: Prism could record the result.
- Cons: a model or network call in Core.

## Consequences

- Positive: repos extend review without forking the method.
- Negative: add-on output is not verified by Prism.
- Follow-ups / migrations: M-104 owns the full `prism.setup.json` schema; it
  must keep the `review.addons` item shape defined in
  `packages/shared/src/repo-guidance.ts`.

## Compliance

- [ ] Updates Master Plan if roadmap impacted
- [ ] Updates package README(s) if API impacted
- [x] Linked from milestone doc

## Notes

Docs example: an `llm-council` add-on on `risk:high` in
`docs/guides/review-a-pr.mdx`.
