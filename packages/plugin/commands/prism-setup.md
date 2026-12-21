---
description: Apply, preview or export this repository's shared Prism setup (prism.setup.json)
disable-model-invocation: true
---

Run `prism setup` with what the user typed after the command (`apply`,
`status` or `export`; `status` when nothing was typed).

For `apply`, run `prism setup apply --dry-run` first and show the user what it
would change. If it lists MCP servers or hooks under "Not written", show those
commands and ask the user before you run `prism setup apply --yes`: they run
code on this machine. Never add `--yes` on your own.
