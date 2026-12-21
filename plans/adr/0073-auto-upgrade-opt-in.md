# ADR-0073: Auto-upgrade is opt-in and CLI-only

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-20 |
| Decision makers | Owner, Architect |
| Related milestones | M-102 |
| Supersedes | — |

## Context

Users miss new releases: the update notice went only to the MCP server's
stderr. The owner decided (2026-12-20) on a visible notice plus a
one-command upgrade, with automatic upgrade opt-in. `PRIVACY.md` promised the
update check never installs anything.

## Decision

The MCP server stays the only place that asks npm (once a day, cached in
`~/.prism/update.json`). The session hook and the CLI read only that cache
and show "Prism X.Y.Z available — run `/prism-upgrade` (or `prism upgrade`)":
the hook once per version, the CLI once a day. With `"autoUpgrade": true` in
`~/.prism/config.json`, the `prism` CLI — never a hook or the MCP server —
starts `prism upgrade` in a detached process at most once a day when the cache
names a newer version. `prism upgrade` uses the package manager that owns the
global install (npm, bun, pnpm, Volta) and, on a permission error, prints the
exact command to run.

## Options Considered

### Option A — Opt-in, CLI only (chosen)

- Pros: nothing installs by default; a hook or server never changes the
  binary it runs from; one switch.
- Cons: users who never run the CLI only get the notice.

### Option B — Auto-upgrade by default

- Pros: everyone current.
- Cons: breaks the privacy promise; surprises users; risky mid-session.

## Consequences

- Positive: a visible notice everywhere, a one-command upgrade.
- Negative: `PRIVACY.md` now says "never by default; only with autoUpgrade".
- Follow-ups: none.

## Compliance

- [x] `PRIVACY.md` updated in the same change
- [x] Linked from milestone doc (M-102)
