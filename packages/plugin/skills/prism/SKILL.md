---
name: prism
description: "Prism's local index of this repository. Use before editing, renaming or deleting unfamiliar code, to orient in a new repo, to review a PR or diff, to pick a lens, or to run a saved habit."
---

# Prism

Prism answers from a local, resolved dependency graph, not from whichever
files happen to be open. The user cannot see tool output: say what you found
in a line or two, and cite paths.

## `/prism` with no task: the guide

Call `capabilities` and `workspace_status`, then print a short guide for this
repository, one line each:

- Index: fresh or stale, counts, last indexed.
- Modes: `/prism-dev` (write code), `/prism-qa` (test first, then bugs),
  `/prism-architect` (plan); `/prism-mode off`. A mode stays for the session.
- Review: `/prism-review [lens…] [instructions]`, `/prism-impact`, `/prism-check`.
- Habits: how many are saved (`habits` with no name lists them); `/prism-habit`.
- Guidelines: whether `/prism-guideline` rules exist for this repo.
- Setup file: whether `prism.setup.json` is at the repository root.
- Three suggestions: the `suggestions` field of `capabilities` (features this
  user has not used yet), as given.

## Before an edit

A `Prism · prepare` block in context already holds the files, signatures, line
anchors, tests and the command to run them. Use it; do not call
`prepare_change` again for the same task. Otherwise call `prepare_change` with
the task. For a body it did not include, call `graph` with `mode: "symbol"` and
`body: true`.

Skip both for code you already read this session and for local edits: a
comment, a string, a body with no signature change.

## Before renaming, deleting or changing an export

`blast_radius` (or `rename_impact`, `safe_delete`) on the symbol or file. It
lists the dependents that must move together; grep misses re-exports and
aliased imports. Say whether the change is contained or far-reaching. If
something still depends on a file you meant to delete, say so and let the
user choose. Never invent a dependent it did not report.

## After the edit

`test_impact` gives the tests the change reaches and the exact command
(`run[].command`, from `run[].cwd`). Run those, not the whole suite. Prism
never runs tests for you. `guard_session` before you finish says which changed
files no test reaches.

## An unfamiliar repository

One `repository_overview` call, then answer in your own words. If you see
`PRISM_INDEX_REQUIRED`, wait briefly and retry instead of reading at random.

## Reviewing a PR or a diff

1. Get the change (your GitHub tools for a named PR). Call `guard_session`
   with `review: true`, and `base` set to the PR's base branch, or no
   arguments for the working tree. Do not review from the raw diff alone or
   ask for a file list.
2. Read its per-path reach, tests, risk and `lensFindings` before forming an
   opinion. `blast_radius` on a changed export if you need its callers.
3. For a PR description, `guard_session` with `review: true` and
   `format: "prDescription"`. You write the prose. Never write "tests passed"
   unless `verification.lastReceipt` says `proven`.
4. Write the review from `reading` by the method below, then follow
   `reading.guidelines`, then run each line of `reading.addons` (add-ons run
   after Prism's pass, never instead of it). "Contained to the module it
   touches" is a real outcome.
5. Post, approve or move a ticket only when the user asked for that specific
   action, through the editor's own connectors. Prism holds no third-party
   credentials; if none is connected, give the review as text.

The review method (generated from Prism's code; do not edit by hand):

<!-- prism:review-method:start -->
- Read each named file, then the callers, callees and tests listed with it. A caller that is not listed was not measured.
- Read in this order: correct, safe, load, tested, speed, then smaller code. Say whether this is one person or many at once, and judge load against that.
- Correct: a wrong result, a crash, an empty or last-item case, a caller this change breaks.
- Limit probe: for each limit (a size, a count, a date, an index, a retry cap), try the value just below and just above it and check the result against the rule the code follows. A fix in one caller while the shared function stays broken is a finding.
- Follow the data: use each target's dataFlow line (where the input comes from, where it is stored, where it goes out) and read the callees the change relies on.
- On a changed signature or return value, call blast_radius on it yourself and read what it lists. Do not write "not measured" for a caller you can measure.
- Safe: injection, a missing check on outside input, a secret, a write that can lose data.
- Load: a check-then-write race (two requests read, both write), the same work done in every process, memory that only grows, a query per item in a loop, O(n²) work on big input (work that grows with the square of the input size), per-process state that must be shared across processes. Name the load you assumed and where it comes from (README, deploy config).
- Tested: new risky logic with no test that fails when it breaks.
- Speed: a big slowdown is Low or High. A small repeated cost is a Nit.
- Smaller code, each finding marked as one of: delete (dead code), reuse (cite the path of the helper that already exists), standard library, not needed, merge (two that do one job), split by job. Prefer a change that deletes code.
- A `shortcut:` comment that names its limit is a decision, not a finding, unless the load already crosses that limit.
- Every finding needs a concrete case: this input leads to this wrong result. No case, no finding. No taste findings: no "consider", no vague worry. Explain a technical term the first time you use it.
- Before reporting, re-read the lines each finding cites. A dead-code finding needs safe_delete or a search of the whole tree, not one file.
- Write what the change does in two or three sentences, then the finding count. Do not put a Receipt on that line.
- Group findings as Critical, High, Low, and Nit. Bold each group title. Number findings straight through. Leave empty groups out.
- Bold each finding title, then the path. Under it, an unordered list: This code, Breaks when, Change, and Left as is.
- Critical: a wrong result, a security hole, lost data, or a change that does the opposite of what it is for.
- High: an edge that can happen, new risky logic with no test that fails when it breaks, or behavior that will not hold at the real load.
- Low: a duplicate, a slower path, or a bounded case that does not change the outcome for the way this code is used.
- Nit: a line that can go, a name, or a comment.
- Notes already on this pack are proven. Keep them. Do not soften a Critical.
- After the findings, one explanation line and no Receipt label. Then one line for what was not opened.
- Before the Receipt, one line: `Lean: −N lines possible`, the lines the smaller-code findings would remove (0 when none).
- End with one Receipt only: the verdict, then the cheapest check or fix when it is not SHIP. NO-SHIP if any finding is Critical. NOT PROVEN if any finding is High. Otherwise SHIP.
- Do not print risk scores.

For a high-risk change, or `/prism-review --deep`:

- Second pass: start a fresh subagent (not a fork, so it has none of your reasoning). Give it only this reading pack and a decisions list: each earlier finding and how it was ruled (real, false positive, intended).
- Sort each new finding it reports as real, false positive, or intended, and add it to the decisions list. Run another round until one finds no Critical or High.
- Where this host has no subagents, skip the second pass and say so in the Receipt line.
<!-- prism:review-method:end -->

## Lenses

Prism injects one lens per session (Architect for a feature, plan or PR; QA
for tests and bugs; Dev for a daily fix; a lens the user names wins). A mode
(`/prism-dev`, `/prism-qa`, `/prism-architect`) keeps that lens for the whole
session; text after the command is a rule for the session. Follow its
procedure until the task is done. `guard_session` with `review: true` checks the
change against it. Manage lenses with `prism lens` in a terminal.

## Habits

A habit is a routine the user saved. Call `habits` with its name (no name
lists them; `found: false` → offer `near` and stop). Do each step in order
with your own connected tools for its `source`, applying `filter`; if a source
is not connected, say so and go on. Never ask for tokens or keys. Write the
result in `output.format`, following `output.template`. Each habit is a
skill file in `~/.prism/skills`; users manage them with
`prism habit add|edit|remove`, so do not edit those files yourself.

## Job workers

A Prism job worker's tools answer against the host checkout, not its
worktree. Structural questions are the same either way; read your own files
for code you just wrote.
