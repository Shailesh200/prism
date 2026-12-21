---
description: Export or apply this repository's shared Prism setup file
disable-model-invocation: true
---

Arguments: $ARGUMENTS (`export` or `apply`)

Run `prism setup export` (write `prism.setup.json` from this setup) or
`prism setup apply` (take the setup the repository's `prism.setup.json`
describes) in the workspace, as the user asked. Show what it printed. If the
command does not exist in this Prism, say so and suggest `/prism-upgrade`.

`apply` lists any MCP servers and hooks the file would run and writes them
only after approval. Show the user that list; never add `--yes` yourself.
