# Changelog

Notable changes to Prism. This file is for people who use Prism; the commit
history is for people who work on it.

Prism follows [semantic versioning](https://semver.org). The version below is
shared by everything that ships together — the VS Code and Cursor extensions,
the `prism` CLI, the `prism-mcp` server, and the Core SDK they all call. They
move as one because they are one build; a mismatch between them has never been
a supported configuration.

## Unreleased

## 2.1.1 — Usage counts from the hooks

- The agent hooks now count sessions, what each prompt got (files, "index still updating", nothing), the final stop verdict and which `/prism…` slash command ran. Hooks only append fixed words to `~/.prism/pulse-queue.jsonl`; the MCP server checks every line against a fixed list and sends counts at most every 10 minutes. No code, paths, prompts, repo names or session ids. `PRISM_PULSE=0` turns it off and the queue is deleted.

## 2.1.0 — Modes, review that follows your repo, a shareable setup, 16 agents

- **Modes.** `/prism-dev` writes code, `/prism-qa` writes and runs tests, `/prism-architect` plans. The mode stays for the session; Prism only suggests a switch.
- **Slash commands.** `/prism` (a guide to your own setup), `/prism-habit`, `/prism-review`, `/prism-index`, `/prism-impact`, `/prism-delete`, `/prism-overview`, `/prism-guideline`, `/prism-setup`, `/prism-handoff`, `/prism-upgrade`. `prism install` writes them for Claude Code and Cursor.
- **Review.** Checks load (races, a query per item, memory that only grows), probes just below and above each limit, reads the functions a change calls, and re-checks before it reports. `--deep` adds a second pass by a fresh agent. Repo guidelines (CONTRIBUTING, ADRs, agent rule files, lint configs) are found automatically; add your own with `prism guideline add`. Review add-ons run a skill such as `llm-council` after Prism's pass, never instead of it.
- **Share your setup.** `prism setup export` writes your lenses, habits, guidelines, review add-ons, subagents, MCP servers and hooks to `prism.setup.json`, with secrets turned into `${ENV}` placeholders. `prism setup apply` writes it into each agent's own files and asks before anything that runs code. The index and your history are never in it.
- **16 agents.** `prism install` sets up Claude Code, Cursor, Codex, opencode, Gemini CLI, Qwen Code, Windsurf (Devin), Kiro, Copilot CLI, Copilot in VS Code, Cline, Amp, Factory Droid, Zed, Kilo Code and Goose. `prism install agents-md` covers the rest.
- **Languages.** Python, Go, Java, Kotlin, C#, Rust, Ruby and PHP are parsed. Vue, Svelte, Astro, CSS, Dockerfiles, compose, Terraform, Kubernetes, Helm and CI files are linked. Anything else gets a text fallback, and answers say whether they were parsed or read as text.
- **Proof after the change.** The stop hook runs only the affected tests for pytest, Go, Cargo, Maven, Gradle, .NET, RSpec and PHPUnit. `prepare_change` takes acceptance points and `guard_session` checks them. `prism explain --trace` maps a stack trace or CI log to code.
- **Fewer surprises.** "Index busy" says so at most once every 5 minutes, and stays silent when the daemon is missing or older than the plugin. The index save is one transaction again. A change to docs only no longer fails on unrelated checks. Habits have no length limit.
- **Also.** Tips under the receipt (off with `"tips": false`), an update notice at session start, `prism upgrade` with npm, bun, pnpm or Volta (opt-in `"autoUpgrade": true`), handoff notes between sessions, a warning when two agents edit the same file, learning from reverted changes, `prism bench setup`, and `prism tools` to turn off tools you never use.
- **Usage ping.** Events now carry the Prism version and the agent that ran them, and the MCP server reports `mcp_start` once per connection. Still no code, paths or prompts; `PRISM_PULSE=0` turns it off.

## 2.0.3 — Review a pull request

- `prism review https://github.com/owner/repo/pull/1` reviews that pull request from the checkout Prism already indexed, and posts a sticky comment that includes the receipt.
- Every MCP tool is on, including receipt. Opening or switching a repo indexes it.
- A usage ping records the command or tool name and whether it worked. It does not include code, paths, or prompts. `PRISM_PULSE=0` turns it off.
- `prism habit edit` accepts `--template`, `--step`, `--output`, and `--description` without `$EDITOR`. A habit template has no length cap.

## 2.0.2 — One install entry

- A hand-written MCP entry starts `@prismapp/mcp-server` with no version, so npx takes the latest release. `PRISM_EXTRA_TOOLS=receipt` on that same entry turns on the receipt tool.

## 2.0.1 — Install names

- READMEs on GitHub and npm name the packages `@prismapp/cli` and `@prismapp/mcp-server`. Install with `npm install -g @prismapp/cli`.

## 2.0.0 — Prepare, lens review and receipts

Prism 2.0 is local software intelligence that catches what your coding agent missed. It gives the agent the right files before it edits, then checks the change. Everything runs on your machine. This is a clean break from 1.x.

### Start

- **`npm i -g @prismapp/cli && prism start`** installs Prism for the agents it finds (Claude Code, Cursor, Codex, opencode), indexes the repo, prints the top of the map and shows what to try. `prism install` does the same per host. The CLI ships the matching MCP server and hook pack; the versions move in lockstep.
- Install records what it writes, and uninstall removes exactly that. Installing over 1.x removes 1.x data; valid custom lenses and config keys are kept.
- Hooks stay current after an upgrade. When a release changes Prism's hooks, the next Claude Code session updates Prism's own entries in `settings.json`, keeps your other hooks and writes a backup next to the file. If Prism's entries were edited by hand, Prism leaves them and prints one line with the `prism install` command to run. `prism doctor` shows the same check, and `prism doctor --fix` applies the update.
- New `prism stats` and `prism doctor --fix`. `prism doctor --surfaces` lists every Prism entry each host can see.
- `prism strength full|lite|off` sets how much the hooks do.

### Before the edit

- **Prepare**: the automatic file list holds at most 3 files Prism is sure of, with nearby tests and one run command. Files that changed in the same commits are ranked into that list.
- The prompt hook runs in one Node process, inside the 1 s budget, with the same behaviour for Claude Code, opencode and the daemon-off path.
- `graph` gains `map` and `symbol` modes; `prism graph map` prints a compact repo map.

### After the edit

- **Receipts** put the verdict first: SHIP, NOT PROVEN (with the cheapest command that would prove it) or NO-SHIP. Checks run your typecheck, lint and the tests the change reaches.
- **Review** is `guard_session` with `review: true`. Findings say what, where, how to fix it, and the risk if you skip it.
- **Lenses** are shared by every repository, with nine data-backed checks and custom trigger phrases. `prism review --lens <name>` prints one lens's checks (✓ passed, △ unproven, ✗ failed) with evidence.
- `test_impact` returns a ready command for each package. Blast radius works per symbol, and type-only imports no longer count as cycles.

### Agents

- New `habits` tool and `prism habit` command for saved routines. Prism stores the steps; your agent runs them.
- One `prism` skill replaces five earlier ones: prism-review-pr, prism-safe-change, prism-onboard, prism-lens and prism-habits.
- Every tool takes `maxTokens` (200–12,000).

### Removed

- The 1.x VS Code and Cursor extensions, app-shell, playground, Dispatch, and the 1.x tool names and environment variables.

## 1.12.0 — Agent-native: Prepare, Guard

Cuts 1–3 of the agent-native program. One loop: prepare, edit, this repo’s checks, Guard, findings that stay open until a re-scan. Still local. No Prism account. Not an LLM product.

### Intelligence

- **Honest lists** — `search_symbols` and other list tools return a real `totalCount`. A cut list sets `truncated: true`.
- **Honest edges** — import / call / feature edges carry `measured` | `heuristic` | `inferred`. Inferred is not load-bearing until you open the file.
- **True refs** — two symbols with the same name stay `ambiguous`. They are not merged.
- **`prepare_change`** — one call before you edit: pack, reuse, House Style, notes, work order. Paths and names only — never file bodies. CLI: `prism prepare`.
- **`guard_session`** — rank this session’s dirty files (working tree minus `preExistingChanges`) by blast. Flags duplicates, orphans, boundary crossings.
- **Findings loop** — unused export, duplicate implementation, wrapper. `queue_finding` starts a job. Resolved only when a re-scan drops the fingerprint.
- **Living AGENTS.md** — `prism agents-md generate` writes only `~/.prism/workspaces/<key>/agents.md`. `--check` fails stale claims. Never written into git.
- **Working set** — files, symbols, decisions, neighbors so a compacted chat or job resume does not rediscover context.
- **Work order** — in-scope, off-limits (generated/vendor), needs-sign-off. Advisory unless an Accepted ADR arms the write veto.
- **`remember`** can attach a fact to a symbol or path; a rename moves it.

### Console

- **Iris** (`#/iris`) no longer mounts the repository map. Facts + last Prepare for the selected repo.
- Findings **Fix with teammate** uses the same payload as `queue_finding`.
- Pulse finding count is the open count from health history, not finished jobs.
- Verify chip is **—** when this repo has no checks — never Failure from a missing `typecheck`.

### Dispatch

- After a teammate stops, Prism runs **this repository’s checks** (typecheck / lint / test families that exist, or Go / Cargo / pytest). Empty plan → skipped / **—**.
- `start_job` injects the Prepare pack, reuse, House Style, and work-order off-limits when Iris is indexed. Still no file bodies. Worker still has no shell.

### MCP

- New tools: `prepare_change`, `guard_session`, `queue_finding`, `list_findings`, `agents_md`, `working_set`, `work_order`.
- Keep `@latest`. Reload MCP after this publish.

### CLI

- `prism prepare`, `prism agents-md generate|check`, `prism findings list|mute`.

Keep `@latest`. `@repo-prism/dispatch@1.12.0`, `@repo-prism/dispatch-hub@1.12.0`, `@repo-prism/mcp-server@1.12.0`, `@repo-prism/shared@1.3.0`, `@repo-prism/indexer@1.0.3`, `@repo-prism/intelligence@1.1.0`, `@repo-prism/core@1.1.0`, `@repo-prism/host-session@1.2.0`, `@repo-prism/cli@1.1.0`, and Prism extension `1.1.0`. Engine packages that did not change stay `@1.0.1` (analyzer, graph-engine, impact, navigation, repository-map).

See docs: Iris, Prepare a change, Guard a session, Findings.

## 1.11.1 — Skills history and Pulse meter

### Console

- Published skills have version history (view, revert, delete, compare). Edit can **Update Skill** with teammate instructions.
- Generate Skill shows Generating.. and Watch/Cancel on one line.
- Dashboard Type filter lists Custom job, child jobs, and playbooks. Pulse shows jobs even when the checkout is not in the registry.
- Pulse meter keeps pause as its own step. The status pill and notch match the last step. Running and paused bars are the same height as done, failed, and cancelled.
- Worked time excludes paused time. Historical pauses stay solid amber; hatch only on the live pause.

### Dispatch

- Skill snapshots live under `~/.prism/dispatch/skills/<name>/versions/`.

### MCP

- Keep `@latest`. Reload MCP after this publish. Logs: `prism-mcp 1.11.1: workspace …`.

Keep `@latest`. `@repo-prism/dispatch@1.11.1`, `@repo-prism/dispatch-hub@1.11.1`, `@repo-prism/mcp-server@1.11.1`, `@repo-prism/shared@1.2.2`, `@repo-prism/indexer@1.0.2`, `@repo-prism/core@1.0.2`, engine packages `@1.0.1` (analyzer, graph-engine, impact, navigation, intelligence, repository-map), and `@repo-prism/host-session@1.1.18`.

## 1.11.0 — Global jobs, Wake, and Spectrum

### Console

- Jobs live under `~/.prism` (ADR-0054). Legacy `{repo}/.prism/dispatch/jobs.json` files are migrated. The dashboard no longer drops jobs whose checkout left the registry.
- First-load migrate writes the global store before retiring leftovers, and recovers from `jobs.json.migrated` if that write never landed.
- Wake shows Dispatch and Spectrum separately, with Close and Escape back to Dashboard.
- Select repository lists every registered checkout, so switching after the first pick works.
- Skills drafts save when you leave the editor, not on every name keystroke.
- Trees keeps a short cache so switching tabs does not re-scan git worktrees.
- Pulse treats finished work as worked, not waiting, and the Focus rail keeps Working when a job actually ran.
- Pulse cards (Stitch) show Waited / Worked / Failed / Cancelled with timestamps, accordion chevrons, and Cancel next to Start anyway or Resume.
- Footer links open **Spectrum** (maps, DNA, health) for the selected repo, and match each other in type.
- Trees, Skills, and Pulse show skeleton cards while loading, and buttons use a spinner while an action is in flight.

### Spectrum

- Indexes the Dispatch-selected repository. It no longer falls back to the Prism checkout.
- The path field is the same repository dropdown as Dispatch. Console DNA/Health links pass `?root=`. A poll cannot snap you off a repo you picked.
- Wake is the same screen as Console, with Close back to the page you were on.
- Health charts label every day in a week-long window, and axis ticks use the product font. Build history shows a spinner and a toast.

### Dispatch

- `listStoredWorkspaceRoots` unions with the hub registry so a job stays findable after the checkout leaves the registered set.

### MCP

- `prism wake` / `prism sleep` speak **Spectrum**, not Playground.
- Keep `@latest`. Reload MCP after this publish. Logs: `prism-mcp 1.11.0: workspace …`.

Keep `@latest`. `@repo-prism/dispatch@1.11.0`, `@repo-prism/dispatch-hub@1.11.0`, `@repo-prism/mcp-server@1.11.0`, `@repo-prism/shared@1.2.2`, `@repo-prism/indexer@1.0.2`, `@repo-prism/core@1.0.2`, engine packages `@1.0.1` (analyzer, graph-engine, impact, navigation, intelligence, repository-map), and `@repo-prism/host-session@1.1.18`.

## 1.10.0 — Skills, trees, and Impact

### Console

- Skills is a first-class view: grouped Prism skills live in `~/.prism`, not the repo, and Generate writes one from a brief.
- Trees shows the checkout versus linked worktrees and which job owns each.
- Focus can export a job; compose has a generate line for skill playbooks.

### Dispatch

- Workers get a short orientation so a teammate starts with repo context instead of a cold tree.
- Overlap checks keep concurrent jobs from silently stacking on the same paths.
- Skill playbook jobs write into the global skills store.

### Intelligence

- Impact is one workspace: Explain, Blast radius, and Review changes share a target. Use dirty files on every tab.
- Trends and Overview commit charts have real X/Y axes and hover, not native `title` tooltips.

### MCP

- Keep `@latest`. Reload MCP after this publish. Logs: `prism-mcp 1.10.0: workspace …`.

Keep `@latest`. `@repo-prism/dispatch@1.10.0`, `@repo-prism/dispatch-hub@1.10.0`, `@repo-prism/mcp-server@1.10.0`, `@repo-prism/core@1.0.2`, engine packages `@1.0.1` (analyzer, graph-engine, impact, navigation, indexer, intelligence, repository-map), `@repo-prism/shared@1.2.1`, and `@repo-prism/host-session@1.1.18`.

## 1.9.0 — Job graph, sleep and wake

### Console

- Focus draws an append-only job graph (Accepted → Queued → Working). Pause then resume adds a new Working node; the rail never rewinds.
- Pulse is the inbox: Live / Needs you / Settled. The extra Needs Action tab is gone.
- Related jobs is a parent/child tree with status dots and a You marker.
- Stuck jobs offer Resume; review jobs offer Keep all. Pulse left-edge colors match the graph.

### MCP

- `prism sleep` parks the Console and playground and holds the queue; `prism wake` brings both back and starts queued jobs. Confirms first if teammates are already running.
- Cursor worker state lives in `~/.prism/dispatch/agent-store`, not the repo.

### Dispatch

- Job lifecycle is append-only. Hub snapshots include it so resume draws as a new Working node, not a rewind.

Keep `@latest`. `@repo-prism/dispatch@1.9.0`, `@repo-prism/dispatch-hub@1.9.0`, and `@repo-prism/mcp-server@1.9.0`.

## 1.8.2 — Dispatch stays a teammate

### Dispatch

- **Dispatch:** a worktree job started on a PR branch now carries that branch's commits. When the branch exists only on a remote (`origin/<branch>`), Prism bases the worktree on the remote ref instead of your current HEAD, so a review teammate sees the PR and no longer falls back to editing inline.

### MCP

- **MCP:** `configure dispatchMode=auto` (and `inline`) sticks again. The setting was documented but missing from the tool schema, so the host stayed on `ask` and kept routing changes inline. You can set the mode from chat once more.

Keep `@latest`. `@repo-prism/dispatch@1.8.2` and `@repo-prism/mcp-server@1.8.2`.

## 1.8.1 — MCP start

- **MCP:** `npx @repo-prism/mcp-server` starts again. 1.8.0 imported
  `formatDuration` from `@repo-prism/shared` while the published `shared@1.1.1`
  did not export it, so the process died before handshake (`-32000 Connection
  closed`). `shared` is now `1.2.0` and ships those duration helpers.
- Keep `@latest`. `@repo-prism/shared@1.2.0`, `@repo-prism/dispatch-hub@1.8.1`,
  and `@repo-prism/mcp-server@1.8.1`.

## 1.8.0 — Fleet Console

### Console

- Pulse, Board, and List are three views of the same jobs canvas. New job is a verb on the board, not only a sentence in chat.
- Live cards show wait and work as two meters. Billed in/out lives in Focus, not on Pulse.
- Attention is the inbox for jobs that need you. A finding can hand a brief to a teammate instead of dying as a note.

### Website

- prismhq.in now leads with Dispatch, Intelligence, and Iris — theaters for DNA, blast radius, and domains, and Spectrum as the map they already share.
- Install is a vertical wizard. What's new is this magazine. Docs stay the command center.

### MCP

- The Console is another door onto `start_job`. Compose a brief, pick a playbook, default to checkout. Chat still works.
- Keep `@latest`; hop on the next Cursor/MCP start. Logs: `prism-mcp 1.8.0: workspace …`.

Keep `@latest`. `@repo-prism/dispatch@1.8.0`, `@repo-prism/dispatch-hub@1.8.0`, and `@repo-prism/mcp-server@1.8.0`.

## 1.1.17 — Shippable product

### MCP

- Dispatch is a teammate in the same `prism` server: queue a change from chat (`start_job`), watch it in the local Console, and keep connectors in the host window. Prism does not run OAuth and does not hold vendor tokens.
- A job is durable the moment it is queued. The clock starts when work starts and stops when it finishes. Dirty trees and overlap become a visible job state instead of a silent refusal.
- Workers read Prism intelligence from the Console's existing index. They cannot start jobs and they do not get a second copy of the repo in memory.
- MCP roots are retried and subscribed. You do not set `CURSOR_WORKSPACE`. `npx -y --prefer-online @repo-prism/mcp-server@latest` is the install; hop on the next Cursor/MCP start. Logs: `prism-mcp 1.1.17: workspace …`.

### CLI

- Install and day-to-day use live on one Get Started page and one Usage page — CLI, IDE, and MCP as tabs, not three sidebars.
- `prism doctor` still confirms the workspace and the index. Analysis stays local; nothing is uploaded.

### IDE

- The extension opens the same Console the agent watches: Jobs, Workflows, and Host Connectors. There is no Prism sign-in and no connect flow inside the panel.
- A job that finishes is ready for your review in the checkout (or on its branch if you asked for a worktree). Nothing is merged or pushed for you.

Keep `@latest`. `@repo-prism/dispatch@1.1.17`, `@repo-prism/dispatch-hub@1.1.17`, and `@repo-prism/mcp-server@1.1.17`.

## 1.1.16 — A job survives an older agent CLI

- **Dispatch:** an agent CLI that rejects an optional flag no longer costs you the job. A Claude Code worker died at launch on `unknown option '--forward-subagent-text'` — a flag that only enriches the console with subagent text — before touching a file. Optional flags are now dropped on one retry, and the console says which one. Flags that carry the sandbox (`--tools`, `--disallowedTools`, `--bare`) are deliberately not droppable: those still fail, but the message names the flag and the upgrade instead of printing a launcher dump.
- Keep `@latest`; hop on the next Cursor/MCP start. Logs: `prism-mcp 1.1.16: workspace …`. `@repo-prism/dispatch@1.1.16`, `@repo-prism/dispatch-hub@1.1.16`, and `@repo-prism/mcp-server@1.1.16`.

## 1.1.15 — Checkout-first jobs, Claude Code footer, configure anything

- **Dispatch:** jobs work in your own checkout by default and leave edits uncommitted — no surprise branches or commits. Ask for a branch (or run a second job alongside) and it takes a worktree; a dirty tree asks first; the review subtracts what was already yours. “Commit it” commits only the job's files. `configure` → `placement: worktree` restores the old default.
- **Dispatch:** `configure` accepts standing preferences (`preference: "standup: terse"`) applied to standup presentation; unknown setting keys are kept as preferences loudly instead of vanishing.
- **Hub:** `prism-hub statusline` prints live job state for Claude Code's statusLine footer (`--setup` prints the settings block). The jobs board gains a per-job Console with subagent work indented; `job_logs` marks subagent lines.
- Keep `@latest`; hop on the next Cursor/MCP start. Logs: `prism-mcp 1.1.15: workspace …`. `@repo-prism/dispatch@1.1.15`, `@repo-prism/dispatch-hub@1.1.15`, and `@repo-prism/mcp-server@1.1.15`.

## 1.1.14 — Claude Code workers

- **Dispatch:** jobs run on the host's own agent CLI — a Cursor agent in Cursor, a Claude Code agent (`claude -p`) in Claude Code. `configure` → `workerBackend` overrides; `PRISM_WORKER` works too.
- **Dispatch:** Claude workers reuse the machine's existing Claude Code sign-in. `prism init` checks the `claude` CLI and says what to run — never asks for a key.
- **Dispatch:** same contract on both backends: own worktree, no shell, no MCP, console (`job_logs`), stall detection, Prism-side commit + checks, review before land. Resume continues the Claude session.
- Keep `@latest`; hop on the next Cursor/MCP start. Logs: `prism-mcp 1.1.14: workspace …`. `@repo-prism/dispatch@1.1.14`, `@repo-prism/dispatch-hub@1.1.14`, and `@repo-prism/mcp-server@1.1.14`.

## 1.1.13 — Job console, stall detection, review before land

- **Dispatch:** each job keeps an append-only console. Ask “what is it doing” / “show me the logs” (`job_logs`).
- **Dispatch:** a live worker that goes quiet is stalled — chat says **no activity for N minutes** and offers resume or cancel.
- **Dispatch:** finishing is not landing. Prism still commits the job branch and runs checks; a job that changed files returns **ready for your review**. Nothing is merged or pushed for you.
- Keep `@latest`; hop on the next Cursor/MCP start. Logs: `prism-mcp 1.1.13: workspace …`. `@repo-prism/dispatch@1.1.13`, `@repo-prism/dispatch-hub@1.1.13`, and `@repo-prism/mcp-server@1.1.13`.

## 1.1.12 — Agent Dashboard Hub + worker OS CAs

- **Dispatch:** a local jobs board watches every registered repo, lists parallel teammates, and fires a desktop notification (plus a Cursor toast) when one finishes. Open **Prism: Open Agent Dashboard** or `http://127.0.0.1:17330/`. `PRISM_HUB=0` opts out.
- **Dispatch:** job workers trust OS certificate stores so they can reach Cursor behind HTTPS interception. A failed network call is spoken as a network error, not the SDK's "Network request failed".
- Keep `@latest`; hop on the next Cursor/MCP start. Logs: `prism-mcp 1.1.12: workspace …`. `@repo-prism/dispatch@1.1.12`, `@repo-prism/dispatch-hub@1.1.12`, and `@repo-prism/mcp-server@1.1.12`.

## 1.1.11 — Agent Dashboard Hub

- **Dispatch:** a local jobs board watches every registered repo, lists parallel teammates, and fires a desktop notification (plus a Cursor toast) when one finishes. Open **Prism: Open Agent Dashboard** or `http://127.0.0.1:17330/`. `PRISM_HUB=0` opts out.
- Keep `@latest`; hop on the next Cursor/MCP start. Logs: `prism-mcp 1.1.11: workspace …`. `@repo-prism/dispatch@1.1.11`, `@repo-prism/dispatch-hub@1.1.11`, and `@repo-prism/mcp-server@1.1.11`.

## 1.1.10 — Dispatch every code change by default

- **MCP:** a request to change the repo (`fix that issue`, `make this work like that`) starts a teammate without a ticket, PRD, or the words “start working on”. The agent writes the PRD itself. “Do it now” / “right here” keeps the edit inline. Combined with 1.1.9: finished jobs still commit, run typecheck/test, and may use in-process subagents.
- Keep `@latest`; hop on the next Cursor/MCP start. Logs: `prism-mcp 1.1.10: workspace …`. `@repo-prism/dispatch@1.1.10` and `@repo-prism/mcp-server@1.1.10`.

## 1.1.9 — Durable Dispatch jobs (commit, checks, subagents)

- **Dispatch:** when a teammate stops, Prism commits the job branch and runs typecheck/test. Empty work says “produced no reviewable change”; summaries cannot cite files that were never written. Write-ups under `.prism/dispatch/notes/` ship with the commit.
- **Dispatch:** in-process subagents (`task`) are on; host fan-out stays off. Jobs are admitted on free memory (default `maxJobs` 4). Orphan worktrees with no unmerged commits are pruned.
- **MCP:** describing work is enough to start a job — no “start working on” phrase. The agent announces what it will start first. Local checkouts no longer hop to npm. Keep `@latest`; hop on the next Cursor/MCP start. Logs: `prism-mcp 1.1.9: workspace …`. `@repo-prism/dispatch@1.1.9` and `@repo-prism/mcp-server@1.1.9`.

## 1.1.7 — Open-folder jobs without reloading after every publish

- **MCP / Dispatch:** ignore Cursor’s `Library/Containers` sandbox as a workspace. `start_job` / `start_my_day` accept `workspace` (the folder the agent already has open). Recommended mcp.json sets `CURSOR_WORKSPACE` to `${workspaceFolder}` — not a path you type.
- **Updates:** at startup the server checks npm and hops to a newer `@repo-prism/mcp-server` when `npx @latest` is stale. Keep `@latest` in mcp.json. A running session cannot swap mid-chat; the next Cursor/MCP start picks up the publish.

## 1.1.6 — Auto-bind Dispatch to the open chat folder

- **MCP / Dispatch:** starting a job from chat no longer fails with `fatal: not a git repository` when the MCP process was launched from the editor user folder. After initialize, Prism asks the client for MCP roots and rebinds Intelligence + Dispatch to the open folder. Git child processes ignore inherited `GIT_DIR` / `GIT_WORK_TREE`. Startup log: `prism-mcp 1.1.6: workspace … (from mcp roots)`. Pin `@1.1.6` or clear `~/.npm/_npx` after install.

## 1.1.5 — Calendar token refresh

- **Dispatch:** start-my-day renews Google Calendar (and other vendor) access tokens through Prism Auth `/oauth/refresh` so connect lasts past the one-hour Google token. MCP logs print `prism-mcp 1.1.5` on startup. `npx @latest` can still serve a cached tree; pin the new version or clear `~/.npm/_npx` after a publish.

## 1.1.4 — Standup start-my-day

- **Dispatch:** start-my-day is a standup: greeting, yesterday (git + finished jobs + completed Linear), then open items on Linear/GitHub/Slack/Calendar. Linear OAuth uses a Bearer token so assigned issues actually load after connect.

## 1.1.3 — Corporate TLS for connect

- **MCP:** trust the OS certificate store at startup so `connect Linear` (and other Prism Auth grants) work behind corporate HTTPS inspection. Cursor reload no longer depends on `NODE_USE_SYSTEM_CA` in mcp.json. If the probe still fails, the error now includes the TLS/HTTP reason instead of a bare “unreachable.”

## 1.1.2 — Connect on Cursor

- **MCP:** skip the extra Continue elicitation on Cursor. The host advertised form elicitation then auto-returned `cancel`, which aborted Linear/Slack/Calendar connect before Authenticate appeared. Connect goes straight to the native Authenticate control.

## 1.1.1 — Dispatch MCP

- **Dispatch:** chat-native teammate on the same `prism` MCP server — `start_my_day`, jobs on local Cursor SDK workers, remember, configure, loopback OAuth (GitHub user, Linear, Jira, Slack mentions + tracked channels, Notion, Google Calendar). Connect goes through Prism Auth (`auth.prismhq.in`); Cursor shows a native Authenticate control and step list, Claude opens the auth page. Users never paste client ids. Tokens stay in the OS keychain. Local job workers sign in once via `init` / first `start_job` (`Cursor.auth.login`); do not put `CURSOR_API_KEY` in mcp.json. Jobs use a ticket or title slug (`audit-issues`) as the canonical id — chat never speaks `job-<hex>`. Each worker runs in its own process and git worktree (default one at a time; no Prism MCP on the job agent; worktrees symlink the host `node_modules`). Say **where are we** for live status and the result when a teammate finishes or fails. Google’s “hasn’t verified this app” screen for Calendar is expected until Prism Auth finishes sensitive-scope verification — click Advanced, then continue.
- **Package:** `@repo-prism/dispatch` plus `@repo-prism/dispatch-auth` (broker handlers on the website). Intelligence tools stay Core-only; Dispatch does not index.
- **Privacy:** new consent purposes for Dispatch drivers; user tokens in the OS keychain; OAuth app secrets stay on Prism Auth, not in the npm package.
- **MCP:** server handshake advertises title `Prism`, website, and the faceted P mark (`icons`) for clients that render it.

## 1.1.0 — Completion program (M-053–M-063)

- **Proof:** agent-orientation benchmark harness (`bun run bench:orientation`) and published methodology at `/benchmarks`.
- **Distribution:** one-click MCP install (Cursor deeplink + copyable JSON) on website and README; MCP Registry manifest prepared in-repo.
- **Marketing:** side-by-side demo script, URL alignment to `https://www.prismhq.in`, completion-program changelog entry.
- **Surfaces shipped in program:** presentation consolidation, public website, agent surface v2, CI/GitHub Action, SARIF, domain reports, deep TypeScript, backend intelligence, npm publish pipeline, extension marketplace.

## 1.0.5

- **MCP:** first-index progress via MCP logging + stderr (`Indexing… phase (n/total)`).
- **Extension:** VS Code / Cursor Getting Started walkthrough; Cursor manifesto
  parity (context menus + all commands); Safe Delete Check opens Blast in
  **delete** intent.
- **CLI:** bare `prism` exits 0 with help; unknown commands suggest a nearby name.

## 1.0.4

- **MCP:** server instructions teach agents to call Prism from plain-language
  requests (users never need to type tool names). Optional prompts: `orient`,
  `before_edit`, `review_diff`.
- **Docs:** step-by-step install for CLI, MCP (Claude Code / Cursor / Desktop /
  Codex), and the IDE extension; zero-config workspace (git root) throughout.
- **CLI (local):** `doctor` warns (not green-ok) when no index cache yet;
  `--verbose` prints workspace source and index timing.

## 1.0.3

- MCP: fix `initialize` instructions tool name (`blast_radius`, not `prism_blast_radius`).

## 1.0.2

- MCP: resolve workspace via git root (same as CLI); docs drop required `--workspace`.

## 1.0.1

- npm packages under **`@repo-prism/*`** (`cli`, `mcp-server`, `core`, …)
- GitHub + package READMEs: install, integrate (Cursor / Claude / Codex), full CLI command and MCP tool lists

## 1.0.0

First stable release. Prism reads a repository on your machine, builds a model
of it, and answers questions about it. Nothing leaves the machine unless you
say so, for a specific purpose, one purpose at a time.

### What you can do with it

**See the repository.** A map at four zoom levels — repository, package,
feature, file — with layers for risk, coverage, churn and ownership. Landmarks
for the places that matter, bookmarks for the places you keep coming back to.

**Understand a change before making it.** Blast radius for a file or symbol,
with the confidence of each connection shown rather than averaged away. Safe
delete, which tells you what would break. Rename impact across the workspace.
Test impact, so you can run the tests that relate to what you touched.

**Judge the codebase.** An engineering health score built from entropy,
architectural drift, technical debt, churn, conflict risk and knowledge decay —
each with its own provenance, so you can tell a measurement from an estimate.
Trends over time, backfilled from git history where history exists.

**Work through whatever surface fits.** The same analysis reaches you through:

- **VS Code and Cursor** — the full UI in a webview panel.
- **`prism`** — 26 commands, `--json` for scripts, `--fail-on` for CI gates.
- **`prism-mcp`** — 28 read-only tools over stdio, for AI agents.
- **The playground** — the same screens in a browser, for trying it out.

All four call the same `@repo-prism/core`. None of them re-implements analysis, and
a test fails if one tries.

### What it does not do

Honest limits, stated once here and in more detail in the
[documentation](https://github.com/Shailesh200/prism/blob/main/docs/reference/known-limitations.md):

- **TypeScript and JavaScript only.** Other languages are counted but not
  parsed. Their imports do not appear in the graph.
- **Feature grouping is inferred**, from directory structure and import
  clustering. It is a good guess, not a declaration you made.
- **Git-derived signals need git.** Churn, ownership and trends are absent —
  and shown as absent, not as zero — in a repository without history.
- **Windows is untested.** It runs in CI as an advisory job. macOS and Linux
  are supported.

### Privacy

No telemetry. No accounts. No cloud. Core analysis makes no network request,
and a test suite proves it by trapping `fetch` and raw sockets across every
analysis entry point and failing if one fires.

Five things can reach the network, each behind its own consent, recorded in
`.prism/consent.json` and revocable: GitHub API access, PageSpeed, installing
Lighthouse, `git fetch`, and Gravatar avatars. Nothing is on by default. An
agent cannot consent on your behalf — the MCP server does not expose a single
consent-gated capability, and a test enforces that.

See [PRIVACY.md](./PRIVACY.md) and [SECURITY.md](./SECURITY.md).

### Performance

Measured on generated repositories at 1k, 10k and 50k files, with budgets
enforced by a separate CI job. On an Apple Silicon laptop at 10k files: first
index 18.5s, subsequent index 2.7s, reindex after one file changed 1.9s,
repository map 1.0s. Absolute numbers depend on the machine; the shape across
scales does not. Method and full baselines are in
[`plans/architecture/08_PERFORMANCE.md`](./plans/architecture/08_PERFORMANCE.md).

### Requirements

Node 26.5.0 or later (pinned in `.nvmrc`), and Bun 1.3.11 to build from source.
