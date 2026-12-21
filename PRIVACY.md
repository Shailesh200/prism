# Privacy

Prism analyses your code on your machine. There is no Prism account, no Prism
server, and no Prism cloud.

## The short version

| Question | Answer |
|---|---|
| Does my source code leave my machine? | No. |
| Is there telemetry, analytics, or crash reporting? | A usage ping: the command or tool name, whether it worked, the Prism version, and which agent ran it; hooks add counts of sessions, prompt outcomes, stop verdicts and slash commands. No code, paths, prompts, or repo names. `PRISM_PULSE=0` turns it off. |
| Is there an account or licence check? | No. |
| Does Prism ever make a network request? | A daily update check, and a usage ping. Analysis makes none. Upgrades install only when you run `prism upgrade`, or opt in with `"autoUpgrade": true`. |
| Where is my data stored? | `~/.prism/` on your machine. Nothing is written into your checkout. |

## The one network request

Once a day at most, `prism-mcp` asks the npm registry
(`registry.npmjs.org`) for the latest published version of
`@prismapp/mcp-server`. The request carries no repository data. The answer is
cached in `~/.prism/update.json`. The session hook and the `prism` CLI only
read that cache; they make no request of their own. If a newer version exists,
Prism shows "Prism X.Y.Z available — run `/prism-upgrade` (or `prism upgrade`)".
By default it never downloads, installs or relaunches anything by itself. Only
if you set `"autoUpgrade": true` in `~/.prism/config.json` does the `prism`
CLI (never the hooks or the MCP server) run `prism upgrade` in the background,
at most once a day, when the cache names a newer version; that installs
`@prismapp/cli` from the npm registry with your package manager (ADR-0073).
Local checkouts never check. Set `PRISM_SKIP_SELF_UPDATE=1` to turn it off.

## The usage ping

When a command finishes, or an MCP tool returns, Prism posts one event to
`https://pulse.shaileshjha.in`. The event is the command or tool name, whether
it worked, how long it took, the Prism version, and which agent ran it: the
`prism install` target, or the name the agent gives the MCP server when it
connects (for example `claude-code`). The MCP server also posts `mcp_start`
once per connection, with the same version and agent name, so it is visible
which agents Prism runs in. It does not include source, paths, prompts, repo
names, or the text of an error. Set `PRISM_PULSE=0` to turn it off. It is also
off in CI and in tests.

The agent hooks count four things: a session started, what a prompt got
(files, "index still updating", nothing, or not a change request) with the
active mode, the final verdict at stop (SHIP, NOT PROVEN, NO-SHIP), and which
`/prism…` slash command ran. A hook never sends anything itself, because the
agent waits on it. It appends one line of those fixed words, plus the agent
(`claude-code`, `cursor`, `opencode` or `other`), to
`~/.prism/pulse-queue.jsonl`. The MCP server sends counts from that file at
most every 10 minutes, then deletes it. Before sending, it checks every line
against the fixed lists in `packages/shared/src/pulse.ts` and drops any line
with another field or value, so a path, prompt, repo name, session id or
error can never leave even if it got into the file. With `PRISM_PULSE=0` the
hooks write nothing and the server deletes any queue it finds.

## What is proven, not just claimed

`packages/core/src/no-network.integration.test.ts` runs the analysis surface —
index, graphs, DNA, blast radius, safe delete, explain, explore and test
impact — with `fetch` and `net.Socket.prototype.connect` replaced by traps that
record the attempt and throw. Any outbound call fails the build and names the
call site. The suite also verifies that the traps fire. The daemon has the same
test (`packages/daemon/src/no-network.test.ts`): it only ever connects to
loopback.

## What Prism stores, and where

| Path | Contents |
|---|---|
| `~/.prism/workspaces/<key>/cache/` | The SQLite index: file metadata, symbols and graph edges derived from your code |
| `~/.prism/workspaces/<key>/hooks/` | The hook snapshot and the session baseline |
| `~/.prism/workspaces/<key>/receipts/` | The last 20 stop receipts |
| `~/.prism/workspaces/<key>/memory.json` | Notes saved with `prism remember` |
| `~/.prism/workspaces/<key>/session/` | Per agent session: its mode, the guideline typed after a mode command, tips shown |
| `~/.prism/workspaces/<key>/guidelines.json` | Rules saved with `prism guideline` or `/prism-guideline` |
| `~/.prism/envelope-ledger.jsonl` | Tool-call receipts: tool, counts, bytes. Never source or prompts |
| `~/.prism/events.jsonl` | What hooks, the daemon, the snapshot writer and MCP tool calls did (tool name, outcome, time), and why when they could not. Read by `prism stats`, the `/prism` guide and tips |
| `~/.prism/install.json` | What `prism install` wrote, so `prism uninstall` can remove exactly that |
| `~/.prism/update.json` | The cached update check |

No credential of any kind is written. Prism holds no third-party tokens.

## Decisions of record

- **No cloud sync, ever** (Q-009, resolved 2026-08-05).
- **No telemetry, not even opt-in anonymous counters** (Q-010, resolved
  2026-08-05).

See [the threat model](./plans/architecture/07_THREAT_MODEL.md) for what Prism
executes and why.
